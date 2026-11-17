import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import DemoConnectionsDialog from '../components/DemoConnectionsDialog'
import { isDriveConnection, testConnection as testDriveConnection } from '../data/apiClient'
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
  if (isDriveConnection(connectionString)) {
    return { engine: 'Google Drive (demo)', host: connectionString.replace(/^gdrive:\/\//i, '') }
  }
  const lower = connectionString.toLowerCase()
  const engine = engineNames.find(([key]) => lower.includes(key))?.[1] ?? 'Database'
  const host =
    connectionString.match(/\/\/(?:[^@/]*@)?([^/;?]+)/)?.[1] ??
    connectionString.match(/(?:server|host|data source)=([^;]+)/i)?.[1] ??
    connectionString.split(/[/;]/)[0]
  return { engine, host: host.trim() }
}

// The demo connections pop up the first time the page is opened in a browser session.
const demoSeenKey = 'motus-demo-connections-seen'

type TestResult = { ok: true; message: string; tables?: TablePreview[] } | { ok: false; message: string }

function NewDatabase() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [connectionString, setConnectionString] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const [showDemo, setShowDemo] = useState(() => sessionStorage.getItem(demoSeenKey) === null)

  const missing = [
    name.trim() === '' && 'database name',
    connectionString.trim() === '' && 'connection string',
  ].filter(Boolean)

  const closeDemo = () => {
    sessionStorage.setItem(demoSeenKey, 'true')
    setShowDemo(false)
  }

  // Demo Google Drive strings are checked by the backend, which also returns their tables.
  // Any other connection string gets the prototype's fake test, which only checks that the fields are filled in.
  const runTest = async (): Promise<TestResult> => {
    if (missing.length > 0) return { ok: false, message: `Enter a ${missing.join(' and ')}.` }
    if (!isDriveConnection(connectionString)) return { ok: true, message: 'Connection successful.' }
    setTesting(true)
    try {
      const tables = await testDriveConnection(connectionString.trim())
      return { ok: true, message: `Connection successful. Found ${tables.map((t) => t.name).join(', ')}.`, tables }
    } catch (error) {
      return { ok: false, message: (error as Error).message }
    } finally {
      setTesting(false)
    }
  }

  const testConnection = async () => setTestResult(await runTest())

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault()
    const result = testResult?.ok ? testResult : await runTest()
    setTestResult(result)
    if (!result.ok) return
    const draft: DatabaseDraft = {
      name: name.trim(),
      ...describeConnection(connectionString.trim()),
      username: username.trim(),
      ...(isDriveConnection(connectionString) && { connectionString: connectionString.trim(), tables: result.tables }),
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
          <p className="small">
            <button type="button" className="link-button" onClick={() => setShowDemo(true)}>
              Show demo connection strings
            </button>
          </p>
        </div>
      </div>

      <DemoConnectionsDialog
        open={showDemo}
        onClose={closeDemo}
        onUse={(connection) => {
          setName(connection.name)
          setConnectionString(connection.connectionString)
          setTestResult(null)
          closeDemo()
        }}
      />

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
            }}
            placeholder="postgresql://host:5432/dbname"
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

        {testResult && (
          <p className={testResult.ok ? 'message message-success' : 'message message-error'} role="status">
            {testResult.message}
          </p>
        )}

        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={testConnection} disabled={testing}>
            {testing ? 'Testing…' : 'Test Connection'}
          </button>
          <button type="submit" className="btn btn-primary" disabled={testing}>
            Create
          </button>
        </div>
      </form>
    </main>
  )
}

export default NewDatabase
