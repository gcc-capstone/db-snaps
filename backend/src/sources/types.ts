/*
Describes what every data source must provide: column types, table shape, and ways to list tables and read every row. The rest of the server uses this shape, so a future Drive reader can replace the CSV reader without changing storage.
*/

export const columnTypes = ['integer', 'real', 'numeric', 'text', 'boolean', 'date', 'datetime'] as const

export type ColumnType = (typeof columnTypes)[number]

export type ColumnSchema = {
  name: string
  type: ColumnType
}

export type TableSchema = {
  name: string
  // One or more columns that identify a record, used to match records between snapshots.
  primaryKey: string[]
  columns: ColumnSchema[]
}

export type CellValue = string | number | bigint | null

export type Row = Record<string, CellValue>

export interface DataSource {
  listTables(): Promise<TableSchema[]>
  // Every row of the table, with a value (possibly null) for every column in its schema.
  readTable(name: string): Promise<Row[]>
}

export type SourceConfig = { type: 'local-folder'; folder: string }
