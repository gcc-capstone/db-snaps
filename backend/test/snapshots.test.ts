/*
Checks that a snapshot copies the tracked columns into history, keeps every snapshot so rows can be compared, and records a failure without keeping that attempt's rows.
*/

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { takeSnapshot } from '../src/snapshots/takeSnapshot.ts'
import { LocalFolderSource } from '../src/sources/localFolderSource.ts'
import { SnapshotStore } from '../src/store/snapshotStore.ts'
import { inventoryManifest, stockCsv, tempDir, writeInventory, writeSource } from './helpers.ts'

function setup() {
  const root = tempDir()
  const folder = writeInventory(root)
  const file = path.join(root, 'store.db')
  return { folder, file, source: new LocalFolderSource(folder), store: new SnapshotStore(file) }
}

function query(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(sql).all().map((row) => ({ ...row }))
  } finally {
    db.close()
  }
}

test('copies every table into history and exposes it through a view per table', async () => {
  const { file, source, store } = setup()
  const snapshot = await takeSnapshot(store, source, null, 'manual', new Date('2026-11-01T06:00:00Z'))
  store.close()

  assert.equal(snapshot.status, 'complete')
  assert.equal(snapshot.number, 1)
  assert.equal(snapshot.takenAt, '2026-11-01T06:00:00.000Z')
  assert.deepEqual(snapshot.tables, [
    { table: 'stock', rows: 3 },
    { table: 'warehouses', rows: 2 },
  ])
  assert.equal(snapshot.rows, 5)
  assert.ok((snapshot.sizeBytes ?? 0) > 0)
  assert.deepEqual(
    query(file, "SELECT snapshot_number, snapshot_taken_at, snapshot_year, quantity FROM stock WHERE sku = 'A-100' AND warehouse_id = 'W1'"),
    [{ snapshot_number: 1, snapshot_taken_at: '2026-11-01T06:00:00.000Z', snapshot_year: 2026, quantity: 40 }],
  )
})

test('keeps every snapshot so records can be compared over time', async () => {
  const { folder, file, source, store } = setup()
  await takeSnapshot(store, source, null, 'scheduled', new Date('2026-11-01T06:00:00Z'))
  writeFileSync(path.join(folder, 'stock.csv'), stockCsv.replace('W1,A-100,40', 'W1,A-100,25') + '\r\nW2,C-300,7,4,')
  const second = await takeSnapshot(store, source, null, 'scheduled', new Date('2026-11-08T06:00:00Z'))
  store.close()

  assert.equal(second.number, 2)
  assert.deepEqual(query(file, 'SELECT snapshot_number, COUNT(*) AS n FROM stock GROUP BY snapshot_number'), [
    { snapshot_number: 1, n: 3 },
    { snapshot_number: 2, n: 4 },
  ])
  const changed = query(
    file,
    `SELECT a.warehouse_id, a.sku, a.quantity AS before, b.quantity AS after
     FROM stock a JOIN stock b ON a.warehouse_id = b.warehouse_id AND a.sku = b.sku
     WHERE a.snapshot_number = 1 AND b.snapshot_number = 2 AND a.quantity <> b.quantity`,
  )
  assert.deepEqual(changed, [{ warehouse_id: 'W1', sku: 'A-100', before: 40, after: 25 }])
})

test('copies only tracked columns plus the primary key, and adds columns tracked later', async () => {
  const { file, source, store } = setup()
  await takeSnapshot(store, source, { stock: ['quantity'] }, 'manual')
  assert.deepEqual(Object.keys(query(file, 'SELECT * FROM stock LIMIT 1')[0]), [
    'snapshot_id',
    'snapshot_number',
    'snapshot_taken_at',
    'snapshot_year',
    'warehouse_id',
    'sku',
    'quantity',
  ])
  assert.deepEqual(query(file, "SELECT name FROM sqlite_schema WHERE name = 'warehouses'"), [])

  await takeSnapshot(store, source, { stock: ['quantity', 'unit_price'] }, 'manual')
  store.close()
  assert.deepEqual(query(file, "SELECT snapshot_number, unit_price FROM stock WHERE sku = 'B-200' ORDER BY snapshot_number"), [
    { snapshot_number: 1, unit_price: null },
    { snapshot_number: 2, unit_price: 10 },
  ])
})

test('records a failed snapshot without keeping any of its rows', async () => {
  const { folder, file, source, store } = setup()
  await takeSnapshot(store, source, null, 'manual')
  writeFileSync(path.join(folder, 'stock.csv'), `${stockCsv}\r\nW1,A-100,1,1,`)
  const failed = await takeSnapshot(store, source, null, 'manual')
  store.close()

  assert.equal(failed.status, 'failed')
  assert.match(failed.error ?? '', /"stock" has more than one row with primary key warehouse_id=W1, sku=A-100/)
  assert.deepEqual(failed.tables, [])
  assert.deepEqual(query(file, 'SELECT DISTINCT snapshot_number FROM warehouses'), [{ snapshot_number: 1 }])
})

test('fails a snapshot when tracked tables or columns are not in the source', async () => {
  const { source, store } = setup()
  const missingTable = await takeSnapshot(store, source, { orders: ['id'] }, 'manual')
  const missingColumn = await takeSnapshot(store, source, { stock: ['colour'] }, 'manual')
  store.close()
  assert.match(missingTable.error ?? '', /Tracked table "orders" is not in the source/)
  assert.match(missingColumn.error ?? '', /Tracked columns not in table "stock": colour/)
})

test('fails a snapshot when a table primary key changes', async () => {
  const root = tempDir()
  const store = new SnapshotStore(path.join(root, 'store.db'))
  await takeSnapshot(store, new LocalFolderSource(writeInventory(root, 'v1')), null, 'manual')

  const changed = { tables: [inventoryManifest.tables[0], { ...inventoryManifest.tables[1], primaryKey: ['sku'] }] }
  const v2 = writeSource(root, 'v2', { 'manifest.json': changed, 'warehouses.csv': 'warehouse_id,city,active\n', 'stock.csv': 'warehouse_id,sku,quantity,unit_price,counted_on\n' })
  const snapshot = await takeSnapshot(store, new LocalFolderSource(v2), null, 'manual')
  store.close()
  assert.match(snapshot.error ?? '', /primary key of "stock" changed/)
})

test('lists snapshots newest first and marks interrupted ones as failed', async () => {
  const { source, store } = setup()
  store.startSnapshot('manual', new Date())
  await takeSnapshot(store, source, null, 'scheduled')
  const list = store.listSnapshots()
  store.close()

  assert.deepEqual(
    list.map((s) => [s.number, s.status, s.error]),
    [
      [2, 'complete', null],
      [1, 'failed', 'Interrupted before finishing'],
    ],
  )
})
