import { Link, useParams } from 'react-router'
import SimulateTimePanel from '../components/SimulateTimePanel'
import Sparkline from '../components/Sparkline'
import {
  analysisTypes,
  formatValue,
  type Analysis,
  type TrackedDatabase,
} from '../data/mockData'
import NotFound from './NotFound'

function DatabaseDashboard({
  databases,
  onUpdate,
}: {
  databases: TrackedDatabase[]
  onUpdate: (database: TrackedDatabase) => void
}) {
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

      {database.backendId && (
        <div className="stack section">
          <SimulateTimePanel database={database} onUpdate={onUpdate} />
          <section className="panel">
            <h2>What to try next</h2>
            <ol className="demo-steps demo-steps-compact">
              <li className="demo-step demo-step-done">
                <div>
                  <strong>Connected</strong>
                  <p className="muted small">Demo folder data is linked through the Motus backend.</p>
                </div>
              </li>
              <li className={database.snapshotCount > 0 ? 'demo-step demo-step-done' : 'demo-step'}>
                <div>
                  <strong>First snapshot</strong>
                  <p className="muted small">
                    {database.snapshotCount > 0
                      ? `${database.snapshotCount} snapshot${database.snapshotCount === 1 ? '' : 's'} in SQLite.`
                      : 'Use Add Snapshot in the sidebar if create did not finish one.'}
                  </p>
                </div>
                <Link to="snapshots" className="btn btn-secondary btn-sm">View snapshots</Link>
              </li>
              <li className="demo-step demo-step-done">
                <div>
                  <strong>Frequency</strong>
                  <p className="muted small">Change how often scheduled snapshots should run.</p>
                </div>
                <Link to="settings" className="btn btn-secondary btn-sm">Settings</Link>
              </li>
              <li className={database.snapshotCount > 1 ? 'demo-step demo-step-done' : 'demo-step'}>
                <div>
                  <strong>Fast-forward</strong>
                  <p className="muted small">Use Simulate time above, then inspect how rows changed between snapshots.</p>
                </div>
              </li>
              <li className={database.analyses.length > 0 ? 'demo-step demo-step-done' : 'demo-step'}>
                <div>
                  <strong>Chart the change</strong>
                  <p className="muted small">Add a SQL analysis that groups by snapshot_number or snapshot_year.</p>
                </div>
                <Link to="analyses/new" className="btn btn-secondary btn-sm">Add analysis</Link>
              </li>
            </ol>
          </section>
        </div>
      )}

      {database.analyses.length === 0 ? (
        <div className="panel empty-state">
          <h3>No analyses yet</h3>
          <p className="muted">Add an analysis to start seeing how this database changes over time.</p>
          <Link to="analyses/new" className="btn btn-primary">Add Analysis</Link>
        </div>
      ) : (
        <div className="cards">
          {database.analyses.map((analysis) => (
            <AnalysisCard key={analysis.id} analysis={analysis} />
          ))}
        </div>
      )}
    </main>
  )
}

function AnalysisCard({ analysis }: { analysis: Analysis }) {
  const { points, unit } = analysis
  const latest = points[points.length - 1]
  const previous = points[points.length - 2]
  const change = latest && previous ? latest.value - previous.value : 0
  const changeText =
    change === 0 ? 'No change' : `${change > 0 ? '▲' : '▼'} ${Math.abs(change).toLocaleString()}${unit === '%' ? ' pts' : ''}`
  const typeName = analysisTypes.find((type) => type.id === analysis.typeId)?.name

  return (
    <Link to={`analyses/${analysis.id}`} className="card card-link analysis-card">
      <span className="badge">{typeName}</span>
      <h3>{analysis.title}</h3>
      {latest ? (
        <>
          <span className="stat-value">{formatValue(latest.value, unit)}</span>
          <span className="muted small">
            {changeText} since {previous?.label}
          </span>
          <Sparkline points={points} />
        </>
      ) : (
        <p className="muted small">No data yet. Values appear after the first snapshot.</p>
      )}
      <span className="card-action">View data →</span>
    </Link>
  )
}

export default DatabaseDashboard
