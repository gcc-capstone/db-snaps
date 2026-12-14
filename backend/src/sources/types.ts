// What every data source (local folder now, Google Drive later) must provide.
// Nothing outside src/sources should know where the raw tables come from.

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
