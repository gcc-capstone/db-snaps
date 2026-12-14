// Connects an analysis to snapshot data: builds its SQL, checks it is read-only, runs it, and returns rows.
// Charts and pages only ever see an AnalysisResult; which engine ran the query is decided in runnerFor().

import { AnalysisSetupError, buildAnalysisSql, tablesFor } from './analysisQueries'
import { normalizeResult, type AnalysisResult, type Cell } from './analysisResult'
import type { Analysis, TrackedDatabase } from './mockData'
import { validateSql } from './sqlTools'

export type RunOptions = {
  // Aborted when the query times out or the page that asked for it closes.
  signal?: AbortSignal
  maxRows?: number
}

export interface SnapshotQueryRunner {
  // Runs a read-only SQL query against the snapshot data and returns rows.
  run(databaseId: string, sql: string, options?: RunOptions): Promise<AnalysisResult>
}

// Why an analysis could not run. The page uses `kind` to pick its message.
//   setup:        the analysis is missing a table/column or names one that is not tracked
//   invalid:      the SQL is not a single read-only SELECT/WITH statement
//   query:        the engine rejected the query (syntax error, unknown column, ...)
//   timeout:      no answer within the time limit
//   no-snapshots: there is no snapshot data to query yet
export type QueryErrorKind = 'setup' | 'invalid' | 'query' | 'timeout' | 'no-snapshots'

export class QueryError extends Error {
  readonly kind: QueryErrorKind
  constructor(message: string, kind: QueryErrorKind) {
    super(message)
    this.kind = kind
  }
}

export const defaultTimeoutMs = 15_000
export const maxRows = 5_000

// Builds the analysis's SQL and runs it. Always validates first, so nothing but a single SELECT/WITH reaches a runner.
export async function runAnalysis(
  database: TrackedDatabase,
  analysis: Pick<Analysis, 'typeId' | 'params' | 'query'>,
  runner: SnapshotQueryRunner,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<AnalysisResult> {
  let sql: string
  try {
    sql = buildAnalysisSql(database, analysis)
  } catch (error) {
    if (error instanceof AnalysisSetupError) throw new QueryError(error.message, 'setup')
    throw error
  }

  const check = validateSql(sql, tablesFor(database))
  if (!check.ok) throw new QueryError(check.error, 'invalid')

  return withTimeout(options.timeoutMs ?? defaultTimeoutMs, options.signal, (signal) =>
    runner.run(database.id, sql, { signal, maxRows }),
  )
}

// Rejects with a timeout error if `work` takes too long, and aborts its signal so a fetch can stop.
async function withTimeout<T>(ms: number, outer: AbortSignal | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const signal = outer ? AbortSignal.any([outer, controller.signal]) : controller.signal
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new QueryError(`The query did not finish within ${ms / 1000} seconds. Try a narrower query, or try again later.`, 'timeout'))
    }, ms)
  })
  try {
    return await Promise.race([work(signal), timeout])
  } finally {
    clearTimeout(timer)
  }
}

// ---- Runners ----

// MOCK: runs the SQL with SQLite in the browser against generated history (see mockSnapshotDb.ts).
export function createMockRunner(database: TrackedDatabase): SnapshotQueryRunner {
  return {
    async run(databaseId, sql, options = {}) {
      if (databaseId !== database.id) throw new QueryError(`Unknown database "${databaseId}".`, 'query')
      const { runMockQuery } = await import('./mockSnapshotDb')
      if (database.snapshotCount === 0) throw new QueryError('Take a snapshot before running queries.', 'no-snapshots')
      try {
        return await runMockQuery(database, sql, options.maxRows ?? maxRows)
      } catch (error) {
        throw new QueryError((error as Error).message, 'query')
      }
    },
  }
}

// Runs the SQL against snapshots stored by the Node server.
// POST /api/databases/:id/queries with { sql, limit } returns { columns, rows, truncated } or { error }.
export const backendRunner: SnapshotQueryRunner = {
  async run(databaseId, sql, options = {}) {
    const response = await fetch(`/api/databases/${encodeURIComponent(databaseId)}/queries`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sql, limit: options.maxRows ?? maxRows }),
      signal: options.signal,
    })
    const body = (await response.json().catch(() => null)) as
      | { columns: string[]; rows: Cell[][]; truncated: boolean; error?: undefined }
      | { error: string }
      | null
    if (!response.ok || !body || 'error' in body) {
      const message = (body && 'error' in body && body.error) || `The server answered with status ${response.status}.`
      throw new QueryError(message, response.status === 409 ? 'no-snapshots' : 'query')
    }
    return normalizeResult(body.columns, body.rows, body.truncated)
  },
}

// Sample databases stay on the in-browser snapshot database. Stored databases use their SQLite history.
export function runnerFor(database: TrackedDatabase): SnapshotQueryRunner {
  if (!database.backendId) return createMockRunner(database)
  const backendId = database.backendId
  return {
    run(_databaseId, sql, options) {
      return backendRunner.run(backendId, sql, options)
    },
  }
}
