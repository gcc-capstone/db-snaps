// Suggested analyses: three ready-to-use queries worked out from the tables and columns a database stores.
// Rule-based (no model is called): it looks at column names, types and the preview rows to pick things worth tracking.

import { identifierLabel } from './analysisNames'
import type { TrackingMode } from './mockData'
import type { TableColumn, TablePreview, TrackedTables } from './sampleTables'

export type SuggestedAnalysis = {
  id: string
  title: string
  description: string
  sql: string
}

const maxSuggestions = 3

// Only plain identifiers are put into a query, so a strange table or column name can never break it.
const plainName = /^[A-Za-z_][A-Za-z0-9_]*$/
// Columns that identify or describe a record rather than group it (an email is different for everyone).
const notACategory = /(^|_)(id|number|no|zip|phone|email|name|notes?|description|address|code|date|at)$/i
// Numbers that are labels, not measurements.
const notAMeasure = /(^|_)(id|year|years|number|no|zip|phone|age|code)$/i
const measureHints = /gpa|salary|price|amount|score|budget|cost|balance|hours|credits|quantity|total|rate/i
// A column named like this is the one people most want to watch (is the record still active?).
const statusName = /^(status|state|stage|active)$/i
const categoryHints = /status|state|stage|active|type|class_year|residency/i
// Columns most likely to change over a record's life, most telling first.
const changeColumns = ['major', 'salary', 'job_title', 'rank', 'department', 'department_id', 'class_year', 'status']
const numericTypes = new Set(['integer', 'real', 'numeric'])

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`

// Each snapshot is labelled with the day it was taken, so a chart reads left to right in time.
const label = 'substr(snapshot_taken_at, 1, 10)'

function keyColumns(table: TablePreview): string[] {
  return table.primaryKeys ?? [table.primaryKey]
}

// The columns a snapshot of this table holds. Databases that start tracking on demand have nothing tracked yet,
// so everything is on offer; the analysis then starts tracking what it uses.
function storedColumns(table: TablePreview, tracked: TrackedTables, mode: TrackingMode): TableColumn[] {
  if (mode === 'on-demand') return table.columns
  const wanted = tracked[table.name]
  if (!wanted) return []
  const keys = keyColumns(table)
  return table.columns.filter((c) => wanted.includes(c.name) || keys.includes(c.name))
}

function countOver(table: TablePreview): SuggestedAnalysis {
  return {
    id: `count-${table.name}`,
    title: `Total ${identifierLabel(table.name)}`,
    description: `How many rows ${table.name} has at each snapshot.`,
    sql: `SELECT ${label} AS label,\n       COUNT(*) AS value\nFROM ${table.name}\nGROUP BY snapshot_number\nORDER BY snapshot_number;`,
  }
}

type Shown = { value: string | number; count: number }

// The values a column takes in the preview rows, most common first.
function valuesOf(table: TablePreview, column: TableColumn): Shown[] {
  const counts = new Map<string | number, number>()
  for (const row of table.rows) {
    const value = row[column.name]
    if (value !== null && value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count)
}

// A column that sorts records into a few groups, with the group worth watching.
function categoryIn(table: TablePreview, columns: TableColumn[]): { column: TableColumn; value: string | number; boolean: boolean } | null {
  const keys = keyColumns(table)
  const found = columns
    .filter((c) => plainName.test(c.name) && !keys.includes(c.name))
    .map((column) => {
      if (column.type === 'boolean') return { column, value: 1 as string | number, boolean: true, rank: 1.5 }
      if (column.type !== 'text' || notACategory.test(column.name)) return null
      const shown = valuesOf(table, column)
      const rows = shown.reduce((sum, v) => sum + v.count, 0)
      // A handful of groups with some repeats; anything else is closer to an identifier.
      if (shown.length < 2 || shown.length > 6 || shown.length >= rows) return null
      const preferred = shown.find((v) => /^active$/i.test(String(v.value))) ?? shown[0]
      return { column, value: preferred.value, boolean: false, rank: statusName.test(column.name) ? 0 : categoryHints.test(column.name) ? 1 : 2 + shown.length }
    })
    .filter((candidate) => candidate !== null)
    .sort((a, b) => a.rank - b.rank)
  return found[0] ?? null
}

function shareOf(table: TablePreview, columns: TableColumn[]): SuggestedAnalysis | null {
  const category = categoryIn(table, columns)
  if (!category) return null
  const { column, value } = category
  const condition = category.boolean ? `${column.name} = 1` : `${column.name} = ${quote(String(value))}`
  const group = category.boolean ? identifierLabel(column.name) : String(value)
  return {
    id: `share-${table.name}-${column.name}`,
    title: `Share of ${group} ${identifierLabel(table.name)}`,
    description: category.boolean
      ? `Percent of ${table.name} where ${column.name} is true, at each snapshot.`
      : `Percent of ${table.name} whose ${column.name} is ${value}, at each snapshot.`,
    sql:
      `SELECT ${label} AS label,\n` +
      `       ROUND(100.0 * SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END) / COUNT(*), 1) AS value\n` +
      `FROM ${table.name}\nGROUP BY snapshot_number\nORDER BY snapshot_number;`,
  }
}

function averageOf(table: TablePreview, columns: TableColumn[]): SuggestedAnalysis | null {
  const keys = keyColumns(table)
  const measures = columns
    .filter((c) => numericTypes.has(c.type) && plainName.test(c.name) && !keys.includes(c.name) && !notAMeasure.test(c.name))
    .sort((a, b) => Number(measureHints.test(b.name)) - Number(measureHints.test(a.name)))
  const column = measures[0]
  if (!column) return null
  return {
    id: `average-${table.name}-${column.name}`,
    title: `Average ${identifierLabel(column.name)}`,
    description: `The average ${column.name} across ${table.name} at each snapshot.`,
    sql: `SELECT ${label} AS label,\n       ROUND(AVG(${column.name}), 2) AS value\nFROM ${table.name}\nGROUP BY snapshot_number\nORDER BY snapshot_number;`,
  }
}

// How many records changed a value since the previous snapshot, matching records by their whole primary key.
function changesOf(table: TablePreview, columns: TableColumn[]): SuggestedAnalysis | null {
  const keys = keyColumns(table)
  if (!keys.every((k) => plainName.test(k))) return null
  const candidates = columns.filter((c) => plainName.test(c.name) && !keys.includes(c.name) && !/(^|_)(email|name|notes?)$/i.test(c.name))
  const rank = (c: TableColumn) => {
    const i = changeColumns.indexOf(c.name)
    return i === -1 ? changeColumns.length : i
  }
  const column = [...candidates].sort((a, b) => rank(a) - rank(b))[0]
  if (!column) return null
  const same = keys.map((k) => `prev.${k} = cur.${k}`).join(' AND ')
  return {
    id: `changes-${table.name}-${column.name}`,
    title: `${identifierLabel(column.name)} Changes`,
    description: `How many ${table.name} changed ${column.name} since the previous snapshot.`,
    sql:
      `WITH snapshots AS (\n  SELECT DISTINCT snapshot_number FROM ${table.name}\n), ordered AS (\n` +
      `  SELECT snapshot_number, LAG(snapshot_number) OVER (ORDER BY snapshot_number) AS previous_number FROM snapshots\n)\n` +
      `SELECT substr(cur.snapshot_taken_at, 1, 10) AS label,\n       COUNT(*) AS value\n` +
      `FROM ${table.name} AS cur\n` +
      `JOIN ordered ON ordered.snapshot_number = cur.snapshot_number\n` +
      `JOIN ${table.name} AS prev ON prev.snapshot_number = ordered.previous_number AND ${same}\n` +
      `WHERE cur.${column.name} IS NOT prev.${column.name}\n` +
      `GROUP BY cur.snapshot_number\nORDER BY cur.snapshot_number;`,
  }
}

// Up to three analyses for the data a database stores: a headline count, a share, and what changes between snapshots,
// with an average to fill any gap. The largest table is looked at first.
export function suggestAnalyses(tables: TablePreview[], tracked: TrackedTables, mode: TrackingMode): SuggestedAnalysis[] {
  const usable = [...tables]
    .filter((t) => plainName.test(t.name) && keyColumns(t).length > 0)
    .map((table) => ({ table, columns: storedColumns(table, tracked, mode) }))
    .filter(({ columns }) => columns.length > 0)
    .sort((a, b) => b.table.totalRows - a.table.totalRows)

  const firstOf = (make: (table: TablePreview, columns: TableColumn[]) => SuggestedAnalysis | null) =>
    usable.map(({ table, columns }) => make(table, columns)).find((s) => s !== null) ?? null

  const ordered = [
    usable[0] ? countOver(usable[0].table) : null,
    firstOf(shareOf),
    firstOf(changesOf),
    firstOf(averageOf),
    ...usable.slice(1).map(({ table }) => countOver(table)),
  ]
  const seen = new Set<string>()
  return ordered
    .filter((s) => s !== null)
    .filter((s) => !seen.has(s.id) && seen.add(s.id))
    .slice(0, maxSuggestions)
}
