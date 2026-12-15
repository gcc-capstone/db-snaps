/*
Checks that a reset deletes the catalog and snapshot files but nothing else, and that an app started afterward has no databases.
*/

import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createApp } from '../src/app.ts'
import { resetData } from '../src/store/resetData.ts'
import { tempDir } from './helpers.ts'

test('resetData removes the catalog and snapshot files but nothing else', () => {
  const dir = tempDir()
  mkdirSync(path.join(dir, 'databases'))
  writeFileSync(path.join(dir, 'motus.db'), 'catalog')
  writeFileSync(path.join(dir, 'motus.db-wal'), 'wal')
  writeFileSync(path.join(dir, 'databases', 'one.db'), 'snapshots')
  writeFileSync(path.join(dir, 'notes.txt'), 'keep me')

  assert.deepEqual(resetData(dir), ['motus.db', 'motus.db-wal', 'databases'])

  assert.equal(existsSync(path.join(dir, 'motus.db')), false)
  assert.equal(existsSync(path.join(dir, 'databases')), false)
  assert.equal(readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'keep me')
})

test('resetData does nothing for an empty or missing data folder', () => {
  assert.deepEqual(resetData(tempDir()), [])
  assert.deepEqual(resetData(path.join(tempDir(), 'missing')), [])
})

test('an app started after a reset has no databases', async () => {
  process.env.LOG_LEVEL = 'error'
  const dataDir = tempDir()
  const sourcesRoot = path.resolve(import.meta.dirname, '../sample-data')
  const first = createApp({ dataDir, sourcesRoot, queryRowLimit: 100 })
  await new Promise<void>((resolve) => first.server.listen(0, resolve))
  const address = first.server.address()
  const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  const created = await fetch(`${base}/api/databases`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Demo Students', connectionString: 'gdrive://motus-demo/students' }),
  })
  assert.equal(created.status, 201)
  first.close()

  resetData(dataDir)

  const second = createApp({ dataDir, sourcesRoot, queryRowLimit: 100 })
  await new Promise<void>((resolve) => second.server.listen(0, resolve))
  const secondAddress = second.server.address()
  const secondBase = `http://127.0.0.1:${typeof secondAddress === 'object' && secondAddress ? secondAddress.port : 0}`
  try {
    assert.deepEqual(await (await fetch(`${secondBase}/api/databases`)).json(), [])
  } finally {
    second.close()
  }
})
