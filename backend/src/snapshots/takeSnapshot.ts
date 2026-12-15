/*
Copies the current source rows into one new snapshot. It keeps the tracked columns plus each primary key, and if the copy fails it records the error on the snapshot instead of discarding the attempt.
*/

import { performance } from 'node:perf_hooks'
import type { TrackedTables } from '../store/catalog.ts'
import type { Snapshot, SnapshotStore, SnapshotTrigger, TableData } from '../store/snapshotStore.ts'
import type { DataSource, TableSchema } from '../sources/types.ts'

// The tables and columns to copy: the tracked ones plus each table's primary key, in source column order.
export function resolveTracked(tables: TableSchema[], tracked: TrackedTables): TableSchema[] {
  if (tracked === null) return tables

  return Object.entries(tracked).map(([name, columns]) => {
    const table = tables.find((t) => t.name === name)
    if (!table) throw new Error(`Tracked table "${name}" is not in the source`)
    const missing = columns.filter((c) => !table.columns.some((column) => column.name === c))
    if (missing.length > 0) throw new Error(`Tracked columns not in table "${name}": ${missing.join(', ')}`)
    const wanted = new Set([...table.primaryKey, ...columns])
    return { ...table, columns: table.columns.filter((c) => wanted.has(c.name)) }
  })
}

// Reads every tracked table from the source first, then writes them in one transaction.
// A failure at any step is recorded on the snapshot rather than thrown.
// `simulated` marks a snapshot taken on the demo clock so it can be removed by a reset.
export async function takeSnapshot(
  store: SnapshotStore,
  source: DataSource,
  tracked: TrackedTables,
  trigger: SnapshotTrigger,
  now: Date = new Date(),
  simulated = false,
): Promise<Snapshot> {
  const started = performance.now()
  const elapsed = () => performance.now() - started
  const id = store.startSnapshot(trigger, now, simulated)

  try {
    const tables = resolveTracked(await source.listTables(), tracked)
    const data: TableData[] = []
    for (const schema of tables) {
      data.push({ schema, rows: await source.readTable(schema.name) })
    }
    store.completeSnapshot(id, data, elapsed)
  } catch (error) {
    store.failSnapshot(id, elapsed(), (error as Error).message)
  }
  return store.getSnapshot(id)!
}
