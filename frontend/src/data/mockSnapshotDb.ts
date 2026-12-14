// MOCK ONLY. An in-browser SQLite database (sql.js) filled with made-up snapshot history,
// so analyses can run real SQL before the real snapshot store is connected.
// Loaded lazily by queryRunner.ts, so sql.js is not in the main bundle.
//
// History follows snapshotLayout.ts: one table per tracked table, holding the rows of every snapshot
// plus snapshot_id / snapshot_number / snapshot_taken_at / snapshot_year.
// To keep it small, only the latest complete snapshot of each year is filled in (that is all built-in analyses read).

import initSqlJs, { type Database, type SqlJsStatic, type SqlValue } from 'sql.js'
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url'
import { normalizeResult, type AnalysisResult, type Cell } from './analysisResult'
import type { Snapshot, TrackedDatabase } from './mockData'
import { getSnapshots } from './snapshotData'
import { sampleTables } from './sampleTables'
import { snapshotColumns } from './snapshotLayout'

type Row = Record<string, Cell>

// ---- Repeatable randomness: the same database always gets the same history ----

function hash(text: string): number {
  return [...text].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261)
}

function makeRandom(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const chance = (p: number) => next() < p
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)]
  const weighted = <T,>(items: readonly (readonly [T, number])[]) => {
    let r = next() * items.reduce((sum, [, w]) => sum + w, 0)
    for (const [item, w] of items) if ((r -= w) < 0) return item
    return items[items.length - 1][0]
  }
  return { next, chance, int, pick, weighted }
}

type Random = ReturnType<typeof makeRandom>

// ---- Students: a small simulated college ----

const majors = [
  ['Computer Science', 14],
  ['Business Analytics', 8],
  ['Nursing', 12],
  ['Mechanical Engineering', 8],
  ['Biology', 10],
  ['Elementary Education', 7],
  ['Psychology', 9],
  ['Mathematics', 4],
  ['History', 4],
  ['Undeclared', 14],
] as const

const advisors: Record<string, string> = {
  'Computer Science': 'Dr. Hutchins',
  'Business Analytics': 'Dr. Patel',
  Nursing: 'Prof. Lang',
  'Mechanical Engineering': 'Dr. Brooks',
  Biology: 'Dr. Kim',
  'Elementary Education': 'Prof. Lang',
  Psychology: 'Dr. Ortiz',
  Mathematics: 'Dr. Owens',
  History: 'Dr. Greer',
  Undeclared: 'Prof. Reyes',
}

const minors = ['Mathematics', 'Psychology', 'Business', 'Chemistry', 'Economics', 'Music', 'Spanish']
const firstNames = ['Emma', 'Noah', 'Olivia', 'Liam', 'Ava', 'Elijah', 'Sophia', 'James', 'Isabella', 'Benjamin', 'Mia', 'Lucas', 'Grace', 'Henry', 'Chloe', 'Caleb', 'Lily', 'Owen', 'Nora', 'Levi']
const lastNames = ['Johnson', 'Miller', 'Davis', 'Wilson', 'Thompson', 'Martinez', 'Anderson', 'Taylor', 'Moore', 'Clark', 'Lewis', 'Walker', 'Young', 'King', 'Wright', 'Scott', 'Hill', 'Green', 'Baker', 'Adams']
const classYears = ['Freshman', 'Sophomore', 'Junior', 'Senior']

// Share of active Computer Science students who withdraw each year, by year since history began:
// a dip and a recovery, so the CS retention demo has a story. Other majors stay steady.
const csWithdrawRates = [0.04, 0.06, 0.1, 0.14, 0.09, 0.05]

type Student = Row & {
  student_id: number
  first_name: string
  last_name: string
  email: string
  major: string
  minor: string | null
  class_year: string
  status: 'Active' | 'Leave of Absence' | 'Withdrawn'
  gpa: number | null
  credits_earned: number
  advisor: string
  residency: string
  enrolled_term: string
}

type MajorChange = Row & { change_id: number; student_id: number; from_major: string; to_major: string; changed_term: string; changed_year: number }

const round2 = (n: number) => Math.round(n * 100) / 100
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

function newStudent(random: Random, id: number, year: number): Student {
  const first = random.pick(firstNames)
  const last = random.pick(lastNames)
  const major = random.weighted(majors)
  return {
    student_id: id,
    first_name: first,
    last_name: last,
    email: `${last.toLowerCase()}${first[0].toLowerCase()}${String(year).slice(2)}@gcc.edu`,
    major,
    minor: random.chance(0.4) ? random.pick(minors) : null,
    class_year: 'Freshman',
    status: 'Active',
    gpa: null,
    credits_earned: random.int(0, 16),
    advisor: advisors[major],
    residency: random.chance(0.65) ? 'On campus' : 'Commuter',
    enrolled_term: `Fall ${year}`,
  }
}

// Moves the college forward one year: seniors graduate, some students withdraw or change majors, a new class arrives.
function nextYear(random: Random, students: Student[], changes: MajorChange[], year: number, yearIndex: number, nextId: () => number): Student[] {
  const next: Student[] = []
  for (const prev of students) {
    if (prev.status === 'Withdrawn') continue // left last year; gone from this snapshot
    if (prev.class_year === 'Senior' && prev.status === 'Active') continue // graduated
    const s = { ...prev }

    if (s.status === 'Leave of Absence') {
      s.status = random.weighted([['Active', 5], ['Leave of Absence', 3], ['Withdrawn', 2]] as const)
    } else {
      const withdrawRate = s.major === 'Computer Science' ? (csWithdrawRates[yearIndex] ?? 0.05) : 0.05
      s.status = random.chance(withdrawRate) ? 'Withdrawn' : random.chance(0.02) ? 'Leave of Absence' : 'Active'
    }

    if (s.status === 'Active') {
      const switchRate = s.major === 'Undeclared' ? 0.45 : s.major === 'Computer Science' ? 0.03 + (csWithdrawRates[yearIndex] ?? 0.05) / 2 : 0.04
      if (random.chance(switchRate)) {
        const to = s.major === 'Computer Science' && random.chance(0.5) ? 'Business Analytics' : random.weighted(majors.filter(([m]) => m !== s.major && m !== 'Undeclared'))
        changes.push({ change_id: 5000 + changes.length, student_id: s.student_id, from_major: s.major, to_major: to, changed_term: `${random.chance(0.5) ? 'Spring' : 'Fall'} ${year}`, changed_year: year })
        s.major = to
        s.advisor = advisors[to]
      }
      s.class_year = classYears[Math.min(3, classYears.indexOf(s.class_year) + 1)]
      s.credits_earned += random.int(24, 34)
      s.gpa = round2(clamp((s.gpa ?? 2.6 + random.next() * 1.2) + (random.next() - 0.5) * 0.3, 1.6, 4))
      if (random.chance(0.05)) s.residency = s.residency === 'On campus' ? 'Commuter' : 'On campus'
    }
    next.push(s)
  }

  const incoming = random.int(590, 660)
  for (let i = 0; i < incoming; i++) next.push(newStudent(random, nextId(), year))
  return next
}

// ---- Faculty: slow changes (promotions, tenure, hires, departures) ----

const departments = ['Computer Science', 'Business', 'Nursing', 'Engineering', 'Biology', 'Mathematics', 'History', 'Psychology', 'Education', 'Academic Advising']
const ranks = ['Assistant Professor', 'Associate Professor', 'Professor'] as const

type Faculty = Row & { faculty_id: number; rank: string; tenure_status: string; advisee_count: number }

function newFaculty(random: Random, id: number, hireYear: number): Faculty {
  const first = random.pick(firstNames)
  const last = random.pick(lastNames)
  const adjunct = random.chance(0.15)
  const rank = adjunct ? 'Adjunct Instructor' : random.weighted([[ranks[0], 4], [ranks[1], 3], [ranks[2], 3]] as const)
  return {
    faculty_id: id,
    first_name: first,
    last_name: last,
    email: `${first[0].toLowerCase()}${last.toLowerCase()}@gcc.edu`,
    department: random.pick(departments),
    rank,
    tenure_status: adjunct ? 'Non-tenure Track' : rank === 'Assistant Professor' ? 'Tenure Track' : 'Tenured',
    employment_type: adjunct ? 'Part-time' : 'Full-time',
    hire_year: hireYear,
    advisee_count: adjunct ? 0 : random.int(5, 45),
    office: adjunct ? null : `STEM ${random.int(100, 340)}`,
  }
}

function nextFacultyYear(random: Random, faculty: Faculty[], year: number, nextId: () => number): Faculty[] {
  const next = faculty.filter(() => !random.chance(0.04)).map((f) => {
    const g = { ...f, advisee_count: f.advisee_count === 0 ? 0 : clamp(f.advisee_count + random.int(-4, 4), 1, 60) }
    if (g.rank === 'Assistant Professor' && random.chance(0.15)) Object.assign(g, { rank: 'Associate Professor', tenure_status: 'Tenured' })
    else if (g.rank === 'Associate Professor' && random.chance(0.08)) g.rank = 'Professor'
    return g
  })
  while (next.length < 184) next.push(newFaculty(random, nextId(), year))
  return next
}

// ---- Which snapshots to fill in ----

// The latest complete snapshot of each year, oldest first.
function yearlySnapshots(database: TrackedDatabase): (Snapshot & { year: number })[] {
  const byYear = new Map<number, Snapshot>()
  for (const s of getSnapshots(database)) {
    if (s.status !== 'complete') continue
    const year = new Date(s.takenAt).getUTCFullYear()
    const kept = byYear.get(year)
    if (!kept || s.number > kept.number) byYear.set(year, s)
  }
  return [...byYear.entries()].sort(([a], [b]) => a - b).map(([year, s]) => ({ ...s, year }))
}

// Every table's rows at each yearly snapshot.
type YearState = { snapshot: Snapshot & { year: number }; tables: Record<string, Row[]> }

function simulate(database: TrackedDatabase): YearState[] {
  const snapshots = yearlySnapshots(database)
  if (snapshots.length === 0) return []
  const random = makeRandom(hash(database.id))
  let studentId = 100000
  let facultyId = 2000
  const changes: MajorChange[] = []

  // Start four years early so every class year is filled by the first snapshot.
  const warmUp = 4
  const firstYear = snapshots[0].year
  let students: Student[] = []
  let faculty: Faculty[] = Array.from({ length: 184 }, () => newFaculty(random, facultyId++, firstYear - random.int(1, 25)))
  for (let y = firstYear - warmUp; y < firstYear; y++) {
    students = nextYear(random, students, changes, y, 0, () => studentId++)
  }

  const history: YearState[] = []
  for (let year = firstYear, i = 0; year <= snapshots[snapshots.length - 1].year; year++, i++) {
    students = nextYear(random, students, changes, year, i, () => studentId++)
    faculty = nextFacultyYear(random, faculty, year, () => facultyId++)
    const snapshot = snapshots.find((s) => s.year === year)
    if (snapshot) history.push({ snapshot, tables: { students: [...students], faculty: [...faculty], major_changes: [...changes] } })
  }
  return history
}

// ---- Loading it into SQLite ----

let sqlJs: Promise<SqlJsStatic> | null = null
const databases = new Map<string, { key: string; db: Promise<Database> }>()

const sqliteType = (type: string) => (type === 'integer' ? 'INTEGER' : type === 'numeric' ? 'REAL' : 'TEXT')

async function build(database: TrackedDatabase): Promise<Database> {
  sqlJs ??= initSqlJs({ locateFile: () => wasmUrl })
  const SQL = await sqlJs
  const db = new SQL.Database()
  const history = simulate(database)
  const { id, number, takenAt, year } = snapshotColumns

  db.exec('BEGIN')
  for (const table of sampleTables) {
    const tracked = database.trackedTables[table.name]
    if (!tracked) continue // untracked tables are not snapshotted
    const columns = table.columns.filter((c) => c.name === table.primaryKey || tracked.includes(c.name))
    const definitions = [`${id} INTEGER`, `${number} INTEGER`, `${takenAt} TEXT`, `${year} INTEGER`, ...columns.map((c) => `${c.name} ${sqliteType(c.type)}`)]
    db.exec(`CREATE TABLE ${table.name} (${definitions.join(', ')})`)
    db.exec(`CREATE INDEX ${table.name}_by_snapshot ON ${table.name} (${number}, ${table.primaryKey})`)

    const insert = db.prepare(`INSERT INTO ${table.name} VALUES (${definitions.map(() => '?').join(', ')})`)
    for (const { snapshot, tables } of history) {
      for (const row of tables[table.name] ?? []) {
        insert.run([snapshot.number, snapshot.number, snapshot.takenAt, snapshot.year, ...columns.map((c) => row[c.name] ?? null)])
      }
    }
    insert.free()
  }
  db.exec('COMMIT')
  return db
}

// The mock database for a tracked database, rebuilt when its snapshots or tracked columns change.
function openDatabase(database: TrackedDatabase): Promise<Database> {
  const key = JSON.stringify([database.snapshotCount, database.lastSnapshotAt, database.snapshots?.length, database.trackedTables])
  const cached = databases.get(database.id)
  if (cached?.key === key) return cached.db
  cached?.db.then((db) => db.close(), () => {})
  const db = build(database)
  databases.set(database.id, { key, db })
  return db
}

const toCell = (value: SqlValue): Cell => (value instanceof Uint8Array ? `[${value.length} bytes]` : value)

// Runs one read-only query against the mock history. Errors from SQLite (bad column names, syntax) are thrown as-is.
export async function runMockQuery(database: TrackedDatabase, sql: string, maxRows: number): Promise<AnalysisResult> {
  const db = await openDatabase(database)
  const statement = db.prepare(sql)
  try {
    const columns = statement.getColumnNames()
    const rows: Cell[][] = []
    let truncated = false
    while (statement.step()) {
      if (rows.length === maxRows) {
        truncated = true
        break
      }
      rows.push(statement.get().map(toCell))
    }
    return normalizeResult(columns, rows, truncated)
  } finally {
    statement.free()
  }
}
