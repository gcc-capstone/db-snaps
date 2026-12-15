/*
Stores the list of connected databases in motus.db. Each record keeps the name, source folder, tracked columns, how often to snapshot, how long to keep snapshots, and the demo clock.
*/

import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import {
  isSnapshotFrequency,
  isSnapshotRetention,
  type SnapshotFrequency,
  type SnapshotRetention,
} from '../schedule/timing.ts'
import type { SourceConfig } from '../sources/types.ts'

// Table name -> tracked column names. null tracks every column of every table, including ones added later.
export type TrackedTables = Record<string, string[]> | null

export type TrackedDatabase = {
  id: string
  name: string
  source: SourceConfig
  trackedTables: TrackedTables
  frequency: SnapshotFrequency
  retention: SnapshotRetention
  // Demo clock: when set, the database is "living" at this instant instead of real time. Fast-forwarding moves it
  // ahead; resetting clears it. While it is set the real-time scheduler leaves the database alone.
  simulatedNow: string | null
  createdAt: string
}

export type DatabaseSettings = {
  frequency?: SnapshotFrequency
  retention?: SnapshotRetention
  trackedTables?: TrackedTables
}

const schema = `
CREATE TABLE IF NOT EXISTS tracked_databases (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_location TEXT NOT NULL,
  tracked_tables TEXT,
  frequency TEXT NOT NULL DEFAULT 'monthly',
  retention TEXT NOT NULL DEFAULT 'forever',
  simulated_now TEXT,
  created_at TEXT NOT NULL
);
`

type DatabaseRow = {
  id: string
  name: string
  source_type: string
  source_location: string
  tracked_tables: string | null
  frequency: string
  retention: string
  simulated_now: string | null
  created_at: string
}

// The list of tracked databases and their settings. Snapshot data lives in a separate file per database.
export class Catalog {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(schema)
    migrate(this.db)
  }

  close(): void {
    this.db.close()
  }

  list(): TrackedDatabase[] {
    const rows = this.db.prepare('SELECT * FROM tracked_databases ORDER BY created_at').all() as DatabaseRow[]
    return rows.map(fromRow)
  }

  get(id: string): TrackedDatabase | undefined {
    const row = this.db.prepare('SELECT * FROM tracked_databases WHERE id = ?').get(id) as DatabaseRow | undefined
    return row && fromRow(row)
  }

  create(
    name: string,
    source: SourceConfig,
    trackedTables: TrackedTables,
    frequency: SnapshotFrequency = 'monthly',
    retention: SnapshotRetention = 'forever',
    now: Date = new Date(),
  ): TrackedDatabase {
    const database: TrackedDatabase = {
      id: randomUUID(),
      name,
      source,
      trackedTables,
      frequency,
      retention,
      simulatedNow: null,
      createdAt: now.toISOString(),
    }
    this.db
      .prepare(
        'INSERT INTO tracked_databases (id, name, source_type, source_location, tracked_tables, frequency, retention, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        database.id,
        name,
        source.type,
        source.folder,
        toJson(trackedTables),
        frequency,
        retention,
        database.createdAt,
      )
    return database
  }

  setTrackedTables(id: string, trackedTables: TrackedTables): TrackedDatabase | undefined {
    this.db.prepare('UPDATE tracked_databases SET tracked_tables = ? WHERE id = ?').run(toJson(trackedTables), id)
    return this.get(id)
  }

  // Updates any combination of frequency, retention and tracked tables. Returns undefined if the database is missing.
  updateSettings(id: string, settings: DatabaseSettings): TrackedDatabase | undefined {
    if (!this.get(id)) return undefined
    if (settings.frequency !== undefined) {
      this.db.prepare('UPDATE tracked_databases SET frequency = ? WHERE id = ?').run(settings.frequency, id)
    }
    if (settings.retention !== undefined) {
      this.db.prepare('UPDATE tracked_databases SET retention = ? WHERE id = ?').run(settings.retention, id)
    }
    if (settings.trackedTables !== undefined) {
      this.db.prepare('UPDATE tracked_databases SET tracked_tables = ? WHERE id = ?').run(toJson(settings.trackedTables), id)
    }
    return this.get(id)
  }

  // Sets the demo clock, or clears it with null. Returns undefined if the database is missing.
  setSimulatedNow(id: string, simulatedNow: Date | null): TrackedDatabase | undefined {
    this.db
      .prepare('UPDATE tracked_databases SET simulated_now = ? WHERE id = ?')
      .run(simulatedNow === null ? null : simulatedNow.toISOString(), id)
    return this.get(id)
  }
}

// Catalog files created before frequency/retention or the demo clock existed.
function migrate(db: DatabaseSync): void {
  const columns = new Set(
    (db.prepare("SELECT name FROM pragma_table_info('tracked_databases')").all() as { name: string }[]).map((c) => c.name),
  )
  if (!columns.has('frequency')) {
    db.exec("ALTER TABLE tracked_databases ADD COLUMN frequency TEXT NOT NULL DEFAULT 'monthly'")
  }
  if (!columns.has('retention')) {
    db.exec("ALTER TABLE tracked_databases ADD COLUMN retention TEXT NOT NULL DEFAULT 'forever'")
  }
  if (!columns.has('simulated_now')) {
    db.exec('ALTER TABLE tracked_databases ADD COLUMN simulated_now TEXT')
  }
}

function toJson(trackedTables: TrackedTables): string | null {
  return trackedTables === null ? null : JSON.stringify(trackedTables)
}

function fromRow(row: DatabaseRow): TrackedDatabase {
  return {
    id: row.id,
    name: row.name,
    source: { type: 'local-folder', folder: row.source_location },
    trackedTables: row.tracked_tables === null ? null : (JSON.parse(row.tracked_tables) as Record<string, string[]>),
    frequency: isSnapshotFrequency(row.frequency) ? row.frequency : 'monthly',
    retention: isSnapshotRetention(row.retention) ? row.retention : 'forever',
    simulatedNow: row.simulated_now,
    createdAt: row.created_at,
  }
}
