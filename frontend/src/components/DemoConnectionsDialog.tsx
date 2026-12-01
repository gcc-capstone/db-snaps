import { useEffect, useId, useRef } from 'react'
import { demoConnections } from '../data/apiClient'

type DemoConnection = (typeof demoConnections)[number]

type DemoConnectionsDialogProps = {
  open: boolean
  onClose: () => void
  onUse: (connection: DemoConnection) => void
}

// Tells testers which connection strings reach the demo data in the backend, and fills one in on request.
function DemoConnectionsDialog({ open, onClose, onUse }: DemoConnectionsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (open && !dialog?.open) dialog?.showModal()
    if (!open && dialog?.open) dialog.close()
  }, [open])

  return (
    <dialog ref={dialogRef} className="preview-dialog demo-dialog" aria-labelledby={titleId} onClose={onClose}>
      <div className="preview-dialog-header">
        <div>
          <h2 id={titleId}>Try the Demo Connections</h2>
          <p className="muted small">
            These connection strings stand in for Google Drive folders. Type one into the Connection string field, or
            use the buttons below. After you create the database, use Simulate time on its page to fast-forward
            snapshots. The backend must be running.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
          Close
        </button>
      </div>

      <ul className="demo-connections">
        {demoConnections.map((connection) => (
          <li key={connection.connectionString} className="demo-connection">
            <div>
              <strong>{connection.name}</strong>
              <code className="demo-connection-string">{connection.connectionString}</code>
              <p className="muted small">{connection.description}</p>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onUse(connection)}>
              Use this
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  )
}

export default DemoConnectionsDialog
