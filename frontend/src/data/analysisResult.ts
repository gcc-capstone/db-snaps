// The general shape of an analysis result, and how a chart reads it.
// Every query (built-in or custom, mock or real) is normalized into an AnalysisResult,
// so charts and tables never care where the data came from.

export type ColumnType = 'number' | 'string' | 'date'

export type Cell = string | number | null

export type ResultColumn = { name: string; type: ColumnType }

export type AnalysisResult = {
  columns: ResultColumn[]
  rows: Record<string, Cell>[]
  // True when the runner stopped early and only the first rows are included.
  truncated?: boolean
}

export type Unit = '%' | ''

// No 'table' kind: the analysis page always shows the data table under the chart.
export type ChartKind = 'line' | 'bar' | 'stacked-bar' | 'pie'

export type ChartConfig = {
  kind: ChartKind
  // Column on the horizontal axis (usually the snapshot year).
  x: string
  // One or more numeric columns. Each becomes a line or bar series.
  y: string[]
  // Optional column whose values split each y column into separate series ("long" data).
  series?: string
  unit?: Unit
}

export const chartKindLabels: Record<ChartKind, string> = {
  line: 'Line',
  bar: 'Bar',
  'stacked-bar': 'Stacked bar',
  pie: 'Pie',
}

export type DataPoint = { label: string; value: number }

// ---- Normalizing raw rows ----

const isoDate = /^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z?)?$/

// Whole numbers in a plausible year range, in a column named like a time axis
// (snapshot_year, changed_year, or "label" as the assistant writes queries).
function looksLikeYear(name: string, values: Cell[]): boolean {
  return /year|label|period/i.test(name) && values.every((v) => typeof v === 'number' && Number.isInteger(v) && v >= 1900 && v <= 2200)
}

function columnType(name: string, values: Cell[]): ColumnType {
  const present = values.filter((v) => v !== null)
  if (present.length === 0) return /year|date|_at$/i.test(name) ? 'date' : 'string'
  if (looksLikeYear(name, present)) return 'date'
  if (present.every((v) => typeof v === 'number')) return 'number'
  if (present.every((v) => typeof v === 'string' && isoDate.test(v))) return 'date'
  return 'string'
}

// Turns what a SQL engine returns (column names plus row arrays) into an AnalysisResult.
// SQLite does not report reliable column types, so types are worked out from the values.
export function normalizeResult(columnNames: string[], rows: Cell[][], truncated = false): AnalysisResult {
  const columns = columnNames.map((name, i) => ({ name, type: columnType(name, rows.map((r) => r[i] ?? null)) }))
  return {
    columns,
    rows: rows.map((row) => Object.fromEntries(columnNames.map((name, i) => [name, row[i] ?? null]))),
    truncated,
  }
}

// ---- Choosing a chart ----

// Picks a chart for a result nobody has configured yet (custom SQL):
// a date or year-like column (or one named "label") goes on x, every other numeric column on y.
// A leftover text column splits the data into series, like "major" in (year, major, count).
export function inferChartConfig(result: AnalysisResult, unit: Unit = ''): ChartConfig {
  const { columns } = result
  const x =
    columns.find((c) => c.type === 'date') ??
    columns.find((c) => c.name.toLowerCase() === 'label') ??
    columns.find((c) => c.type === 'string') ??
    columns[0]
  // No numeric columns means nothing to plot (y is empty); pages then show only the data table.
  if (!x) return { kind: 'line', x: '', y: [], unit }

  const y = columns.filter((c) => c !== x && c.type === 'number').map((c) => c.name)
  const series = columns.find((c) => c !== x && c.type === 'string')?.name
  if (y.length === 0) return { kind: 'line', x: x.name, y: [], unit }

  const overTime = x.type === 'date'
  const kind = series && y.length === 1 ? (overTime ? 'line' : 'stacked-bar') : overTime ? 'line' : 'bar'
  return { kind, x: x.name, y, series, unit }
}

// Fixes a saved chart config that no longer fits the result (for example, a custom query was edited).
export function fitChartConfig(result: AnalysisResult, chart: ChartConfig): ChartConfig {
  const names = new Set(result.columns.map((c) => c.name))
  const fits = names.has(chart.x) && chart.y.length > 0 && chart.y.every((y) => names.has(y)) && (!chart.series || names.has(chart.series))
  return fits ? chart : { ...inferChartConfig(result, chart.unit), kind: chart.kind }
}

// ---- Reading a result for charts ----

export type ChartData = {
  // One row per x value, with one numeric key per series.
  rows: Record<string, Cell>[]
  // The series names, in display order.
  keys: string[]
}

// Recharts wants "wide" rows: { snapshot_year: 2024, 'Computer Science': 12, Nursing: 9 }.
// Without a series column the y columns are already the series. With one, its values become the keys.
export function toChartData(result: AnalysisResult, chart: ChartConfig): ChartData {
  if (!chart.series) {
    return { rows: result.rows.map((r) => pick(r, [chart.x, ...chart.y])), keys: chart.y }
  }

  const series = chart.series
  const multiY = chart.y.length > 1
  const keyFor = (row: Record<string, Cell>, y: string) => (multiY ? `${String(row[series])} · ${y}` : String(row[series]))
  const byX = new Map<string, Record<string, Cell>>()
  const keys: string[] = []

  for (const row of result.rows) {
    const xKey = String(row[chart.x])
    const wide = byX.get(xKey) ?? { [chart.x]: row[chart.x] }
    byX.set(xKey, wide)
    for (const y of chart.y) {
      const key = keyFor(row, y)
      if (!keys.includes(key)) keys.push(key)
      wide[key] = row[y]
    }
  }
  return { rows: [...byX.values()], keys }
}

function pick(row: Record<string, Cell>, names: string[]): Record<string, Cell> {
  return Object.fromEntries(names.map((n) => [n, row[n] ?? null]))
}

// The chart's first y column as simple points, for sparklines and the Latest/Highest/Lowest stats.
// Empty when the chart is split into series, since there is no single line to summarize.
export function toSeries(result: AnalysisResult, chart: ChartConfig): DataPoint[] {
  const y = chart.y[0]
  if (!y || chart.series) return []
  const xType = result.columns.find((c) => c.name === chart.x)?.type
  return result.rows
    .filter((r) => typeof r[y] === 'number')
    .map((r) => ({ label: formatCell(r[chart.x], xType), value: r[y] as number }))
}

export function formatValue(value: number, unit: Unit = ''): string {
  return `${value.toLocaleString()}${unit}`
}

// Years are dates here, so they print as 2024, not 2,024.
export function formatCell(value: Cell, type?: ColumnType, unit: Unit = ''): string {
  if (value === null) return '—'
  if (typeof value === 'number' && type !== 'date') return formatValue(value, unit)
  return String(value)
}

// Readable header for a result column: snapshot_year -> "Year", retention_pct -> "Retention %".
export function columnLabel(name: string): string {
  if (name === 'snapshot_year') return 'Year'
  const words = name.replace(/_pct$/, ' %').replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Whether a chart is a single line over time, where a "change from the previous row" makes sense.
export function isTimeSeries(result: AnalysisResult, chart: ChartConfig): boolean {
  return !chart.series && chart.y.length > 0 && result.columns.find((c) => c.name === chart.x)?.type === 'date'
}

// Whether there is anything to plot: at least one numeric column on y.
export function hasChart(chart: ChartConfig): boolean {
  return chart.y.length > 0
}

// Kinds that can draw a chart config (none without numbers). Stacking and pie need several parts to compare
// (a two-slice pie of one percent and its remainder says less than the line does).
export function availableKinds(chart: ChartConfig): ChartKind[] {
  if (!hasChart(chart)) return []
  const parts = chart.series !== undefined || chart.y.length > 1
  return parts ? ['line', 'bar', 'stacked-bar', 'pie'] : ['line', 'bar']
}
