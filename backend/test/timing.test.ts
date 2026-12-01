import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSnapshotDue, nextDueAt, retentionCutoff } from '../src/schedule/timing.ts'

test('nextDueAt advances by the selected frequency in UTC', () => {
  const start = new Date('2026-01-31T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'daily').toISOString(), '2026-02-01T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'weekly').toISOString(), '2026-02-07T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'monthly').toISOString(), '2026-03-03T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'yearly').toISOString(), '2027-01-31T12:00:00.000Z')
})

test('isSnapshotDue is true with no successful snapshot, then false until the interval elapses', () => {
  assert.equal(isSnapshotDue(null, 'daily', new Date('2026-03-01T00:00:00.000Z')), true)

  const last = '2026-03-01T06:00:00.000Z'
  assert.equal(isSnapshotDue(last, 'daily', new Date('2026-03-01T12:00:00.000Z')), false)
  assert.equal(isSnapshotDue(last, 'daily', new Date('2026-03-02T06:00:00.000Z')), true)
  assert.equal(isSnapshotDue(last, 'weekly', new Date('2026-03-07T05:59:59.000Z')), false)
  assert.equal(isSnapshotDue(last, 'weekly', new Date('2026-03-08T06:00:00.000Z')), true)
})

test('retentionCutoff returns null for forever and otherwise the TTL boundary', () => {
  const now = new Date('2026-06-15T00:00:00.000Z')
  assert.equal(retentionCutoff('forever', now), null)
  assert.equal(retentionCutoff('3-months', now)!.toISOString(), '2026-03-15T00:00:00.000Z')
  assert.equal(retentionCutoff('1-year', now)!.toISOString(), '2025-06-15T00:00:00.000Z')
  assert.equal(retentionCutoff('2-years', now)!.toISOString(), '2024-06-15T00:00:00.000Z')
})
