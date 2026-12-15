/*
Moves a stored database's demo clock forward and takes the scheduled snapshots that would have happened in between. One jump stops after 1,000 snapshots, and the copied rows drift a little at each step so later charts can show change.
*/

import { takeSnapshot } from '../snapshots/takeSnapshot.ts'
import { EvolvingSource } from '../sources/evolvingSource.ts'
import type { DataSource } from '../sources/types.ts'
import type { TrackedTables } from '../store/catalog.ts'
import type { SnapshotStore } from '../store/snapshotStore.ts'
import { applyRetention } from './scheduler.ts'
import {
  addDuration,
  isTimeUnit,
  maxAmountPerUnit,
  nextDueAt,
  type SnapshotFrequency,
  type SnapshotRetention,
  type TimeUnit,
} from './timing.ts'

// Demo time travel: move a database's clock forward and take the scheduled snapshots that would have happened,
// reading a copy of the source whose data drifts a little more with every snapshot.

// A single fast-forward stops after this many snapshots; run it again to continue from where it stopped.
export const maxSnapshotsPerJump = 1000

export class SimulationInputError extends Error {}

export type FastForwardInput = { amount: number; unit: TimeUnit }

export type FastForwardResult = FastForwardInput & {
  // Scheduled snapshots taken by this fast-forward.
  created: number
  // The jump stopped at maxSnapshotsPerJump before reaching its target time.
  limited: boolean
  // Set when a snapshot failed; the jump stops there.
  failure: string | null
  // The demo clock afterwards. Less than the requested target when the jump was limited or failed.
  simulatedNow: string
}

export function parseFastForward(body: Record<string, unknown>): FastForwardInput {
  const { amount, unit } = body
  if (!isTimeUnit(unit)) throw new SimulationInputError('"unit" must be one of days, weeks, months, years')
  const max = maxAmountPerUnit[unit]
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > max) {
    throw new SimulationInputError(`"amount" must be a whole number from 1 to ${max} when "unit" is ${unit}`)
  }
  return { amount, unit }
}

export async function fastForward(options: {
  store: SnapshotStore
  source: DataSource
  trackedTables: TrackedTables
  frequency: SnapshotFrequency
  retention: SnapshotRetention
  // Where the demo clock is now (the database's simulated time, or real time on the first jump).
  clockStart: Date
  amount: number
  unit: TimeUnit
  databaseId?: string
}): Promise<FastForwardResult> {
  const { store, source, trackedTables, frequency, retention, clockStart, amount, unit, databaseId } = options
  const last = store.latestSuccessfulTakenAt()
  if (last === null) throw new Error('A snapshot must exist before time can be fast-forwarded')

  const target = addDuration(clockStart, amount, unit)
  // Schedule from the last good snapshot, as the real scheduler does: each is due one frequency after the previous.
  const progress = { cursor: new Date(last), created: 0, limited: false, failure: null as string | null }

  await store.withRelaxedDurability(async () => {
    for (;;) {
      const due = nextDueAt(progress.cursor, frequency)
      if (due.getTime() > target.getTime()) break
      if (progress.created >= maxSnapshotsPerJump) {
        progress.limited = true
        break
      }
      // Snapshot n reads data that has drifted n - 1 steps from the source, so the first snapshot is the source itself.
      const generation = store.nextNumber() - 1
      const snapshot = await takeSnapshot(store, new EvolvingSource(source, generation), trackedTables, 'scheduled', due, true)
      if (snapshot.status !== 'complete') {
        progress.failure = snapshot.error ?? 'Snapshot failed'
        break
      }
      progress.cursor = due
      progress.created++
    }
  })

  // A jump that stopped early leaves the clock at the last snapshot it took (never earlier than where it started).
  const stoppedEarly = progress.limited || progress.failure !== null
  const reached = stoppedEarly ? new Date(Math.max(progress.cursor.getTime(), clockStart.getTime())) : target
  // Retention only ever removes older snapshots, so applying it once at the end gives the same result as after each step.
  applyRetention(store, retention, reached, databaseId)

  return {
    amount,
    unit,
    created: progress.created,
    limited: progress.limited,
    failure: progress.failure,
    simulatedNow: reached.toISOString(),
  }
}
