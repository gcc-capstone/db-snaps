// Hard-wired "jump into the future" for the class presentation.
// Clicking the MOTUS logo fills in years of snapshot history for every database added during the session,
// so the analyses created live have a story to show.

import type { TrackedDatabase } from './mockData'
import type { AssistantReply } from './sqlTools'

const yearsAhead = 5

function snapshotsPerYear(database: TrackedDatabase): number {
  return { daily: 365, weekly: 52, monthly: 12, yearly: 1 }[database.frequency]
}

// Moves the database's snapshot history `yearsAhead` years forward. Analyses need no changes: they re-run against
// the longer history (see mockSnapshotDb.ts, where Computer Science retention dips and then recovers).
export function jumpToFuture(database: TrackedDatabase, now: Date = new Date()): TrackedDatabase {
  const startYear = now.getUTCFullYear()
  const lastSnapshot = new Date(Date.UTC(startYear + yearsAhead, now.getUTCMonth(), 1, 6))

  return {
    ...database,
    // Counts the first snapshot, taken when the database was added, so yearly matches the chart's points.
    snapshotCount: snapshotsPerYear(database) * yearsAhead + 1,
    lastSnapshotAt: lastSnapshot.toISOString(),
    // Drop any snapshots taken by hand during the demo, so the generated history is shown instead.
    snapshots: undefined,
  }
}

// The assistant's only answer during the presentation, whatever is typed. Matches the fake students table,
// where status is stored as 'Active'.
export const demoReply: AssistantReply = {
  text: 'This calculates the percent of Computer Science students who are still active at each yearly snapshot, so you can see how retention changes over the years.',
  sql: `SELECT snapshot_year AS label,
       ROUND(100.0 * SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) / COUNT(*), 1) AS value
FROM students
WHERE major = 'Computer Science'
GROUP BY snapshot_year
ORDER BY snapshot_year;`,
}
