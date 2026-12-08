import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { Link, matchPath, useLocation } from 'react-router'
import {
  demoConnections,
  fastForward,
  fastForwardUnits,
  maxFastForwardAmount,
  resetDemoData,
  type FastForwardResult,
  type FastForwardUnit,
} from '../data/apiClient'
import { demoPlan } from '../data/demoPlan'
import { useDemoObserved, type DemoObserved } from '../data/demoProgress'
import { frequencyLabels, retentionLabels, type TrackedDatabase, type TrackingMode } from '../data/mockData'
// A floating helper for presentations. It is deliberately styled unlike the rest of the site: it lists the steps to
// follow and, once a snapshot exists, lets the presenter move the demo clock forward to see how snapshots change.

type DemoGuideProps = {
  databases: TrackedDatabase[]
  // Re-reads one backend database after its snapshots changed.
  onReload: (backendId: string) => Promise<void>
}

type Position = { x: number; y: number }
// height is null until the panel is resized vertically; it then grows with its content, up to the window.
type Saved = Position & { collapsed: boolean; width: number; height: number | null }

// Sides of the panel that can be dragged; corners combine two (for example "se" is bottom-right).
type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const edges: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

// Bump the version when the default size changes, so saved layouts from the old size do not linger.
const storageKey = 'motus-demo-guide-v2'
const defaultWidth = 260
const minWidth = 220
const maxWidth = 760
const minHeight = 120
const headerHeight = 32
const edge = 8
const keyboardStep = 16

const arrows: Record<string, Position> = {
  ArrowLeft: { x: -keyboardStep, y: 0 },
  ArrowRight: { x: keyboardStep, y: 0 },
  ArrowUp: { x: 0, y: -keyboardStep },
  ArrowDown: { x: 0, y: keyboardStep },
}

function limitWidth(width: number): number {
  return Math.max(Math.min(minWidth, window.innerWidth - 2 * edge), Math.min(width, maxWidth, window.innerWidth - 2 * edge))
}

function limitHeight(height: number): number {
  return Math.max(Math.min(minHeight, window.innerHeight - 2 * edge), Math.min(height, window.innerHeight - 2 * edge))
}

// Keeps the header on screen so the panel can always be grabbed again.
function clamp(position: Position, width: number): Position {
  const maxX = Math.max(edge, window.innerWidth - Math.min(width, window.innerWidth) - edge)
  const maxY = Math.max(edge, window.innerHeight - headerHeight - edge)
  return {
    x: Math.min(Math.max(edge, position.x), maxX),
    y: Math.min(Math.max(edge, position.y), maxY),
  }
}

function loadSaved(): Saved {
  let width = defaultWidth
  let height: number | null = null
  let position: Position | null = null
  let collapsed = false
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (parsed && typeof parsed === 'object') {
      const saved = parsed as Partial<Saved>
      if (typeof saved.width === 'number') width = saved.width
      if (typeof saved.height === 'number') height = saved.height
      if (typeof saved.x === 'number' && typeof saved.y === 'number') position = { x: saved.x, y: saved.y }
      collapsed = saved.collapsed === true
    }
  } catch {
    // Unreadable saved state falls back to the defaults.
  }
  width = limitWidth(width)
  return {
    ...clamp(position ?? { x: window.innerWidth - width - 16, y: 64 }, width),
    collapsed,
    width,
    height: height === null ? null : limitHeight(height),
  }
}

function save(saved: Saved) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(saved))
  } catch {
    // Storage can be unavailable (private mode); the panel just forgets its position.
  }
}

type Step = { title: string; detail: string; done: boolean; to?: string }

// One line of the "enter this" checklist: what the plan wants, what the form has, and whether they agree.
type Check = {
  label: string
  expected: string
  actual: string
  // "pending" is nothing entered yet; "wrong" is something entered that differs from the plan.
  status: 'ok' | 'pending' | 'wrong'
  copy?: string
}

const trackingLabels: Record<TrackingMode, string> = {
  all: 'Track everything',
  'on-demand': 'Track as needed',
  custom: 'Custom selection',
}

function compare(label: string, expected: string, actual: string, copy?: string): Check {
  const entered = actual.trim()
  return { label, expected, actual: entered, status: entered === expected ? 'ok' : entered === '' ? 'pending' : 'wrong', copy }
}

// Checks the Add Database pages against the plan, or null when the current page is not one of them.
function checksFor(path: string, observed: DemoObserved): { title: string; checks: Check[]; allOk: string; otherwise: string } | null {
  if (path === '/databases/new' && observed.connect) {
    const { name, connectionString, tested } = observed.connect
    return {
      title: 'Enter on this page',
      checks: [
        compare('Name', demoPlan.name, name, demoPlan.name),
        compare('Connection', demoPlan.connectionString, connectionString, demoPlan.connectionString),
        {
          label: 'Test Connection',
          expected: 'passes',
          actual: tested ? 'passed' : '',
          status: tested ? 'ok' : 'pending',
        },
      ],
      allOk: 'All match. Press Create.',
      otherwise: 'Username and password: leave blank.',
    }
  }
  if (path === '/databases/new/tracking' && observed.tracking) {
    const { mode, frequency, retention } = observed.tracking
    return {
      title: 'Choose on this page',
      checks: [
        compare('Track', trackingLabels[demoPlan.trackingMode], trackingLabels[mode]),
        compare('How often', frequencyLabels[demoPlan.frequency], frequencyLabels[frequency]),
        compare('Keep for', retentionLabels[demoPlan.retention], retentionLabels[retention]),
      ],
      allOk: 'All match. Press Create Database.',
      otherwise: 'Change the marked values.',
    }
  }
  return null
}

const checkMarks: Record<Check['status'], string> = { ok: '✓', pending: '·', wrong: '✗' }

function DemoGuide({ databases, onReload }: DemoGuideProps) {
  const location = useLocation()
  const observed = useDemoObserved()
  const [saved, setSaved] = useState(loadSaved)
  const [viewportHeight, setViewportHeight] = useState(window.innerHeight)
  const drag = useRef<{ dx: number; dy: number } | null>(null)
  const resize = useRef<{ edge: Edge; startX: number; startY: number; box: Position & { width: number; height: number } } | null>(null)
  const panelRef = useRef<HTMLElement>(null)
  const savedRef = useRef(saved)
  savedRef.current = saved

  const [pickedId, setPickedId] = useState<string | null>(null)
  const [amount, setAmount] = useState('1')
  const [unit, setUnit] = useState<FastForwardUnit>('months')
  const [busy, setBusy] = useState<'forward' | 'reset' | null>(null)
  const [result, setResult] = useState<FastForwardResult | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)

  const { collapsed } = saved
  const update = useCallback((next: Saved) => {
    setSaved(next)
    save(next)
  }, [])

  // Keep the panel reachable when the window shrinks.
  useEffect(() => {
    const onResize = () => {
      setViewportHeight(window.innerHeight)
      setSaved((current) => {
        const width = limitWidth(current.width)
        return {
          ...current,
          ...clamp(current, width),
          width,
          height: current.height === null ? null : limitHeight(current.height),
        }
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (copied === null) return
    const timer = window.setTimeout(() => setCopied(null), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  const backendDatabases = databases.filter((d) => d.backendId)
  const routeId = matchPath('/databases/:databaseId/*', location.pathname)?.params.databaseId
  const routeDatabase = backendDatabases.find((d) => d.id === routeId)
  const selected = routeDatabase ?? backendDatabases.find((d) => d.id === pickedId) ?? backendDatabases[0]
  const hasSnapshot = selected?.snapshots?.some((s) => s.status === 'complete') ?? false

  const steps: Step[] = [
    {
      title: 'Connect a database',
      detail: 'The guide checks what you enter.',
      done: backendDatabases.length > 0,
      to: '/databases/new',
    },
    {
      title: 'Set tracking and schedule',
      detail: 'This takes the first snapshot.',
      done: hasSnapshot,
    },
    {
      title: 'Fast-forward time',
      detail: 'Enter an amount below and press Go.',
      done: selected?.simulatedNow != null,
    },
    {
      title: 'Observe the changes',
      detail: 'View Snapshots, or add an analysis grouped by snapshot_number.',
      done: false,
    },
  ]
  const currentStep = steps.findIndex((step) => !step.done)
  const guidance = checksFor(location.pathname.replace(/\/$/, ''), observed)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
    drag.current = { dx: event.clientX - saved.x, dy: event.clientY - saved.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const { dx, dy } = drag.current
    setSaved((current) => ({ ...current, ...clamp({ x: event.clientX - dx, y: event.clientY - dy }, current.width) }))
  }
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    update(savedRef.current)
  }
  // Arrow keys move the panel; Shift + arrow keys resize it.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = arrows[event.key]
    if (!step || event.target !== event.currentTarget) return
    event.preventDefault()
    if (event.shiftKey) {
      if (collapsed) return
      const width = limitWidth(saved.width + step.x)
      const height = step.y === 0 ? saved.height : limitHeight((saved.height ?? panelRef.current?.offsetHeight ?? minHeight) + step.y)
      update({ ...saved, ...clamp(saved, width), width, height })
      return
    }
    update({ ...saved, ...clamp({ x: saved.x + step.x, y: saved.y + step.y }, saved.width) })
  }

  const startResize = (side: Edge) => (event: PointerEvent<HTMLDivElement>) => {
    const rect = panelRef.current?.getBoundingClientRect()
    if (event.button !== 0 || !rect) return
    resize.current = {
      edge: side,
      startX: event.clientX,
      startY: event.clientY,
      box: { x: saved.x, y: saved.y, width: rect.width, height: rect.height },
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }
  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    const active = resize.current
    if (!active) return
    const dx = event.clientX - active.startX
    const dy = event.clientY - active.startY
    const { x, y, width, height } = active.box
    setSaved((current) => {
      const next = { ...current }
      // East and south grow away from the fixed corner; west and north move the panel along with the edge.
      if (active.edge.includes('e')) next.width = limitWidth(Math.min(width + dx, window.innerWidth - edge - x))
      if (active.edge.includes('w')) {
        next.width = limitWidth(Math.min(width - dx, x + width - edge))
        next.x = x + width - next.width
      }
      if (active.edge.includes('s')) next.height = limitHeight(Math.min(height + dy, window.innerHeight - edge - y))
      if (active.edge.includes('n')) {
        next.height = limitHeight(Math.min(height - dy, y + height - edge))
        next.y = y + height - next.height
      }
      return next
    })
  }
  const endResize = (event: PointerEvent<HTMLDivElement>) => {
    if (!resize.current) return
    resize.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
    update(savedRef.current)
  }

  const parsedAmount = Number(amount)
  const amountError =
    amount.trim() === '' || !Number.isInteger(parsedAmount) || parsedAmount < 1
      ? 'Enter a whole number of 1 or more.'
      : parsedAmount > maxFastForwardAmount[unit]
        ? `At most ${maxFastForwardAmount[unit].toLocaleString()} ${unit} at a time.`
        : null

  const clearMessages = () => {
    setResult(null)
    setNotice(null)
    setError(null)
  }

  const handleFastForward = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected?.backendId || !hasSnapshot || amountError || busy) return
    const backendId = selected.backendId
    clearMessages()
    setConfirmReset(false)
    setBusy('forward')
    try {
      const outcome = await fastForward(backendId, parsedAmount, unit)
      setResult(outcome)
      // The jump is already stored, so a failed refresh is reported on its own.
      await onReload(backendId).catch((reloadError: Error) => {
        setError(`The jump finished, but the page could not refresh. ${reloadError.message}`)
      })
    } catch (jumpError) {
      setError((jumpError as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const handleReset = async () => {
    if (!selected?.backendId || busy) return
    const backendId = selected.backendId
    clearMessages()
    setConfirmReset(false)
    setBusy('reset')
    try {
      const outcome = await resetDemoData(backendId)
      setNotice(
        outcome.removed === 0
          ? 'Nothing to reset: no snapshots were created by fast-forwarding.'
          : `Removed ${outcome.removed.toLocaleString()} fast-forwarded snapshot${outcome.removed === 1 ? '' : 's'}. The demo clock is back to real time.`,
      )
      await onReload(backendId).catch((reloadError: Error) => {
        setError(`The reset finished, but the page could not refresh. ${reloadError.message}`)
      })
    } catch (resetError) {
      setError((resetError as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
    } catch {
      setCopied(null)
    }
  }

  // Without a chosen height the panel fits its content, up to the bottom of the window.
  const bodyMaxHeight = Math.max(160, viewportHeight - saved.y - headerHeight - edge)
  const panelHeight = collapsed || saved.height === null ? undefined : Math.min(saved.height, viewportHeight - saved.y - edge)

  return (
    <aside
      ref={panelRef}
      className={collapsed ? 'demo-guide demo-guide-collapsed' : 'demo-guide'}
      style={{ left: saved.x, top: saved.y, width: collapsed ? undefined : saved.width, height: panelHeight }}
      aria-label="Demo guide"
    >
      {!collapsed &&
        edges.map((side) => (
          <div
            key={side}
            className={`demo-guide-resize demo-guide-resize-${side}`}
            onPointerDown={startResize(side)}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            aria-hidden="true"
          />
        ))}
      <div
        className="demo-guide-header"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        tabIndex={0}
        title="Drag to move, or focus and use the arrow keys. Drag an edge to resize, or hold Shift with the arrow keys."
      >
        <span className="demo-guide-badge">Demo guide</span>
        <button
          type="button"
          className="demo-guide-toggle"
          onClick={() => update({ ...saved, collapsed: !collapsed })}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand demo guide' : 'Collapse demo guide'}
        >
          {collapsed ? '+' : '–'}
        </button>
      </div>

      {!collapsed && (
        <div className="demo-guide-body" style={panelHeight === undefined ? { maxHeight: bodyMaxHeight } : undefined}>
          <ol className="demo-guide-steps">
            {steps.map((step, index) => {
              const current = index === currentStep
              const state = step.done ? ' demo-guide-step-done' : current ? ' demo-guide-step-current' : ''
              return (
                <li key={step.title} className={`demo-guide-step${state}`}>
                  <strong>{step.title}</strong>
                  {current && (
                    <span>
                      {step.detail}
                      {step.to && location.pathname !== step.to && (
                        <>
                          {' '}
                          <Link to={step.to}>Open it →</Link>
                        </>
                      )}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>

          {guidance && (
            <div className="demo-guide-checks" aria-live="polite">
              <p className="demo-guide-checks-title">{guidance.title}</p>
              <ul>
                {guidance.checks.map((check) => (
                  <li key={check.label} className={`demo-guide-check demo-guide-check-${check.status}`}>
                    <span className="demo-guide-check-mark" aria-label={check.status === 'ok' ? 'matches' : check.status === 'wrong' ? 'does not match' : 'not done yet'}>
                      {checkMarks[check.status]}
                    </span>
                    <div>
                      <span>{check.label}</span> <code>{check.expected}</code>
                      {check.status === 'wrong' && <em>you have: {check.actual}</em>}
                    </div>
                    {check.copy && check.status !== 'ok' && (
                      <button type="button" className="demo-guide-button" onClick={() => void copy(check.copy!)}>
                        {copied === check.copy ? 'Copied' : 'Copy'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="demo-guide-checks-note">
                {guidance.checks.every((check) => check.status === 'ok') ? guidance.allOk : guidance.otherwise}
              </p>
            </div>
          )}

          <details
            className="demo-guide-details"
            key={backendDatabases.length === 0 ? 'open' : 'closed'}
            open={backendDatabases.length === 0}
            hidden={guidance !== null}
          >
            <summary>Connection strings</summary>
            <ul className="demo-guide-connections">
              {demoConnections.map((connection) => (
                <li key={connection.connectionString} title={connection.description}>
                  <code>{connection.connectionString}</code>
                  <button type="button" className="demo-guide-button" onClick={() => void copy(connection.connectionString)}>
                    {copied === connection.connectionString ? 'Copied' : 'Copy'}
                  </button>
                </li>
              ))}
            </ul>
          </details>

          <div className="demo-guide-section">
            {backendDatabases.length > 1 && !routeDatabase && (
              <select
                aria-label="Database"
                value={selected?.id ?? ''}
                onChange={(e) => {
                  setPickedId(e.target.value)
                  clearMessages()
                  setConfirmReset(false)
                }}
              >
                {backendDatabases.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            )}

            {selected && (
              <p className="demo-guide-clock">
                Clock: <strong>{selected.simulatedNow ? `${selected.simulatedNow.slice(0, 10)} UTC` : 'real time'}</strong>
              </p>
            )}

            {!hasSnapshot ? (
              <p className="demo-guide-locked">Fast-forward unlocks once a snapshot exists.</p>
            ) : (
              <form className="demo-guide-form" onSubmit={(event) => void handleFastForward(event)} noValidate>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={maxFastForwardAmount[unit]}
                  step={1}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-label="Amount of time to fast-forward"
                  aria-invalid={amountError !== null}
                  disabled={busy !== null}
                />
                <select value={unit} onChange={(e) => setUnit(e.target.value as FastForwardUnit)} aria-label="Unit" disabled={busy !== null}>
                  {fastForwardUnits.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="demo-guide-button demo-guide-primary"
                  disabled={amountError !== null || busy !== null}
                  title="Takes the scheduled snapshots in between, up to 1,000 per jump"
                >
                  {busy === 'forward' ? '…' : 'Go'}
                </button>
              </form>
            )}
            {hasSnapshot && amountError && <p className="demo-guide-error" role="alert">{amountError}</p>}

            {result && (
              <div className="demo-guide-result" role="status">
                <p>
                  {result.created === 0 ? 'No snapshot was due; clock moved.' : `+${result.created.toLocaleString()} snapshot${result.created === 1 ? '' : 's'}.`}{' '}
                  Clock: {result.simulatedNow.slice(0, 10)}.
                </p>
                {result.limited && (
                  <p className="demo-guide-warning">Hit the 1,000-snapshot limit. Go again to continue.</p>
                )}
                {result.failure && <p className="demo-guide-error">A snapshot failed; stopped early. {result.failure}</p>}
              </div>
            )}
            {notice && <p className="demo-guide-result" role="status">{notice}</p>}
            {error && <p className="demo-guide-error" role="alert">{error}</p>}

            {selected && (
              <div className="demo-guide-reset">
                {confirmReset ? (
                  <>
                    <span>Delete fast-forwarded snapshots?</span>
                    <button type="button" className="demo-guide-link demo-guide-link-danger" onClick={() => void handleReset()} disabled={busy !== null}>
                      Yes
                    </button>
                    <button type="button" className="demo-guide-link" onClick={() => setConfirmReset(false)} disabled={busy !== null}>
                      No
                    </button>
                  </>
                ) : (
                  <button type="button" className="demo-guide-link" onClick={() => setConfirmReset(true)} disabled={busy !== null}>
                    {busy === 'reset' ? 'Resetting…' : 'Reset demo data'}
                  </button>
                )}
              </div>
            )}
          </div>        </div>
      )}
    </aside>
  )
}

export default DemoGuide
