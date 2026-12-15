/*
Builds the SQL for a built-in analysis, such as a record count or a category share, and the default chart for that result. Built-in queries return one point per year from the latest snapshot in that year, using a stored database's real tables or the sample schema for Partner College.
*/

import type { ChartConfig } from './analysisResult'
import type { Analysis, AnalysisParams, TrackedDatabase } from './mockData'
import { sampleTables, type TablePreview } from './sampleTables'
import { periodColumn, periodsCte, snapshotColumns } from './snapshotLayout'

// Thrown when an analysis is set up incompletely (no table, unknown column, ...).
export class AnalysisSetupError extends Error {}

// What each built-in type needs from the setup form.
export const typeParams: Record<string, { column: boolean; value: boolean }> = {
  retention: { column: true, value: false },
  'record-count': { column: false, value: false },
  'change-count': { column: false, value: false },
  'category-share': { column: true, value: true },
}

export function isBuiltInType(typeId: string): boolean {
  return typeId in typeParams
}

// The tables queries can see. Stored databases use the schema reported by the snapshot server.
export function tablesFor(database: TrackedDatabase): TablePreview[] {
  return database.tables ?? sampleTables
}

// ---- Safe SQL pieces ----

// Table and column names are checked against the schema, so they can go into the SQL as-is.
function findTable(database: TrackedDatabase, name: string | undefined): TablePreview {
  const table = tablesFor(database).find((t) => t.name === name)
  if (!table) throw new AnalysisSetupError(name ? `Table "${name}" does not exist.` : 'Choose a table to measure.')
  if (!(table.name in database.trackedTables)) {
    throw new AnalysisSetupError(`Table "${table.name}" is not tracked, so its snapshots have no data. Track it in Database Settings.`)
  }
  return table
}

function findColumn(database: TrackedDatabase, table: TablePreview, name: string | undefined): string {
  if (!name) throw new AnalysisSetupError('Choose a column to measure.')
  if (!table.columns.some((c) => c.name === name)) throw new AnalysisSetupError(`Column "${name}" is not in ${table.name}.`)
  if (!database.trackedTables[table.name]?.includes(name)) {
    throw new AnalysisSetupError(`Column "${name}" is not tracked. Track it in Database Settings.`)
  }
  return name
}

// A text value inside single quotes, with any ' doubled so it cannot end the string early.
function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

// ---- Built-in queries ----

const { number } = snapshotColumns

// Total rows in the table at each year's snapshot.
function recordCountSql(table: string): string {
  return `WITH ${periodsCte(table)}
SELECT p.${periodColumn},
       COUNT(*) AS record_count
FROM periods AS p
JOIN ${table} AS t ON t.${number} = p.${number}
GROUP BY p.${periodColumn}
ORDER BY p.${periodColumn}`
}

// Of the records in the previous year's snapshot, the percent still present with the same value in `column`.
// A record that disappeared (graduated, withdrew, deleted) counts as not retained.
// Self-join: each previous record (prev) is matched to the same key in the current snapshot (cur).
function retentionSql(table: string, key: string, column: string): string {
  return `WITH ${periodsCte(table)}
SELECT p.${periodColumn},
       ROUND(100.0 * SUM(CASE WHEN cur.${key} IS NOT NULL AND cur.${column} IS prev.${column} THEN 1 ELSE 0 END) / COUNT(*), 1) AS retention_pct
FROM periods AS p
JOIN ${table} AS prev ON prev.${number} = p.previous_number
LEFT JOIN ${table} AS cur ON cur.${number} = p.${number} AND cur.${key} = prev.${key}
GROUP BY p.${periodColumn}
ORDER BY p.${periodColumn}`
}

// For each year, compared with the year before: records whose tracked columns changed, records that are new,
// and records that are gone. `IS` (not =) treats two NULLs as equal, so NULL to NULL is not a change.
function changeCountSql(table: string, key: string, columns: string[]): string {
  const same = columns.map((c) => `cur.${c} IS prev.${c}`).join('\n                        AND ')
  return `WITH ${periodsCte(table)}
SELECT p.${periodColumn},
       (SELECT COUNT(*)
        FROM ${table} AS cur
        JOIN ${table} AS prev ON prev.${key} = cur.${key} AND prev.${number} = p.previous_number
        WHERE cur.${number} = p.${number}
          AND NOT (${same})) AS changed_records,
       (SELECT COUNT(*)
        FROM ${table} AS cur
        WHERE cur.${number} = p.${number}
          AND NOT EXISTS (SELECT 1 FROM ${table} AS prev WHERE prev.${number} = p.previous_number AND prev.${key} = cur.${key})) AS new_records,
       (SELECT COUNT(*)
        FROM ${table} AS prev
        WHERE prev.${number} = p.previous_number
          AND NOT EXISTS (SELECT 1 FROM ${table} AS cur WHERE cur.${number} = p.${number} AND cur.${key} = prev.${key})) AS removed_records
FROM periods AS p
WHERE p.previous_number IS NOT NULL
ORDER BY p.${periodColumn}`
}

// Percent of records with `value` in `column`. With no value, every value's share (one row per year and value),
// using a window function to divide each group by its year's total.
function categoryShareSql(table: string, column: string, value: string | undefined): string {
  if (value !== undefined) {
    return `WITH ${periodsCte(table)}
SELECT p.${periodColumn},
       ROUND(100.0 * SUM(CASE WHEN t.${column} = ${literal(value)} THEN 1 ELSE 0 END) / COUNT(*), 1) AS share_pct
FROM periods AS p
JOIN ${table} AS t ON t.${number} = p.${number}
GROUP BY p.${periodColumn}
ORDER BY p.${periodColumn}`
  }
  return `WITH ${periodsCte(table)}
SELECT p.${periodColumn},
       COALESCE(CAST(t.${column} AS TEXT), '(none)') AS ${column},
       ROUND(100.0 * COUNT(*) / SUM(COUNT(*)) OVER (PARTITION BY p.${periodColumn}), 1) AS share_pct
FROM periods AS p
JOIN ${table} AS t ON t.${number} = p.${number}
GROUP BY p.${periodColumn}, t.${column}
ORDER BY p.${periodColumn}, share_pct DESC`
}

// The SQL an analysis runs. Throws AnalysisSetupError if the setup is incomplete.
export function buildAnalysisSql(database: TrackedDatabase, analysis: Pick<Analysis, 'typeId' | 'params' | 'query'>): string {
  if (!isBuiltInType(analysis.typeId)) {
    if (!analysis.query?.trim()) throw new AnalysisSetupError('This analysis has no query.')
    return analysis.query.trim().replace(/;\s*$/, '')
  }

  const params: Partial<AnalysisParams> = analysis.params ?? {}
  const table = findTable(database, params.table)
  const value = params.value?.trim() || undefined

  switch (analysis.typeId) {
    case 'record-count':
      return recordCountSql(table.name)
    case 'retention':
      return retentionSql(table.name, table.primaryKey, findColumn(database, table, params.column))
    case 'change-count': {
      const columns = database.trackedTables[table.name].filter((c) => c !== table.primaryKey)
      if (columns.length === 0) throw new AnalysisSetupError(`Track at least one column of ${table.name} besides its key.`)
      return changeCountSql(table.name, table.primaryKey, columns)
    }
    case 'category-share':
      return categoryShareSql(table.name, findColumn(database, table, params.column), value)
    default:
      throw new AnalysisSetupError(`Unknown analysis type "${analysis.typeId}".`)
  }
}

// How each built-in type is drawn by default. The user can change it afterwards.
export function defaultChart(typeId: string, params: AnalysisParams): ChartConfig {
  const x = periodColumn
  switch (typeId) {
    case 'retention':
      return { kind: 'line', x, y: ['retention_pct'], unit: '%' }
    case 'record-count':
      return { kind: 'line', x, y: ['record_count'], unit: '' }
    case 'change-count':
      return { kind: 'stacked-bar', x, y: ['changed_records', 'new_records', 'removed_records'], unit: '' }
    case 'category-share':
      return params.value?.trim()
        ? { kind: 'line', x, y: ['share_pct'], unit: '%' }
        : { kind: 'stacked-bar', x, y: ['share_pct'], series: params.column, unit: '%' }
    default:
      return { kind: 'line', x, y: [], unit: '' }
  }
}
