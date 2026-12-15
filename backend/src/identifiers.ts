/*
Table and column names come from the source data, so this file only allows plain identifiers and quotes them before they are used in SQL. It also reserves Motus's own table names and the snapshot columns, so a source table cannot collide with them.
*/

const identifierPattern = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/

// Motus's own tables in each snapshot store start with these prefixes, so source tables cannot.
export const reservedTablePrefixes = ['motus_', 'sqlite_']

// Added to every row in the query views; source columns cannot use them.
export const snapshotColumns = ['snapshot_id', 'snapshot_number', 'snapshot_taken_at', 'snapshot_year'] as const

export function isIdentifier(name: string): boolean {
  return identifierPattern.test(name)
}

// Accepts longer names than isIdentifier so prefixed internal names (motus_history_<table>) still qualify.
export function quoteIdentifier(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid identifier "${name}"`)
  return `"${name}"`
}
