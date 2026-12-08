import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BrowserRouter, Link, NavLink, Route, Routes } from 'react-router'
import './App.css'
import { loadBackendDatabases, reloadBackendDatabase } from './data/apiClient'
import { DemoProgressContext, type DemoObserved } from './data/demoProgress'
import type { TrackedDatabase } from './data/mockData'
import AddAnalysis from './pages/AddAnalysis'
import AnalysisDetail from './pages/AnalysisDetail'
import DatabaseLayout from './components/DatabaseLayout'
import DemoGuide from './components/DemoGuide'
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
  // Databases come from the backend (SQLite) on load, plus any added during this session.
  const [databases, setDatabases] = useState<TrackedDatabase[]>([])
  const [loading, setLoading] = useState(true)
  const [hydrateError, setHydrateError] = useState<string | null>(null)
  const databasesRef = useRef(databases)
  databasesRef.current = databases

  // What the Add Database pages currently show, for the Demo Guide to check against its plan.
  const [observed, setObserved] = useState<DemoObserved>({})
  // `report` must keep its identity: the pages call it from effects that depend on it.
  const report = useCallback((patch: DemoObserved) => setObserved((current) => ({ ...current, ...patch })), [])
  const progress = useMemo(() => ({ observed, report }), [observed, report])

  const actions: DatabaseActions = {
    databases,
    onCreate: (database) => setDatabases((current) => [...current, database]),
    onUpdate: (database) =>
      setDatabases((current) => current.map((d) => (d.id === database.id ? database : d))),
  }

  // Reload backend databases from the API so refresh keeps backendId, settings, and snapshots.
  useEffect(() => {
    let cancelled = false
    void loadBackendDatabases()
      .then((backendDatabases) => {
        if (cancelled) return
        setHydrateError(null)
        setDatabases((current) => {
          const nonBackend = current.filter((d) => !d.backendId)
          return [
            ...nonBackend,
            ...backendDatabases.map((hydrated) => {
              const existing = current.find((d) => d.backendId === hydrated.backendId)
              // Keep analyses added this session; they are not stored in SQLite yet.
              return existing ? { ...hydrated, analyses: existing.analyses } : hydrated
            }),
          ]
        })
      })
      .catch((error: Error) => {
        if (!cancelled) setHydrateError(error.message)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Used by the Demo Guide after it changes a database's snapshots behind the page's back.
  const reloadDatabase = useCallback(async (backendId: string) => {
    const existing = databasesRef.current.find((d) => d.backendId === backendId)
    if (!existing) return
    const reloaded = await reloadBackendDatabase(existing)
    setDatabases((current) => current.map((d) => (d.backendId === backendId ? reloaded : d)))
  }, [])

  return (
    <DemoProgressContext.Provider value={progress}>
      <BrowserRouter>
        <header className="nav">
          <Link to="/" className="nav-brand">
            MOTUS
          </Link>
          <nav>
            <ul className="nav-links">
              <li><NavLink to="/" end>Home</NavLink></li>
            </ul>
          </nav>
        </header>

        {hydrateError && (
          <p className="message message-error nav-banner" role="status">
            Could not load saved databases from the backend. {hydrateError}
          </p>
        )}

        {loading ? (
          <main className="page">
            <p className="muted" role="status">Loading your databases…</p>
          </main>
        ) : (
          <Routes>
            <Route path="/" element={<Home databases={databases} />} />
            <Route path="/databases/new" element={<NewDatabase />} />
            <Route path="/databases/new/tracking" element={<NewDatabaseTracking {...actions} />} />
            <Route path="/databases/new/custom" element={<DatabaseSettings {...actions} />} />
            <Route path="/databases/:databaseId" element={<DatabaseLayout databases={databases} onUpdate={actions.onUpdate} />}>
              <Route index element={<DatabaseDashboard databases={databases} />} />
              <Route path="settings" element={<DatabaseSettings {...actions} />} />
              <Route path="analyses/new" element={<AddAnalysis {...actions} />} />
              <Route path="analyses/:analysisId" element={<AnalysisDetail databases={databases} onUpdate={actions.onUpdate} />} />
              <Route path="snapshots" element={<Snapshots databases={databases} onUpdate={actions.onUpdate} />} />
            </Route>
            <Route path="/style" element={<StyleReference />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        )}

        <DemoGuide databases={databases} onReload={reloadDatabase} />
      </BrowserRouter>
    </DemoProgressContext.Provider>
  )
}

export default App
