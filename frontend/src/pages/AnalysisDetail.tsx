import { useParams } from 'react-router'
import AnalysisChart from '../components/AnalysisChart'
import { toSeries } from '../data/analysisResult'
import { analysisTypes, formatValue, frequencyLabels, type TrackedDatabase } from '../data/mockData'
import NotFound from './NotFound'

function AnalysisDetail({ databases }: { databases: TrackedDatabase[] }) {
  const { databaseId, analysisId } = useParams()
  const database = databases.find((d) => d.id === databaseId)
  const analysis = database?.analyses.find((a) => a.id === analysisId)

  if (!database || !analysis) return <NotFound />

  const type = analysisTypes.find((t) => t.id === analysis.typeId)
  const points = analysis.result ? toSeries(analysis.result, analysis.chart) : []
  const unit = analysis.chart.unit ?? ''
  const values = points.map((p) => p.value)
  const summary = [
    { label: 'Latest', value: values[values.length - 1] },
    { label: 'Highest', value: Math.max(...values) },
    { label: 'Lowest', value: Math.min(...values) },
  ]

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <p className="eyebrow">{type?.name}</p>
          <h1>{analysis.title}</h1>
        </div>
      </div>
      {type && <p className="muted">{type.description}</p>}

      {points.length === 0 ? (
        <div className="panel empty-state">
          <h3>No data yet</h3>
          <p className="muted">
            This analysis fills in as snapshots are taken. The first one runs on the{' '}
            {frequencyLabels[database.frequency].toLowerCase()} schedule.
          </p>
        </div>
      ) : (
        <div className="stack">
          <div className="stats">
            {summary.map((item) => (
              <div className="stat" key={item.label}>
                <span className="stat-label">{item.label}</span>
                <span className="stat-value">{formatValue(item.value, unit)}</span>
              </div>
            ))}
          </div>

          <section className="panel">
            <h2>Over Time</h2>
            {analysis.result && <AnalysisChart result={analysis.result} chart={analysis.chart} title={analysis.title} />}
          </section>

          <section className="panel">
            <h2>Data</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Year</th>
                    <th>Value</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((point, i) => {
                    const change = i === 0 ? null : point.value - points[i - 1].value
                    return (
                      <tr key={point.label}>
                        <td>{point.label}</td>
                        <td>{formatValue(point.value, unit)}</td>
                        <td>{change === null ? '—' : `${change > 0 ? '+' : ''}${change.toLocaleString()}`}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

export default AnalysisDetail
