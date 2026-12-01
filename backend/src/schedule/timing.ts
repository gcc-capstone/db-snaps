// How often a database is snapshotted, and how long each snapshot is kept.

export const snapshotFrequencies = ['daily', 'weekly', 'monthly', 'yearly'] as const
export type SnapshotFrequency = (typeof snapshotFrequencies)[number]

export const snapshotRetentions = ['3-months', '6-months', '1-year', '2-years', '5-years', 'forever'] as const
export type SnapshotRetention = (typeof snapshotRetentions)[number]

export function isSnapshotFrequency(value: unknown): value is SnapshotFrequency {
  return typeof value === 'string' && (snapshotFrequencies as readonly string[]).includes(value)
}

export function isSnapshotRetention(value: unknown): value is SnapshotRetention {
  return typeof value === 'string' && (snapshotRetentions as readonly string[]).includes(value)
}

// Instant when the next scheduled snapshot becomes due after a successful one.
export function nextDueAt(lastSuccessfulAt: Date, frequency: SnapshotFrequency): Date {
  const next = new Date(lastSuccessfulAt.getTime())
  switch (frequency) {
    case 'daily':
      next.setUTCDate(next.getUTCDate() + 1)
      break
    case 'weekly':
      next.setUTCDate(next.getUTCDate() + 7)
      break
    case 'monthly':
      next.setUTCMonth(next.getUTCMonth() + 1)
      break
    case 'yearly':
      next.setUTCFullYear(next.getUTCFullYear() + 1)
      break
  }
  return next
}

// Due when there has never been a successful snapshot, or when the interval since the last one has elapsed.
export function isSnapshotDue(
  lastSuccessfulAt: string | null,
  frequency: SnapshotFrequency,
  now: Date = new Date(),
): boolean {
  if (lastSuccessfulAt === null) return true
  return now.getTime() >= nextDueAt(new Date(lastSuccessfulAt), frequency).getTime()
}

// Snapshots taken strictly before this instant are past their TTL. null means keep forever.
export function retentionCutoff(retention: SnapshotRetention, now: Date = new Date()): Date | null {
  if (retention === 'forever') return null
  const cutoff = new Date(now.getTime())
  switch (retention) {
    case '3-months':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 3)
      break
    case '6-months':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 6)
      break
    case '1-year':
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1)
      break
    case '2-years':
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2)
      break
    case '5-years':
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 5)
      break
  }
  return cutoff
}
