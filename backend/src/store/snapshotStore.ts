import { DatabaseSync } from 'node:sqlite'
import { quoteIdentifier as q } from '../identifiers.ts'
import type { ColumnType, Row, TableSchema } from '../sources/types.ts'

// One SQLite file per tracked database. It holds:
//   motus_snapshots, motus_snapshot_tables  snapshot metadata
//   motus_history_<table>                   every tracked row of every snapshot, keyed by (snapshot_id, primary key)
//   <table>                                 a view over the history with snapshot columns added; this is what queries use

export type SnapshotTrigger = 'scheduled' | 'manual'
export type SnapshotStatus = 'running' | 'complete' | 'failed'

export type Snapshot = {
  id: number
  number: number
  takenAt: string
  trigger: SnapshotTrigger
  status: SnapshotStatus
  durationMs: number | null
  // Approximate size of the copied values, not of the SQLite pages they occupy.
  sizeBytes: number | null
  error: string | null
  tables: { table: string; rows: number }[]
  rows: number
}

export type TableData = { schema: TableSchema; rows: Row[] }

const sqliteTypes: Record<ColumnType, string> = {
  integer: 'INTEGER',
  real: 'REAL',
  numeric: 'NUMERIC',
  text: 'TEXT',
  boolean: 'INTEGER',
  date: 'TEXT',
  datetime: 'TEXT',
}

const metadataSchema = `
CREATE TABLE IF NOT EXISTS motus_snapshots (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  taken_at TEXT NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('scheduled', 'manual')),
  status TEXT NOT NULL CHECK (status IN ('running', 'complete', 'failed')),
  duration_ms INTEGER,
  size_bytes INTEGER,
  error TEXT,
  simulated INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS motus_snapshot_tables (
  snapshot_id INTEGER NOT NULL REFERENCES motus_snapshots(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  PRIMARY KEY (snapshot_id, table_name)
);
`

const historyPrefix = 'motus_history_'

const snapshotColumnsSql =
  'SELECT id, number, taken_at, trigger, status, duration_ms, size_bytes, error FROM motus_snapshots'

type SnapshotRow = {
  id: number
  number: number
  taken_at: string
  trigger: SnapshotTrigger
  status: SnapshotStatus
  duration_ms: number | null
  size_bytes: number | null
  error: string | null
}

type TableCountRow = { snapshot_id: number; table_name: string; row_count: number }

function toSnapshot(row: SnapshotRow, counts: TableCountRow[]): Snapshot {
  const tables = counts.map((c) => ({ table: c.table_name, rows: c.row_count }))
  return {
    id: row.id,
    number: row.number,
    takenAt: row.taken_at,
    trigger: row.trigger,
    status: row.status,
    durationMs: row.duration_ms,
    sizeBytes: row.size_bytes,
    error: row.error,
    tables,
    rows: tables.reduce((sum, t) => sum + t.rows, 0),
  }
}

export class SnapshotStore {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA foreign_keys = ON;')
    this.db.exec(metadataSchema)
    // Store files created before size_bytes existed.
    const columns = this.db.prepare("SELECT name FROM pragma_table_info('motus_snapshots')").all() as { name: string }[]
    if (!columns.some((c) => c.name === 'size_bytes')) this.db.exec('ALTER TABLE motus_snapshots ADD COLUMN size_bytes INTEGER')
    // Store files created before the demo clock existed.
    if (!columns.some((c) => c.name === 'simulated')) {
      this.db.exec('ALTER TABLE motus_snapshots ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0')
    }
  }

  close(): void {
    this.db.close()
  }

  // Runs `work` without waiting for the disk to confirm each commit. Only for bulk-generated demo history, where
  // losing the last few snapshots to a crash costs nothing; this connection goes back to full safety afterwards.
  async withRelaxedDurability<T>(work: () => Promise<T>): Promise<T> {
    this.db.exec('PRAGMA synchronous = OFF;')
    try {
      return await work()
    } finally {
      this.db.exec('PRAGMA synchronous = FULL;')
    }
  }

  // The number the next snapshot will get (1 for an empty store).
  nextNumber(): number {
    const { next } = this.db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM motus_snapshots').get() as { next: number }
    return next
  }

  // Callers must not run two snapshots of the same store at once; any snapshot still "running" was interrupted.
  // `simulated` marks snapshots taken on the demo clock, so they can be removed again.
  startSnapshot(trigger: SnapshotTrigger, takenAt: Date, simulated = false): number {
    this.db
      .prepare("UPDATE motus_snapshots SET status = 'failed', error = 'Interrupted before finishing' WHERE status = 'running'")
      .run()
    const result = this.db
      .prepare("INSERT INTO motus_snapshots (number, taken_at, trigger, status, simulated) VALUES (?, ?, ?, 'running', ?)")
      .run(this.nextNumber(), takenAt.toISOString(), trigger, simulated ? 1 : 0)
    return Number(result.lastInsertRowid)
  }

  // Writes every table and marks the snapshot complete in one transaction, so a failure leaves no partial data.
  completeSnapshot(id: number, tables: TableData[], elapsedMs: () => number): void {
    this.db.exec('BEGIN')
    try {
      let sizeBytes = 0
      for (const { schema, rows } of tables) {
        const columns = this.ensureHistoryTable(schema)
        sizeBytes += this.insertRows(id, schema, rows)
        this.db.prepare('INSERT INTO motus_snapshot_tables (snapshot_id, table_name, row_count) VALUES (?, ?, ?)').run(id, schema.name, rows.length)
        this.refreshView(schema.name, columns)
      }
      this.db
        .prepare("UPDATE motus_snapshots SET status = 'complete', duration_ms = ?, size_bytes = ? WHERE id = ?")
        .run(Math.round(elapsedMs()), sizeBytes, id)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  failSnapshot(id: number, durationMs: number, message: string): void {
    this.db
      .prepare("UPDATE motus_snapshots SET status = 'failed', duration_ms = ?, error = ? WHERE id = ?")
      .run(Math.round(durationMs), message, id)
  }

  // Newest first.
  listSnapshots(): Snapshot[] {
    const counts = this.db
      .prepare('SELECT snapshot_id, table_name, row_count FROM motus_snapshot_tables ORDER BY table_name')
      .all() as TableCountRow[]
    const tablesBySnapshot = new Map<number, TableCountRow[]>()
    for (const count of counts) {
      const list = tablesBySnapshot.get(count.snapshot_id)
      if (list) list.push(count)
      else tablesBySnapshot.set(count.snapshot_id, [count])
    }
    const rows = this.db.prepare(`${snapshotColumnsSql} ORDER BY number DESC`).all() as SnapshotRow[]
    return rows.map((row) => toSnapshot(row, tablesBySnapshot.get(row.id) ?? []))
  }

  getSnapshot(id: number): Snapshot | undefined {
    const row = this.db.prepare(`${snapshotColumnsSql} WHERE id = ?`).get(id) as SnapshotRow | undefined
    if (!row) return undefined
    const counts = this.db
      .prepare('SELECT snapshot_id, table_name, row_count FROM motus_snapshot_tables WHERE snapshot_id = ? ORDER BY table_name')
      .all(id) as TableCountRow[]
    return toSnapshot(row, counts)
  }

  getSnapshotByNumber(number: number): Snapshot | undefined {
    const row = this.db.prepare('SELECT id FROM motus_snapshots WHERE number = ?').get(number) as { id: number } | undefined
    return row && this.getSnapshot(row.id)
  }

  // One page of a table exactly as it was in the snapshot (source order), or undefined when the snapshot has no such table.
  // The table must be one recorded for this snapshot, so a caller cannot reach other tables by name.
  readSnapshotTable(
    snapshotId: number,
    table: string,
    limit: number,
    offset: number,
  ): { columns: string[]; rows: (string | number | null)[][]; total: number } | undefined {
    const counted = this.db
      .prepare('SELECT row_count FROM motus_snapshot_tables WHERE snapshot_id = ? AND table_name = ?')
      .get(snapshotId, table) as { row_count: number } | undefined
    if (!counted) return undefined
    const history = historyPrefix + table
    const columns = (this.db.prepare('SELECT name FROM pragma_table_info(?)').all(history) as { name: string }[])
      .map((c) => c.name)
      .filter((name) => name !== 'snapshot_id')
    const rows = this.db
      .prepare(`SELECT ${columns.map(q).join(', ')} FROM ${q(history)} WHERE snapshot_id = ? ORDER BY rowid LIMIT ? OFFSET ?`)
      .all(snapshotId, limit, offset) as Record<string, string | number | null>[]
    return { columns, rows: rows.map((row) => columns.map((c) => row[c] ?? null)), total: counted.row_count }
  }

  // Deletes one snapshot by number; its history rows cascade. A snapshot still running cannot be deleted.
  deleteSnapshot(number: number): 'deleted' | 'running' | 'missing' {
    const row = this.db.prepare('SELECT status FROM motus_snapshots WHERE number = ?').get(number) as { status: SnapshotStatus } | undefined
    if (!row) return 'missing'
    if (row.status === 'running') return 'running'
    this.db.prepare('DELETE FROM motus_snapshots WHERE number = ?').run(number)
    return 'deleted'
  }

  // Newest successful snapshot's taken_at, or null when none have completed.
  latestSuccessfulTakenAt(): string | null {
    const row = this.db
      .prepare("SELECT taken_at FROM motus_snapshots WHERE status = 'complete' ORDER BY number DESC LIMIT 1")
      .get() as { taken_at: string } | undefined
    return row?.taken_at ?? null
  }

  // Deletes finished snapshots taken before cutoff. History rows cascade. Running snapshots are left alone.
  // Returns how many snapshot rows were removed.
  deleteExpired(cutoff: Date): number {
    const result = this.db
      .prepare("DELETE FROM motus_snapshots WHERE taken_at < ? AND status IN ('complete', 'failed')")
      .run(cutoff.toISOString())
    return Number(result.changes)
  }

  // Deletes every snapshot taken on the demo clock. History rows cascade. Returns how many were removed.
  deleteSimulated(): number {
    const result = this.db.prepare("DELETE FROM motus_snapshots WHERE simulated = 1 AND status IN ('complete', 'failed')").run()
    return Number(result.changes)
  }

  // Creates the history table, or adds columns that are newly tracked. Returns its data columns in order.
  private ensureHistoryTable(schema: TableSchema): string[] {
    const table = historyPrefix + schema.name
    const existing = this.db.prepare('SELECT name, pk FROM pragma_table_info(?)').all(table) as { name: string; pk: number }[]

    if (existing.length === 0) {
      const columns = schema.columns.map((c) => `${q(c.name)} ${sqliteTypes[c.type]}`)
      const key = ['snapshot_id', ...schema.primaryKey].map(q).join(', ')
      this.db.exec(`CREATE TABLE ${q(table)} (
        snapshot_id INTEGER NOT NULL REFERENCES motus_snapshots(id) ON DELETE CASCADE,
        ${columns.join(',\n        ')},
        PRIMARY KEY (${key})
      )`)
      // Matches one record across snapshots, for retention and change comparisons.
      this.db.exec(`CREATE INDEX ${q(`${table}_by_key`)} ON ${q(table)} (${[...schema.primaryKey, 'snapshot_id'].map(q).join(', ')})`)
      return schema.columns.map((c) => c.name)
    }

    const storedKey = existing
      .filter((c) => c.pk > 0 && c.name !== 'snapshot_id')
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name.toLowerCase())
    if (storedKey.join(',') !== schema.primaryKey.map((k) => k.toLowerCase()).join(',')) {
      throw new Error(
        `The primary key of "${schema.name}" changed from (${storedKey.join(', ')}) to (${schema.primaryKey.join(', ')}); ` +
          'earlier snapshots could no longer be matched to new ones',
      )
    }

    const known = new Set(existing.map((c) => c.name.toLowerCase()))
    for (const column of schema.columns) {
      if (!known.has(column.name.toLowerCase())) {
        this.db.exec(`ALTER TABLE ${q(table)} ADD COLUMN ${q(column.name)} ${sqliteTypes[column.type]}`)
        existing.push({ name: column.name, pk: 0 })
      }
    }
    return existing.filter((c) => c.name !== 'snapshot_id').map((c) => c.name)
  }

  // Returns the approximate size of the inserted values in bytes.
  private insertRows(snapshotId: number, schema: TableSchema, rows: Row[]): number {
    const names = schema.columns.map((c) => c.name)
    const insert = this.db.prepare(
      `INSERT INTO ${q(historyPrefix + schema.name)} (snapshot_id, ${names.map(q).join(', ')}) VALUES (?${', ?'.repeat(names.length)})`,
    )
    let sizeBytes = 0
    for (const row of rows) {
      const values = names.map((name) => row[name] ?? null)
      sizeBytes += values.reduce<number>((sum, value) => sum + (typeof value === 'string' ? Buffer.byteLength(value) : value === null ? 1 : 8), 0)
      try {
        insert.run(snapshotId, ...values)
      } catch (error) {
        if ((error as Error).message.includes('UNIQUE constraint failed')) {
          const key = schema.primaryKey.map((k) => `${k}=${String(row[k])}`).join(', ')
          throw new Error(`Table "${schema.name}" has more than one row with primary key ${key}`)
        }
        throw error
      }
    }
    return sizeBytes
  }

  private refreshView(tableName: string, columns: string[]): void {
    this.db.exec(`DROP VIEW IF EXISTS ${q(tableName)}`)
    this.db.exec(`CREATE VIEW ${q(tableName)} AS
      SELECT s.id AS snapshot_id, s.number AS snapshot_number, s.taken_at AS snapshot_taken_at,
             CAST(strftime('%Y', s.taken_at) AS INTEGER) AS snapshot_year,
             ${columns.map((c) => `h.${q(c)}`).join(', ')}
      FROM ${q(historyPrefix + tableName)} AS h
      JOIN motus_snapshots AS s ON s.id = h.snapshot_id
      WHERE s.status = 'complete'`)
  }
}
