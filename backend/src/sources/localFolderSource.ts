/*
Reads one sample-data folder as a database: manifest.json names the tables, and each CSV file is one table. It checks the column types and primary key, then returns every row for a snapshot to copy.
*/

import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { isIdentifier, reservedTablePrefixes, snapshotColumns } from '../identifiers.ts'
import { parseCsv } from './csv.ts'
import { columnTypes, type CellValue, type ColumnType, type DataSource, type Row, type TableSchema } from './types.ts'

// A folder holding manifest.json plus one CSV file per table:
//
//   { "tables": [{ "name": "orders", "file": "orders.csv", "primaryKey": ["order_id"],
//                  "columns": [{ "name": "order_id", "type": "integer" }, ...] }] }
//
// Each CSV has a header row naming its columns; extra CSV columns are ignored.

export const manifestFileName = 'manifest.json'

const fileNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

type ManifestTable = TableSchema & { file: string }

export class SourceError extends Error {}

export class LocalFolderSource implements DataSource {
  readonly folder: string
  private manifest: ManifestTable[] | undefined

  constructor(folder: string) {
    this.folder = folder
  }

  async listTables(): Promise<TableSchema[]> {
    return (await this.loadManifest()).map(({ name, primaryKey, columns }) => ({ name, primaryKey, columns }))
  }

  async readTable(name: string): Promise<Row[]> {
    const table = (await this.loadManifest()).find((t) => t.name === name)
    if (!table) throw new SourceError(`Table "${name}" is not in ${manifestFileName}`)

    let text: string
    try {
      text = await readFile(path.join(this.folder, table.file), 'utf8')
    } catch {
      throw new SourceError(`Could not read ${table.file} for table "${name}"`)
    }

    let records: string[][]
    try {
      records = parseCsv(text)
    } catch (error) {
      throw new SourceError(`${table.file}: ${(error as Error).message}`)
    }
    const [header, ...lines] = records
    if (!header) throw new SourceError(`${table.file} is empty; it needs a header row`)

    const positions = table.columns.map((column) => {
      const index = header.indexOf(column.name)
      if (index === -1) throw new SourceError(`${table.file} is missing column "${column.name}"`)
      return index
    })

    return lines
      .map((fields, i) => ({ fields, line: i + 2 }))
      .filter(({ fields }) => !(fields.length === 1 && fields[0] === ''))
      .map(({ fields, line }) => {
        if (fields.length !== header.length) {
          throw new SourceError(`${table.file} line ${line}: expected ${header.length} fields, found ${fields.length}`)
        }
        const row: Row = {}
        table.columns.forEach((column, c) => {
          const value = convert(fields[positions[c]], column.type)
          if (value === undefined) {
            throw new SourceError(`${table.file} line ${line}: column "${column.name}" expects ${column.type}, got "${fields[positions[c]]}"`)
          }
          if (value === null && table.primaryKey.includes(column.name)) {
            throw new SourceError(`${table.file} line ${line}: primary key column "${column.name}" is empty`)
          }
          row[column.name] = value
        })
        return row
      })
  }

  private async loadManifest(): Promise<ManifestTable[]> {
    if (this.manifest) return this.manifest
    let raw: unknown
    try {
      raw = JSON.parse(await readFile(path.join(this.folder, manifestFileName), 'utf8'))
    } catch (error) {
      const reason = error instanceof SyntaxError ? 'is not valid JSON' : 'could not be read'
      throw new SourceError(`${manifestFileName} ${reason}`)
    }
    this.manifest = validateManifest(raw)
    return this.manifest
  }
}

// undefined means the text is not a valid value of the type. An empty field is null.
function convert(text: string, type: ColumnType): CellValue | undefined {
  const value = text.trim()
  if (value === '') return null
  switch (type) {
    case 'integer': {
      if (!/^[+-]?\d+$/.test(value)) return undefined
      const big = BigInt(value)
      return big >= Number.MIN_SAFE_INTEGER && big <= Number.MAX_SAFE_INTEGER ? Number(big) : big
    }
    case 'real':
    case 'numeric': {
      const number = Number(value)
      return Number.isFinite(number) ? number : undefined
    }
    case 'boolean': {
      const lower = value.toLowerCase()
      if (['true', 't', 'yes', 'y', '1'].includes(lower)) return 1
      if (['false', 'f', 'no', 'n', '0'].includes(lower)) return 0
      return undefined
    }
    default:
      return text
  }
}

function validateManifest(raw: unknown): ManifestTable[] {
  const fail = (message: string): never => {
    throw new SourceError(`${manifestFileName}: ${message}`)
  }
  if (!isObject(raw) || !Array.isArray(raw.tables)) fail('expected an object with a "tables" array')
  const tables = (raw as { tables: unknown[] }).tables
  const seenTables = new Set<string>()

  return tables.map((entry, t): ManifestTable => {
    if (!isObject(entry)) return fail(`tables[${t}] must be an object`)
    const { name, file, primaryKey, columns } = entry

    if (typeof name !== 'string' || !isIdentifier(name)) {
      return fail(`tables[${t}].name must be letters, digits and underscores, not starting with a digit`)
    }
    if (reservedTablePrefixes.some((prefix) => name.toLowerCase().startsWith(prefix))) {
      fail(`table "${name}" cannot start with ${reservedTablePrefixes.join(' or ')}`)
    }
    if (seenTables.has(name.toLowerCase())) fail(`table "${name}" is listed twice`)
    seenTables.add(name.toLowerCase())

    if (typeof file !== 'string' || !fileNamePattern.test(file)) {
      fail(`table "${name}" needs a "file" naming a file directly inside the folder`)
    }

    if (!Array.isArray(columns) || columns.length === 0) fail(`table "${name}" needs a non-empty "columns" array`)
    const seenColumns = new Set<string>()
    const parsedColumns = (columns as unknown[]).map((column, c) => {
      if (!isObject(column) || typeof column.name !== 'string' || !isIdentifier(column.name)) {
        return fail(`table "${name}" columns[${c}].name must be letters, digits and underscores`)
      }
      const columnName = column.name
      if ((snapshotColumns as readonly string[]).includes(columnName.toLowerCase())) {
        fail(`table "${name}" column "${columnName}" is reserved for snapshot information`)
      }
      if (seenColumns.has(columnName.toLowerCase())) fail(`table "${name}" column "${columnName}" is listed twice`)
      seenColumns.add(columnName.toLowerCase())
      if (!(columnTypes as readonly unknown[]).includes(column.type)) {
        fail(`table "${name}" column "${columnName}" type must be one of ${columnTypes.join(', ')}`)
      }
      return { name: columnName, type: column.type as ColumnType }
    })

    const keys = typeof primaryKey === 'string' ? [primaryKey] : primaryKey
    if (!Array.isArray(keys) || keys.length === 0) fail(`table "${name}" needs a "primaryKey"`)
    for (const key of keys as unknown[]) {
      if (!parsedColumns.some((column) => column.name === key)) {
        fail(`table "${name}" primary key "${String(key)}" is not one of its columns`)
      }
    }

    return { name, file: file as string, primaryKey: keys as string[], columns: parsedColumns }
  })
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
