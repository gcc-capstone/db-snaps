/*
This file is the HTTP API for snapshot storage. It connects a demo Drive folder, saves database settings, takes and lists snapshots, fast-forwards the demo clock, and runs a read-only query against the stored history.
*/

import { existsSync, mkdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { performance } from 'node:perf_hooks'
import path from 'node:path'
import { log } from './logger.ts'
import { QueryError, runQuery } from './queries/runQuery.ts'
import { applyRetention, openStoreIfPresent, Scheduler } from './schedule/scheduler.ts'
import {
  fastForward,
  parseFastForward,
  SimulationInputError,
  type FastForwardInput,
  type FastForwardResult,
} from './schedule/simulate.ts'
import {
  isSnapshotFrequency,
  isSnapshotRetention,
  type SnapshotFrequency,
  type SnapshotRetention,
} from './schedule/timing.ts'
import { resolveTracked, takeSnapshot } from './snapshots/takeSnapshot.ts'
import { ConnectionStringError, mockDriveAccount, parseConnectionString } from './sources/connectionString.ts'
import { createSource, isValidFolderName } from './sources/createSource.ts'
import { EvolvingSource } from './sources/evolvingSource.ts'
import { SourceError } from './sources/localFolderSource.ts'
import { previewTables } from './sources/previewTables.ts'
import type { SourceConfig } from './sources/types.ts'
import { Catalog, type TrackedDatabase, type TrackedTables } from './store/catalog.ts'
import { SnapshotStore, type Snapshot, type SnapshotTrigger } from './store/snapshotStore.ts'

export type AppConfig = {
  // Where Motus keeps its own SQLite files.
  dataDir: string
  // Local folder sources must be folders directly inside this directory.
  sourcesRoot: string
  // Most rows a query returns; requests may ask for fewer.
  queryRowLimit: number
  // How often the in-process scheduler polls; 0 or omitted disables it (tests).
  scheduleIntervalMs?: number
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type Context = { params: string[]; body: unknown; query: URLSearchParams }
type Handler = (context: Context) => Promise<[number, unknown]> | [number, unknown]
type Route = { method: string; path: RegExp; name: string; handler: Handler }

const maxBodyBytes = 1_000_000

export function createApp(config: AppConfig): {
  server: Server
  close: () => void
  scheduler: Scheduler
} {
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

  // Runs `work` while holding the database's snapshot lock; a second request for the same database is refused.
  const withSnapshotLock = async <T>(databaseId: string, work: () => Promise<T>): Promise<T> => {
    if (snapshotting.has(databaseId)) throw new HttpError(409, 'A snapshot of this database is already running')
    snapshotting.add(databaseId)
    try {
      return await work()
    } finally {
      snapshotting.delete(databaseId)
    }
  }

  // Takes one snapshot. The caller must hold the database's snapshot lock.
  // On the demo clock the snapshot is taken at the simulated time from drifted data, and can be removed by a reset.
  const captureSnapshot = async (databaseId: string, trigger: SnapshotTrigger): Promise<Snapshot> => {
    const database = requireDatabase(databaseId)
    const store = new SnapshotStore(storeFile(database.id))
    try {
      const simulated = database.simulatedNow !== null
      const now = simulated ? new Date(database.simulatedNow!) : new Date()
      const base = sourceFor(database.source)
      const source = simulated ? new EvolvingSource(base, store.nextNumber() - 1) : base
      const snapshot = await takeSnapshot(store, source, database.trackedTables, trigger, now, simulated)
      applyRetention(store, database.retention, now, database.id)
      log(snapshot.status === 'complete' ? 'info' : 'warn', 'snapshot finished', {
        database_id: database.id,
        snapshot_number: snapshot.number,
        status: snapshot.status,
        trigger,
        simulated,
        rows: snapshot.rows,
        duration_ms: snapshot.durationMs,
        error_message: snapshot.error ?? undefined,
      })
      return snapshot
    } finally {
      store.close()
    }
  }

  const runSnapshot = (databaseId: string, trigger: SnapshotTrigger): Promise<Snapshot> =>
    withSnapshotLock(databaseId, () => captureSnapshot(databaseId, trigger))

  // Moves the database's demo clock forward and takes the scheduled snapshots that fall in between.
  const runFastForward = (databaseId: string, input: FastForwardInput): Promise<FastForwardResult> =>
    withSnapshotLock(databaseId, async () => {
      const database = requireDatabase(databaseId)
      if (!existsSync(storeFile(database.id))) throw new HttpError(409, 'Take a snapshot before fast-forwarding time')
      const store = new SnapshotStore(storeFile(database.id))
      try {
        if (store.latestSuccessfulTakenAt() === null) throw new HttpError(409, 'Take a snapshot before fast-forwarding time')
        const result = await fastForward({
          store,
          source: sourceFor(database.source),
          trackedTables: database.trackedTables,
          frequency: database.frequency,
          retention: database.retention,
          clockStart: database.simulatedNow !== null ? new Date(database.simulatedNow) : new Date(),
          databaseId: database.id,
          ...input,
        })
        catalog.setSimulatedNow(database.id, new Date(result.simulatedNow))
        log('info', 'time fast-forwarded', {
          database_id: database.id,
          amount: result.amount,
          unit: result.unit,
          created: result.created,
          limited: result.limited,
          simulated_now: result.simulatedNow,
          error_message: result.failure ?? undefined,
        })
        return result
      } finally {
        store.close()
      }
    })

  // Deletes every snapshot taken on the demo clock and returns the database to real time.
  // If that leaves no successful snapshot, a fresh one is taken from the real source so queries keep working.
  const resetDemoClock = (databaseId: string): Promise<{ removed: number; baselineTaken: boolean }> =>
    withSnapshotLock(databaseId, async () => {
      const database = requireDatabase(databaseId)
      let removed = 0
      let hasSnapshot = false
      if (existsSync(storeFile(database.id))) {
        const store = new SnapshotStore(storeFile(database.id))
        try {
          removed = store.deleteSimulated()
          hasSnapshot = store.latestSuccessfulTakenAt() !== null
        } finally {
          store.close()
        }
      }
      catalog.setSimulatedNow(database.id, null)
      if (!hasSnapshot) await captureSnapshot(database.id, 'scheduled')
      log('info', 'demo clock reset', { database_id: database.id, removed, baseline_taken: !hasSnapshot })
      return { removed, baselineTaken: !hasSnapshot }
    })

  const scheduler = new Scheduler({
    catalog,
    openStore: (id) => openStoreIfPresent(storeFile(id), (file) => new SnapshotStore(file)),
    runSnapshot,
    intervalMs: config.scheduleIntervalMs ?? 0,
  })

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
        const frequency = parseFrequency(input.frequency, 'monthly')
        const retention = parseRetention(input.retention, 'forever')
        await checkTracked(source, tracked)
        const database = catalog.create(name, source, tracked, frequency, retention)
        // First snapshot starts the schedule baseline; failure is recorded on the snapshot, not the create.
        await runSnapshot(database.id, 'scheduled')
        return [201, catalog.get(database.id)!]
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
      path: /^\/api\/databases\/([^/]+)\/settings$/,
      name: '/api/databases/{databaseId}/settings',
      handler: async ({ params, body }) => {
        const database = requireDatabase(params[0])
        const input = requireObject(body)
        const hasFrequency = input.frequency !== undefined
        const hasRetention = input.retention !== undefined
        const hasTracked = input.trackedTables !== undefined
        if (!hasFrequency && !hasRetention && !hasTracked) {
          throw new HttpError(400, 'Provide at least one of "frequency", "retention", or "trackedTables"')
        }
        const frequency = hasFrequency ? parseFrequency(input.frequency) : undefined
        const retention = hasRetention ? parseRetention(input.retention) : undefined
        const tracked = hasTracked ? parseTrackedTables(input.trackedTables) : undefined
        if (tracked !== undefined) await checkTracked(database.source, tracked)
        return [200, catalog.updateSettings(database.id, { frequency, retention, trackedTables: tracked })!]
      },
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
      handler: async ({ params }) => [201, await runSnapshot(params[0], 'manual')],
    },
    {
      method: 'GET',
      path: /^\/api\/databases\/([^/]+)\/snapshots\/(\d+)\/tables\/([^/]+)$/,
      name: '/api/databases/{databaseId}/snapshots/{number}/tables/{table}',
      handler: ({ params, query }) => {
        const database = requireDatabase(params[0])
        const number = parseSnapshotNumber(params[1])
        const limit = parseCount(query.get('limit'), 'limit', defaultPageSize, 1, maxPageSize)
        const offset = parseCount(query.get('offset'), 'offset', 0, 0, maxOffset)
        if (!existsSync(storeFile(database.id))) throw new HttpError(404, `Snapshot ${number} not found`)
        const store = new SnapshotStore(storeFile(database.id))
        try {
          const snapshot = store.getSnapshotByNumber(number)
          if (!snapshot) throw new HttpError(404, `Snapshot ${number} not found`)
          const page = store.readSnapshotTable(snapshot.id, params[2], limit, offset)
          if (!page) throw new HttpError(404, `Snapshot ${number} has no table "${params[2]}"`)
          return [200, { table: params[2], limit, offset, ...page }]
        } finally {
          store.close()
        }
      },
    },
    {
      method: 'DELETE',
      path: /^\/api\/databases\/([^/]+)\/snapshots\/(\d+)$/,
      name: '/api/databases/{databaseId}/snapshots/{number}',
      handler: async ({ params }) => {
        const database = requireDatabase(params[0])
        const number = parseSnapshotNumber(params[1])
        return withSnapshotLock(database.id, async () => {
          if (!existsSync(storeFile(database.id))) throw new HttpError(404, `Snapshot ${number} not found`)
          const store = new SnapshotStore(storeFile(database.id))
          try {
            const outcome = store.deleteSnapshot(number)
            if (outcome === 'missing') throw new HttpError(404, `Snapshot ${number} not found`)
            if (outcome === 'running') throw new HttpError(409, `Snapshot ${number} is still running`)
          } finally {
            store.close()
          }
          log('info', 'snapshot deleted', { database_id: database.id, snapshot_number: number })
          return [200, { number, deleted: true }] as [number, unknown]
        })
      },
    },
    {
      method: 'POST',
      path: /^\/api\/databases\/([^/]+)\/simulate$/,
      name: '/api/databases/{databaseId}/simulate',
      handler: async ({ params, body }) => {
        const database = requireDatabase(params[0])
        return [200, await runFastForward(database.id, parseFastForward(requireObject(body)))]
      },
    },
    {
      method: 'DELETE',
      path: /^\/api\/databases\/([^/]+)\/simulate$/,
      name: '/api/databases/{databaseId}/simulate',
      handler: async ({ params }) => [200, await resetDemoClock(requireDatabase(params[0]).id)],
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

  if ((config.scheduleIntervalMs ?? 0) > 0) scheduler.start()

  return {
    server,
    scheduler,
    close: () => {
      scheduler.stop()
      server.close()
      catalog.close()
    },
  }
}

async function handle(routes: Route[], request: IncomingMessage, response: ServerResponse): Promise<void> {
  const started = performance.now()
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost')
  let routeName = 'unmatched'
  let status = 500
  let payload: unknown

  try {
    const route = routes.find((r) => r.method === request.method && r.path.test(pathname))
    if (!route) throw new HttpError(404, `No route for ${request.method} ${pathname}`)
    routeName = route.name
    const params = route.path.exec(pathname)!.slice(1).map(decodeURIComponent)
    const body = request.method === 'POST' || request.method === 'PUT' ? await readJson(request) : undefined
    ;[status, payload] = await route.handler({ params, body, query: searchParams })
  } catch (error) {
    if (error instanceof HttpError) {
      status = error.status
    } else if (error instanceof QueryError || error instanceof ConnectionStringError || error instanceof SimulationInputError) {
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

const defaultPageSize = 50
const maxPageSize = 500
const maxOffset = 10_000_000

function parseSnapshotNumber(value: string): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) throw new HttpError(400, 'The snapshot number must be a positive whole number')
  return number
}

// A whole-number query parameter within [min, max]; `fallback` when it is absent.
function parseCount(value: string | null, name: string, fallback: number, min: number, max: number): number {
  if (value === null) return fallback
  const number = Number(value)
  if (value.trim() === '' || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new HttpError(400, `"${name}" must be a whole number from ${min} to ${max}`)
  }
  return number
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

function parseFrequency(value: unknown, fallback?: SnapshotFrequency): SnapshotFrequency {
  if (value === undefined && fallback !== undefined) return fallback
  if (!isSnapshotFrequency(value)) {
    throw new HttpError(400, '"frequency" must be one of daily, weekly, monthly, yearly')
  }
  return value
}

function parseRetention(value: unknown, fallback?: SnapshotRetention): SnapshotRetention {
  if (value === undefined && fallback !== undefined) return fallback
  if (!isSnapshotRetention(value)) {
    throw new HttpError(400, '"retention" must be one of 3-months, 6-months, 1-year, 2-years, 5-years, forever')
  }
  return value
}
