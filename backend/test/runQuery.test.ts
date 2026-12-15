/*
Checks that a query returns column names and rows, stops at the row limit, and rejects anything other than one read-only SELECT or WITH statement.
*/

import assert from 'node:assert/strict'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { before, test } from 'node:test'
import { inspectSql, runQuery } from '../src/queries/runQuery.ts'
import { tempDir } from './helpers.ts'

let file: string

before(() => {
  file = path.join(tempDir(), 'store.db')
  const db = new DatabaseSync(file)
  db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT); INSERT INTO items VALUES (1, 'a;b'), (2, 'c'), (3, 'd')")
  db.close()
})

test('returns column names and rows as arrays', () => {
  assert.deepEqual(runQuery(file, 'SELECT id, label, id FROM items ORDER BY id LIMIT 2', 100), {
    columns: ['id', 'label', 'id'],
    rows: [
      [1, 'a;b'],
      [2, 'c'],
    ].map(([id, label]) => [id, label, id]),
    truncated: false,
  })
})

test('stops at the row limit and says so', () => {
  const result = runQuery(file, 'SELECT id FROM items ORDER BY id', 2)
  assert.deepEqual(result.rows, [[1], [2]])
  assert.equal(result.truncated, true)
})

test('allows WITH, comments, a trailing semicolon, and semicolons inside strings', () => {
  const sql = "-- count\nWITH x AS (SELECT * FROM items WHERE label <> ';') /* ; */ SELECT COUNT(*) AS n FROM x;"
  assert.deepEqual(runQuery(file, sql, 10).rows, [[3]])
})

test('rejects anything other than one SELECT or WITH statement', () => {
  const cases: [string, RegExp][] = [
    ['', /Enter a query/],
    ['  -- just a comment', /Enter a query/],
    ['DELETE FROM items', /must start with SELECT or WITH/],
    ["ATTACH DATABASE 'other.db' AS other", /must start with SELECT or WITH/],
    ['PRAGMA table_info(items)', /must start with SELECT or WITH/],
    ['SELECT 1; DELETE FROM items', /Only one statement/],
    ['SELECT 1; -- fine\n SELECT 2', /Only one statement/],
    ['SELECT * FROM missing', /no such table: missing/],
  ]
  for (const [sql, error] of cases) {
    assert.throws(() => runQuery(file, sql, 10), error, sql)
  }
})

test('cannot write even when a write hides behind WITH', () => {
  assert.throws(() => runQuery(file, 'WITH x AS (SELECT 1) DELETE FROM items', 10), /readonly/)
  assert.deepEqual(runQuery(file, 'SELECT COUNT(*) FROM items', 10).rows, [[3]])
})

test('inspectSql skips quoted identifiers and finds the first keyword', () => {
  assert.deepEqual(inspectSql('/* x */ select "a;b", [c;d], `e;f` from t'), { firstWord: 'select', multipleStatements: false })
})
