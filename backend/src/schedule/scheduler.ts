/*
Checks every stored database about once a minute while the server is running. It deletes expired snapshots, then takes one new snapshot when that database's schedule says one is due.
*/

import { existsSync } from 'node:fs'
import { log } from '../logger.ts'
import type { Catalog } from '../store/catalog.ts'
import type { SnapshotStore } from '../store/snapshotStore.ts'
import { isSnapshotDue, retentionCutoff, type SnapshotRetention } from './timing.ts'

export type SnapshotRunner = (databaseId: string, trigger: 'scheduled' | 'manual') => Promise<unknown>

export type SchedulerDeps = {
  catalog: Catalog
  // Opens the snapshot store for a database, or null when the file does not exist yet.
  openStore: (databaseId: string) => SnapshotStore | null
  runSnapshot: SnapshotRunner
  // How often to poll; tests can pass a large value and call tick() directly.
  intervalMs: number
  now?: () => Date
}

// Polls tracked databases on an interval: applies retention, then takes a scheduled snapshot when due.
export class Scheduler {
  private readonly catalog: Catalog
  private readonly openStore: (databaseId: string) => SnapshotStore | null
  private readonly runSnapshot: SnapshotRunner
  private readonly intervalMs: number
  private readonly now: () => Date
  private timer: ReturnType<typeof setInterval> | null = null
  private ticking = false

  constructor(deps: SchedulerDeps) {
    this.catalog = deps.catalog
    this.openStore = deps.openStore
    this.runSnapshot = deps.runSnapshot
    this.intervalMs = deps.intervalMs
    this.now = deps.now ?? (() => new Date())
  }

  start(): void {
    if (this.timer !== null || this.intervalMs <= 0) return
    this.timer = setInterval(() => {
      void this.tick()
    }, this.intervalMs)
    // Do not keep the process alive solely for the scheduler (tests and clean shutdown).
    this.timer.unref?.()
    log('info', 'scheduler started', { interval_ms: this.intervalMs })
  }

  stop(): void {
    if (this.timer === null) return
    clearInterval(this.timer)
    this.timer = null
    log('info', 'scheduler stopped')
  }

  // One pass over every tracked database. Safe to call from tests; overlaps are skipped.
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    const now = this.now()
    try {
      for (const database of this.catalog.list()) {
        // A database on the demo clock lives outside real time until it is reset, so the real schedule leaves it alone.
        if (database.simulatedNow !== null) continue
        await this.processDatabase(database.id, database.frequency, database.retention, now)
      }
    } finally {
      this.ticking = false
    }
  }

  private async processDatabase(
    databaseId: string,
    frequency: Parameters<typeof isSnapshotDue>[1],
    retention: SnapshotRetention,
    now: Date,
  ): Promise<void> {
    // Close the read connection before runSnapshot opens its own write connection to the same file.
    let lastSuccessful: string | null = null
    const store = this.openStore(databaseId)
    try {
      if (store) {
        applyRetention(store, retention, now, databaseId)
        lastSuccessful = store.latestSuccessfulTakenAt()
      }
    } finally {
      store?.close()
    }

    if (!isSnapshotDue(lastSuccessful, frequency, now)) return

    try {
      await this.runSnapshot(databaseId, 'scheduled')
    } catch (error) {
      // 409 (already running) and missing databases are expected races; everything else is logged.
      const message = (error as Error).message
      if (message.includes('already running') || message.includes('not found')) return
      log('error', 'scheduled snapshot failed', { database_id: databaseId, error_message: message })
    }
  }
}

export function applyRetention(
  store: SnapshotStore,
  retention: SnapshotRetention,
  now: Date = new Date(),
  databaseId?: string,
): number {
  const cutoff = retentionCutoff(retention, now)
  if (cutoff === null) return 0
  const deleted = store.deleteExpired(cutoff)
  if (deleted > 0) {
    log('info', 'expired snapshots deleted', {
      database_id: databaseId,
      deleted,
      cutoff: cutoff.toISOString(),
      retention,
    })
  }
  return deleted
}

// Convenience for callers that only have a path.
export function openStoreIfPresent(file: string, open: (file: string) => SnapshotStore): SnapshotStore | null {
  return existsSync(file) ? open(file) : null
}
