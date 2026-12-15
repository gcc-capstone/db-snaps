/*
Wraps a real data source and applies the same small changes again at each demo generation. Generation 0 is the original CSV data, and each later snapshot during a fast-forward drifts a little further.
*/

import type { CellValue, DataSource, Row, TableSchema } from './types.ts'
export class EvolvingSource implements DataSource {
  readonly #inner: DataSource
  readonly #generation: number

  constructor(inner: DataSource, generation: number) {
    this.#inner = inner
    this.#generation = generation
  }

  listTables(): Promise<TableSchema[]> {
    return this.#inner.listTables()
  }

  async readTable(name: string): Promise<Row[]> {
    const rows = await this.#inner.readTable(name)
    if (this.#generation <= 0) return rows
    return evolveTable(name, rows, this.#generation)
  }
}

export function evolveTable(table: string, rows: Row[], generation: number): Row[] {
  const evolved = rows.map((row) => evolveRow(table, { ...row }, generation))
  return appendDemoRows(table, evolved, generation)
}

function evolveRow(table: string, row: Row, generation: number): Row {
  const key = primarySeed(row)
  for (let g = 1; g <= generation; g++) {
    const wave = hash(key * 31 + g)
    if (table === 'students') evolveStudent(row, g, wave)
    else if (table === 'employees') evolveEmployee(row, g, wave)
    else if (table === 'major_changes') evolveMajorChange(row, g, wave)
    else if (table === 'departments') evolveDepartment(row, g, wave)
    else if (table === 'faculty') evolveFaculty(row, g, wave)
    else if (table === 'stock') evolveStock(row, g, wave)
    else if (table === 'warehouses') evolveWarehouse(row, g, wave)
    else bumpNumeric(row, g, wave)
  }
  return row
}

function evolveStudent(row: Row, generation: number, wave: number): void {
  if (typeof row.gpa === 'number') {
    row.gpa = clamp(round1(row.gpa + ((wave % 7) - 3) * 0.05), 0, 4)
  }
  if (typeof row.credits_earned === 'number') {
    row.credits_earned = Math.min(130, row.credits_earned + (wave % 4) + 1)
  }
  if (typeof row.status === 'string' && wave % 11 === 0) {
    row.status = row.status === 'Active' ? (generation % 2 === 0 ? 'Leave of Absence' : 'Withdrawn') : 'Active'
  }
  if (typeof row.major === 'string' && wave % 13 === 0) {
    const majors = ['Computer Science', 'Business Analytics', 'Biology', 'Nursing', 'Undeclared']
    row.major = majors[(majors.indexOf(row.major) + 1 + (wave % 3)) % majors.length]
  }
}

function evolveEmployee(row: Row, generation: number, wave: number): void {
  if (typeof row.salary === 'number') {
    row.salary = Math.round(row.salary * (1 + 0.02 + (wave % 5) * 0.002))
  }
  if (typeof row.status === 'string' && wave % 17 === 0) {
    row.status = row.status === 'Active' ? (generation % 2 === 0 ? 'On Leave' : 'Terminated') : 'Active'
  }
  if (typeof row.remote === 'number' || typeof row.remote === 'bigint') {
    if (wave % 9 === 0) row.remote = Number(row.remote) ? 0 : 1
  }
}

function evolveMajorChange(row: Row, _generation: number, wave: number): void {
  if (typeof row.changed_year === 'number' && wave % 5 === 0) {
    row.changed_year = row.changed_year + 1
  }
}

function evolveDepartment(row: Row, _generation: number, wave: number): void {
  if (typeof row.budget === 'number') {
    row.budget = Math.max(0, Math.round(row.budget * (1 + ((wave % 5) - 2) * 0.01)))
  }
}

function evolveFaculty(row: Row, _generation: number, wave: number): void {
  if (typeof row.advisee_count === 'number') {
    row.advisee_count = Math.max(0, row.advisee_count + ((wave % 5) - 2))
  }
}

function evolveStock(row: Row, _generation: number, wave: number): void {
  if (typeof row.quantity === 'number') {
    row.quantity = Math.max(0, row.quantity + ((wave % 11) - 5))
  }
  if (typeof row.unit_price === 'number') {
    row.unit_price = round1(row.unit_price * (1 + ((wave % 5) - 2) * 0.01))
  }
}

function evolveWarehouse(row: Row, _generation: number, wave: number): void {
  if (typeof row.active === 'number' || typeof row.active === 'bigint') {
    if (wave % 19 === 0) row.active = Number(row.active) ? 0 : 1
  }
}

function bumpNumeric(row: Row, _generation: number, wave: number): void {
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      row[key] = value + ((wave + key.length) % 3) - 1
    }
  }
}

// Most records a table gains over time. New records stop appearing after this so that a very long fast-forward
// does not make every later snapshot copy an ever-growing table; values keep drifting regardless.
const maxExtraRows = 50

// The generations (1, 2, 3, ...) that add a record to a table: every `every`-th one, at most maxExtraRows of them.
function growthGenerations(generation: number, every: number): number[] {
  const generations: number[] = []
  for (let g = every; g <= generation && generations.length < maxExtraRows; g += every) generations.push(g)
  return generations
}

// Adds a few new records over time so counts change, not only field values.
function appendDemoRows(table: string, rows: Row[], generation: number): Row[] {
  if (table === 'students') {
    const extras: Row[] = []
    for (const g of growthGenerations(generation, 2)) {
      const id = 200000 + g
      extras.push({
        student_id: id,
        first_name: 'Demo',
        last_name: `Student${g}`,
        email: `demo${g}@gcc.edu`,
        major: g % 4 === 0 ? 'Computer Science' : 'Business Analytics',
        minor: null,
        class_year: 'Freshman',
        status: 'Active',
        gpa: round1(2.5 + (g % 10) * 0.1),
        credits_earned: g * 3,
        advisor: 'Dr. Hutchins',
        residency: 'On campus',
        enrolled_term: `Fall ${2026 + Math.floor(g / 2)}`,
      })
    }
    return [...rows, ...extras]
  }

  if (table === 'employees') {
    const extras: Row[] = []
    for (const g of growthGenerations(generation, 3)) {
      const id = 2000 + g
      extras.push({
        employee_id: id,
        first_name: 'Demo',
        last_name: `Hire${g}`,
        email: `demo${g}@acme.example`,
        department_id: g % 2 === 0 ? 'ENG' : 'SAL',
        job_title: 'Associate',
        employment_type: 'Full-time',
        status: 'Active',
        salary: 60000 + g * 1500,
        hire_date: `2026-${String(((g - 1) % 12) + 1).padStart(2, '0')}-15`,
        manager_id: g % 2 === 0 ? 1002 : 1008,
        remote: g % 2,
      })
    }
    return [...rows, ...extras]
  }

  if (table === 'stock') {
    const extras: Row[] = []
    for (const g of growthGenerations(generation, 2)) {
      extras.push({
        warehouse_id: 'W1',
        sku: `Z-${100 + g}`,
        quantity: 5 + g,
        unit_price: round1(3 + g * 0.25),
        counted_on: `2026-${String(((g - 1) % 12) + 1).padStart(2, '0')}-01`,
      })
    }
    return [...rows, ...extras]
  }

  return rows
}

function primarySeed(row: Row): number {
  const first = Object.values(row).find((v) => v !== null && v !== undefined)
  if (typeof first === 'number') return Math.abs(Math.trunc(first))
  if (typeof first === 'bigint') return Number(first % 100000n)
  if (typeof first === 'string') return hashString(first)
  return 1
}

function hash(n: number): number {
  let x = n | 0
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
  return (x ^ (x >>> 16)) >>> 0
}

function hashString(text: string): number {
  return [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// Keeps TypeScript happy when copying cell values in tests.
export type { CellValue }
