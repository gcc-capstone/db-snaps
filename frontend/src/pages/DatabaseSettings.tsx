/*
The page for choosing tracked tables and columns, how often to snapshot, and how long to keep them. Saving a stored database sends those choices to the Node server.
*/

import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router'
import type { DatabaseActions } from '../App'
import DiscardSetupButton from '../components/DiscardSetupButton'
import SnapshotTimingFields from '../components/SnapshotTimingFields'
import TablePicker, { type TableSelection } from '../components/TablePicker'
import TrackingModeOptions from '../components/TrackingModeOptions'
import { createTrackedDatabase, saveDatabaseSettings } from '../data/apiClient'
import {
  trackedTablesFor,
  type NewDatabaseState,
  type SnapshotFrequency,
  type SnapshotRetention,
  type TrackingMode,
} from '../data/mockData'
import { sampleTables, type TablePreview, type TrackedTables } from '../data/sampleTables'
import NotFound from './NotFound'

function toSelections(tracked: TrackedTables, tables: TablePreview[]): Record<string, TableSelection> {
  return Object.fromEntries(
    tables.map((t): [string, TableSelection] => [t.name, { tracked: t.name in tracked, columns: tracked[t.name] ?? [] }]),
  )
}

function toTrackedTables(selections: Record<string, TableSelection>): TrackedTables {
  return Object.fromEntries(
    Object.entries(selections)
      .filter(([, selection]) => selection.tracked)
      .map(([table, selection]) => [table, selection.columns]),
  )
}

// Used both to pick a custom selection when creating a database and to edit an existing one.
// New databases get here only by choosing specific tables and columns, so they always use a custom selection.
function DatabaseSettings({ databases, onCreate, onUpdate }: DatabaseActions) {
  const { databaseId } = useParams()
  const navigate = useNavigate()
  const draft = useLocation().state as NewDatabaseState | null
  const existing = databases.find((d) => d.id === databaseId)
  const isNew = databaseId === undefined
  const [frequency, setFrequency] = useState<SnapshotFrequency>(existing?.frequency ?? draft?.frequency ?? 'monthly')
  const [retention, setRetention] = useState<SnapshotRetention>(existing?.retention ?? draft?.retention ?? 'forever')
  const [mode, setMode] = useState<TrackingMode>(existing?.trackingMode ?? 'custom')
  // New databases start with nothing tracked.
  const tables = existing?.tables ?? draft?.tables ?? sampleTables
  const [selections, setSelections] = useState(() => toSelections(existing?.trackedTables ?? {}, existing?.tables ?? draft?.tables ?? sampleTables))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Set once, so picking an option card doesn't fold the picker away while it is being used.
  const [customStartsOpen] = useState(mode === 'custom')

  if (isNew && !draft) return <Navigate to="/databases/new" replace />
  if (!isNew && !existing) return <NotFound />

  const name = existing?.name ?? draft?.name

  // Switching an existing database to on-demand keeps what it already tracks, so its analyses keep working.
  const handleModeChange = (next: Exclude<TrackingMode, 'custom'>) => {
    setMode(next)
    if (next === 'all') setSelections(toSelections(trackedTablesFor('all', tables), tables))
  }

  const handlePickerChange = (table: string, selection: TableSelection) => {
    setMode('custom')
    setSelections((current) => ({ ...current, [table]: selection }))
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    const settings = { frequency, retention, trackingMode: mode, trackedTables: toTrackedTables(selections) }
    setSaving(true)
    setError(null)
    try {
      if (existing) {
        await saveDatabaseSettings(existing, settings)
        onUpdate({ ...existing, ...settings })
        navigate(`/databases/${existing.id}`)
      } else if (draft) {
        const database = await createTrackedDatabase(draft, settings)
        onCreate(database)
        navigate(`/databases/${database.id}`)
      }
    } catch (caught) {
      setSaving(false)
      setError((caught as Error).message)
    }
  }

  const picker = (
    <>
      <p className="muted">
        Pick the tables to include in each snapshot, then the columns to keep from each one. A few sample rows are
        shown to help you choose.
      </p>
      <TablePicker tables={tables} selections={selections} onChange={handlePickerChange} />
    </>
  )

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <p className="eyebrow">{isNew ? 'Step 2 of 2 · Custom selection' : name}</p>
          <h1>{isNew ? `Set Up Snapshots for ${name}` : 'Database Settings'}</h1>
          <p className="muted">Choose what data each snapshot includes, how often snapshots are taken, and how long they are kept.</p>
        </div>
      </div>

      <form className="stack" onSubmit={handleSave}>
        {isNew ? (
          <section className="panel">
            <h2>Tables and Columns</h2>
            <p className="small">
              <Link to="/databases/new/tracking" state={{ ...draft, frequency, retention }}>← Back to simple options</Link>
              <span className="muted"> · track everything or as needed</span>
            </p>
            {picker}
          </section>
        ) : (
          <section className="panel form">
            <h2>What to Track</h2>
            <TrackingModeOptions value={mode} onChange={handleModeChange} isNew={false} />
            {mode === 'custom' && (
              <p className="muted small">Using a custom selection of tables and columns. Change it below.</p>
            )}
            <details className="schema" open={customStartsOpen}>
              <summary>Choose specific tables and columns</summary>
              <div className="tracked-tables">{picker}</div>
            </details>
          </section>
        )}

        <SnapshotTimingFields
          frequency={frequency}
          retention={retention}
          onFrequencyChange={setFrequency}
          onRetentionChange={setRetention}
        />

        <div className="row save-bar">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? 'Saving…' : isNew ? 'Create Database' : 'Save Settings'}
          </button>
          {error && <p className="message message-error">{error}</p>}
          {existing ? (
            <Link to={`/databases/${existing.id}`} className="btn btn-secondary">
              Cancel
            </Link>
          ) : (
            <DiscardSetupButton databaseName={name ?? 'this database'} />
          )}
        </div>
      </form>
    </main>
  )
}

export default DatabaseSettings
