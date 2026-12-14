// THE SNAPSHOT LAYOUT ASSUMPTION. This is the only file that knows how snapshots are stored,
// so if the storage layout changes, this is the file to update.
//
// Assumed (matches Bill's add-feature-sqlite branch): one SQLite database per tracked database.
// Each tracked table is queried by its own name and holds the rows of every snapshot,
// with these columns added so queries can tell snapshots apart:

import { snapshotColumn } from './sqlTools'

export const snapshotColumns = {
  id: 'snapshot_id',
  number: 'snapshot_number', // 1, 2, 3, ... in the order snapshots were taken
  takenAt: 'snapshot_taken_at', // ISO timestamp
  year: snapshotColumn, // 'snapshot_year', the calendar year of snapshot_taken_at
} as const

// Built-in analyses show one point per year. When a database takes several snapshots in a year
// (weekly, monthly), the latest one in that year stands for the year.
export const periodColumn = snapshotColumns.year

// SQL that every built-in analysis starts with. It defines:
//   periods(snapshot_year, snapshot_number, previous_number)
// one row per year, with the snapshot that represents that year and the one that represented the year before.
export function periodsCte(table: string): string {
  const { number } = snapshotColumns
  return `periods AS (
  SELECT ${periodColumn},
         ${number},
         LAG(${number}) OVER (ORDER BY ${periodColumn}) AS previous_number
  FROM (
    SELECT ${periodColumn}, MAX(${number}) AS ${number}
    FROM ${table}
    GROUP BY ${periodColumn}
  ) AS latest_per_year
)`
}
