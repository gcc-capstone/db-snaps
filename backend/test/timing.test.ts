/*
Checks the schedule math: the next due time, adding days and months in UTC, and the cutoff date for each retention choice.
*/

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDuration, isSnapshotDue, nextDueAt, retentionCutoff } from '../src/schedule/timing.ts'

test('nextDueAt advances by the selected frequency in UTC and stays inside the target month', () => {
  const start = new Date('2026-01-31T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'daily').toISOString(), '2026-02-01T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'weekly').toISOString(), '2026-02-07T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'monthly').toISOString(), '2026-02-28T12:00:00.000Z')
  assert.equal(nextDueAt(start, 'yearly').toISOString(), '2027-01-31T12:00:00.000Z')
  assert.equal(nextDueAt(new Date('2028-02-29T00:00:00.000Z'), 'yearly').toISOString(), '2029-02-28T00:00:00.000Z')
  assert.equal(nextDueAt(new Date('2028-01-31T00:00:00.000Z'), 'monthly').toISOString(), '2028-02-29T00:00:00.000Z')
})

test('addDuration adds days, weeks, months and years', () => {
  const start = new Date('2026-03-15T08:30:00.000Z')
  assert.equal(addDuration(start, 10, 'days').toISOString(), '2026-03-25T08:30:00.000Z')
  assert.equal(addDuration(start, 3, 'weeks').toISOString(), '2026-04-05T08:30:00.000Z')
  assert.equal(addDuration(start, 18, 'months').toISOString(), '2027-09-15T08:30:00.000Z')
  assert.equal(addDuration(start, 5, 'years').toISOString(), '2031-03-15T08:30:00.000Z')
  assert.equal(addDuration(start, 11, 'months').toISOString(), '2027-02-15T08:30:00.000Z')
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
  assert.equal(retentionCutoff('3-months', new Date('2026-05-31T00:00:00.000Z'))!.toISOString(), '2026-02-28T00:00:00.000Z')
})
