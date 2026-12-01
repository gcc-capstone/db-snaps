import { useRef, useState } from 'react'
import { BrowserRouter, Link, NavLink, Route, Routes } from 'react-router'
import './App.css'
import { applyTimeSimulation, demoJumpPeriods } from './data/apiClient'
import { jumpToFuture } from './data/demoData'
import { initialDatabases, type TrackedDatabase } from './data/mockData'
import AddAnalysis from './pages/AddAnalysis'
import AnalysisDetail from './pages/AnalysisDetail'
import DatabaseLayout from './components/DatabaseLayout'
import DatabaseDashboard from './pages/DatabaseDashboard'
import DatabaseSettings from './pages/DatabaseSettings'
import Home from './pages/Home'
import NewDatabase from './pages/NewDatabase'
import NewDatabaseTracking from './pages/NewDatabaseTracking'
import NotFound from './pages/NotFound'
import Snapshots from './pages/Snapshots'
import StyleReference from './pages/StyleReference'

export type DatabaseActions = {
  databases: TrackedDatabase[]
  onCreate: (database: TrackedDatabase) => void
  onUpdate: (database: TrackedDatabase) => void
}

function App() {
  // In-memory state only; changes reset on page reload.
  const [databases, setDatabases] = useState(initialDatabases)
  const [jumpError, setJumpError] = useState<string | null>(null)

  const actions: DatabaseActions = {
    databases,
    onCreate: (database) => setDatabases((current) => [...current, database]),
    onUpdate: (database) =>
      setDatabases((current) => current.map((d) => (d.id === database.id ? database : d))),
  }

  // Presentation shortcut: MOTUS logo fast-forwards databases added this session (once each).
  // Backend DBs get real scheduled snapshots; mock DBs keep the old generated history jump.
  const jumped = useRef(new Set(initialDatabases.map((d) => d.id)))
  const jumping = useRef(false)
  const handleJump = () => {
    if (jumping.current) return
    const targets = databases.filter((d) => !jumped.current.has(d.id))
    if (targets.length === 0) return
    targets.forEach((d) => jumped.current.add(d.id))
    jumping.current = true
    setJumpError(null)
    void (async () => {
      try {
        const updates = await Promise.all(
          targets.map(async (database) => {
            if (!database.backendId) return jumpToFuture(database)
            return applyTimeSimulation(database, demoJumpPeriods(database.frequency))
          }),
        )
        setDatabases((current) =>
          current.map((d) => updates.find((u) => u.id === d.id) ?? d),
        )
      } catch (error) {
        setJumpError((error as Error).message)
      } finally {
        jumping.current = false
      }
    })()
  }

  return (
    <BrowserRouter>
      <header className="nav">
        <Link to="/" className="nav-brand" onClick={handleJump} title="Fast-forward new databases (demo)">
          MOTUS
        </Link>
        <nav>
          <ul className="nav-links">
            <li><NavLink to="/" end>Home</NavLink></li>
          </ul>
        </nav>
      </header>

      {jumpError && (
        <p className="message message-error nav-banner" role="alert">
          Could not fast-forward: {jumpError}
        </p>
      )}

      <Routes>
        <Route path="/" element={<Home databases={databases} />} />
        <Route path="/databases/new" element={<NewDatabase />} />
        <Route path="/databases/new/tracking" element={<NewDatabaseTracking {...actions} />} />
        <Route path="/databases/new/custom" element={<DatabaseSettings {...actions} />} />
        <Route path="/databases/:databaseId" element={<DatabaseLayout databases={databases} onUpdate={actions.onUpdate} />}>
          <Route index element={<DatabaseDashboard databases={databases} onUpdate={actions.onUpdate} />} />
          <Route path="settings" element={<DatabaseSettings {...actions} />} />
          <Route path="analyses/new" element={<AddAnalysis {...actions} />} />
          <Route path="analyses/:analysisId" element={<AnalysisDetail databases={databases} />} />
          <Route path="snapshots" element={<Snapshots databases={databases} onUpdate={actions.onUpdate} />} />
        </Route>
        <Route path="/style" element={<StyleReference />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
