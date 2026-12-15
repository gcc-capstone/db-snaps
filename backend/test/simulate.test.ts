/*
Checks fast-forward: scheduled snapshots are taken as the demo clock moves, one jump stops at 1,000 snapshots, and a reset removes the simulated ones.
*/

import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.ts'
import { addDuration, retentionCutoff } from '../src/schedule/timing.ts'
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
  const app = createApp({ dataDir: path.join(root, 'data'), sourcesRoot: path.join(root, 'sources'), queryRowLimit: 5000 })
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

async function createDatabase(frequency: string, retention = 'forever') {
  const created = await call('POST', '/api/databases', {
    name: `Sim ${frequency} ${retention}`,
    source: { type: 'local-folder', folder: 'inventory' },
    frequency,
    retention,
  })
  assert.equal(created.status, 201)
  return created.body.id as string
}

const snapshotsOf = async (id: string) => (await call('GET', `/api/databases/${id}/snapshots`)).body as any[]
const databaseOf = async (id: string) => (await call('GET', `/api/databases/${id}`)).body

test('fast-forwarding takes the scheduled snapshots in between, with data that drifts', async () => {
  const id = await createDatabase('daily')
  const [first] = await snapshotsOf(id)
  assert.equal((await databaseOf(id)).simulatedNow, null)

  const result = await call('POST', `/api/databases/${id}/simulate`, { amount: 5, unit: 'days' })
  assert.equal(result.status, 200)
  assert.equal(result.body.created, 5)
  assert.equal(result.body.limited, false)
  assert.equal(result.body.failure, null)

  const snapshots = await snapshotsOf(id)
  assert.equal(snapshots.length, 6)
  assert.deepEqual(snapshots.map((s) => s.number), [6, 5, 4, 3, 2, 1])
  assert.ok(snapshots.slice(0, 5).every((s) => s.trigger === 'scheduled' && s.status === 'complete'))
  // Each is one day after the previous, starting one day after the first snapshot.
  assert.equal(snapshots[4].takenAt, addDuration(new Date(first.takenAt), 1, 'days').toISOString())
  assert.equal(snapshots[0].takenAt, addDuration(new Date(first.takenAt), 5, 'days').toISOString())
  assert.equal((await databaseOf(id)).simulatedNow, result.body.simulatedNow)

  const sums = await call('POST', `/api/databases/${id}/queries`, {
    sql: 'SELECT snapshot_number AS label, SUM(quantity) AS value, COUNT(*) AS n FROM stock GROUP BY snapshot_number ORDER BY snapshot_number',
  })
  assert.equal(sums.body.rows.length, 6)
  assert.ok(new Set(sums.body.rows.map((row: number[]) => row[1])).size > 1, 'quantities should change between snapshots')
  const counts = sums.body.rows.map((row: number[]) => row[2])
  assert.ok(counts[counts.length - 1] >= counts[0], 'rows are only ever added')
})

test('the clock moves even when no snapshot falls inside the jump, and later jumps pick up from there', async () => {
  const id = await createDatabase('weekly')
  const [first] = await snapshotsOf(id)

  const small = await call('POST', `/api/databases/${id}/simulate`, { amount: 3, unit: 'days' })
  assert.equal(small.body.created, 0)
  const clockAfterSmall = new Date(small.body.simulatedNow).getTime()
  assert.ok(clockAfterSmall > new Date(first.takenAt).getTime() + 2.9 * 86_400_000)

  // 3 days + 4 days reaches the first weekly snapshot.
  const next = await call('POST', `/api/databases/${id}/simulate`, { amount: 4, unit: 'days' })
  assert.equal(next.body.created, 1)
  assert.equal(new Date(next.body.simulatedNow).getTime(), clockAfterSmall + 4 * 86_400_000)
  assert.equal((await snapshotsOf(id)).length, 2)
})

test('a single fast-forward is capped at 1,000 snapshots and can be continued', async () => {
  const id = await createDatabase('daily')
  const [first] = await snapshotsOf(id)

  const result = await call('POST', `/api/databases/${id}/simulate`, { amount: 1100, unit: 'days' })
  assert.equal(result.body.created, 1000)
  assert.equal(result.body.limited, true)
  // The clock stops at the last snapshot instead of pretending the whole jump happened.
  assert.equal(result.body.simulatedNow, addDuration(new Date(first.takenAt), 1000, 'days').toISOString())
  assert.equal((await snapshotsOf(id)).length, 1001)

  const rest = await call('POST', `/api/databases/${id}/simulate`, { amount: 100, unit: 'days' })
  assert.equal(rest.body.created, 100)
  assert.equal(rest.body.limited, false)
})

test('retention is applied against the demo clock', async () => {
  const id = await createDatabase('daily', '3-months')
  const result = await call('POST', `/api/databases/${id}/simulate`, { amount: 200, unit: 'days' })
  assert.equal(result.body.created, 200)

  const cutoff = retentionCutoff('3-months', new Date(result.body.simulatedNow))!
  const snapshots = await snapshotsOf(id)
  assert.ok(snapshots.length < 201, 'old snapshots should have been deleted')
  assert.ok(snapshots.length >= 89 && snapshots.length <= 93, `about three months of daily snapshots, got ${snapshots.length}`)
  assert.ok(snapshots.every((s) => new Date(s.takenAt).getTime() >= cutoff.getTime()))
})

test('manual snapshots on the demo clock are taken at the simulated time, and a reset removes everything simulated', async () => {
  const id = await createDatabase('daily')
  const [first] = await snapshotsOf(id)
  const forwarded = await call('POST', `/api/databases/${id}/simulate`, { amount: 3, unit: 'days' })

  const manual = await call('POST', `/api/databases/${id}/snapshots`)
  assert.equal(manual.status, 201)
  assert.equal(manual.body.trigger, 'manual')
  assert.equal(manual.body.takenAt, forwarded.body.simulatedNow)
  assert.equal((await snapshotsOf(id)).length, 5)

  const reset = await call('DELETE', `/api/databases/${id}/simulate`)
  assert.equal(reset.status, 200)
  assert.deepEqual(reset.body, { removed: 4, baselineTaken: false })

  const snapshots = await snapshotsOf(id)
  assert.deepEqual(snapshots.map((s) => s.takenAt), [first.takenAt])
  assert.equal((await databaseOf(id)).simulatedNow, null)

  const rows = await call('POST', `/api/databases/${id}/queries`, { sql: 'SELECT COUNT(*) AS n FROM stock' })
  assert.deepEqual(rows.body.rows, [[3]])
})

test('a reset takes a fresh snapshot when retention had removed every real one', async () => {
  const id = await createDatabase('daily', '3-months')
  await call('POST', `/api/databases/${id}/simulate`, { amount: 400, unit: 'days' })
  const before = await snapshotsOf(id)
  assert.ok(!before.some((s) => s.number === 1), 'the first snapshot should have aged out')

  const reset = await call('DELETE', `/api/databases/${id}/simulate`)
  assert.equal(reset.body.baselineTaken, true)
  assert.equal(reset.body.removed, before.length)

  const after = await snapshotsOf(id)
  assert.equal(after.length, 1)
  assert.equal(after[0].status, 'complete')
  assert.equal((await databaseOf(id)).simulatedNow, null)
  assert.equal((await call('POST', `/api/databases/${id}/queries`, { sql: 'SELECT COUNT(*) AS n FROM stock' })).status, 200)
})

test('rejects bad fast-forward input and unknown databases', async () => {
  const id = await createDatabase('monthly')
  const url = `/api/databases/${id}/simulate`
  assert.equal((await call('POST', url, { amount: 0, unit: 'days' })).status, 400)
  assert.equal((await call('POST', url, { amount: 1.5, unit: 'days' })).status, 400)
  assert.equal((await call('POST', url, { amount: '3', unit: 'days' })).status, 400)
  assert.equal((await call('POST', url, { amount: 3, unit: 'fortnights' })).status, 400)
  assert.equal((await call('POST', url, { amount: 101, unit: 'years' })).status, 400)
  assert.equal((await call('POST', url, {})).status, 400)
  assert.equal((await call('POST', '/api/databases/unknown/simulate', { amount: 1, unit: 'days' })).status, 404)
  assert.equal((await call('DELETE', '/api/databases/unknown/simulate')).status, 404)
  // Nothing was changed by the rejected requests.
  assert.equal((await snapshotsOf(id)).length, 1)
  assert.equal((await databaseOf(id)).simulatedNow, null)
})
