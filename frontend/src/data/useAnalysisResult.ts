import { useEffect, useState } from 'react'
import type { AnalysisResult } from './analysisResult'
import type { Analysis, TrackedDatabase } from './mockData'
import { QueryError, runAnalysis, runnerFor } from './queryRunner'

export type AnalysisState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; error: QueryError }
  | { status: 'ready'; result: AnalysisResult }

// Results shared by every page, so the dashboard cards and the detail page don't each run the same query.
// Keyed by everything that changes the answer: the database's snapshots and tracked columns, and the analysis setup.
const cache = new Map<string, Promise<AnalysisResult>>()

type AnalysisSetup = Pick<Analysis, 'typeId' | 'params' | 'query'>

function cacheKey(database: TrackedDatabase, analysis: AnalysisSetup | null): string | null {
  if (!analysis) return null
  return JSON.stringify([
    database.id,
    database.snapshotCount,
    database.lastSnapshotAt,
    database.snapshots?.length,
    database.trackedTables,
    analysis.typeId,
    analysis.params,
    analysis.query,
  ])
}

function toQueryError(error: unknown): QueryError {
  return error instanceof QueryError ? error : new QueryError(error instanceof Error ? error.message : String(error), 'query')
}

// Runs an analysis (or reuses a cached run) and reports loading, error or ready. `retry` runs it again after an error.
// Pass null to run nothing yet (status 'idle'), e.g. while a new analysis is still being set up.
export function useAnalysisResult(
  database: TrackedDatabase,
  analysis: AnalysisSetup | null,
): AnalysisState & { retry: () => void } {
  const key = cacheKey(database, analysis)
  const [attempt, setAttempt] = useState(0)
  const runKey = `${key}#${attempt}`
  // The outcome of the run for `runKey`. A different key means a new run is still loading.
  const [settled, setSettled] = useState<{ runKey: string; state: AnalysisState } | null>(null)

  useEffect(() => {
    if (key === null || analysis === null) return
    let current = true
    let promise = cache.get(key)
    if (!promise) {
      promise = runAnalysis(database, analysis, runnerFor(database))
      cache.set(key, promise)
      // Failed runs are not kept, so Retry (or coming back later) runs the query again.
      promise.catch(() => cache.delete(key))
    }
    promise.then(
      (result) => current && setSettled({ runKey, state: { status: 'ready', result } }),
      (error) => current && setSettled({ runKey, state: { status: 'error', error: toQueryError(error) } }),
    )
    return () => {
      current = false
    }
    // `key` covers everything in database and analysis that changes the result.
  }, [runKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const state: AnalysisState = key === null ? { status: 'idle' } : settled?.runKey === runKey ? settled.state : { status: 'loading' }
  return { ...state, retry: () => setAttempt((n) => n + 1) }
}
