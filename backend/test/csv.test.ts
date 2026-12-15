/*
Checks that the CSV parser keeps quoted commas, escaped quotes, blank fields, and either kind of line ending, and that a quote left open is rejected.
*/

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCsv } from '../src/sources/csv.ts'

test('parses quoted fields, escaped quotes and embedded newlines', () => {
  const text = 'a,b,c\n"x, y","say ""hi""","line1\nline2"\n'
  assert.deepEqual(parseCsv(text), [
    ['a', 'b', 'c'],
    ['x, y', 'say "hi"', 'line1\nline2'],
  ])
})

test('handles CRLF, a byte order mark, empty fields and no trailing newline', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n1,\r\n,2'), [
    ['a', 'b'],
    ['1', ''],
    ['', '2'],
  ])
})

test('rejects an unclosed quote', () => {
  assert.throws(() => parseCsv('a\n"oops'), /Unclosed quoted field/)
})
