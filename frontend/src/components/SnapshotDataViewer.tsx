import { useEffect, useState } from 'react'
import { getSnapshotTable, type SnapshotTablePage } from '../data/apiClient'

const pageSize = 25

type SnapshotDataViewerProps = {
  backendId: string
  snapshotNumber: number
  table: string
  onClose: () => void
}

// The stored rows of one table in one snapshot, a page at a time. Mount it with a key per snapshot and table.
function SnapshotDataViewer({ backendId, snapshotNumber, table, onClose }: SnapshotDataViewerProps) {
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<SnapshotTablePage | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getSnapshotTable(backendId, snapshotNumber, table, pageSize, offset)
      .then((loaded) => {
        if (cancelled) return
        setError(null)
        setPage(loaded)
      })
      .catch((failure: Error) => {
        if (!cancelled) setError(failure.message)
      })
    return () => {
      cancelled = true
    }
  }, [backendId, snapshotNumber, table, offset])

  const first = page && page.total > 0 ? offset + 1 : 0
  const last = page ? offset + page.rows.length : 0

  return (
    <section className="data-viewer" aria-label={`Data in ${table} for snapshot ${snapshotNumber}`}>
      <div className="data-viewer-header">
        <strong className="mono">{table}</strong>
        <span className="muted small">
          Snapshot #{snapshotNumber}
          {page && ` · rows ${first.toLocaleString()}–${last.toLocaleString()} of ${page.total.toLocaleString()}`}
        </span>
        <span className="data-viewer-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOffset(Math.max(0, offset - pageSize))} disabled={offset === 0}>
            Previous
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setOffset(offset + pageSize)}
            disabled={!page || offset + pageSize >= page.total}
          >
            Next
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </span>
      </div>

      {error && <p className="message message-error" role="alert">{error}</p>}
      {!error && page === null && <p className="muted small">Loading rows…</p>}
      {page && page.rows.length === 0 && !error && <p className="muted small">This table was empty in this snapshot.</p>}
      {page && page.rows.length > 0 && (
        <div className="table-wrap data-viewer-scroll">
          <table className="table table-compact">
            <thead>
              <tr>
                {page.columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row, index) => (
                <tr key={offset + index}>
                  {row.map((value, column) => (
                    <td key={page.columns[column]} className={typeof value === 'number' ? 'num mono' : 'mono'}>
                      {value === null ? <span className="muted">NULL</span> : String(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export default SnapshotDataViewer
