/*
Checks that only a gdrive://motus-demo/<folder> connection string is accepted, and that other accounts, shapes, and folder names are rejected.
*/

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConnectionString } from '../src/sources/connectionString.ts'

test('maps a demo Google Drive connection string to a local folder', () => {
  assert.deepEqual(parseConnectionString('gdrive://motus-demo/students'), { type: 'local-folder', folder: 'students' })
  assert.deepEqual(parseConnectionString('  GDRIVE://Motus-Demo/employees/ '), { type: 'local-folder', folder: 'employees' })
})

test('rejects other formats, accounts and folder names', () => {
  assert.throws(() => parseConnectionString('postgresql://host:5432/db'), /must look like gdrive:\/\/motus-demo\/<folder>/)
  assert.throws(() => parseConnectionString('gdrive://someone-else/students'), /Unknown Google Drive account "someone-else"/)
  assert.throws(() => parseConnectionString('gdrive://motus-demo/students/extra'), /must look like/)
  assert.throws(() => parseConnectionString('gdrive://motus-demo/..'), /Invalid folder name/)
})
