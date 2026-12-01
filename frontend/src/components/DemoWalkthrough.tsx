import { Link } from 'react-router'
import type { TrackedDatabase } from '../data/mockData'

type DemoWalkthroughProps = {
  databases: TrackedDatabase[]
}

// Short checklist so testers can drive the dummy-data → SQLite → schedule → observe flow.
function DemoWalkthrough({ databases }: DemoWalkthroughProps) {
  const backendDb = [...databases].reverse().find((d) => d.backendId)
  const hasBackend = Boolean(backendDb)
  const hasSnapshots = (backendDb?.snapshotCount ?? 0) > 0
  const hasHistory = (backendDb?.snapshotCount ?? 0) > 1
  const hasAnalysis = (backendDb?.analyses.length ?? 0) > 0

  const steps = [
    {
      done: hasBackend,
      title: 'Connect demo data',
      detail: 'Add a database with a gdrive://motus-demo/… connection string.',
      action: hasBackend ? null : { to: '/databases/new', label: 'Add database' },
    },
    {
      done: hasSnapshots,
      title: 'First snapshot',
      detail: 'Created automatically when the database is saved.',
      action: null,
    },
    {
      done: hasBackend,
      title: 'Choose frequency',
      detail: 'Daily, weekly, monthly, or yearly — editable anytime in settings.',
      action: backendDb ? { to: `/databases/${backendDb.id}/settings`, label: 'Open settings' } : null,
    },
    {
      done: hasHistory,
      title: 'Fast-forward time',
      detail: 'On the database page, advance the schedule to take future snapshots with changing data.',
      action: backendDb ? { to: `/databases/${backendDb.id}`, label: 'Open database' } : null,
    },
    {
      done: hasHistory,
      title: 'Observe changes',
      detail: 'Compare snapshot history, then add an analysis query to chart the trend.',
      action: backendDb
        ? {
            to: hasAnalysis ? `/databases/${backendDb.id}/snapshots` : `/databases/${backendDb.id}/analyses/new`,
            label: hasAnalysis ? 'View snapshots' : 'Add analysis',
          }
        : null,
    },
  ]

  return (
    <section className="panel demo-walkthrough">
      <h2>End-to-end demo</h2>
      <p className="muted">
        Walk through connecting sample folder data, scheduling snapshots, simulating the future, and reading the
        history from SQLite.
      </p>
      <ol className="demo-steps">
        {steps.map((step) => (
          <li key={step.title} className={step.done ? 'demo-step demo-step-done' : 'demo-step'}>
            <div>
              <strong>{step.title}</strong>
              <p className="muted small">{step.detail}</p>
            </div>
            {step.action && (
              <Link to={step.action.to} className="btn btn-secondary btn-sm">
                {step.action.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

export default DemoWalkthrough
