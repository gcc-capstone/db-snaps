/*
Runs one read-only SELECT or WITH statement against a database's snapshot file. It returns the column names and rows, and says when the result was cut off at the row limit.
*/

import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'

export type QueryResult = {
  columns: string[]
  rows: SQLOutputValue[][]
  // True when the query returned more rows than the limit; only the first `limit` rows are included.
  truncated: boolean
}

export class QueryError extends Error {}

// Runs one SELECT or WITH statement against a snapshot store, through a read-only connection
// so nothing a query does can change the stored history.
export function runQuery(file: string, sql: string, limit: number): QueryResult {
  const { firstWord, multipleStatements } = inspectSql(sql)
  if (!firstWord) throw new QueryError('Enter a query to run.')
  if (multipleStatements) throw new QueryError('Only one statement is allowed.')
  if (firstWord !== 'select' && firstWord !== 'with') throw new QueryError('Queries must start with SELECT or WITH.')

  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const statement = db.prepare(sql)
    statement.setReturnArrays(true)
    const columns = statement.columns().map((c) => c.name)
    const rows: SQLOutputValue[][] = []
    let truncated = false
    for (const row of statement.iterate()) {
      if (rows.length === limit) {
        truncated = true
        break
      }
      rows.push(row as unknown as SQLOutputValue[])
    }
    return { columns, rows, truncated }
  } catch (error) {
    throw new QueryError((error as Error).message)
  } finally {
    db.close()
  }
}

// SQLite silently ignores anything after the first statement, so a second statement must be caught here.
// Skips comments and quoted text so semicolons and keywords inside them do not count.
export function inspectSql(sql: string): { firstWord: string; multipleStatements: boolean } {
  let firstWord = ''
  let ended = false
  let i = 0

  while (i < sql.length) {
    const char = sql[i]
    const next = sql[i + 1]

    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', i)
      i = end === -1 ? sql.length : end + 1
      continue
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? sql.length : end + 2
      continue
    }
    if (/\s/.test(char)) {
      i++
      continue
    }

    if (ended) return { firstWord, multipleStatements: true }
    if (char === ';') {
      ended = true
      i++
      continue
    }
    if (!firstWord) firstWord = (/^[A-Za-z_]+/.exec(sql.slice(i))?.[0] ?? char).toLowerCase()

    const close = char === '[' ? ']' : `'"\``.includes(char) ? char : undefined
    if (close) {
      i = skipQuoted(sql, i + 1, close)
      continue
    }
    i++
  }
  return { firstWord, multipleStatements: false }
}

// Index just past the closing quote. A doubled quote ('' or "") is an escaped quote, not the end.
function skipQuoted(sql: string, from: number, close: string): number {
  let i = from
  while (i < sql.length) {
    if (sql[i] === close) {
      if (close !== ']' && sql[i + 1] === close) {
        i += 2
        continue
      }
      return i + 1
    }
    i++
  }
  return sql.length
}
