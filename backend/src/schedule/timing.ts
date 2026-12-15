/*
Turns a snapshot schedule into the next due time, and a retention choice into the date when old snapshots should be deleted. It also defines the day, week, month, and year units used when fast-forwarding.
*/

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

// Units accepted when fast-forwarding the demo clock.
export const timeUnits = ['days', 'weeks', 'months', 'years'] as const
export type TimeUnit = (typeof timeUnits)[number]

export function isTimeUnit(value: unknown): value is TimeUnit {
  return typeof value === 'string' && (timeUnits as readonly string[]).includes(value)
}

// Most of each unit a single fast-forward may cover (100 years in every case).
export const maxAmountPerUnit: Record<TimeUnit, number> = { days: 36_500, weeks: 5_200, months: 1_200, years: 100 }

// `from` moved by a number of calendar months in UTC, staying in the target month: Jan 31 plus one month is
// Feb 28 (or 29), not Mar 3. Negative values move backwards.
function addMonths(from: Date, months: number): Date {
  const result = new Date(from.getTime())
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + months)
  const lastDayOfMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDayOfMonth))
  return result
}

function addDays(from: Date, days: number): Date {
  const result = new Date(from.getTime())
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

// `from` moved forward by a calendar amount, in UTC.
export function addDuration(from: Date, amount: number, unit: TimeUnit): Date {
  switch (unit) {
    case 'days':
      return addDays(from, amount)
    case 'weeks':
      return addDays(from, amount * 7)
    case 'months':
      return addMonths(from, amount)
    case 'years':
      return addMonths(from, amount * 12)
  }
}

const frequencyStep: Record<SnapshotFrequency, { amount: number; unit: TimeUnit }> = {
  daily: { amount: 1, unit: 'days' },
  weekly: { amount: 1, unit: 'weeks' },
  monthly: { amount: 1, unit: 'months' },
  yearly: { amount: 1, unit: 'years' },
}

// Instant when the next scheduled snapshot becomes due after a successful one.
export function nextDueAt(lastSuccessfulAt: Date, frequency: SnapshotFrequency): Date {
  const { amount, unit } = frequencyStep[frequency]
  return addDuration(lastSuccessfulAt, amount, unit)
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

const retentionMonths: Record<Exclude<SnapshotRetention, 'forever'>, number> = {
  '3-months': 3,
  '6-months': 6,
  '1-year': 12,
  '2-years': 24,
  '5-years': 60,
}

// Snapshots taken strictly before this instant are past their TTL. null means keep forever.
export function retentionCutoff(retention: SnapshotRetention, now: Date = new Date()): Date | null {
  if (retention === 'forever') return null
  return addMonths(now, -retentionMonths[retention])
}
