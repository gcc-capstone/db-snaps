// The exact values the Demo Guide asks you to enter, so a walkthrough always ends up the same way.
// Weekly snapshots give many data points for a short fast-forward; a 2-year retention shows old snapshots expiring.

import type { SnapshotFrequency, SnapshotRetention, TrackingMode } from './mockData'

export const demoPlan: {
  name: string
  connectionString: string
  trackingMode: Exclude<TrackingMode, 'custom'>
  frequency: SnapshotFrequency
  retention: SnapshotRetention
} = {
  name: 'Demo Students',
  connectionString: 'gdrive://motus-demo/students',
  trackingMode: 'all',
  frequency: 'weekly',
  retention: '2-years',
}
