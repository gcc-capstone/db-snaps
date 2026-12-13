import { lazy, Suspense, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import type { DatabaseActions } from '../App'
import ChartSettings from '../components/ChartSettings'
import SchemaBrowser from '../components/SchemaBrowser'
import SqlAssistant from '../components/SqlAssistant'
import { buildAnalysisSql, defaultChart, isBuiltInType, tablesFor, typeParams } from '../data/analysisQueries'
import { columnLabel, inferChartConfig, type ChartConfig, type Unit } from '../data/analysisResult'
import { analysisTypes, customSqlType, type Analysis, type AnalysisParams, type TrackedDatabase } from '../data/mockData'
import { findReferencedColumns, validateSql, type SqlValidation } from '../data/sqlTools'
import { mergeTracked, sampleTables, type TrackedTables } from '../data/sampleTables'
import { useAnalysisResult } from '../data/useAnalysisResult'
import NotFound from './NotFound'

// The chart library is large, so it loads only when a preview is first shown.
const AnalysisChart = lazy(() => import('../components/AnalysisChart'))

// Columns in `wanted` that `tracked` doesn't have yet, by table.
function untracked(wanted: TrackedTables, tracked: TrackedTables): TrackedTables {
  return Object.fromEntries(
    Object.entries(wanted)
      .map(([table, columns]): [string, string[]] => [table, columns.filter((c) => !tracked[table]?.includes(c))])
      .filter(([, columns]) => columns.length > 0),
  )
}

// A starting name for the analysis card, from its setup.
function suggestTitle(typeId: string, params: AnalysisParams): string {
  const column = params.column ? columnLabel(params.column) : ''
  switch (typeId) {
    case 'record-count':
      return params.table ? `Total ${columnLabel(params.table)}` : 'Record Count'
    case 'retention':
      return column ? `${column} Retention` : 'Retention Rate'
    case 'change-count':
      return params.table ? `${columnLabel(params.table)} Changes` : 'Changes per Period'
    case 'category-share':
      return params.value?.trim() ? `${params.value.trim()} Share` : column ? `${column} Breakdown` : 'Category Share'
    default:
      return 'Custom Query'
  }
}

// A unique id, made when Create is clicked.
function newAnalysisId(typeId: string): string {
  return `${typeId}-${Date.now()}`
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

function AddAnalysisForm({ database, onUpdate }: { database: TrackedDatabase; onUpdate: DatabaseActions['onUpdate'] }) {
  const navigate = useNavigate()
  const [typeId, setTypeId] = useState(customSqlType.id)
  const [params, setParams] = useState<AnalysisParams>({ table: '' })
  const [title, setTitle] = useState('')
  const [query, setQuery] = useState('')
  // The query text that was tested, so editing the query invalidates the earlier result.
  const [tested, setTested] = useState<{ query: string; result: SqlValidation } | null>(null)
  // The editor stays folded away until the assistant suggests a query or the user asks for it.
  const [showEditor, setShowEditor] = useState(false)
  // A chart the user adjusted, remembered only for the setup it was made for.
  const [chartEdit, setChartEdit] = useState<{ forSetup: string; chart: ChartConfig } | null>(null)
  const editorRef = useRef<HTMLTextAreaElement>(null)

  const isCustom = !isBuiltInType(typeId)
  const onDemand = database.trackingMode === 'on-demand'
  const tables = tablesFor(database)
  const table = tables.find((t) => t.name === params.table)

  // ---- Custom SQL ----
  const trimmedQuery = query.trim()
  const testIsCurrent = tested !== null && tested.query === trimmedQuery
  const validated = isCustom && testIsCurrent && tested.result.ok

  // ---- What the analysis reads, and the tracking it needs ----
  // On-demand databases start tracking whatever the analysis uses that isn't tracked yet.
  const wanted: TrackedTables = isCustom
    ? validated
      ? findReferencedColumns(trimmedQuery)
      : {}
    : table
      ? { [table.name]: [table.primaryKey, ...(params.column ? [params.column] : [])] }
      : {}
  const newColumns: TrackedTables = onDemand ? untracked(wanted, database.trackedTables) : {}
  // The preview runs as if those columns were already tracked.
  const previewDatabase = onDemand ? { ...database, trackedTables: mergeTracked(database.trackedTables, newColumns) } : database

  // ---- The setup to preview (null until it is complete) ----
  let setupError: string | null = null
  let draft: Pick<Analysis, 'typeId' | 'params' | 'query'> | null = null
  if (isCustom) {
    if (validated) draft = { typeId: customSqlType.id, query: trimmedQuery }
  } else {
    try {
      buildAnalysisSql(previewDatabase, { typeId, params })
      draft = { typeId, params }
    } catch (error) {
      setupError = (error as Error).message
    }
  }

  const preview = useAnalysisResult(previewDatabase, draft)
  const setupKey = JSON.stringify(draft)
  const baseChart: ChartConfig = !isCustom
    ? defaultChart(typeId, params)
    : preview.status === 'ready'
      ? inferChartConfig(preview.result, guessUnit(trimmedQuery))
      : { kind: 'line', x: 'label', y: ['value'], unit: guessUnit(trimmedQuery) }
  const chart = chartEdit?.forSetup === setupKey ? chartEdit.chart : baseChart
  const setChart = (next: ChartConfig) => setChartEdit({ forSetup: setupKey, chart: next })

  // A query that ran, or one that can't run only because there are no snapshots yet, can be saved.
  const canCreate =
    draft !== null && (preview.status === 'ready' || (preview.status === 'error' && preview.error.kind === 'no-snapshots'))

  const handleTest = () => setTested({ query: trimmedQuery, result: validateSql(trimmedQuery) })

  const chooseType = (id: string) => {
    setTypeId(id)
    if (isBuiltInType(id) && !table) setParams({ table: tables.find((t) => t.name in database.trackedTables || onDemand)?.name ?? '' })
  }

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

  const handleCreate = (event: FormEvent) => {
    event.preventDefault()
    if (!canCreate || !draft) return
    const analysis: Analysis = {
      ...draft,
      id: newAnalysisId(typeId),
      title: title.trim() || suggestTitle(typeId, params),
      chart,
    }
    const trackedTables = onDemand ? mergeTracked(database.trackedTables, newColumns) : database.trackedTables
    onUpdate({ ...database, trackedTables, analyses: [...database.analyses, analysis] })
    navigate(`/databases/${database.id}/analyses/${analysis.id}`)
  }

  const showDetails = !isCustom || showEditor
  // Example values for Category Share, from the table preview.
  const valueSuggestions = table && params.column
    ? [...new Set(table.rows.map((r) => r[params.column!]).filter((v) => v !== null).map(String))].sort()
    : []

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
          <fieldset className="choice-grid">
            <legend className="field-label">What do you want to measure?</legend>
            {analysisTypes.map((t) => (
              <label key={t.id} className={typeId === t.id ? 'choice choice-selected' : 'choice'}>
                <input type="radio" name="analysis-type" value={t.id} checked={typeId === t.id} onChange={() => chooseType(t.id)} />
                <span className="choice-name">{t.name}</span>
                <span className="muted small">{t.description}</span>
              </label>
            ))}
          </fieldset>

          {!isCustom && (
            <>
              <h2>Set it up</h2>
              <div className="field-pair">
                <label className="field">
                  <span className="field-label">Table</span>
                  <select value={params.table} onChange={(e) => setParams({ table: e.target.value })}>
                    <option value="" disabled>Choose a table</option>
                    {tables.map((t) => {
                      const usable = onDemand || t.name in database.trackedTables
                      return (
                        <option key={t.name} value={t.name} disabled={!usable}>
                          {t.name}{usable ? '' : ' (not tracked)'}
                        </option>
                      )
                    })}
                  </select>
                </label>
                {typeParams[typeId].column && (
                  <label className="field">
                    <span className="field-label">Column</span>
                    <select value={params.column ?? ''} onChange={(e) => setParams({ ...params, column: e.target.value, value: undefined })} disabled={!table}>
                      <option value="" disabled>Choose a column</option>
                      {table?.columns
                        .filter((c) => c.name !== table.primaryKey)
                        .map((c) => {
                          const usable = onDemand || database.trackedTables[table.name]?.includes(c.name)
                          return (
                            <option key={c.name} value={c.name} disabled={!usable}>
                              {c.name}{usable ? '' : ' (not tracked)'}
                            </option>
                          )
                        })}
                    </select>
                  </label>
                )}
              </div>
              {typeParams[typeId].value && (
                <label className="field">
                  <span className="field-label">Value to count (optional)</span>
                  <input
                    list="category-values"
                    value={params.value ?? ''}
                    onChange={(e) => setParams({ ...params, value: e.target.value })}
                    placeholder={valueSuggestions[0] ? `e.g. ${valueSuggestions[0]}` : 'Any value'}
                    disabled={!params.column}
                  />
                  <datalist id="category-values">
                    {valueSuggestions.map((v) => <option key={v} value={v} />)}
                  </datalist>
                  <span className="muted small">Leave empty to see every value's share.</span>
                </label>
              )}
              {setupError && params.table && <p className="muted small">{setupError}</p>}
              {onDemand && Object.keys(newColumns).length > 0 && (
                <p className="muted small">
                  Creating this analysis starts tracking {Object.values(newColumns).flat().map((c) => <code key={c}>{c} </code>)}
                  in <code>{params.table}</code>.
                </p>
              )}
            </>
          )}

          {isCustom && <SqlAssistant onUseQuery={handleUseQuery} />}

          {isCustom && !showEditor && (
            <p className="editor-toggle">
              <span className="muted">Prefer to write SQL yourself? </span>
              <button type="button" onClick={openEditor}>
                Open the editor ▸
              </button>
            </p>
          )}

          {isCustom && showEditor && (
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
                  tables={sampleTables}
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
            </>
          )}

          {draft && (
            <section className="preview" aria-live="polite">
              <h2>Preview</h2>
              {preview.status === 'loading' && <p className="muted" role="status">Running the query on this database's snapshots…</p>}
              {preview.status === 'error' &&
                (preview.error.kind === 'no-snapshots' ? (
                  <p className="muted">No snapshots yet, so there is nothing to preview. The analysis fills in after the first snapshot.</p>
                ) : (
                  <p className="message message-error">{isCustom ? 'Test failed. ' : ''}{preview.error.message}</p>
                ))}
              {preview.status === 'ready' && (
                <>
                  {isCustom && (
                    <p className="message message-success">
                      Test succeeded. {preview.result.rows.length.toLocaleString()} row{preview.result.rows.length === 1 ? '' : 's'}.
                    </p>
                  )}
                  {preview.result.rows.length === 0 ? (
                    <p className="muted">The query returned no rows yet. The chart fills in as snapshots are taken.</p>
                  ) : (
                    <Suspense fallback={<p className="muted" role="status">Loading chart…</p>}>
                      <AnalysisChart result={preview.result} chart={chart} title={title.trim() || suggestTitle(typeId, params)} />
                    </Suspense>
                  )}
                  <ChartSettings result={preview.result} chart={chart} onChange={setChart} />
                </>
              )}
            </section>
          )}

          {showDetails && (
            <label className="field">
              <span className="field-label">Card title (optional)</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={suggestTitle(typeId, params)} />
            </label>
          )}

          <div className="row">
            {showDetails && (
              <button type="submit" className="btn btn-primary" disabled={!canCreate}>
                Create Analysis
              </button>
            )}
            <Link to={`/databases/${database.id}`} className="btn btn-secondary">Cancel</Link>
          </div>
          {showDetails && !canCreate && (
            <p className="muted small">
              {isCustom ? 'Test your query successfully to enable Create Analysis.' : 'Finish the setup above to enable Create Analysis.'}
            </p>
          )}
        </form>
      </div>
    </main>
  )
}

export default AddAnalysis
