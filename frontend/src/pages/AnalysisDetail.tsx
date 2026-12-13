import { lazy, Suspense } from 'react'
import { Link, useParams } from 'react-router'
import ResultTable from '../components/ResultTable'
import { buildAnalysisSql } from '../data/analysisQueries'
import {
  availableKinds,
  chartKindLabels,
  fitChartConfig,
  formatValue,
  hasChart,
  toSeries,
  type AnalysisResult,
  type ChartConfig,
} from '../data/analysisResult'
import { analysisTypes, frequencyLabels, type Analysis, type TrackedDatabase } from '../data/mockData'
import type { QueryError } from '../data/queryRunner'
import { useAnalysisResult } from '../data/useAnalysisResult'
import NotFound from './NotFound'

// The chart library is large, so it loads only when a chart is first shown.
const AnalysisChart = lazy(() => import('../components/AnalysisChart'))

type AnalysisDetailProps = {
  databases: TrackedDatabase[]
  onUpdate: (database: TrackedDatabase) => void
}

function AnalysisDetail({ databases, onUpdate }: AnalysisDetailProps) {
  const { databaseId, analysisId } = useParams()
  const database = databases.find((d) => d.id === databaseId)
  const analysis = database?.analyses.find((a) => a.id === analysisId)

  if (!database || !analysis) return <NotFound />
  return <AnalysisView key={analysis.id} database={database} analysis={analysis} onUpdate={onUpdate} />
}

type AnalysisViewProps = {
  database: TrackedDatabase
  analysis: Analysis
  onUpdate: (database: TrackedDatabase) => void
}

function AnalysisView({ database, analysis, onUpdate }: AnalysisViewProps) {
  const run = useAnalysisResult(database, analysis)
  const type = analysisTypes.find((t) => t.id === analysis.typeId)

  const saveChart = (chart: ChartConfig) =>
    onUpdate({ ...database, analyses: database.analyses.map((a) => (a.id === analysis.id ? { ...a, chart } : a)) })

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <p className="eyebrow">{type?.name}</p>
          <h1>{analysis.title}</h1>
        </div>
      </div>
      {type && <p className="muted">{type.description}</p>}

      {run.status === 'loading' && (
        <div className="panel empty-state" role="status">
          <p className="muted">Running the analysis on this database's snapshots…</p>
        </div>
      )}
      {run.status === 'error' && <AnalysisError error={run.error} database={database} onRetry={run.retry} />}
      {run.status === 'ready' && run.result.rows.length === 0 && <NoRows analysis={analysis} />}
      {run.status === 'ready' && run.result.rows.length > 0 && (
        <AnalysisResults analysis={analysis} result={run.result} onChartChange={saveChart} />
      )}

      <QueryDetails database={database} analysis={analysis} />
    </main>
  )
}

function AnalysisResults({ analysis, result, onChartChange }: { analysis: Analysis; result: AnalysisResult; onChartChange: (chart: ChartConfig) => void }) {
  // A saved chart that no longer matches the result's columns is re-inferred, keeping the chosen kind.
  const chart = fitChartConfig(result, analysis.chart)
  const unit = chart.unit ?? ''
  // Stats come from the chart's first y column. Charts split into series have no single line to summarize.
  const values = toSeries(result, chart).map((p) => p.value)
  const summary =
    values.length === 0
      ? []
      : [
          { label: 'Latest', value: values[values.length - 1] },
          { label: 'Highest', value: Math.max(...values) },
          { label: 'Lowest', value: Math.min(...values) },
        ]
  const kinds = availableKinds(chart)

  return (
    <div className="stack">
      {summary.length > 0 && (
        <div className="stats">
          {summary.map((item) => (
            <div className="stat" key={item.label}>
              <span className="stat-label">{item.label}</span>
              <span className="stat-value">{formatValue(item.value, unit)}</span>
            </div>
          ))}
        </div>
      )}

      {hasChart(chart) && (
        <section className="panel">
          <div className="row panel-heading-row">
            <h2>Over Time</h2>
            {kinds.length > 1 && (
              <div className="chart-kinds" role="group" aria-label="Chart type">
                {kinds.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className={`btn btn-sm ${chart.kind === kind ? 'btn-primary' : 'btn-secondary'}`}
                    aria-pressed={chart.kind === kind}
                    onClick={() => onChartChange({ ...chart, kind })}
                  >
                    {chartKindLabels[kind]}
                  </button>
                ))}
              </div>
            )}
          </div>
          <Suspense fallback={<p className="muted" role="status">Loading chart…</p>}>
            <AnalysisChart result={result} chart={chart} title={analysis.title} />
          </Suspense>
        </section>
      )}

      <section className="panel">
        <h2>Data</h2>
        <ResultTable result={result} chart={chart} caption={`${analysis.title} data`} />
      </section>
    </div>
  )
}

const errorTitles: Record<QueryError['kind'], string> = {
  setup: 'This analysis needs setting up',
  invalid: 'This query cannot run',
  query: 'The query failed',
  timeout: 'The query took too long',
  'no-snapshots': 'No data yet',
}

function AnalysisError({ error, database, onRetry }: { error: QueryError; database: TrackedDatabase; onRetry: () => void }) {
  if (error.kind === 'no-snapshots') {
    return (
      <div className="panel empty-state">
        <h3>No data yet</h3>
        <p className="muted">
          This analysis fills in as snapshots are taken. The first one runs on the{' '}
          {frequencyLabels[database.frequency].toLowerCase()} schedule.
        </p>
      </div>
    )
  }
  // Retrying helps with timeouts and engine errors; setup and validation problems need a change first.
  const canRetry = error.kind === 'timeout' || error.kind === 'query'
  return (
    <div className="panel empty-state" role="alert">
      <h3>{errorTitles[error.kind]}</h3>
      <p className="message message-error">{error.message}</p>
      <div className="row">
        {canRetry && (
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            Try Again
          </button>
        )}
        {error.kind === 'setup' && (
          <Link to={`/databases/${database.id}/settings`} className="btn btn-secondary">
            Database Settings
          </Link>
        )}
      </div>
    </div>
  )
}

// Comparisons need two snapshots; everything else needs one.
function NoRows({ analysis }: { analysis: Analysis }) {
  const compares = analysis.typeId === 'retention' || analysis.typeId === 'change-count'
  return (
    <div className="panel empty-state">
      <h3>No data yet</h3>
      <p className="muted">
        {compares
          ? 'This analysis compares each year with the year before, so it needs snapshots from at least two years.'
          : 'The query ran but returned no rows. Check its filters, or wait for the next snapshot.'}
      </p>
    </div>
  )
}

// The SQL behind the numbers, for anyone who wants to check or reuse it.
function QueryDetails({ database, analysis }: { database: TrackedDatabase; analysis: Analysis }) {
  let sql: string
  try {
    sql = buildAnalysisSql(database, analysis)
  } catch {
    return null
  }
  return (
    <details className="panel query-details">
      <summary>Show the SQL</summary>
      <pre className="sql-preview">
        <code>{sql}</code>
      </pre>
    </details>
  )
}

export default AnalysisDetail
