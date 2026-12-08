// Lets the Add Database pages tell the Demo Guide what has been entered so far, so the guide can check it against
// the plan. The pages only report; nothing here changes how they behave.

import { createContext, useContext, useEffect } from 'react'
import type { SnapshotFrequency, SnapshotRetention, TrackingMode } from './mockData'

export type DemoObserved = {
  // Step 1 of the wizard (Add a Database).
  connect?: { name: string; connectionString: string; tested: boolean }
  // Step 2 of the wizard (Set Up Snapshots).
  tracking?: { mode: TrackingMode; frequency: SnapshotFrequency; retention: SnapshotRetention }
}

type DemoProgress = {
  observed: DemoObserved
  report: (patch: DemoObserved) => void
}

export const DemoProgressContext = createContext<DemoProgress>({ observed: {}, report: () => {} })

export function useDemoObserved(): DemoObserved {
  return useContext(DemoProgressContext).observed
}

// Reports the Add a Database form while it is on screen.
export function useReportConnect(name: string, connectionString: string, tested: boolean): void {
  const { report } = useContext(DemoProgressContext)
  useEffect(() => report({ connect: { name, connectionString, tested } }), [report, name, connectionString, tested])
  useEffect(() => () => report({ connect: undefined }), [report])
}

// Reports the Set Up Snapshots form while it is on screen.
export function useReportTracking(mode: TrackingMode, frequency: SnapshotFrequency, retention: SnapshotRetention): void {
  const { report } = useContext(DemoProgressContext)
  useEffect(() => report({ tracking: { mode, frequency, retention } }), [report, mode, frequency, retention])
  useEffect(() => () => report({ tracking: undefined }), [report])
}
