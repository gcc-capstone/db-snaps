/*
Shared pieces for the backend tests: a temporary directory for each test, and a small inventory dataset that is separate from the student and employee sample data.
*/

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

export function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'motus-test-'))
}

// An inventory dataset: a different domain from the sample data, with a two-column primary key.
export const inventoryManifest = {
  tables: [
    {
      name: 'warehouses',
      file: 'warehouses.csv',
      primaryKey: ['warehouse_id'],
      columns: [
        { name: 'warehouse_id', type: 'text' },
        { name: 'city', type: 'text' },
        { name: 'active', type: 'boolean' },
      ],
    },
    {
      name: 'stock',
      file: 'stock.csv',
      primaryKey: ['warehouse_id', 'sku'],
      columns: [
        { name: 'warehouse_id', type: 'text' },
        { name: 'sku', type: 'text' },
        { name: 'quantity', type: 'integer' },
        { name: 'unit_price', type: 'real' },
        { name: 'counted_on', type: 'date' },
      ],
    },
  ],
}

export const warehousesCsv = 'warehouse_id,city,active\nW1,Pittsburgh,true\nW2,"Erie, PA",no\n'

export const stockCsv = [
  'warehouse_id,sku,quantity,unit_price,counted_on',
  'W1,A-100,40,2.5,2026-11-01',
  'W1,B-200,0,10,2026-11-01',
  'W2,A-100,12,2.75,',
].join('\r\n')

// Writes a source folder named `folder` inside `root` and returns its path.
export function writeSource(root: string, folder: string, files: Record<string, string | object>): string {
  const dir = path.join(root, folder)
  mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  }
  return dir
}

export function writeInventory(root: string, folder = 'inventory', stock = stockCsv): string {
  return writeSource(root, folder, {
    'manifest.json': inventoryManifest,
    'warehouses.csv': warehousesCsv,
    'stock.csv': stock,
  })
}
