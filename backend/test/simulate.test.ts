import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.ts'
import { evolveTable } from '../src/sources/evolvingSource.ts'
import { tempDir, writeInventory } from './helpers.ts'

test('evolveTable changes values and can add rows across generations', () => {
  const base = [
    { student_id: 1, major: 'Computer Science', status: 'Active', gpa: 3.5, credits_earned: 30 },
    { student_id: 2, major: 'Biology', status: 'Active', gpa: 3.0, credits_earned: 20 },
  ]
  const gen1 = evolveTable('students', base, 1)
  const gen4 = evolveTable('students', base, 4)
  assert.notDeepEqual(gen1[0], base[0])
  assert.ok(gen4.length >= gen1.length)
  assert.ok(gen4.some((row) => row.student_id === 200004 || row.last_name === 'Student4'))
})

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

test('simulate advances scheduled snapshots with evolving data', async () => {
  const created = await call('POST', '/api/databases', {
    name: 'Sim DB',
    source: { type: 'local-folder', folder: 'inventory' },
    frequency: 'monthly',
  })
  assert.equal(created.status, 201)
  const id = created.body.id

  const before = await call('GET', `/api/databases/${id}/snapshots`)
  assert.equal(before.body.length, 1)

  const simulated = await call('POST', `/api/databases/${id}/simulate`, { periods: 3 })
  assert.equal(simulated.status, 200)
  assert.equal(simulated.body.periods, 3)
  assert.equal(simulated.body.snapshots.length, 3)
  assert.ok(simulated.body.simulatedUntil)

  const after = await call('GET', `/api/databases/${id}/snapshots`)
  assert.equal(after.body.length, 4)
  assert.equal(after.body[0].trigger, 'scheduled')
  assert.equal(after.body[0].status, 'complete')

  // Later snapshots include extra stock SKUs introduced by the evolving source.
  const counts = await call('POST', `/api/databases/${id}/queries`, {
    sql: 'SELECT snapshot_number AS label, COUNT(*) AS value FROM stock GROUP BY snapshot_number ORDER BY snapshot_number',
  })
  assert.equal(counts.status, 200)
  assert.ok(counts.body.rows.length >= 2)
  const first = counts.body.rows[0][1] as number
  const last = counts.body.rows[counts.body.rows.length - 1][1] as number
  assert.ok(last >= first)

  const bad = await call('POST', `/api/databases/${id}/simulate`, { periods: 0 })
  assert.equal(bad.status, 400)
})
