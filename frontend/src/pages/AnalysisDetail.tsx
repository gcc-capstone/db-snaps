import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import LineChart from '../components/LineChart'
import { maxTitleLength, suggestTitle } from '../data/analysisNames'
import { analysisTypes, formatValue, frequencyLabels, type TrackedDatabase } from '../data/mockData'
import NotFound from './NotFound'

function AnalysisDetail({ databases, onUpdate }: { databases: TrackedDatabase[]; onUpdate: (database: TrackedDatabase) => void }) {
  const { databaseId, analysisId } = useParams()
  const database = databases.find((d) => d.id === databaseId)
  const analysis = database?.analyses.find((a) => a.id === analysisId)
  // The name is edited in place; draft is null while it is just displayed.
  const [draft, setDraft] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)

  if (!database || !analysis) return <NotFound />

  const type = analysisTypes.find((t) => t.id === analysis.typeId)

  const saveName = (event: FormEvent) => {
    event.preventDefault()
    const name = (draft ?? '').trim()
    if (name === '') {
      setNameError('Enter a name.')
      return
    }
    onUpdate({ ...database, analyses: database.analyses.map((a) => (a.id === analysis.id ? { ...a, title: name } : a)) })
    setDraft(null)
    setNameError(null)
  }
  const values = analysis.points.map((p) => p.value)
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
          {draft === null ? (
            <div className="title-row">
              <h1>{analysis.title}</h1>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setDraft(analysis.title)
                  setNameError(null)
                }}
              >
                Rename
              </button>
            </div>
          ) : (
            <form onSubmit={saveName} className="rename-form">
              <label htmlFor="rename-analysis" className="visually-hidden">Analysis name</label>
              <div className="row">
                <input
                  id="rename-analysis"
                  value={draft}
                  maxLength={maxTitleLength}
                  onChange={(e) => setDraft(e.target.value)}
                  autoFocus
                />
                <button type="submit" className="btn btn-primary btn-sm">Save</button>
                {analysis.query && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setDraft(suggestTitle(analysis.query!) || draft)}
                  >
                    Suggest a name
                  </button>
                )}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDraft(null)}>Cancel</button>
              </div>
              {nameError && <p className="message message-error" role="alert">{nameError}</p>}
            </form>
          )}
        </div>
      </div>
      {type && <p className="muted">{type.description}</p>}

      {analysis.points.length === 0 ? (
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
                <span className="stat-value">{formatValue(item.value, analysis.unit)}</span>
              </div>
            ))}
          </div>

          <section className="panel">
            <h2>Over Time</h2>
            <LineChart analysis={analysis} />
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
                  {analysis.points.map((point, i) => {
                    const change = i === 0 ? null : point.value - analysis.points[i - 1].value
                    return (
                      <tr key={point.label}>
                        <td>{point.label}</td>
                        <td>{formatValue(point.value, analysis.unit)}</td>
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
