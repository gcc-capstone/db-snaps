/*
Reads a source and returns each table's columns plus its first rows. The setup pages use that preview so a person can see what connecting the database would track.
*/

import type { DataSource, Row, TableSchema } from './types.ts'

export type TablePreview = TableSchema & {
  totalRows: number
  // The first rows of the table, to help users choose what to track.
  rows: Row[]
}

export async function previewTables(source: DataSource, rowCount = 10): Promise<TablePreview[]> {
  const tables = await source.listTables()
  const previews: TablePreview[] = []
  for (const table of tables) {
    const rows = await source.readTable(table.name)
    previews.push({ ...table, totalRows: rows.length, rows: rows.slice(0, rowCount).map(jsonSafe) })
  }
  return previews
}

// JSON cannot hold bigint, so integers too large for a JavaScript number are sent as text.
function jsonSafe(row: Row): Row {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]))
}
