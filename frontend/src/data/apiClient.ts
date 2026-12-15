// Calls the Node snapshot API (proxied at /api). Databases created from the Add Database form are stored there.
// The sample Partner College database has no backendId and stays on the in-browser mock data.

import type { SnapshotFrequency, SnapshotRetention, TrackingMode, TrackedDatabase } from './mockData'
import { allColumns, type TablePreview, type TrackedTables } from './sampleTables'
import type { Snapshot } from './mockData'

type BackendTable = Omit<TablePreview, 'primaryKey'> & { primaryKey: string[] }

type BackendDatabase = {
  id: string
  name: string
  source: { type: 'local-folder'; folder: string }
  trackedTables: TrackedTables | null
  frequency: SnapshotFrequency
  retention: SnapshotRetention
  createdAt: string
}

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

export type SnapshotSettings = Pick<TrackedDatabase, 'frequency' | 'retention' | 'trackingMode' | 'trackedTables'>

const backendDown = 'Could not reach the snapshot server. Start it with "npm start" in the backend folder.'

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
    error: snapshot.status === 'running' ? 'This snapshot is still running.' : (snapshot.error ?? undefined),
  }
}

// "Track everything" is null so later columns are included. The page still shows every current column as tracked.
function backendTracked(settings: Pick<SnapshotSettings, 'trackingMode' | 'trackedTables'>): TrackedTables | null {
  return settings.trackingMode === 'all' ? null : settings.trackedTables
}

function toFrontend(record: BackendDatabase, tables: TablePreview[], snapshots: Snapshot[], username = ''): TrackedDatabase {
  const trackingMode: TrackingMode = record.trackedTables === null ? 'all' : 'custom'
  const latest = snapshots.find((snapshot) => snapshot.status === 'complete')
  return {
    id: record.id,
    backendId: record.id,
    name: record.name,
    engine: 'Google Drive',
    host: `gdrive://motus-demo/${record.source.folder}`,
    username,
    frequency: record.frequency,
    retention: record.retention,
    trackingMode,
    trackedTables: record.trackedTables ?? allColumns(tables),
    tables,
    snapshotCount: snapshots.length,
    lastSnapshotAt: latest?.takenAt ?? null,
    snapshots,
    analyses: [],
  }
}

export function testConnection(connectionString: string): Promise<TablePreview[]> {
  return request<{ tables: BackendTable[] }>('POST', '/connection-tests', { connectionString }).then((result) =>
    result.tables.map(toTablePreview),
  )
}

export async function createTrackedDatabase(
  draft: { name: string; username: string; connectionString: string; tables?: TablePreview[] },
  settings: SnapshotSettings,
): Promise<TrackedDatabase> {
  const tables = draft.tables ?? (await testConnection(draft.connectionString))
  const created = await request<BackendDatabase>('POST', '/databases', {
    name: draft.name,
    connectionString: draft.connectionString,
    trackedTables: backendTracked(settings),
    frequency: settings.frequency,
    retention: settings.retention,
  })
  const snapshots = (await request<BackendSnapshot[]>('GET', `/databases/${created.id}/snapshots`)).map(toSnapshot)
  return toFrontend(created, tables, snapshots, draft.username)
}

export async function loadBackendDatabases(): Promise<TrackedDatabase[]> {
  const records = await request<BackendDatabase[]>('GET', '/databases')
  return Promise.all(
    records.map(async (record) => {
      const [tables, snapshots] = await Promise.all([
        request<BackendTable[]>('GET', `/databases/${record.id}/tables`).then((tables) => tables.map(toTablePreview)),
        request<BackendSnapshot[]>('GET', `/databases/${record.id}/snapshots`).then((snapshots) => snapshots.map(toSnapshot)),
      ])
      return toFrontend(record, tables, snapshots)
    }),
  )
}

export async function saveDatabaseSettings(database: TrackedDatabase, settings: SnapshotSettings): Promise<void> {
  if (!database.backendId) return
  await request('PUT', `/databases/${database.backendId}/settings`, {
    frequency: settings.frequency,
    retention: settings.retention,
    trackedTables: backendTracked(settings),
  })
}

export async function saveTrackedTables(backendId: string, trackedTables: TrackedTables): Promise<void> {
  await request('PUT', `/databases/${backendId}/tracked-tables`, { trackedTables })
}

export async function takeSnapshot(backendId: string): Promise<Snapshot> {
  return toSnapshot(await request<BackendSnapshot>('POST', `/databases/${backendId}/snapshots`))
}

export async function listSnapshots(backendId: string): Promise<Snapshot[]> {
  return (await request<BackendSnapshot[]>('GET', `/databases/${backendId}/snapshots`)).map(toSnapshot)
}

export const fastForwardUnits = ['days', 'weeks', 'months', 'years'] as const
export type FastForwardUnit = (typeof fastForwardUnits)[number]

export type FastForwardResult = {
  amount: number
  unit: FastForwardUnit
  created: number
  limited: boolean
  failure: string | null
  simulatedNow: string
}

// Moves a stored database's clock forward and takes the scheduled snapshots that fall in between.
export function fastForward(backendId: string, amount: number, unit: FastForwardUnit): Promise<FastForwardResult> {
  return request<FastForwardResult>('POST', `/databases/${backendId}/simulate`, { amount, unit })
}
