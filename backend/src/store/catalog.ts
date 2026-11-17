import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { SourceConfig } from '../sources/types.ts'

// Table name -> tracked column names. null tracks every column of every table, including ones added later.
export type TrackedTables = Record<string, string[]> | null

export type TrackedDatabase = {
  id: string
  name: string
  source: SourceConfig
  trackedTables: TrackedTables
  createdAt: string
}

const schema = `
CREATE TABLE IF NOT EXISTS tracked_databases (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_location TEXT NOT NULL,
  tracked_tables TEXT,
  created_at TEXT NOT NULL
);
`

type DatabaseRow = {
  id: string
  name: string
  source_type: string
  source_location: string
  tracked_tables: string | null
  created_at: string
}

// The list of tracked databases and their settings. Snapshot data lives in a separate file per database.
export class Catalog {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(schema)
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

  create(name: string, source: SourceConfig, trackedTables: TrackedTables, now: Date = new Date()): TrackedDatabase {
    const database: TrackedDatabase = { id: randomUUID(), name, source, trackedTables, createdAt: now.toISOString() }
    this.db
      .prepare('INSERT INTO tracked_databases (id, name, source_type, source_location, tracked_tables, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(database.id, name, source.type, source.folder, toJson(trackedTables), database.createdAt)
    return database
  }

  setTrackedTables(id: string, trackedTables: TrackedTables): TrackedDatabase | undefined {
    this.db.prepare('UPDATE tracked_databases SET tracked_tables = ? WHERE id = ?').run(toJson(trackedTables), id)
    return this.get(id)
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
    createdAt: row.created_at,
  }
}
