import { existsSync, mkdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { performance } from 'node:perf_hooks'
import path from 'node:path'
import { log } from './logger.ts'
import { QueryError, runQuery } from './queries/runQuery.ts'
import { resolveTracked, takeSnapshot } from './snapshots/takeSnapshot.ts'
import { ConnectionStringError, mockDriveAccount, parseConnectionString } from './sources/connectionString.ts'
import { createSource, isValidFolderName } from './sources/createSource.ts'
import { SourceError } from './sources/localFolderSource.ts'
import { previewTables } from './sources/previewTables.ts'
import type { SourceConfig } from './sources/types.ts'
import { Catalog, type TrackedDatabase, type TrackedTables } from './store/catalog.ts'
import { SnapshotStore } from './store/snapshotStore.ts'

export type AppConfig = {
  // Where Motus keeps its own SQLite files.
  dataDir: string
  // Local folder sources must be folders directly inside this directory.
  sourcesRoot: string
  // Most rows a query returns; requests may ask for fewer.
  queryRowLimit: number
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Context = { params: string[]; body: unknown }
type Handler = (context: Context) => Promise<[number, unknown]> | [number, unknown]
type Route = { method: string; path: RegExp; name: string; handler: Handler }

const maxBodyBytes = 1_000_000

export function createApp(config: AppConfig): { server: Server; close: () => void } {
  mkdirSync(path.join(config.dataDir, 'databases'), { recursive: true })
  const catalog = new Catalog(path.join(config.dataDir, 'motus.db'))
  const storeFile = (id: string) => path.join(config.dataDir, 'databases', `${id}.db`)
  // Databases with a snapshot in progress; a second request for the same database is refused.
  const snapshotting = new Set<string>()

  const requireDatabase = (id: string): TrackedDatabase => {
    const database = catalog.get(id)
    if (!database) throw new HttpError(404, `Database "${id}" not found`)
    return database
  }

  const sourceFor = (source: SourceConfig) => createSource(source, config.sourcesRoot)

  const sourceFromConnectionString = (value: unknown): SourceConfig => {
    if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, '"connectionString" must be a non-empty string')
    const source = parseConnectionString(value)
    if (!existsSync(path.join(config.sourcesRoot, source.folder))) {
      throw new HttpError(422, `No folder named "${source.folder}" in gdrive://${mockDriveAccount}`)
    }
    return source
  }

  // Rejects tracked tables or columns the source does not have.
  const checkTracked = async (source: SourceConfig, tracked: TrackedTables) => {
    const tables = await sourceFor(source).listTables()
    try {
      resolveTracked(tables, tracked)
    } catch (error) {
      throw new HttpError(400, (error as Error).message)
    }
  }

  const routes: Route[] = [
    {
      method: 'GET',
      path: /^\/api\/health$/,
      name: '/api/health',
      handler: () => [200, { status: 'ok' }],
    },
    {
      method: 'POST',
      path: /^\/api\/connection-tests$/,
      name: '/api/connection-tests',
      handler: async ({ body }) => {
        const source = sourceFromConnectionString(requireObject(body).connectionString)
        return [200, { source, tables: await previewTables(sourceFor(source)) }]
      },
    },
    {
      method: 'GET',
      path: /^\/api\/databases$/,
      name: '/api/databases',
      handler: () => [200, catalog.list()],
    },
    {
      method: 'POST',
      path: /^\/api\/databases$/,
      name: '/api/databases',
      handler: async ({ body }) => {
        const input = requireObject(body)
        const name = typeof input.name === 'string' ? input.name.trim() : ''
        if (!name || name.length > 200) throw new HttpError(400, '"name" must be 1 to 200 characters')
        const source = input.connectionString !== undefined ? sourceFromConnectionString(input.connectionString) : parseSource(input.source)
        const tracked = parseTrackedTables(input.trackedTables)
        await checkTracked(source, tracked)
        return [201, catalog.create(name, source, tracked)]
      },
    },
    {
      method: 'GET',
      path: /^\/api\/databases\/([^/]+)$/,
      name: '/api/databases/{databaseId}',
      handler: ({ params }) => [200, requireDatabase(params[0])],
    },
    {
      method: 'PUT',
      path: /^\/api\/databases\/([^/]+)\/tracked-tables$/,
      name: '/api/databases/{databaseId}/tracked-tables',
      handler: async ({ params, body }) => {
        const database = requireDatabase(params[0])
        const tracked = parseTrackedTables(requireObject(body).trackedTables)
        await checkTracked(database.source, tracked)
        return [200, catalog.setTrackedTables(database.id, tracked)]
      },
    },
    {
      method: 'GET',
      path: /^\/api\/databases\/([^/]+)\/tables$/,
      name: '/api/databases/{databaseId}/tables',
      handler: async ({ params }) => [200, await previewTables(sourceFor(requireDatabase(params[0]).source))],
    },
    {
      method: 'GET',
      path: /^\/api\/databases\/([^/]+)\/snapshots$/,
      name: '/api/databases/{databaseId}/snapshots',
      handler: ({ params }) => {
        const database = requireDatabase(params[0])
        if (!existsSync(storeFile(database.id))) return [200, []]
        const store = new SnapshotStore(storeFile(database.id))
        try {
          return [200, store.listSnapshots()]
        } finally {
          store.close()
        }
      },
    },
    {
      method: 'POST',
      path: /^\/api\/databases\/([^/]+)\/snapshots$/,
      name: '/api/databases/{databaseId}/snapshots',
      handler: async ({ params }) => {
        const database = requireDatabase(params[0])
        if (snapshotting.has(database.id)) throw new HttpError(409, 'A snapshot of this database is already running')
        snapshotting.add(database.id)
        const store = new SnapshotStore(storeFile(database.id))
        try {
          const snapshot = await takeSnapshot(store, sourceFor(database.source), database.trackedTables, 'manual')
          log(snapshot.status === 'complete' ? 'info' : 'warn', 'snapshot finished', {
            database_id: database.id,
            snapshot_number: snapshot.number,
            status: snapshot.status,
            rows: snapshot.rows,
            duration_ms: snapshot.durationMs,
            error_message: snapshot.error ?? undefined,
          })
          return [201, snapshot]
        } finally {
          store.close()
          snapshotting.delete(database.id)
        }
      },
    },
    {
      method: 'POST',
      path: /^\/api\/databases\/([^/]+)\/queries$/,
      name: '/api/databases/{databaseId}/queries',
      handler: ({ params, body }) => {
        const database = requireDatabase(params[0])
        const input = requireObject(body)
        if (typeof input.sql !== 'string') throw new HttpError(400, '"sql" must be a string')
        let limit = config.queryRowLimit
        if (input.limit !== undefined) {
          if (!Number.isInteger(input.limit) || (input.limit as number) < 1) throw new HttpError(400, '"limit" must be a positive integer')
          limit = Math.min(input.limit as number, config.queryRowLimit)
        }
        if (!existsSync(storeFile(database.id))) throw new HttpError(409, 'Take a snapshot before running queries')
        return [200, runQuery(storeFile(database.id), input.sql, limit)]
      },
    },
  ]

  const server = createServer((request, response) => {
    void handle(routes, request, response)
  })

  return {
    server,
    close: () => {
      server.close()
      catalog.close()
    },
  }
}

async function handle(routes: Route[], request: IncomingMessage, response: ServerResponse): Promise<void> {
  const started = performance.now()
  const { pathname } = new URL(request.url ?? '/', 'http://localhost')
  let routeName = 'unmatched'
  let status = 500
  let payload: unknown

  try {
    const route = routes.find((r) => r.method === request.method && r.path.test(pathname))
    if (!route) throw new HttpError(404, `No route for ${request.method} ${pathname}`)
    routeName = route.name
    const params = route.path.exec(pathname)!.slice(1).map(decodeURIComponent)
    const body = request.method === 'POST' || request.method === 'PUT' ? await readJson(request) : undefined
    ;[status, payload] = await route.handler({ params, body })
  } catch (error) {
    if (error instanceof HttpError) {
      status = error.status
    } else if (error instanceof QueryError || error instanceof ConnectionStringError) {
      status = 400
    } else if (error instanceof SourceError) {
      status = 422
    } else {
      status = 500
      log('error', 'unhandled error', { route: routeName, error_message: (error as Error).message })
    }
    payload = { error: status === 500 ? 'Internal server error' : (error as Error).message }
  }

  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(payload))
  log('info', 'request', {
    method: request.method,
    route: routeName,
    status_code: status,
    duration_ms: Math.round(performance.now() - started),
  })
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > maxBodyBytes) throw new HttpError(413, 'Request body is too large')
    chunks.push(chunk as Buffer)
  }
  if (size === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON')
  }
}

function requireObject(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'Request body must be a JSON object')
  return body as Record<string, unknown>
}

function parseSource(value: unknown): SourceConfig {
  const source = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  if (source.type !== 'local-folder') throw new HttpError(400, '"source.type" must be "local-folder"')
  if (typeof source.folder !== 'string' || !isValidFolderName(source.folder)) {
    throw new HttpError(400, '"source.folder" must be the name of a folder inside the sources directory')
  }
  return { type: 'local-folder', folder: source.folder }
}

// Omitted or null tracks everything; otherwise an object of table name -> column names.
function parseTrackedTables(value: unknown): TrackedTables {
  if (value === undefined || value === null) return null
  const valid =
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.values(value).every((columns) => Array.isArray(columns) && columns.every((c) => typeof c === 'string'))
  if (!valid) throw new HttpError(400, '"trackedTables" must be null or an object of table name -> column names')
  return value as Record<string, string[]>
}
