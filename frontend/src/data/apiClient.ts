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

type BackendDatabase = {
  id: string
  frequency: SnapshotSettings['frequency']
  retention: SnapshotSettings['retention']
}

// Creates the database in the backend when the draft came from a demo Google Drive connection string.
// The backend takes the first snapshot immediately and stores frequency/retention for the scheduler.
export async function createTrackedDatabase(draft: DatabaseDraft, settings: SnapshotSettings): Promise<TrackedDatabase> {
  const database = createDatabase(draft, settings)
  if (!draft.connectionString || !isDriveConnection(draft.connectionString)) return database
  const created = await request<BackendDatabase>('POST', '/databases', {
    name: draft.name,
    connectionString: draft.connectionString,
    trackedTables: backendTracked(settings),
    frequency: settings.frequency,
    retention: settings.retention,
  })
  const snapshots = await listSnapshots(created.id)
  const latestComplete = snapshots.find((s) => s.status === 'complete')
  return {
    ...database,
    backendId: created.id,
    frequency: created.frequency,
    retention: created.retention,
    snapshotCount: snapshots.length,
    lastSnapshotAt: latestComplete?.takenAt ?? snapshots[0]?.takenAt ?? null,
    snapshots,
  }
}

export async function saveDatabaseSettings(database: TrackedDatabase, settings: SnapshotSettings): Promise<void> {
  if (!database.backendId) return
  await request('PUT', `/databases/${database.backendId}/settings`, {
    frequency: settings.frequency,
    retention: settings.retention,
    trackedTables: backendTracked(settings),
  })
}

// On-demand tracking only needs to push the new column set; timing settings stay as they are.
export async function saveTrackedTables(database: TrackedDatabase, settings: SnapshotSettings): Promise<void> {
  if (!database.backendId) return
  await request('PUT', `/databases/${database.backendId}/settings`, {
    trackedTables: backendTracked(settings),
  })
}

export async function listSnapshots(backendId: string): Promise<Snapshot[]> {
  const snapshots = await request<BackendSnapshot[]>('GET', `/databases/${backendId}/snapshots`)
  return snapshots.map(toSnapshot)
}

export async function takeSnapshot(backendId: string): Promise<Snapshot> {
  return toSnapshot(await request<BackendSnapshot>('POST', `/databases/${backendId}/snapshots`))
}

export type SimulateResult = {
  periods: number
  snapshots: Snapshot[]
  simulatedUntil: string | null
}

// Advances the backend clock by N schedule periods, evolves demo source data, and takes scheduled snapshots.
export async function simulateTime(backendId: string, periods: number): Promise<SimulateResult> {
  const result = await request<{ periods: number; snapshots: BackendSnapshot[]; simulatedUntil: string | null }>(
    'POST',
    `/databases/${backendId}/simulate`,
    { periods },
  )
  return {
    periods: result.periods,
    snapshots: result.snapshots.map(toSnapshot),
    simulatedUntil: result.simulatedUntil,
  }
}

// How many periods to jump for a presentation "fast forward" (capped so demos stay snappy).
export function demoJumpPeriods(frequency: SnapshotSettings['frequency']): number {
  if (frequency === 'yearly') return 5
  if (frequency === 'monthly') return 12
  return 12
}

// Runs a simulation and refreshes local snapshot + analysis state for a backend database.
export async function applyTimeSimulation(database: TrackedDatabase, periods: number): Promise<TrackedDatabase> {
  if (!database.backendId) throw new Error('Time simulation requires a backend database.')
  await simulateTime(database.backendId, periods)
  const snapshots = await listSnapshots(database.backendId)
  const latestComplete = snapshots.find((s) => s.status === 'complete')
  const analyses = await refreshAnalyses(database.backendId, database.analyses)
  return {
    ...database,
    snapshots,
    snapshotCount: snapshots.length,
    lastSnapshotAt: latestComplete?.takenAt ?? snapshots[0]?.takenAt ?? null,
    analyses,
  }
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
