import { useMemo, useState } from 'react'
import { suggestAnalyses } from '../data/analysisSuggestions'
import type { TrackingMode } from '../data/mockData'
import type { TablePreview, TrackedTables } from '../data/sampleTables'

type SuggestedAnalysesProps = {
  tables: TablePreview[]
  trackedTables: TrackedTables
  trackingMode: TrackingMode
  onUseQuery: (sql: string, title: string) => void
}

// Three analyses worth tracking, worked out from the tables and columns this database stores.
function SuggestedAnalyses({ tables, trackedTables, trackingMode, onUseQuery }: SuggestedAnalysesProps) {
  const suggestions = useMemo(() => suggestAnalyses(tables, trackedTables, trackingMode), [tables, trackedTables, trackingMode])
  const [usedId, setUsedId] = useState<string | null>(null)

  if (suggestions.length === 0) return null

  return (
    <section className="suggestions" aria-labelledby="suggested-analyses-heading">
      <h2 id="suggested-analyses-heading">Suggested analyses</h2>
      <p className="muted small">Based on the data this database stores. Pick one to put its query in the editor, then test it.</p>
      <ul className="suggestion-list">
        {suggestions.map((suggestion) => (
          <li key={suggestion.id} className="suggestion">
            <div>
              <strong>{suggestion.title}</strong>
              <p className="muted small">{suggestion.description}</p>
            </div>
            <button
              type="button"
              className={usedId === suggestion.id ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'}
              onClick={() => {
                setUsedId(suggestion.id)
                onUseQuery(suggestion.sql, suggestion.title)
              }}
            >
              {usedId === suggestion.id ? '✓ Added to editor' : 'Use this query'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default SuggestedAnalyses
