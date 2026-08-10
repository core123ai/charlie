import type { ClassProgress, ClassRecord, Student } from '@shared/types'
import type { ClassInput, StudentInput } from '@shared/ipc'
import { getDb, now } from '../index'
import { toClass, toStudent, type ClassRow, type StudentRow } from '../mappers'

const CLASS_FIELDS = 'id, name, subject, period, color, term, tone, archived, created_at, updated_at'
const STUDENT_FIELDS =
  'id, class_id, first_name, last_name, external_id, email, aliases, archived, created_at, updated_at'

// ---------------------------------------------------------------------------
// Classes
// ---------------------------------------------------------------------------

export function listClasses(includeArchived = false): ClassRecord[] {
  const db = getDb()
  const sql = `SELECT ${CLASS_FIELDS} FROM classes ${
    includeArchived ? '' : 'WHERE archived = 0'
  } ORDER BY archived, period IS NULL, period, name`
  return db.prepare<[], ClassRow>(sql).all().map(toClass)
}

export function getClass(id: number): ClassRecord | null {
  const row = getDb()
    .prepare<[number], ClassRow>(`SELECT ${CLASS_FIELDS} FROM classes WHERE id = ?`)
    .get(id)
  return row ? toClass(row) : null
}

export function createClass(input: ClassInput): ClassRecord {
  const db = getDb()
  const ts = now()
  const result = db
    .prepare(
      `INSERT INTO classes (name, subject, period, color, term, tone, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      input.name.trim(),
      input.subject,
      input.period ?? null,
      input.color ?? '#3b82f6',
      input.term ?? null,
      input.tone ?? null,
      ts,
      ts
    )
  return getClass(Number(result.lastInsertRowid))!
}

export function updateClass(id: number, patch: Partial<ClassInput>): ClassRecord {
  const existing = getClass(id)
  if (!existing) throw new Error(`Class ${id} not found`)

  getDb()
    .prepare(
      `UPDATE classes SET name = ?, subject = ?, period = ?, color = ?, term = ?, tone = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      patch.name?.trim() ?? existing.name,
      patch.subject ?? existing.subject,
      patch.period !== undefined ? patch.period : existing.period,
      patch.color ?? existing.color,
      patch.term !== undefined ? patch.term : existing.term,
      patch.tone !== undefined ? patch.tone : existing.tone,
      now(),
      id
    )
  return getClass(id)!
}

export function archiveClass(id: number, archived: boolean): void {
  getDb()
    .prepare('UPDATE classes SET archived = ?, updated_at = ? WHERE id = ?')
    .run(archived ? 1 : 0, now(), id)
}

export function deleteClass(id: number): void {
  // Cascades through students, assignments, essays, and grades.
  getDb().prepare('DELETE FROM classes WHERE id = ?').run(id)
}

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

export function listStudents(classId: number): Student[] {
  return getDb()
    .prepare<[number], StudentRow>(
      `SELECT ${STUDENT_FIELDS} FROM students WHERE class_id = ? AND archived = 0
       ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE`
    )
    .all(classId)
    .map(toStudent)
}

export function getStudent(id: number): Student | null {
  const row = getDb()
    .prepare<[number], StudentRow>(`SELECT ${STUDENT_FIELDS} FROM students WHERE id = ?`)
    .get(id)
  return row ? toStudent(row) : null
}

export function createStudent(input: StudentInput): Student {
  const ts = now()
  const result = getDb()
    .prepare(
      `INSERT INTO students (class_id, first_name, last_name, external_id, email, aliases, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      input.classId,
      input.firstName.trim(),
      input.lastName.trim(),
      input.externalId ?? null,
      input.email ?? null,
      JSON.stringify(input.aliases ?? []),
      ts,
      ts
    )
  return getStudent(Number(result.lastInsertRowid))!
}

export function updateStudent(id: number, patch: Partial<StudentInput>): Student {
  const existing = getStudent(id)
  if (!existing) throw new Error(`Student ${id} not found`)

  getDb()
    .prepare(
      `UPDATE students SET first_name = ?, last_name = ?, external_id = ?, email = ?, aliases = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      patch.firstName?.trim() ?? existing.firstName,
      patch.lastName?.trim() ?? existing.lastName,
      patch.externalId !== undefined ? patch.externalId : existing.externalId,
      patch.email !== undefined ? patch.email : existing.email,
      JSON.stringify(patch.aliases ?? existing.aliases),
      now(),
      id
    )
  return getStudent(id)!
}

export function deleteStudent(id: number): void {
  getDb().prepare('DELETE FROM students WHERE id = ?').run(id)
}

/**
 * Bulk roster paste. Accepts one student per line in either "Last, First" or
 * "First Last" form, with an optional trailing student ID separated by a comma
 * or tab. Lines that are already on the roster are skipped rather than
 * duplicated, so the teacher can re-paste an updated list safely.
 */
export function importRoster(classId: number, text: string): Student[] {
  const db = getDb()
  const existing = listStudents(classId)
  const seen = new Set(existing.map((s) => `${s.lastName}|${s.firstName}`.toLowerCase()))

  const parsed: { firstName: string; lastName: string; externalId: string | null }[] = []

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    // Tabs (from a spreadsheet paste) always separate fields, never names.
    const cells = line.includes('\t') ? line.split('\t').map((c) => c.trim()) : [line]
    let namePart = cells[0]
    let externalId = cells[1] || null

    let firstName: string
    let lastName: string

    if (namePart.includes(',')) {
      const [last, ...rest] = namePart.split(',').map((p) => p.trim())
      const remainder = rest.join(',').trim()
      // "Rivera, Sofia, 10482" — the third field is an ID, not a name.
      const restParts = remainder.split(',').map((p) => p.trim()).filter(Boolean)
      firstName = restParts[0] ?? ''
      if (!externalId && restParts[1]) externalId = restParts[1]
      lastName = last
    } else {
      const words = namePart.split(/\s+/).filter(Boolean)
      if (words.length === 0) continue
      firstName = words[0]
      lastName = words.slice(1).join(' ') || words[0]
      if (words.length === 1) lastName = ''
    }

    if (!firstName && !lastName) continue
    const key = `${lastName}|${firstName}`.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    parsed.push({ firstName, lastName, externalId })
  }

  const ts = now()
  const insert = db.prepare(
    `INSERT INTO students (class_id, first_name, last_name, external_id, email, aliases, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, '[]', 0, ?, ?)`
  )
  const runAll = db.transaction(() => {
    for (const s of parsed) insert.run(classId, s.firstName, s.lastName, s.externalId, ts, ts)
  })
  runAll()

  return listStudents(classId)
}

// ---------------------------------------------------------------------------
// Multi-class progress, for the dashboard
// ---------------------------------------------------------------------------

interface ProgressRow {
  class_id: number
  assignment_count: number
  roster: number
  essays_received: number
  essays_graded: number
  essays_finalized: number
  avg_percent: number | null
  late_count: number
  missing_count: number
}

export function classProgress(): ClassProgress[] {
  const db = getDb()
  const classes = listClasses(false)
  if (classes.length === 0) return []

  // One pass per metric family, joined in JS — far cheaper than a single query
  // with several LEFT JOINs fanning out over essays.
  const rows = db
    .prepare<[], ProgressRow>(
      `SELECT
         c.id AS class_id,
         (SELECT COUNT(*) FROM assignments a WHERE a.class_id = c.id AND a.archived = 0) AS assignment_count,
         (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.archived = 0) AS roster,
         (SELECT COUNT(*) FROM essays e
            JOIN assignments a ON a.id = e.assignment_id
            WHERE a.class_id = c.id AND a.archived = 0) AS essays_received,
         (SELECT COUNT(*) FROM essays e
            JOIN assignments a ON a.id = e.assignment_id
            WHERE a.class_id = c.id AND a.archived = 0
              AND e.status IN ('graded', 'finalized')) AS essays_graded,
         (SELECT COUNT(*) FROM essays e
            JOIN assignments a ON a.id = e.assignment_id
            WHERE a.class_id = c.id AND a.archived = 0 AND e.status = 'finalized') AS essays_finalized,
         (SELECT AVG(g.percent) FROM grades g
            JOIN essays e ON e.id = g.essay_id
            JOIN assignments a ON a.id = e.assignment_id
            WHERE a.class_id = c.id AND a.archived = 0) AS avg_percent,
         (SELECT COUNT(*) FROM essays e
            JOIN assignments a ON a.id = e.assignment_id
            WHERE a.class_id = c.id AND a.archived = 0 AND e.submission_state = 'late') AS late_count,
         (SELECT COUNT(*) FROM essays e
            JOIN assignments a ON a.id = e.assignment_id
            WHERE a.class_id = c.id AND a.archived = 0 AND e.submission_state = 'missing') AS missing_count
       FROM classes c
       WHERE c.archived = 0`
    )
    .all()

  const byId = new Map(rows.map((r) => [r.class_id, r]))

  return classes.map((classRecord) => {
    const r = byId.get(classRecord.id)
    const assignmentCount = r?.assignment_count ?? 0
    const roster = r?.roster ?? 0
    const received = r?.essays_received ?? 0
    const graded = r?.essays_graded ?? 0

    return {
      classRecord,
      assignmentCount,
      // What a complete set of submissions would look like.
      essaysExpected: assignmentCount * roster,
      essaysReceived: received,
      essaysGraded: graded,
      essaysFinalized: r?.essays_finalized ?? 0,
      averagePercent: r?.avg_percent ?? null,
      pendingGrading: Math.max(0, received - graded),
      lateCount: r?.late_count ?? 0,
      missingCount: r?.missing_count ?? 0
    }
  })
}
