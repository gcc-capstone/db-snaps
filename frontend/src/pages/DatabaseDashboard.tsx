import { Link, useParams } from 'react-router'
import Sparkline from '../components/Sparkline'
import { columnLabel, fitChartConfig, formatValue, toSeries, type AnalysisResult } from '../data/analysisResult'
import { analysisTypes, type Analysis, type TrackedDatabase } from '../data/mockData'
import { useAnalysisResult } from '../data/useAnalysisResult'
import NotFound from './NotFound'

function DatabaseDashboard({ databases }: { databases: TrackedDatabase[] }) {
  const { databaseId } = useParams()
  const database = databases.find((d) => d.id === databaseId)

  if (!database) return <NotFound />

  return (
    <main className="page">
      <div className="page-header page-header-spaced">
        <div>
          <p className="eyebrow">{database.engine} · {database.host}</p>
          <h1>{database.name}</h1>
        </div>
      </div>

      {database.analyses.length === 0 ? (
        <div className="panel empty-state">
          <h3>No analyses yet</h3>
          <p className="muted">Add an analysis to start seeing how this database changes over time.</p>
          <Link to="analyses/new" className="btn btn-primary">Add Analysis</Link>
        </div>
      ) : (
        <div className="cards">
          {database.analyses.map((analysis) => (
            <AnalysisCard key={analysis.id} database={database} analysis={analysis} />
          ))}
        </div>
      )}
    </main>
  )
}

function AnalysisCard({ database, analysis }: { database: TrackedDatabase; analysis: Analysis }) {
  const run = useAnalysisResult(database, analysis)
  const typeName = analysisTypes.find((type) => type.id === analysis.typeId)?.name

  return (
    <Link to={`analyses/${analysis.id}`} className="card card-link analysis-card">
      <span className="badge">{typeName}</span>
      <h3>{analysis.title}</h3>
      {run.status === 'loading' && <p className="muted small" role="status">Loading…</p>}
      {run.status === 'error' && (
        <p className="muted small">
          {run.error.kind === 'no-snapshots' ? 'No data yet. Values appear after the first snapshot.' : 'Could not load. Open it for details.'}
        </p>
      )}
      {run.status === 'ready' && <CardSummary analysis={analysis} {...run} />}
      <span className="card-action">View data →</span>
    </Link>
  )
}

// Latest value, change since the previous point, and a sparkline of the chart's first y column.
function CardSummary({ analysis, result }: { analysis: Analysis; result: AnalysisResult }) {
  const chart = fitChartConfig(result, analysis.chart)
  const unit = chart.unit ?? ''
  const points = toSeries(result, chart)
  const latest = points[points.length - 1]
  const previous = points[points.length - 2]

  if (result.rows.length === 0) return <p className="muted small">No data yet. Values appear after the first snapshots.</p>
  // Charts split into series (like every major's share) have no single number to show.
  if (!latest) return <p className="muted small">{chart.series ? `Breakdown by ${columnLabel(chart.series).toLowerCase()}` : 'Results ready'}. Open it to see the chart.</p>

  const change = previous ? Math.round((latest.value - previous.value) * 10) / 10 : 0
  const changeText =
    change === 0 ? 'No change' : `${change > 0 ? '▲' : '▼'} ${Math.abs(change).toLocaleString()}${unit === '%' ? ' pts' : ''}`
  return (
    <>
      <span className="stat-value">{formatValue(latest.value, unit)}</span>
      <span className="muted small">{previous ? `${changeText} since ${previous.label}` : `As of ${latest.label}`}</span>
      <Sparkline points={points} />
    </>
  )
}

export default DatabaseDashboard