// Names for analyses: the limits on a name, and a suggestion worked out from what a query does.
// The suggestion is a rule-based stand-in for the assistant (which is also a prototype stub); a real model can replace
// suggestTitle() without changing anything that calls it.

export const maxTitleLength = 80

const acronyms: Record<string, string> = { gpa: 'GPA', id: 'ID', ssn: 'SSN', sku: 'SKU' }

// "major_changes" -> "Major Changes"
export function identifierLabel(identifier: string): string {
  return identifier
    .replace(/"/g, '')
    .split('_')
    .filter(Boolean)
    .map((word) => acronyms[word.toLowerCase()] ?? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
}

// The text after WHERE and before the next clause, or an empty string.
function whereClause(text: string): string {
  return /\bwhere\b(.*?)(?=\bgroup\s+by\b|\border\s+by\b|\bhaving\b|\blimit\b|$)/i.exec(text)?.[1] ?? ''
}

// What the query measures, such as "Total Students" or "Retention Rate", or null when it has no recognisable measure.
function measureOf(text: string, table: string | undefined): string | null {
  if (/100(\.0)?\s*\*/.test(text)) {
    const condition = /\bcase\s+when\s+[\w."]+\s*=\s*'([^']+)'/i.exec(text)?.[1]
    if (!condition) return 'Percentage'
    // "still active" is what retention means in this app.
    return /^active$/i.test(condition) ? 'Retention Rate' : `${condition} Rate`
  }
  const distinct = /\bcount\s*\(\s*distinct\s+(?:\w+\.)?"?(\w+)"?\s*\)/i.exec(text)?.[1]
  if (distinct) return `Unique ${identifierLabel(distinct)}`
  if (/\bcount\s*\(/i.test(text)) return table ? `Total ${identifierLabel(table)}` : 'Total Records'
  const aggregate = /\b(avg|sum|max|min)\s*\(\s*(?:\w+\.)?"?(\w+)"?\s*\)/i.exec(text)
  if (aggregate) {
    const prefix = { avg: 'Average', sum: 'Total', max: 'Highest', min: 'Lowest' }[aggregate[1].toLowerCase() as 'avg' | 'sum' | 'max' | 'min']
    return `${prefix} ${identifierLabel(aggregate[2])}`
  }
  return null
}

// A short name for what the query shows, such as "Computer Science Retention Rate". Empty when there is no query.
export function suggestTitle(sql: string): string {
  const text = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ').trim()
  if (!text) return ''

  const table = /\bfrom\s+"?(\w+)"?/i.exec(text)?.[1]
  const measure = measureOf(text, table)
  // Values the query filters to, such as 'Computer Science', lead the name.
  const scope = [...whereClause(text).matchAll(/[\w."]+\s*=\s*'([^']+)'/g)].map((match) => match[1])
  // Grouping by snapshot is the normal "over time" view, so only other groupings are named.
  const groupColumn = /\bgroup\s+by\s+(?:\w+\.)?"?(\w+)"?/i.exec(text)?.[1]
  const grouping = groupColumn && !/^snapshot_/i.test(groupColumn) ? `by ${identifierLabel(groupColumn)}` : ''

  const core = measure ?? (table ? `${identifierLabel(table)} Over Time` : '')
  if (!core) return ''
  return [...scope, core, grouping].filter(Boolean).join(' ').slice(0, maxTitleLength).trim()
}
