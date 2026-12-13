// The only file that uses the chart library (Recharts). Everything else passes in (result, chart),
// so swapping libraries means rewriting this file only.

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell as PieSlice,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  chartKindLabels,
  columnLabel,
  formatCell,
  formatValue,
  toChartData,
  type AnalysisResult,
  type Cell,
  type ChartConfig,
  type ChartData,
  type Unit,
} from '../data/analysisResult'
import ResultTable from './ResultTable'

const height = 300
// More series than this are folded into "Other": a ninth color would be too close to one already used.
const maxSeries = 8
const otherKey = 'Other'

// One series keeps the navy line of the original chart. Several use the categorical palette, in fixed order.
function colorFor(index: number, count: number): string {
  return count === 1 ? 'var(--color-navy)' : `var(--chart-${(index % maxSeries) + 1})`
}

const axisTick = { fill: 'var(--color-slate)', fontSize: 12 }

// Keeps the biggest series (by their total) and adds the rest together as "Other".
function foldSeries(data: ChartData): ChartData {
  if (data.keys.length <= maxSeries) return data
  const total = (key: string) => data.rows.reduce((sum, r) => sum + (typeof r[key] === 'number' ? (r[key] as number) : 0), 0)
  const kept = [...data.keys].sort((a, b) => total(b) - total(a)).slice(0, maxSeries - 1)
  const folded = data.keys.filter((k) => !kept.includes(k))
  const rows = data.rows.map((r) => {
    const other = folded.reduce((sum, k) => sum + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0)
    return { ...Object.fromEntries(Object.entries(r).filter(([k]) => !folded.includes(k))), [otherKey]: Math.round(other * 10) / 10 }
  })
  // Keep the original order of the kept series so their colors stay put.
  return { rows, keys: [...data.keys.filter((k) => kept.includes(k)), otherKey] }
}

// Matches the original chart's tooltip: the x label, then each series' value.
type TooltipEntry = { name?: string | number; value?: unknown; color?: string }
function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: readonly TooltipEntry[]; label?: unknown; unit: Unit }) {
  if (!active || !payload?.length) return null
  return (
    <div className="chart-tooltip chart-tooltip-static">
      {label !== undefined && <span className="muted small">{String(label)}</span>}
      {payload.map((entry) => (
        <span key={String(entry.name)} className="chart-tooltip-row">
          {payload.length > 1 && <span className="chart-swatch" style={{ background: entry.color }} aria-hidden="true" />}
          {payload.length > 1 && <span className="muted small">{entry.name}</span>}
          <strong>{typeof entry.value === 'number' ? formatValue(entry.value, unit) : String(entry.value ?? '—')}</strong>
        </span>
      ))}
    </div>
  )
}

// A one-sentence description of the chart for screen readers.
function describe(result: AnalysisResult, chart: ChartConfig, data: ChartData): string {
  const what = chart.series ? `${chart.y.map(columnLabel).join(', ')} by ${columnLabel(chart.series)}` : chart.y.map(columnLabel).join(', ')
  const xs = data.rows.map((r) => formatCell(r[chart.x] ?? null, 'date'))
  const range = xs.length > 1 ? `, from ${xs[0]} to ${xs[xs.length - 1]}` : ''
  return `${chartKindLabels[chart.kind]} chart of ${what} over ${columnLabel(chart.x)}${range}. ${result.rows.length} rows; the data table below lists every value.`
}

type AnalysisChartProps = {
  result: AnalysisResult
  chart: ChartConfig
  title: string
}

function AnalysisChart({ result, chart, title }: AnalysisChartProps) {
  const unit = chart.unit ?? ''

  if (chart.kind === 'table' || chart.y.length === 0) {
    return (
      <figure className="chart" aria-label={title}>
        <ResultTable result={result} chart={chart} caption={title} />
      </figure>
    )
  }

  const data = foldSeries(toChartData(result, chart))
  const tickFormatter = (value: number) => formatValue(value, unit)
  const showLegend = data.keys.length > 1
  const tooltip = (
    <Tooltip
      cursor={chart.kind === 'line' ? { stroke: 'var(--color-slate)', strokeDasharray: '4 4' } : { fill: 'var(--color-mist)', opacity: 0.6 }}
      content={(props) => <ChartTooltip {...props} unit={unit} />}
      isAnimationActive={false}
    />
  )
  const grid = <CartesianGrid vertical={false} stroke="var(--color-mist)" />
  const xAxis = <XAxis dataKey={chart.x} tick={axisTick} tickLine={false} axisLine={{ stroke: 'var(--color-border)' }} />
  const yAxis = <YAxis tick={axisTick} tickFormatter={tickFormatter} tickLine={false} axisLine={false} width={64} />
  const legend = showLegend && <Legend wrapperStyle={{ fontSize: 13, color: 'var(--color-ink)' }} />

  let plot
  if (chart.kind === 'line') {
    plot = (
      <LineChart data={data.rows} margin={{ top: 16, right: 24, bottom: 8, left: 0 }}>
        {grid}
        {xAxis}
        {yAxis}
        {tooltip}
        {legend}
        {data.keys.map((key, i) => (
          <Line
            key={key}
            dataKey={key}
            name={chart.series ? key : columnLabel(key)}
            stroke={colorFor(i, data.keys.length)}
            strokeWidth={2}
            dot={{ r: 4, fill: colorFor(i, data.keys.length), stroke: 'var(--color-white)', strokeWidth: 2 }}
            activeDot={{ r: 6, stroke: 'var(--color-white)', strokeWidth: 2 }}
            connectNulls
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    )
  } else if (chart.kind === 'bar' || chart.kind === 'stacked-bar') {
    const stacked = chart.kind === 'stacked-bar'
    plot = (
      <BarChart data={data.rows} margin={{ top: 16, right: 24, bottom: 8, left: 0 }} barGap={2}>
        {grid}
        {xAxis}
        {yAxis}
        {tooltip}
        {legend}
        {data.keys.map((key, i) => (
          <Bar
            key={key}
            dataKey={key}
            name={chart.series ? key : columnLabel(key)}
            stackId={stacked ? 'stack' : undefined}
            fill={colorFor(i, data.keys.length)}
            // A 2px white edge separates stacked segments and neighboring bars.
            stroke="var(--color-white)"
            strokeWidth={stacked ? 2 : 0}
            radius={!stacked || i === data.keys.length - 1 ? [4, 4, 0, 0] : 0}
            maxBarSize={48}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    )
  } else {
    // Pie: the parts of the latest row (the most recent snapshot).
    const latest = data.rows[data.rows.length - 1] ?? {}
    const slices = data.keys
      .map((key, i) => ({ name: chart.series ? key : columnLabel(key), value: latest[key] as Cell, color: colorFor(i, data.keys.length) }))
      .filter((s): s is { name: string; value: number; color: string } => typeof s.value === 'number' && s.value > 0)
    plot = (
      <PieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
        <Tooltip content={(props) => <ChartTooltip {...props} unit={unit} />} isAnimationActive={false} />
        <Legend wrapperStyle={{ fontSize: 13, color: 'var(--color-ink)' }} />
        <Pie data={slices} dataKey="value" nameKey="name" innerRadius="45%" outerRadius="80%" stroke="var(--color-white)" strokeWidth={2} isAnimationActive={false}>
          {slices.map((s) => (
            <PieSlice key={s.name} fill={s.color} />
          ))}
        </Pie>
      </PieChart>
    )
  }

  const latestLabel = chart.kind === 'pie' ? formatCell(data.rows[data.rows.length - 1]?.[chart.x] ?? null, 'date') : null

  return (
    <figure className="chart" aria-label={title}>
      <div className="chart-plot">
        <ResponsiveContainer width="100%" height={height}>
          {plot}
        </ResponsiveContainer>
      </div>
      {latestLabel && <p className="muted small chart-note">Latest snapshot ({latestLabel}).</p>}
      <figcaption className="visually-hidden">{describe(result, chart, data)}</figcaption>
    </figure>
  )
}

export default AnalysisChart
