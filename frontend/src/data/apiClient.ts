// Calls the Motus backend (backend/, proxied at /api by Vite). Only databases added with a demo Google Drive
// connection string use it; every other database stays on the mock data in mockData.ts and snapshotData.ts.

import { createDatabase, type Analysis, type DataPoint, type DatabaseDraft, type Snapshot, type SnapshotSettings, type TrackedDatabase } from './mockData'
import type { TablePreview, TrackedTables } from './sampleTables'

// Connection strings for the demo folders in backend/sample-data, shown to testers on the Add a Database page.
export const demoConnections = [
  {
    name: 'Demo Students',
    connectionString: 'gdrive://motus-demo/students',
    description: 'A college: students, faculty and major_changes tables.',
  },
  {
    name: 'Demo Employees',
    connectionString: 'gdrive://motus-demo/employees',
    description: 'A company: employees and departments tables.',
  },
]

export function isDriveConnection(connectionString: string): boolean {
  return /^gdrive:\/\//i.test(connectionString.trim())
}

type BackendTable = Omit<TablePreview, 'primaryKey'> & { primaryKey: string[] }

type BackendSnapshot = {
  number: number
  takenAt: string
  trigger: Snapshot['trigger']
  status: 'running' | 'complete' | 'failed'
  durationMs: number | null
  sizeBytes: number | null
  error: string | null
  tables: { table: string; rows: number }[]
  rows: number
}

export type QueryResult = { columns: string[]; rows: (string | number | null)[][]; truncated: boolean }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error(backendDown)
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (data === null) throw new Error(backendDown)
  if (!response.ok) throw new Error(data.error ?? `Request failed with status ${response.status}`)
  return data
}

const backendDown = 'Could not reach the Motus backend. Start it with "npm start" in the backend folder.'

// The pickers match records by one key column, so a composite key shows only its first column.
function toTablePreview(table: BackendTable): TablePreview {
  return { ...table, primaryKey: table.primaryKey[0] }
}

function toSnapshot(snapshot: BackendSnapshot): Snapshot {
  return {
    id: `snap-${String(snapshot.number).padStart(4, '0')}`,
    number: snapshot.number,
    takenAt: snapshot.takenAt,
    trigger: snapshot.trigger,
    status: snapshot.status === 'complete' ? 'complete' : 'failed',
    tables: snapshot.tables,
    rows: snapshot.rows,
    sizeMb: Math.round((snapshot.sizeBytes ?? 0) / 1000) / 1000,
    durationSec: Math.round((snapshot.durationMs ?? 0) / 10) / 100,
    error: snapshot.error ?? undefined,
  }
}

// "Track everything" is sent as null so the backend also picks up tables and columns added later.
function backendTracked(settings: Pick<SnapshotSettings, 'trackingMode' | 'trackedTables'>): TrackedTables | null {
  return settings.trackingMode === 'all' ? null : settings.trackedTables
}

export async function testConnection(connectionString: string): Promise<TablePreview[]> {
  const result = await request<{ tables: BackendTable[] }>('POST', '/connection-tests', { connectionString })
  return result.tables.map(toTablePreview)
}

// Creates the database in the backend when the draft came from a demo Google Drive connection string.
export async function createTrackedDatabase(draft: DatabaseDraft, settings: SnapshotSettings): Promise<TrackedDatabase> {
  const database = createDatabase(draft, settings)
  if (!draft.connectionString || !isDriveConnection(draft.connectionString)) return database
  const created = await request<{ id: string }>('POST', '/databases', {
    name: draft.name,
    connectionString: draft.connectionString,
    trackedTables: backendTracked(settings),
  })
  return { ...database, backendId: created.id }
}

export async function saveTrackedTables(database: TrackedDatabase, settings: SnapshotSettings): Promise<void> {
  if (!database.backendId) return
  await request('PUT', `/databases/${database.backendId}/tracked-tables`, { trackedTables: backendTracked(settings) })
}

export async function takeSnapshot(backendId: string): Promise<Snapshot> {
  return toSnapshot(await request<BackendSnapshot>('POST', `/databases/${backendId}/snapshots`))
}

export async function runQuery(backendId: string, sql: string): Promise<QueryResult> {
  return request<QueryResult>('POST', `/databases/${backendId}/queries`, { sql })
}

// Uses the "label" and "value" columns, or the first two columns if the query does not name them.
export function toPoints(result: QueryResult): DataPoint[] {
  if (result.columns.length < 2) throw new Error('The query must return a label column and a value column.')
  const label = Math.max(0, result.columns.indexOf('label'))
  const value = result.columns.includes('value') ? result.columns.indexOf('value') : label === 0 ? 1 : 0
  return result.rows.map((row) => {
    const number = Number(row[value])
    if (row[value] === null || Number.isNaN(number)) throw new Error(`The value column must be numeric; found "${row[value]}".`)
    return { label: String(row[label]), value: number }
  })
}

// Re-runs every query-based analysis so its chart includes the latest snapshot. Analyses whose query fails keep their old data.
export async function refreshAnalyses(backendId: string, analyses: Analysis[]): Promise<Analysis[]> {
  return Promise.all(
    analyses.map(async (analysis) => {
      if (!analysis.query) return analysis
      try {
        return { ...analysis, points: toPoints(await runQuery(backendId, analysis.query)) }
      } catch {
        return analysis
      }
    }),
  )
}
