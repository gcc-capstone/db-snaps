/*
Checks that a sample-data folder is read into typed tables, including its primary key, and that a missing column or an invalid manifest is rejected.
*/

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LocalFolderSource } from '../src/sources/localFolderSource.ts'
import { inventoryManifest, stockCsv, tempDir, warehousesCsv, writeInventory, writeSource } from './helpers.ts'

test('lists tables from the manifest', async () => {
  const source = new LocalFolderSource(writeInventory(tempDir()))
  const tables = await source.listTables()
  assert.deepEqual(
    tables.map((t) => [t.name, t.primaryKey]),
    [
      ['warehouses', ['warehouse_id']],
      ['stock', ['warehouse_id', 'sku']],
    ],
  )
})

test('converts values to their column types and empty fields to null', async () => {
  const source = new LocalFolderSource(writeInventory(tempDir()))
  assert.deepEqual(await source.readTable('warehouses'), [
    { warehouse_id: 'W1', city: 'Pittsburgh', active: 1 },
    { warehouse_id: 'W2', city: 'Erie, PA', active: 0 },
  ])
  const stock = await source.readTable('stock')
  assert.deepEqual(stock[0], { warehouse_id: 'W1', sku: 'A-100', quantity: 40, unit_price: 2.5, counted_on: '2026-11-01' })
  assert.equal(stock[2].counted_on, null)
})

test('accepts a single string primary key and ignores extra CSV columns', async () => {
  const dir = writeSource(tempDir(), 'events', {
    'manifest.json': { tables: [{ name: 'events', file: 'events.csv', primaryKey: 'id', columns: [{ name: 'id', type: 'integer' }] }] },
    'events.csv': 'id,ignored\n1,x\n2,y\n',
  })
  assert.deepEqual(await new LocalFolderSource(dir).readTable('events'), [{ id: 1 }, { id: 2 }])
})

test('reports the file, line and column of a bad value', async () => {
  const source = new LocalFolderSource(writeInventory(tempDir(), 'inventory', `${stockCsv}\r\nW2,C-300,lots,1,`))
  await assert.rejects(source.readTable('stock'), /stock\.csv line 5: column "quantity" expects integer, got "lots"/)
})

test('rejects missing columns, empty primary keys and ragged rows', async () => {
  const root = tempDir()
  const missing = new LocalFolderSource(writeInventory(root, 'a', 'warehouse_id,sku,quantity\nW1,A,1\n'))
  await assert.rejects(missing.readTable('stock'), /missing column "unit_price"/)

  const emptyKey = new LocalFolderSource(writeInventory(root, 'b', 'warehouse_id,sku,quantity,unit_price,counted_on\nW1,,1,1,\n'))
  await assert.rejects(emptyKey.readTable('stock'), /primary key column "sku" is empty/)

  const ragged = new LocalFolderSource(writeInventory(root, 'c', 'warehouse_id,sku,quantity,unit_price,counted_on\nW1,A,1\n'))
  await assert.rejects(ragged.readTable('stock'), /expected 5 fields, found 3/)
})

test('rejects unsafe or invalid manifests', async () => {
  const cases: [object, RegExp][] = [
    [{ tables: [{ ...inventoryManifest.tables[0], file: '../secret.csv' }] }, /needs a "file"/],
    [{ tables: [{ ...inventoryManifest.tables[0], name: 'drop table' }] }, /letters, digits and underscores/],
    [{ tables: [{ ...inventoryManifest.tables[0], name: 'motus_history_x' }] }, /cannot start with motus_/],
    [{ tables: [{ ...inventoryManifest.tables[0], primaryKey: ['nope'] }] }, /primary key "nope" is not one of its columns/],
    [{ tables: [{ ...inventoryManifest.tables[0], columns: [{ name: 'snapshot_id', type: 'integer' }] }] }, /reserved/],
    [{ tables: [{ ...inventoryManifest.tables[0], columns: [{ name: 'x', type: 'varchar' }] }] }, /type must be one of/],
    [{ tables: [inventoryManifest.tables[0], inventoryManifest.tables[0]] }, /listed twice/],
  ]
  for (const [manifest, error] of cases) {
    const dir = writeSource(tempDir(), 'bad', { 'manifest.json': manifest, 'warehouses.csv': warehousesCsv })
    await assert.rejects(new LocalFolderSource(dir).listTables(), error)
  }
})
