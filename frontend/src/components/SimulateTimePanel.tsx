import { useState } from 'react'
import { Link } from 'react-router'
import { applyTimeSimulation, demoJumpPeriods } from '../data/apiClient'
import { frequencyLabels, type TrackedDatabase } from '../data/mockData'

type SimulateTimePanelProps = {
  database: TrackedDatabase
  onUpdate: (database: TrackedDatabase) => void
}

// Fast-forwards a backend database through its snapshot schedule with evolving demo data.
function SimulateTimePanel({ database, onUpdate }: SimulateTimePanelProps) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (!database.backendId) return null

  const jumpPeriods = demoJumpPeriods(database.frequency)
  const jumpLabel =
    database.frequency === 'yearly'
      ? 'Jump 5 years'
      : database.frequency === 'monthly'
        ? 'Jump 12 months'
        : database.frequency === 'weekly'
          ? 'Jump 12 weeks'
          : 'Jump 12 days'

  const run = async (periods: number, label: string) => {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      const updated = await applyTimeSimulation(database, periods)
      onUpdate(updated)
      const until = updated.lastSnapshotAt
        ? new Date(updated.lastSnapshotAt).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })
        : 'now'
      setMessage(`${label}: ${periods} scheduled snapshot${periods === 1 ? '' : 's'} taken. Clock is at ${until} UTC.`)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel simulate-panel">
      <div className="simulate-header">
        <div>
          <h2>Simulate time</h2>
          <p className="muted">
            Fast-forward the {frequencyLabels[database.frequency].toLowerCase()} schedule. Each step evolves the demo
            source data, takes a scheduled snapshot, and updates analyses that use SQL.
          </p>
        </div>
      </div>

      <div className="row simulate-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(1, 'Advanced 1 period')}>
          {busy ? 'Simulating…' : 'Advance 1 period'}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void run(5, 'Advanced 5 periods')}>
          Advance 5 periods
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(jumpPeriods, jumpLabel)}>
          {jumpLabel}
        </button>
        <Link to={`/databases/${database.id}/snapshots`} className="btn btn-secondary">
          View snapshots
        </Link>
      </div>

      {message && (
        <p className="message message-success" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="message message-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}

export default SimulateTimePanel
