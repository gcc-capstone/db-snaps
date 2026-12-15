/*
The page for creating an analysis, either from a built-in type or from SQL, and previewing its chart. For a stored database the preview runs on the SQLite snapshots, and columns a new on-demand query needs are saved back to the server.
*/

import { lazy, Suspense, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { DatabaseActions } from '../App'
import ChartSettings from '../components/ChartSettings'
import ResultTable from '../components/ResultTable'
import SchemaBrowser from '../components/SchemaBrowser'
import SqlAssistant from '../components/SqlAssistant'
import { hasChart, inferChartConfig, type ChartConfig, type Unit } from '../data/analysisResult'
import { customSqlType, type Analysis, type TrackedDatabase } from '../data/mockData'
import { saveTrackedTables } from '../data/apiClient'
import { findReferencedColumns, validateSql, type SqlValidation } from '../data/sqlTools'
import { mergeTracked, sampleTables, type TrackedTables } from '../data/sampleTables'
import { useAnalysisResult } from '../data/useAnalysisResult'
import NotFound from './NotFound'

// The chart library is large, so it loads only when a preview is first shown.
const AnalysisChart = lazy(() => import('../components/AnalysisChart'))

const defaultTitle = 'Custom Query'

// Columns in `wanted` that `tracked` doesn't have yet, by table.
function untracked(wanted: TrackedTables, tracked: TrackedTables): TrackedTables {
  return Object.fromEntries(
    Object.entries(wanted)
      .map(([table, columns]): [string, string[]] => [table, columns.filter((c) => !tracked[table]?.includes(c))])
      .filter(([, columns]) => columns.length > 0),
  )
}

// A unique id, made when Create is clicked.
function newAnalysisId(): string {
  return `${customSqlType.id}-${Date.now()}`
}

// Queries that work out a percentage (as the assistant writes them) show their values as percents.
function guessUnit(sql: string): Unit {
  return /100\.0\s*\*/.test(sql) ? '%' : ''
}

function AddAnalysis(actions: DatabaseActions) {
  const { databaseId } = useParams()
  const database = actions.databases.find((d) => d.id === databaseId)
  if (!database) return <NotFound />
  return <AddAnalysisForm key={database.id} database={database} onUpdate={actions.onUpdate} />
}

// Two ways in: describe the analysis to the assistant, or write the query yourself.
// Either way the query is tested (checked as read-only, then run against the snapshots) before it can be created.
function AddAnalysisForm({ database, onUpdate }: { database: TrackedDatabase; onUpdate: DatabaseActions['onUpdate'] }) {
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [query, setQuery] = useState('')
  // The query text that was tested, so editing the query invalidates the earlier result.
  const [tested, setTested] = useState<{ query: string; result: SqlValidation } | null>(null)
  // The editor stays folded away until the assistant suggests a query or the user asks for it.
  const [showEditor, setShowEditor] = useState(false)
  // A chart the user adjusted, remembered only for the query it was made for.
  const [chartEdit, setChartEdit] = useState<{ forQuery: string; chart: ChartConfig } | null>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const tables = database.tables ?? sampleTables

  const trimmedQuery = query.trim()
  const testIsCurrent = tested !== null && tested.query === trimmedQuery
  const validated = testIsCurrent && tested.result.ok
  const onDemand = database.trackingMode === 'on-demand'
  // On-demand databases start tracking whatever the query uses that isn't tracked yet.
  const newColumns: TrackedTables =
    onDemand && validated ? untracked(findReferencedColumns(trimmedQuery, tables), database.trackedTables) : {}
  // The preview runs as if those columns were already tracked.
  const previewDatabase = onDemand ? { ...database, trackedTables: mergeTracked(database.trackedTables, newColumns, tables) } : database

  // Runs once the query passes the read-only checks; idle until then.
  const preview = useAnalysisResult(previewDatabase, validated ? { typeId: customSqlType.id, query: trimmedQuery } : null)
  const baseChart: ChartConfig =
    preview.status === 'ready'
      ? inferChartConfig(preview.result, guessUnit(trimmedQuery))
      : { kind: 'line', x: 'label', y: ['value'], unit: guessUnit(trimmedQuery) }
  const chart = chartEdit?.forQuery === trimmedQuery ? chartEdit.chart : baseChart

  // A query that ran, or one that can't run only because there are no snapshots yet, can be saved.
  const canCreate = validated && (preview.status === 'ready' || (preview.status === 'error' && preview.error.kind === 'no-snapshots'))

  const handleTest = () => setTested({ query: trimmedQuery, result: validateSql(trimmedQuery, tables) })

  // Opens the editor if needed, then scrolls to it and focuses it once it is on screen.
  const openEditor = () => {
    setShowEditor(true)
    requestAnimationFrame(() => {
      editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      editorRef.current?.focus({ preventScroll: true })
    })
  }

  // Called by the assistant: put its query in the editor and focus it.
  const handleUseQuery = (sql: string) => {
    setQuery(sql)
    setTested(null)
    openEditor()
  }

  // Called by the schema browser: put a column name at the cursor, with a space if it would run into a word.
  const handleInsert = (text: string) => {
    const editor = editorRef.current
    const start = editor?.selectionStart ?? query.length
    const end = editor?.selectionEnd ?? query.length
    const before = query.slice(0, start)
    const spacer = before && !/[\s(.]$/.test(before) ? ' ' : ''
    setQuery(before + spacer + text + query.slice(end))
    const caret = start + spacer.length + text.length
    requestAnimationFrame(() => {
      editor?.focus()
      editor?.setSelectionRange(caret, caret)
    })
  }

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault()
    if (!canCreate) return
    const analysis: Analysis = {
      id: newAnalysisId(),
      typeId: customSqlType.id,
      title: title.trim() || defaultTitle,
      query: trimmedQuery,
      chart,
    }
    const trackedTables = onDemand ? mergeTracked(database.trackedTables, newColumns, tables) : database.trackedTables
    if (onDemand && database.backendId && Object.keys(newColumns).length > 0) {
      try {
        await saveTrackedTables(database.backendId, trackedTables)
      } catch (error) {
        setSaveError((error as Error).message)
        return
      }
    }
    onUpdate({ ...database, trackedTables, analyses: [...database.analyses, analysis] })
    navigate(`/databases/${database.id}/analyses/${analysis.id}`)
  }

  return (
    <main className="page">
      <div className="page-header">
        <div>
          <p className="eyebrow">{database.name}</p>
          <h1>Add an Analysis</h1>
        </div>
      </div>

      <div className="stack">
        <form className="panel form form-compact" onSubmit={handleCreate}>
          <SqlAssistant onUseQuery={handleUseQuery} />

          {!showEditor && (
            <p className="editor-toggle">
              <span className="muted">Prefer to write SQL yourself? </span>
              <button type="button" onClick={openEditor}>
                Open the editor ▸
              </button>
            </p>
          )}

          {showEditor && (
            <>
              <h2>Write your query</h2>
              <div className="query-workspace">
                <div className="query-editor">
                  <label className="field field-wide">
                    <span className="visually-hidden">SQL query</span>
                    <textarea
                      ref={editorRef}
                      className="sql-editor"
                      rows={7}
                      spellCheck={false}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={'SELECT snapshot_year,\n       COUNT(*) AS students\nFROM students\nGROUP BY snapshot_year\nORDER BY snapshot_year;'}
                    />
                    <span className="muted small">
                      Return a year (or other label) column and one or more numeric columns. Read-only SELECT queries only.
                    </span>
                  </label>

                  <div className="row">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={handleTest} disabled={!trimmedQuery}>
                      Test Query
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setQuery('')
                        setTested(null)
                      }}
                      disabled={!query}
                    >
                      Clear
                    </button>
                  </div>

                  {testIsCurrent && !tested.result.ok && <p className="message message-error">Test failed. {tested.result.error}</p>}
                  {tested && !testIsCurrent && (
                    <p className="muted small">The query changed. Test it again to enable Create Analysis.</p>
                  )}
                </div>

                <SchemaBrowser
                  tables={tables}
                  trackedTables={database.trackedTables}
                  pendingColumns={newColumns}
                  onInsert={handleInsert}
                  note={
                    onDemand
                      ? 'Creating an analysis starts tracking the columns its query uses. Change tracking in Database Settings.'
                      : undefined
                  }
                />
              </div>

              {validated && (
                <section className="preview" aria-live="polite">
                  <h2>Preview</h2>
                  {preview.status === 'loading' && <p className="muted" role="status">Running the query on this database's snapshots…</p>}
                  {preview.status === 'error' &&
                    (preview.error.kind === 'no-snapshots' ? (
                      <p className="muted">No snapshots yet, so there is nothing to preview. The analysis fills in after the first snapshot.</p>
                    ) : (
                      <p className="message message-error">Test failed. {preview.error.message}</p>
                    ))}
                  {preview.status === 'ready' && (
                    <>
                      <p className="message message-success">
                        Test succeeded. {preview.result.rows.length.toLocaleString()} row{preview.result.rows.length === 1 ? '' : 's'}.
                      </p>
                      {preview.result.rows.length === 0 ? (
                        <p className="muted">The query returned no rows yet. The chart fills in as snapshots are taken.</p>
                      ) : !hasChart(chart) ? (
                        <>
                          <p className="muted">The query has no numeric columns to chart, so the analysis will show its rows as a table.</p>
                          <ResultTable result={preview.result} chart={chart} caption="Query preview" />
                        </>
                      ) : (
                        <Suspense fallback={<p className="muted" role="status">Loading chart…</p>}>
                          <AnalysisChart result={preview.result} chart={chart} title={title.trim() || defaultTitle} />
                        </Suspense>
                      )}
                      <ChartSettings
                        result={preview.result}
                        chart={chart}
                        onChange={(next) => setChartEdit({ forQuery: trimmedQuery, chart: next })}
                      />
                    </>
                  )}
                </section>
              )}

              <label className="field">
                <span className="field-label">Card title (optional)</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={defaultTitle} />
              </label>
            </>
          )}

          <div className="row">
            {showEditor && (
              <button type="submit" className="btn btn-primary" disabled={!canCreate}>
                Create Analysis
              </button>
            )}
            <Link to={`/databases/${database.id}`} className="btn btn-secondary">Cancel</Link>
          </div>
            {showEditor && !canCreate && <p className="muted small">Test your query successfully to enable Create Analysis.</p>}
            {saveError && <p className="message message-error">{saveError}</p>}
        </form>
      </div>
    </main>
  )
}

export default AddAnalysis
