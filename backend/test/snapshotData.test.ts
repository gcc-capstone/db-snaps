/*
Checks reading one page of rows from a single snapshot, and deleting a snapshot so its rows disappear from later queries.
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
  const app = createApp({ dataDir: path.join(root, 'data'), sourcesRoot: path.join(root, 'sources'), queryRowLimit: 100 })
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

async function createInventory(): Promise<string> {
  const created = await call('POST', '/api/databases', { name: 'Inventory', source: { type: 'local-folder', folder: 'inventory' } })
  assert.equal(created.status, 201)
  return created.body.id
}

test('reads the rows of a table as they were in a snapshot, one page at a time', async () => {
  const id = await createInventory()

  const all = await call('GET', `/api/databases/${id}/snapshots/1/tables/stock`)
  assert.equal(all.status, 200)
  assert.deepEqual(all.body.columns, ['warehouse_id', 'sku', 'quantity', 'unit_price', 'counted_on'])
  assert.equal(all.body.total, 3)
  assert.deepEqual(all.body.rows[0], ['W1', 'A-100', 40, 2.5, '2026-11-01'])
  assert.equal(all.body.rows[2][4], null)

  const page = await call('GET', `/api/databases/${id}/snapshots/1/tables/stock?limit=2&offset=2`)
  assert.equal(page.body.rows.length, 1)
  assert.equal(page.body.total, 3)
  assert.equal(page.body.limit, 2)
  assert.equal(page.body.offset, 2)
})

test('rejects unknown snapshots and tables and bad paging', async () => {
  const id = await createInventory()
  assert.equal((await call('GET', `/api/databases/${id}/snapshots/99/tables/stock`)).status, 404)
  assert.equal((await call('GET', `/api/databases/${id}/snapshots/1/tables/nope`)).status, 404)
  assert.equal((await call('GET', `/api/databases/${id}/snapshots/1/tables/motus_snapshots`)).status, 404)
  assert.equal((await call('GET', `/api/databases/missing/snapshots/1/tables/stock`)).status, 404)
  for (const query of ['limit=0', 'limit=501', 'limit=abc', 'offset=-1', 'offset=1.5']) {
    assert.equal((await call('GET', `/api/databases/${id}/snapshots/1/tables/stock?${query}`)).status, 400, query)
  }
})

test('deleting a snapshot removes it and its rows from every query', async () => {
  const id = await createInventory()
  assert.equal((await call('POST', `/api/databases/${id}/snapshots`)).status, 201)

  const deleted = await call('DELETE', `/api/databases/${id}/snapshots/1`)
  assert.equal(deleted.status, 200)
  assert.deepEqual(deleted.body, { number: 1, deleted: true })

  const remaining = await call('GET', `/api/databases/${id}/snapshots`)
  assert.deepEqual(remaining.body.map((s: { number: number }) => s.number), [2])
  assert.equal((await call('GET', `/api/databases/${id}/snapshots/1/tables/stock`)).status, 404)

  const query = await call('POST', `/api/databases/${id}/queries`, {
    sql: 'SELECT snapshot_number, COUNT(*) FROM stock GROUP BY snapshot_number',
  })
  assert.deepEqual(query.body.rows, [[2, 3]])

  // The other snapshot is untouched.
  assert.equal((await call('GET', `/api/databases/${id}/snapshots/2/tables/stock`)).body.total, 3)
})

test('deleting an unknown snapshot or database is a 404', async () => {
  const id = await createInventory()
  assert.equal((await call('DELETE', `/api/databases/${id}/snapshots/42`)).status, 404)
  assert.equal((await call('DELETE', `/api/databases/missing/snapshots/1`)).status, 404)
  assert.equal((await call('DELETE', `/api/databases/${id}/snapshots/abc`)).status, 404)
})
