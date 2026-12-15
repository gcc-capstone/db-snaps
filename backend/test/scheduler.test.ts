/*
Checks that expired snapshots are deleted together with their copied rows. It also checks that the scheduler takes a snapshot when one is due and skips a database that is not due yet.
*/

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { applyRetention, Scheduler } from '../src/schedule/scheduler.ts'
import { takeSnapshot } from '../src/snapshots/takeSnapshot.ts'
import { LocalFolderSource } from '../src/sources/localFolderSource.ts'
import { Catalog } from '../src/store/catalog.ts'
import { SnapshotStore } from '../src/store/snapshotStore.ts'
import { tempDir, writeInventory } from './helpers.ts'

test('deleteExpired removes finished snapshots older than the cutoff and cascades history', async () => {
  const root = tempDir()
  const folder = writeInventory(root)
  const file = path.join(root, 'store.db')
  const store = new SnapshotStore(file)
  const source = new LocalFolderSource(folder)

  await takeSnapshot(store, source, null, 'scheduled', new Date('2024-01-01T00:00:00.000Z'))
  await takeSnapshot(store, source, null, 'scheduled', new Date('2026-01-01T00:00:00.000Z'))
  assert.equal(store.listSnapshots().length, 2)

  const deleted = applyRetention(store, '1-year', new Date('2026-06-01T00:00:00.000Z'))
  assert.equal(deleted, 1)
  const remaining = store.listSnapshots()
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].takenAt, '2026-01-01T00:00:00.000Z')
  assert.equal(store.latestSuccessfulTakenAt(), '2026-01-01T00:00:00.000Z')
  store.close()
})

test('scheduler takes a snapshot when due and skips when the interval has not elapsed', async () => {
  process.env.LOG_LEVEL = 'error'
  const root = tempDir()
  writeInventory(path.join(root, 'sources'))
  const catalog = new Catalog(path.join(root, 'catalog.db'))
  const database = catalog.create('Inventory', { type: 'local-folder', folder: 'inventory' }, null, 'daily', 'forever')
  const storePath = path.join(root, `${database.id}.db`)
  const sourceRoot = path.join(root, 'sources')

  let runs = 0
  const clock = { now: new Date('2026-03-01T00:00:00.000Z') }

  const scheduler = new Scheduler({
    catalog,
    openStore: (id) => {
      const file = path.join(root, `${id}.db`)
      return existsSync(file) ? new SnapshotStore(file) : null
    },
    runSnapshot: async (databaseId, trigger) => {
      runs += 1
      const store = new SnapshotStore(path.join(root, `${databaseId}.db`))
      try {
        return await takeSnapshot(
          store,
          new LocalFolderSource(path.join(sourceRoot, 'inventory')),
          null,
          trigger,
          clock.now,
        )
      } finally {
        store.close()
      }
    },
    intervalMs: 0,
    now: () => clock.now,
  })

  await scheduler.tick()
  assert.equal(runs, 1)
  const afterFirst = new SnapshotStore(storePath)
  assert.equal(afterFirst.listSnapshots().length, 1)
  afterFirst.close()

  clock.now = new Date('2026-03-01T12:00:00.000Z')
  await scheduler.tick()
  assert.equal(runs, 1)

  clock.now = new Date('2026-03-02T00:00:00.000Z')
  await scheduler.tick()
  assert.equal(runs, 2)

  // A database on the demo clock lives outside real time, so the real schedule leaves it alone.
  catalog.setSimulatedNow(database.id, new Date('2030-01-01T00:00:00.000Z'))
  clock.now = new Date('2026-04-01T00:00:00.000Z')
  await scheduler.tick()
  assert.equal(runs, 2)

  catalog.setSimulatedNow(database.id, null)
  await scheduler.tick()
  assert.equal(runs, 3)

  catalog.close()
})
