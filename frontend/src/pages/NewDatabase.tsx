/*
The first step of adding a database: its name, connection string, and a connection test. A gdrive://motus-demo/<folder> string is checked by the snapshot server, which also returns that folder's tables.
*/

import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { testConnection } from '../data/apiClient'
import type { DatabaseDraft } from '../data/mockData'
import type { TablePreview } from '../data/sampleTables'

const engineNames: [string, string][] = [
  ['postgres', 'PostgreSQL'],
  ['mysql', 'MySQL'],
  ['sqlserver', 'SQL Server'],
  ['server=', 'SQL Server'],
  ['oracle', 'Oracle'],
]

// Best-effort labels for display; accepts URL, JDBC, and key=value connection strings.
function describeConnection(connectionString: string) {
  const lower = connectionString.toLowerCase()
  if (lower.startsWith('gdrive://')) return { engine: 'Google Drive', host: connectionString.trim() }
  const engine = engineNames.find(([key]) => lower.includes(key))?.[1] ?? 'Database'
  const host =
    connectionString.match(/\/\/(?:[^@/]*@)?([^/;?]+)/)?.[1] ??
    connectionString.match(/(?:server|host|data source)=([^;]+)/i)?.[1] ??
    connectionString.split(/[/;]/)[0]
  return { engine, host: host.trim() }
}

function NewDatabase() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [connectionString, setConnectionString] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [testResult, setTestResult] = useState<'success' | 'error' | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  const [tables, setTables] = useState<TablePreview[] | null>(null)
  const [testing, setTesting] = useState(false)

  const missing = [
    name.trim() === '' && 'database name',
    connectionString.trim() === '' && 'connection string',
  ].filter(Boolean)

  // Checks the source with the snapshot server. A demo folder is gdrive://motus-demo/students or employees.
  const runTest = async (): Promise<TablePreview[] | null> => {
    if (missing.length > 0) {
      setTestResult('error')
      setTestError(null)
      setTables(null)
      return null
    }
    setTesting(true)
    try {
      const found = await testConnection(connectionString.trim())
      setTables(found)
      setTestResult('success')
      setTestError(null)
      return found
    } catch (error) {
      setTables(null)
      setTestResult('error')
      setTestError((error as Error).message)
      return null
    } finally {
      setTesting(false)
    }
  }

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault()
    const found = tables ?? (await runTest())
    if (!found) return
    const draft: DatabaseDraft = {
      name: name.trim(),
      ...describeConnection(connectionString.trim()),
      username: username.trim(),
      connectionString: connectionString.trim(),
      tables: found,
    }
    // The password is not kept anywhere in this prototype.
    navigate('/databases/new/tracking', { state: draft })
  }

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <p className="eyebrow">Step 1 of 2</p>
          <h1>Add a Database</h1>
        </div>
      </div>

      <form className="panel form" onSubmit={handleCreate}>
        <label className="field">
          <span className="field-label">Database name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="GCC Student Database" />
        </label>
        <label className="field">
          <span className="field-label">Connection string</span>
          <input
            value={connectionString}
            onChange={(e) => {
              setConnectionString(e.target.value)
              setTestResult(null)
              setTestError(null)
              setTables(null)
            }}
            placeholder="gdrive://motus-demo/students"
          />
        </label>
        <div className="field-pair">
          <label className="field">
            <span className="field-label">Username</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
            />
          </label>
        </div>

        <p className="muted small">Snapshots are stored for <code>gdrive://motus-demo/students</code> and <code>gdrive://motus-demo/employees</code>.</p>
        {testResult === 'success' && <p className="message message-success">Connection successful.</p>}
        {testResult === 'error' && missing.length > 0 && (
          <p className="message message-error">Enter a {missing.join(' and ')}.</p>
        )}
        {testResult === 'error' && testError && <p className="message message-error">{testError}</p>}

        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={() => void runTest()} disabled={testing}>
            {testing ? 'Testing…' : 'Test Connection'}
          </button>
          <button type="submit" className="btn btn-primary">
            Create
          </button>
        </div>
      </form>
    </main>
  )
}

export default NewDatabase
