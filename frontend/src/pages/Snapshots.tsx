import { Fragment, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import SnapshotDataViewer from '../components/SnapshotDataViewer'
import { deleteSnapshot, listSnapshots, refreshAnalyses } from '../data/apiClient'
import { formatDate, frequencyLabels, type Snapshot, type TrackedDatabase } from '../data/mockData'
import { formatDateTime, getSnapshots } from '../data/snapshotData'
import NotFound from './NotFound'

type Filter = 'all' | 'scheduled' | 'manual' | 'failed'

const filterLabels: Record<Filter, string> = {
  all: 'All snapshots',
  scheduled: 'Scheduled',
  manual: 'Manual',
  failed: 'Failed',
}

const pageSize = 10
const pollMs = 30_000

function Snapshots({
  databases,
  onUpdate,
}: {
  databases: TrackedDatabase[]
  onUpdate: (database: TrackedDatabase) => void
}) {
  const { databaseId } = useParams()
  const database = databases.find((d) => d.id === databaseId)
  const databaseRef = useRef(database)
  databaseRef.current = database
  const onUpdateRef = useRef(onUpdate)
  onUpdateRef.current = onUpdate

  const [filter, setFilter] = useState<Filter>('all')
  const [limit, setLimit] = useState(pageSize)
  const [openId, setOpenId] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(database?.backendId))
  const [loadError, setLoadError] = useState<string | null>(null)
  // Backend databases only: the table whose stored rows are open, and the snapshot waiting on a delete confirmation.
  const [viewing, setViewing] = useState<{ number: number; table: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Backend databases load real history (and poll so scheduled snapshots appear). Mock DBs stay generated.
  useEffect(() => {
    const backendId = database?.backendId
    if (!backendId) {
      setLoading(false)
      setLoadError(null)
      return
    }

    let cancelled = false

    const applySnapshots = (snapshots: Snapshot[]) => {
      const current = databaseRef.current
      if (!current || current.backendId !== backendId) return
      const latestComplete = snapshots.find((s) => s.status === 'complete')
      const lastSnapshotAt = latestComplete?.takenAt ?? snapshots[0]?.takenAt ?? null
      const unchanged =
        current.snapshotCount === snapshots.length &&
        current.lastSnapshotAt === lastSnapshotAt &&
        (current.snapshots?.length ?? 0) === snapshots.length &&
        current.snapshots?.every((s, i) => s.id === snapshots[i]?.id && s.status === snapshots[i]?.status)
      if (unchanged) return
      onUpdateRef.current({
        ...current,
        snapshots,
        snapshotCount: snapshots.length,
        lastSnapshotAt,
      })
    }

    const refresh = async (showLoading: boolean) => {
      if (showLoading) setLoading(true)
      try {
        const snapshots = await listSnapshots(backendId)
        if (cancelled) return
        setLoadError(null)
        applySnapshots(snapshots)
      } catch (error) {
        if (cancelled) return
        setLoadError((error as Error).message)
      } finally {
        if (!cancelled && showLoading) setLoading(false)
      }
    }

    void refresh(true)
    const timer = window.setInterval(() => void refresh(false), pollMs)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [database?.backendId])

  if (!database) return <NotFound />

  const all = getSnapshots(database)
  const matching = all.filter((s) =>
    filter === 'all' ? true : filter === 'failed' ? s.status === 'failed' : s.trigger === filter,
  )
  const visible = matching.slice(0, limit)
  const latest = all.find((s) => s.status === 'complete')
  const failedCount = all.filter((s) => s.status === 'failed').length

  const stats = [
    { label: 'Snapshots', value: all.length.toLocaleString() },
    { label: 'Failed', value: failedCount.toLocaleString() },
    { label: 'Latest', value: latest ? formatDate(latest.takenAt) : '—' },
    { label: 'Latest size', value: latest ? `${latest.sizeMb} MB` : '—' },
  ]

  // Removes one snapshot, then reloads the list and the analyses that were drawn from it.
  const handleDelete = async (snapshot: Snapshot) => {
    const backendId = database.backendId
    if (!backendId || deleting) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await deleteSnapshot(backendId, snapshot.number)
      const snapshots = await listSnapshots(backendId)
      const latestComplete = snapshots.find((s) => s.status === 'complete')
      const analyses = await refreshAnalyses(backendId, database.analyses)
      onUpdate({
        ...database,
        analyses,
        snapshots,
        snapshotCount: snapshots.length,
        lastSnapshotAt: latestComplete?.takenAt ?? snapshots[0]?.takenAt ?? null,
      })
      setOpenId(null)
      setViewing(null)
      setConfirmDelete(null)
    } catch (error) {
      setDeleteError((error as Error).message)
    } finally {
      setDeleting(false)
    }
  }

  // Row counts of the previous successful snapshot, to show what changed.
  const previousRows = (index: number) => {
    const previous = all.slice(index + 1).find((s) => s.status === 'complete')
    return new Map(previous?.tables.map((t) => [t.table, t.rows]))
  }

  return (
    <main className="page">
      <div className="page-header page-header-spaced">
        <div>
          <p className="eyebrow">{database.name}</p>
          <h1>Snapshots</h1>
        </div>
      </div>
      <p className="muted summary-line">
        {frequencyLabels[database.frequency]} schedule · times shown in UTC · use Add Snapshot in the sidebar to add one by hand
      </p>

      <div className="stack">
        <div className="stats">
          {stats.map((item) => (
            <div className="stat" key={item.label}>
              <span className="stat-label">{item.label}</span>
              <span className="stat-value">{item.value}</span>
            </div>
          ))}
        </div>

        {loadError && <p className="message message-error">{loadError}</p>}

        {loading ? (
          <div className="panel empty-state">
            <h3>Loading snapshots…</h3>
            <p className="muted">Fetching history from the Motus backend.</p>
          </div>
        ) : all.length === 0 ? (
          <div className="panel empty-state">
            <h3>No snapshots yet</h3>
            <p className="muted">Use Add Snapshot in the sidebar to capture the first one.</p>
          </div>
        ) : (
          <section className="panel">
            <div className="table-toolbar">
              <label className="field field-inline">
                <span className="field-label">Show</span>
                <select
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value as Filter)
                    setLimit(pageSize)
                    setOpenId(null)
                  }}
                >
                  {Object.entries(filterLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <span className="muted small">
                Showing {visible.length} of {matching.length}
              </span>
            </div>

            <div className="table-wrap">
              <table className="table snapshot-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Taken (UTC)</th>
                    <th>Trigger</th>
                    <th>Status</th>
                    <th className="num">Rows</th>
                    <th className="num">Size</th>
                    <th className="num">Duration</th>
                    <th><span className="visually-hidden">Details</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((snapshot) => {
                    const open = openId === snapshot.id
                    const before = open ? previousRows(all.indexOf(snapshot)) : null
                    return (
                      <Fragment key={snapshot.id}>
                        <tr>
                          <td className="mono">{snapshot.id}</td>
                          <td className="mono">{formatDateTime(snapshot.takenAt)}</td>
                          <td><span className="badge badge-flat">{snapshot.trigger === 'manual' ? 'Manual' : 'Scheduled'}</span></td>
                          <td>
                            <span className={snapshot.status === 'complete' ? 'status status-complete' : 'status status-failed'}>
                              {snapshot.status === 'complete' ? 'Complete' : 'Failed'}
                            </span>
                          </td>
                          <td className="num mono">{snapshot.status === 'complete' ? snapshot.rows.toLocaleString() : '—'}</td>
                          <td className="num mono">{snapshot.status === 'complete' ? `${snapshot.sizeMb} MB` : '—'}</td>
                          <td className="num mono">{snapshot.durationSec} s</td>
                          <td className="num">
                            <button
                              type="button"
                              className="link-button"
                              aria-expanded={open}
                              onClick={() => {
                                setOpenId(open ? null : snapshot.id)
                                setViewing(null)
                                setConfirmDelete(null)
                                setDeleteError(null)
                              }}
                            >
                              {open ? 'Hide' : 'Details'}
                            </button>
                          </td>
                        </tr>
                        {open && (
                          <tr className="detail-row">
                            <td colSpan={8}>
                              {snapshot.status === 'failed' ? (
                                <p className="message message-error">Snapshot failed. {snapshot.error}</p>
                              ) : snapshot.tables.length === 0 ? (
                                <p className="muted small">No tables were tracked when this snapshot was taken.</p>
                              ) : (
                                <table className="table table-compact">
                                  <thead>
                                    <tr>
                                      <th>Table</th>
                                      <th className="num">Rows</th>
                                      <th className="num">Change since previous</th>
                                      {database.backendId && <th><span className="visually-hidden">Data</span></th>}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {snapshot.tables.map((t) => {
                                      const prior = before?.get(t.table)
                                      const delta = prior === undefined ? null : t.rows - prior
                                      const viewed = viewing?.number === snapshot.number && viewing.table === t.table
                                      return (
                                        <tr key={t.table}>
                                          <td className="mono">{t.table}</td>
                                          <td className="num mono">{t.rows.toLocaleString()}</td>
                                          <td className="num mono">
                                            {delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta.toLocaleString()}`}
                                          </td>
                                          {database.backendId && (
                                            <td className="num">
                                              <button
                                                type="button"
                                                className="link-button"
                                                aria-expanded={viewed}
                                                onClick={() => setViewing(viewed ? null : { number: snapshot.number, table: t.table })}
                                              >
                                                {viewed ? 'Hide data' : 'View data'}
                                              </button>
                                            </td>
                                          )}
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                              )}

                              {database.backendId && viewing?.number === snapshot.number && (
                                <SnapshotDataViewer
                                  key={`${viewing.number}:${viewing.table}`}
                                  backendId={database.backendId}
                                  snapshotNumber={viewing.number}
                                  table={viewing.table}
                                  onClose={() => setViewing(null)}
                                />
                              )}

                              {database.backendId && (
                                <div className="snapshot-actions">
                                  {confirmDelete === snapshot.number ? (
                                    <>
                                      <p className="small">
                                        Delete snapshot #{snapshot.number}? It disappears from every analysis and cannot be undone.
                                      </p>
                                      <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleDelete(snapshot)} disabled={deleting}>
                                        {deleting ? 'Deleting…' : 'Delete'}
                                      </button>
                                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmDelete(null)} disabled={deleting}>
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => {
                                        setConfirmDelete(snapshot.number)
                                        setDeleteError(null)
                                      }}
                                    >
                                      Delete snapshot
                                    </button>
                                  )}
                                  {deleteError && confirmDelete === snapshot.number && (
                                    <p className="message message-error" role="alert">{deleteError}</p>
                                  )}
                                </div>
                              )}                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {matching.length === 0 && <p className="muted">No snapshots match this filter.</p>}
            {visible.length < matching.length && (
              <div className="row">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLimit(limit + pageSize)}>
                  Show more
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  )
}

export default Snapshots
