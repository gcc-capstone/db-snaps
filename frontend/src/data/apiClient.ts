// Calls the Motus backend (backend/, proxied at /api by Vite). Demo Google Drive databases are stored in
// SQLite and reloaded on refresh via loadBackendDatabases(); other databases stay on mockData.ts.

import { demoPlan } from './demoPlan'
import { createDatabase, type Analysis, type DataPoint, type DatabaseDraft, type Snapshot, type SnapshotFrequency, type SnapshotRetention, type SnapshotSettings, type TrackedDatabase, type TrackingMode } from './mockData'
import { allColumns, type TablePreview, type TrackedTables } from './sampleTables'

// Connection strings for the demo folders in backend/sample-data, listed in the Demo Guide.
export const demoConnections = [
  {
    name: demoPlan.name,
    connectionString: demoPlan.connectionString,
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
  return { ...table, primaryKey: table.primaryKey[0], primaryKeys: table.primaryKey }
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
  name: string
  source: { type: 'local-folder'; folder: string }
  trackedTables: TrackedTables | null
  frequency: SnapshotFrequency
  retention: SnapshotRetention
  createdAt: string
  // Set once the demo clock has been fast-forwarded.
  simulatedNow: string | null
}

function trackingFromBackend(trackedTables: TrackedTables | null): { trackingMode: TrackingMode; trackedTables: TrackedTables } {
  if (trackedTables === null) return { trackingMode: 'all', trackedTables: {} }
  if (Object.keys(trackedTables).length === 0) return { trackingMode: 'on-demand', trackedTables: {} }
  return { trackingMode: 'custom', trackedTables }
}

function toFrontendDatabase(
  backend: BackendDatabase,
  snapshots: Snapshot[],
  tables?: TablePreview[],
): TrackedDatabase {
  const tracking = trackingFromBackend(backend.trackedTables)
  const latestComplete = snapshots.find((s) => s.status === 'complete')
  return {
    id: backend.id,
    backendId: backend.id,
    name: backend.name,
    engine: 'Google Drive (demo)',
    host: `motus-demo/${backend.source.folder}`,
    username: '',
    frequency: backend.frequency,
    retention: backend.retention,
    trackingMode: tracking.trackingMode,
    trackedTables:
      tracking.trackingMode === 'all' && tables ? allColumns(tables) : tracking.trackedTables,
    snapshotCount: snapshots.length,
    lastSnapshotAt: latestComplete?.takenAt ?? snapshots[0]?.takenAt ?? null,
    snapshots,
    tables,
    analyses: [],
    simulatedNow: backend.simulatedNow,
  }
}

// Loads every database stored in the Motus backend (survives a browser refresh).
export async function loadBackendDatabases(): Promise<TrackedDatabase[]> {
  const list = await request<BackendDatabase[]>('GET', '/databases')
  return Promise.all(
    list.map(async (backend) => {
      const [snapshots, tables] = await Promise.all([
        listSnapshots(backend.id).catch(() => [] as Snapshot[]),
        request<BackendTable[]>('GET', `/databases/${backend.id}/tables`)
          .then((rows) => rows.map(toTablePreview))
          .catch(() => undefined),
      ])
      return toFrontendDatabase(backend, snapshots, tables)
    }),
  )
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
  const [snapshots, tables] = await Promise.all([
    listSnapshots(created.id),
    request<BackendTable[]>('GET', `/databases/${created.id}/tables`)
      .then((rows) => rows.map(toTablePreview))
      .catch(() => draft.tables),
  ])
  return {
    ...toFrontendDatabase(created, snapshots, tables),
    // Keep the display name/username chosen in the wizard when they differ from defaults.
    name: draft.name,
    username: draft.username,
    analyses: [],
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

export type SnapshotTablePage = {
  columns: string[]
  rows: (string | number | null)[][]
  total: number
}

// One page of a table's rows exactly as they were in the snapshot.
export function getSnapshotTable(backendId: string, snapshotNumber: number, table: string, limit: number, offset: number): Promise<SnapshotTablePage> {
  const query = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  return request<SnapshotTablePage>('GET', `/databases/${backendId}/snapshots/${snapshotNumber}/tables/${encodeURIComponent(table)}?${query}`)
}

// Permanently removes one snapshot and its rows.
export async function deleteSnapshot(backendId: string, snapshotNumber: number): Promise<void> {
  await request('DELETE', `/databases/${backendId}/snapshots/${snapshotNumber}`)
}

export async function takeSnapshot(backendId: string): Promise<Snapshot> {
  return toSnapshot(await request<BackendSnapshot>('POST', `/databases/${backendId}/snapshots`))
}

// ---- Demo clock (used only by the Demo Guide) ----

export const fastForwardUnits = ['days', 'weeks', 'months', 'years'] as const
export type FastForwardUnit = (typeof fastForwardUnits)[number]

// Mirrors the backend's limit on a single jump so the form can reject a value before sending it.
export const maxFastForwardAmount: Record<FastForwardUnit, number> = { days: 36500, weeks: 5200, months: 1200, years: 100 }

export type FastForwardResult = {
  amount: number
  unit: FastForwardUnit
  created: number
  // True when the backend stopped at its per-jump snapshot limit before reaching the requested time.
  limited: boolean
  // Set when a snapshot failed and the jump stopped early.
  failure: string | null
  simulatedNow: string
}

// Moves the database's demo clock forward, taking the scheduled snapshots that fall in between.
export function fastForward(backendId: string, amount: number, unit: FastForwardUnit): Promise<FastForwardResult> {
  return request<FastForwardResult>('POST', `/databases/${backendId}/simulate`, { amount, unit })
}

// Deletes the snapshots taken on the demo clock and returns the database to real time.
export function resetDemoData(backendId: string): Promise<{ removed: number; baselineTaken: boolean }> {
  return request('DELETE', `/databases/${backendId}/simulate`)
}

// Re-reads one backend database (settings, demo clock, snapshots) and refreshes its query-based analyses.
export async function reloadBackendDatabase(existing: TrackedDatabase): Promise<TrackedDatabase> {
  if (!existing.backendId) return existing
  const backendId = existing.backendId
  const [backend, snapshots] = await Promise.all([
    request<BackendDatabase>('GET', `/databases/${backendId}`),
    listSnapshots(backendId),
  ])
  const analyses = await refreshAnalyses(backendId, existing.analyses)
  return {
    ...toFrontendDatabase(backend, snapshots, existing.tables),
    name: existing.name,
    username: existing.username,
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
