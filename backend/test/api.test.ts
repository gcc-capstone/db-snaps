/*
Checks the snapshot HTTP API: creating a database takes a first snapshot, settings can be changed, a connection can be tested, and bad input is rejected.
*/

import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.ts'
import { tempDir, writeInventory } from './helpers.ts'

let baseUrl: string
let close: () => void

before(async () => {
  process.env.LOG_LEVEL = 'error'
  const root = tempDir()
  writeInventory(path.join(root, 'sources'))
  const app = createApp({ dataDir: path.join(root, 'data'), sourcesRoot: path.join(root, 'sources'), queryRowLimit: 2 })
  await new Promise<void>((resolve) => app.server.listen(0, resolve))
  baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  close = app.close
})

after(() => close())

async function call(method: string, route: string, body?: unknown) {
  const response = await fetch(baseUrl + route, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as any }
}

test('creates a database, takes the first snapshot, and queries it', async () => {
  const created = await call('POST', '/api/databases', {
    name: 'Inventory',
    source: { type: 'local-folder', folder: 'inventory' },
    frequency: 'weekly',
    retention: '1-year',
  })
  assert.equal(created.status, 201)
  const id = created.body.id
  assert.equal(created.body.trackedTables, null)
  assert.equal(created.body.frequency, 'weekly')
  assert.equal(created.body.retention, '1-year')

  assert.deepEqual((await call('GET', '/api/databases')).body.map((d: { id: string }) => d.id), [id])

  const tables = await call('GET', `/api/databases/${id}/tables`)
  assert.deepEqual(tables.body.map((t: { name: string }) => t.name), ['warehouses', 'stock'])
  assert.equal(tables.body[1].totalRows, 3)
  assert.deepEqual(tables.body[0].rows[0], { warehouse_id: 'W1', city: 'Pittsburgh', active: 1 })

  // Create takes snapshot #1 on a schedule trigger so queries work immediately.
  const initial = await call('GET', `/api/databases/${id}/snapshots`)
  assert.equal(initial.body.length, 1)
  assert.equal(initial.body[0].status, 'complete')
  assert.equal(initial.body[0].trigger, 'scheduled')

  const snapshot = await call('POST', `/api/databases/${id}/snapshots`)
  assert.equal(snapshot.status, 201)
  assert.equal(snapshot.body.status, 'complete')
  assert.equal(snapshot.body.trigger, 'manual')

  const list = await call('GET', `/api/databases/${id}/snapshots`)
  assert.deepEqual(list.body.map((s: { number: number }) => s.number), [2, 1])

  const result = await call('POST', `/api/databases/${id}/queries`, {
    sql: 'SELECT snapshot_number AS label, SUM(quantity) AS value FROM stock WHERE snapshot_number = 1 GROUP BY snapshot_number',
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { columns: ['label', 'value'], rows: [[1, 52]], truncated: false })

  const limited = await call('POST', `/api/databases/${id}/queries`, { sql: 'SELECT sku FROM stock', limit: 50 })
  assert.equal(limited.body.rows.length, 2)
  assert.equal(limited.body.truncated, true)

  const bad = await call('POST', `/api/databases/${id}/queries`, { sql: 'DROP TABLE stock' })
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /must start with SELECT or WITH/)
})

test('updates frequency and retention through settings', async () => {
  const created = await call('POST', '/api/databases', { name: 'Settings DB', source: { type: 'local-folder', folder: 'inventory' } })
  const id = created.body.id
  assert.equal(created.body.frequency, 'monthly')
  assert.equal(created.body.retention, 'forever')

  const updated = await call('PUT', `/api/databases/${id}/settings`, { frequency: 'daily', retention: '6-months' })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.frequency, 'daily')
  assert.equal(updated.body.retention, '6-months')

  const bad = await call('PUT', `/api/databases/${id}/settings`, { frequency: 'hourly' })
  assert.equal(bad.status, 400)

  const empty = await call('PUT', `/api/databases/${id}/settings`, {})
  assert.equal(empty.status, 400)
})

test('tests a demo Google Drive connection string and creates a database from it', async () => {
  const tested = await call('POST', '/api/connection-tests', { connectionString: 'gdrive://motus-demo/inventory' })
  assert.equal(tested.status, 200)
  assert.deepEqual(tested.body.source, { type: 'local-folder', folder: 'inventory' })
  assert.deepEqual(tested.body.tables.map((t: { name: string }) => t.name), ['warehouses', 'stock'])

  const unknownFolder = await call('POST', '/api/connection-tests', { connectionString: 'gdrive://motus-demo/payroll' })
  assert.equal(unknownFolder.status, 422)
  assert.match(unknownFolder.body.error, /No folder named "payroll"/)

  const badFormat = await call('POST', '/api/connection-tests', { connectionString: 'postgresql://host/db' })
  assert.equal(badFormat.status, 400)

  const created = await call('POST', '/api/databases', { name: 'From Drive', connectionString: 'gdrive://motus-demo/inventory' })
  assert.equal(created.status, 201)
  assert.deepEqual(created.body.source, { type: 'local-folder', folder: 'inventory' })
})

test('validates tracked tables against the source', async () => {
  const created = await call('POST', '/api/databases', {
    name: 'Stock only',
    source: { type: 'local-folder', folder: 'inventory' },
    trackedTables: { stock: ['quantity'] },
  })
  assert.equal(created.status, 201)
  const id = created.body.id

  const bad = await call('PUT', `/api/databases/${id}/tracked-tables`, { trackedTables: { stock: ['colour'] } })
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /colour/)

  const updated = await call('PUT', `/api/databases/${id}/tracked-tables`, { trackedTables: null })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.trackedTables, null)
})

test('rejects bad input with clear errors', async () => {
  const traversal = await call('POST', '/api/databases', { name: 'x', source: { type: 'local-folder', folder: '../etc' } })
  assert.equal(traversal.status, 400)

  const missingFolder = await call('POST', '/api/databases', { name: 'x', source: { type: 'local-folder', folder: 'nope' } })
  assert.equal(missingFolder.status, 422)
  assert.match(missingFolder.body.error, /manifest\.json could not be read/)

  assert.equal((await call('POST', '/api/databases', { source: { type: 'local-folder', folder: 'inventory' } })).status, 400)
  assert.equal((await call('GET', '/api/databases/unknown')).status, 404)
  assert.equal((await call('GET', '/api/nothing')).status, 404)

  const invalidJson = await fetch(`${baseUrl}/api/databases`, { method: 'POST', body: '{' })
  assert.equal(invalidJson.status, 400)
})
