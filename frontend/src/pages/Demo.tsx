import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Link } from 'react-router'
import type { DatabaseActions } from '../App'
import { fastForward, fastForwardUnits, listSnapshots, type FastForwardUnit } from '../data/apiClient'
import type { TrackedDatabase } from '../data/mockData'

type Box = { x: number; y: number; width: number; height: number }
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const storageKey = 'motus-add-demo-box'
const minWidth = 280
const minHeight = 240
const defaultWidth = 360
const defaultHeight = 560

const edges: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

function defaultBox(): Box {
  const width = defaultWidth
  const height = Math.min(defaultHeight, window.innerHeight - 96)
  return { x: Math.max(16, window.innerWidth - width - 24), y: 72, width, height }
}

function readBox(): Box {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (!parsed || typeof parsed !== 'object') return defaultBox()
    const box = parsed as Partial<Box>
    const { x, y, width, height } = box
    if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return defaultBox()
    if (![x, y, width, height].every(Number.isFinite)) return defaultBox()
    return clampBox({ x, y, width, height })
  } catch {
    return defaultBox()
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function clampBox(box: Box): Box {
  const width = clamp(box.width, minWidth, Math.max(minWidth, window.innerWidth - 16))
  const height = clamp(box.height, minHeight, Math.max(minHeight, window.innerHeight - 16))
  return {
    width,
    height,
    x: clamp(box.x, 8, Math.max(8, window.innerWidth - width - 8)),
    y: clamp(box.y, 8, Math.max(8, window.innerHeight - height - 8)),
  }
}

function Demo({ databases, onUpdate }: Pick<DatabaseActions, 'databases' | 'onUpdate'>) {
  const stored = databases.filter((database) => database.backendId)
  const [box, setBox] = useState<Box>(readBox)
  const [databaseId, setDatabaseId] = useState(stored[0]?.id ?? '')
  const [amount, setAmount] = useState('4')
  const [unit, setUnit] = useState<FastForwardUnit>('weeks')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const selected = stored.find((database) => database.id === databaseId) ?? stored[0]
  const parsedAmount = Number(amount)
  const amountError = !Number.isInteger(parsedAmount) || parsedAmount < 1

  const storedKey = stored.map((database) => database.id).join(',')
  useEffect(() => {
    if (!databaseId && stored[0]) setDatabaseId(stored[0].id)
  }, [databaseId, stored, storedKey])

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(box))
  }, [box])

  const startResize = (edge: Edge, event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startY = event.clientY
    const start = box
    const move = (pointer: PointerEvent) => {
      const dx = pointer.clientX - startX
      const dy = pointer.clientY - startY
      let next = { ...start }
      if (edge.includes('e')) next.width = start.width + dx
      if (edge.includes('s')) next.height = start.height + dy
      if (edge.includes('w')) {
        next.width = start.width - dx
        next.x = start.x + start.width - next.width
      }
      if (edge.includes('n')) {
        next.height = start.height - dy
        next.y = start.y + start.height - next.height
      }
      setBox(clampBox(next))
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  const startMove = (event: ReactPointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button, a, input, select')) return
    const startX = event.clientX
    const startY = event.clientY
    const start = box
    const move = (pointer: PointerEvent) => {
      setBox(clampBox({ ...start, x: start.x + pointer.clientX - startX, y: start.y + pointer.clientY - startY }))
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }

  const jump = async () => {
    if (!selected?.backendId || amountError || busy) return
    setBusy(true)
    setMessage(null)
    setError(null)
    try {
      const result = await fastForward(selected.backendId, parsedAmount, unit)
      const snapshots = await listSnapshots(selected.backendId)
      const latest = snapshots.find((snapshot) => snapshot.status === 'complete')
      const updated: TrackedDatabase = {
        ...selected,
        snapshots,
        snapshotCount: snapshots.length,
        lastSnapshotAt: latest?.takenAt ?? null,
      }
      onUpdate(updated)
      const when = new Date(result.simulatedNow).toLocaleString()
      const limited = result.limited ? ' The jump stopped at 1,000 snapshots. Run it again to continue.' : ''
      const failure = result.failure ? ` One snapshot failed: ${result.failure}` : ''
      setMessage(`Stored ${result.created} scheduled snapshot${result.created === 1 ? '' : 's'}. The demo clock is ${when}.${limited}${failure}`)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Demo</p>
          <h1>Fast-forward snapshots</h1>
          <p className="muted">The controls stay in the floating box. Drag its title to move it, and drag an edge to change its size.</p>
        </div>
      </div>

      <aside className="demo-box" style={{ left: box.x, top: box.y, width: box.width, height: box.height }} aria-label="Demo guide">
        <header className="demo-box-title" onPointerDown={startMove}>
          <strong>Demo</strong>
          <span>Drag to move</span>
        </header>
        <div className="demo-box-body">
          <ol className="demo-steps">
            <li>
              <strong>Connect a database.</strong> Open <Link to="/databases/new">Add a database</Link>. Use{' '}
              <code>gdrive://motus-demo/students</code> or <code>gdrive://motus-demo/employees</code>, test the connection, then choose what to track and how often snapshots are taken. Creating it stores the database in SQLite and takes the first snapshot. The Node server must be running (<code>npm start</code> in <code>backend/</code>).
            </li>
            <li>
              <strong>Fast-forward.</strong> Come back here, choose that database, and enter how far to jump. This takes the scheduled snapshots that would have been stored over that time. One jump stops after 1,000 snapshots.
            </li>
            <li>
              <strong>View analyses.</strong> Open the database and choose Add Analysis. A built-in chart, such as Record Count, runs against the snapshots in SQLite. View Snapshots lists each stored copy.
            </li>
          </ol>

          {stored.length === 0 ? (
            <p className="message message-error">No stored database yet. Connect one first, then return to this page.</p>
          ) : (
            <form
              className="demo-jump"
              onSubmit={(event) => {
                event.preventDefault()
                void jump()
              }}
            >
              <label className="field">
                <span className="field-label">Database</span>
                <select value={selected?.id ?? ''} onChange={(event) => setDatabaseId(event.target.value)}>
                  {stored.map((database) => (
                    <option key={database.id} value={database.id}>
                      {database.name} ({database.snapshotCount} snapshots)
                    </option>
                  ))}
                </select>
              </label>
              <div className="demo-jump-row">
                <label className="field">
                  <span className="field-label">Amount</span>
                  <input value={amount} inputMode="numeric" onChange={(event) => setAmount(event.target.value)} />
                </label>
                <label className="field">
                  <span className="field-label">Unit</span>
                  <select value={unit} onChange={(event) => setUnit(event.target.value as FastForwardUnit)}>
                    {fastForwardUnits.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy || amountError || !selected}>
                {busy ? 'Fast-forwarding…' : 'Fast-forward'}
              </button>
              {amountError && <p className="message message-error">Enter a whole number of {unit}.</p>}
              {error && <p className="message message-error">{error}</p>}
              {message && <p className="message message-success">{message}</p>}
              {selected && (
                <p className="demo-links">
                  <Link to={`/databases/${selected.id}`}>View analyses</Link>
                  <Link to={`/databases/${selected.id}/analyses/new`}>Add an analysis</Link>
                  <Link to={`/databases/${selected.id}/snapshots`}>View snapshots</Link>
                </p>
              )}
            </form>
          )}
        </div>
        {edges.map((edge) => (
          <button
            key={edge}
            type="button"
            className={`demo-box-edge demo-box-edge-${edge}`}
            aria-label={`Resize ${edge}`}
            onPointerDown={(event) => startResize(edge, event)}
          />
        ))}
      </aside>
    </main>
  )
}

export default Demo
