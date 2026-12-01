import { nextDueAt, type SnapshotFrequency } from './timing.ts'
import { takeSnapshot } from '../snapshots/takeSnapshot.ts'
import { EvolvingSource } from '../sources/evolvingSource.ts'
import type { DataSource } from '../sources/types.ts'
import type { TrackedTables } from '../store/catalog.ts'
import type { Snapshot, SnapshotStore } from '../store/snapshotStore.ts'
import { applyRetention } from './scheduler.ts'
import type { SnapshotRetention } from './timing.ts'

export type SimulateResult = {
  periods: number
  snapshots: Snapshot[]
  simulatedUntil: string | null
}

const maxPeriods = 24

export function parseSimulatePeriods(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > maxPeriods) {
    throw new Error(`"periods" must be an integer from 1 to ${maxPeriods}`)
  }
  return value as number
}

// Advances the schedule by N periods: each step moves the clock by one frequency interval,
// evolves the demo source data, and takes a scheduled snapshot at that simulated time.
export async function simulatePeriods(options: {
  store: SnapshotStore
  source: DataSource
  trackedTables: TrackedTables
  frequency: SnapshotFrequency
  retention: SnapshotRetention
  periods: number
  databaseId?: string
}): Promise<SimulateResult> {
  const { store, source, trackedTables, frequency, retention, periods, databaseId } = options
  const taken: Snapshot[] = []

  for (let step = 0; step < periods; step++) {
    const complete = store.listSnapshots().filter((s) => s.status === 'complete')
    const lastAt = complete[0]?.takenAt ?? new Date().toISOString()
    const when = nextDueAt(new Date(lastAt), frequency)
    const generation = complete.length
    const snapshot = await takeSnapshot(store, new EvolvingSource(source, generation), trackedTables, 'scheduled', when)
    taken.push(snapshot)
    applyRetention(store, retention, when, databaseId)
  }

  const latest = store.latestSuccessfulTakenAt()
  return { periods: taken.length, snapshots: taken, simulatedUntil: latest }
}
