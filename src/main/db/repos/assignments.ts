import type { Assignment, AssignmentWithStats, CalendarEvent, Student } from '@shared/types'
import type { AssignmentInput } from '@shared/ipc'
import { getDb, now } from '../index'
import { toAssignment, toCalendarEvent, toStudent, type CalendarEventRow, type StudentRow } from '../mappers'
import { getRubric } from './rubrics'

const A = 'a.id, a.class_id, a.title, a.prompt_text, a.prompt_id, a.rubric_id, a.rubric_version_id, a.due_date, a.assigned_date, a.points_possible, a.stage, a.tone, a.notes, a.archived, a.created_at, a.updated_at'

interface AssignmentStatsRow {
  id: number
  class_id: number
  title: string
  prompt_text: string | null
  prompt_id: number | null
  rubric_id: number | null
  rubric_version_id: number | null
  due_date: string | null
  assigned_date: string | null
  points_possible: number | null
  stage: string
  tone: string | null
  notes: string | null
  archived: number
  created_at: string
  updated_at: string
  class_name: string
  class_color: string
  subject: string
  roster_count: number
  essay_count: number
  graded_count: number
  finalized_count: number
  avg_percent: number | null
}

function toAssignmentWithStats(row: AssignmentStatsRow): AssignmentWithStats {
  return {
    ...toAssignment(row),
    className: row.class_name,
    classColor: row.class_color,
    subject: row.subject,
    rosterCount: row.roster_count,
    essayCount: row.essay_count,
    gradedCount: row.graded_count,
    finalizedCount: row.finalized_count,
    averagePercent: row.avg_percent
  }
}

const STATS_SELECT = `
  SELECT ${A},
    c.name  AS class_name,
    c.color AS class_color,
    c.subject AS subject,
    (SELECT COUNT(*) FROM students s WHERE s.class_id = a.class_id AND s.archived = 0) AS roster_count,
    (SELECT COUNT(*) FROM essays e WHERE e.assignment_id = a.id) AS essay_count,
    (SELECT COUNT(*) FROM essays e WHERE e.assignment_id = a.id AND e.status IN ('graded','finalized')) AS graded_count,
    (SELECT COUNT(*) FROM essays e WHERE e.assignment_id = a.id AND e.status = 'finalized') AS finalized_count,
    (SELECT AVG(g.percent) FROM grades g JOIN essays e ON e.id = g.essay_id WHERE e.assignment_id = a.id) AS avg_percent
  FROM assignments a
  JOIN classes c ON c.id = a.class_id
`

export function listAssignments(classId?: number): AssignmentWithStats[] {
  const db = getDb()
  const where = classId ? 'WHERE a.archived = 0 AND a.class_id = ?' : 'WHERE a.archived = 0'
  const sql = `${STATS_SELECT} ${where} ORDER BY a.due_date IS NULL, a.due_date DESC, a.id DESC`
  const rows = classId
    ? db.prepare<[number], AssignmentStatsRow>(sql).all(classId)
    : db.prepare<[], AssignmentStatsRow>(sql).all()
  return rows.map(toAssignmentWithStats)
}

export function getAssignment(id: number): AssignmentWithStats | null {
  const row = getDb()
    .prepare<[number], AssignmentStatsRow>(`${STATS_SELECT} WHERE a.id = ?`)
    .get(id)
  return row ? toAssignmentWithStats(row) : null
}

/** Bare row without the aggregate subqueries — used on hot internal paths. */
export function getAssignmentPlain(id: number): Assignment | null {
  const row = getDb()
    .prepare<[number], AssignmentStatsRow>(`SELECT ${A} FROM assignments a WHERE a.id = ?`)
    .get(id)
  return row ? toAssignment(row) : null
}

export function createAssignment(input: AssignmentInput): AssignmentWithStats {
  const db = getDb()
  const ts = now()

  // Pin the rubric's current version now, so later rubric edits don't silently
  // change what this assignment is graded against mid-batch.
  const rubricVersionId = input.rubricId ? (getRubric(input.rubricId)?.currentVersionId ?? null) : null

  const create = db.transaction(() => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO assignments (class_id, title, prompt_text, prompt_id, rubric_id, rubric_version_id,
             due_date, assigned_date, points_possible, stage, tone, notes, archived, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          input.classId,
          input.title.trim(),
          input.promptText ?? null,
          input.promptId ?? null,
          input.rubricId ?? null,
          rubricVersionId,
          input.dueDate ?? null,
          input.assignedDate ?? null,
          input.pointsPossible ?? null,
          input.stage ?? 'final',
          input.tone ?? null,
          input.notes ?? null,
          ts,
          ts
        ).lastInsertRowid
    )
    if (input.dueDate) syncDueEvent(id)
    return id
  })

  return getAssignment(create())!
}

export function updateAssignment(id: number, patch: Partial<AssignmentInput>): AssignmentWithStats {
  const existing = getAssignmentPlain(id)
  if (!existing) throw new Error(`Assignment ${id} not found`)

  // Changing the rubric re-pins the version; keeping it leaves the pin alone.
  const rubricId = patch.rubricId !== undefined ? patch.rubricId : existing.rubricId
  const rubricVersionId =
    patch.rubricId !== undefined && patch.rubricId !== existing.rubricId
      ? patch.rubricId
        ? (getRubric(patch.rubricId)?.currentVersionId ?? null)
        : null
      : existing.rubricVersionId

  getDb()
    .prepare(
      `UPDATE assignments SET title = ?, prompt_text = ?, prompt_id = ?, rubric_id = ?, rubric_version_id = ?,
         due_date = ?, assigned_date = ?, points_possible = ?, stage = ?, tone = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      patch.title?.trim() ?? existing.title,
      patch.promptText !== undefined ? patch.promptText : existing.promptText,
      patch.promptId !== undefined ? patch.promptId : existing.promptId,
      rubricId,
      rubricVersionId,
      patch.dueDate !== undefined ? patch.dueDate : existing.dueDate,
      patch.assignedDate !== undefined ? patch.assignedDate : existing.assignedDate,
      patch.pointsPossible !== undefined ? patch.pointsPossible : existing.pointsPossible,
      patch.stage ?? existing.stage,
      patch.tone !== undefined ? patch.tone : existing.tone,
      patch.notes !== undefined ? patch.notes : existing.notes,
      now(),
      id
    )

  syncDueEvent(id)
  return getAssignment(id)!
}

export function deleteAssignment(id: number): void {
  getDb().prepare('DELETE FROM assignments WHERE id = ?').run(id)
}

/** Roster members with no essay uploaded for this assignment. */
export function missingStudents(assignmentId: number): Student[] {
  return getDb()
    .prepare<[number, number], StudentRow>(
      `SELECT s.id, s.class_id, s.first_name, s.last_name, s.external_id, s.email, s.aliases,
              s.archived, s.created_at, s.updated_at
       FROM students s
       JOIN assignments a ON a.class_id = s.class_id
       WHERE a.id = ? AND s.archived = 0
         AND NOT EXISTS (
           SELECT 1 FROM essays e WHERE e.assignment_id = ? AND e.student_id = s.id
         )
       ORDER BY s.last_name COLLATE NOCASE, s.first_name COLLATE NOCASE`
    )
    .all(assignmentId, assignmentId)
    .map(toStudent)
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

const EVENT_FIELDS = 'id, assignment_id, class_id, title, date, kind, color, created_at'

/**
 * Keeps the calendar's "due" event in step with the assignment's due date.
 * The assignment is the source of truth; the event is a projection of it.
 */
export function syncDueEvent(assignmentId: number): void {
  const db = getDb()
  const assignment = getAssignmentPlain(assignmentId)
  if (!assignment) return

  db.prepare("DELETE FROM calendar_events WHERE assignment_id = ? AND kind = 'due'").run(assignmentId)
  if (!assignment.dueDate) return

  const cls = db
    .prepare<[number], { color: string }>('SELECT color FROM classes WHERE id = ?')
    .get(assignment.classId)

  db.prepare(
    `INSERT INTO calendar_events (assignment_id, class_id, title, date, kind, color, created_at)
     VALUES (?, ?, ?, ?, 'due', ?, ?)`
  ).run(assignmentId, assignment.classId, assignment.title, assignment.dueDate, cls?.color ?? null, now())
}

export function eventsInRange(from: string, to: string): CalendarEvent[] {
  return getDb()
    .prepare<[string, string], CalendarEventRow>(
      `SELECT ${EVENT_FIELDS} FROM calendar_events WHERE date >= ? AND date <= ? ORDER BY date, id`
    )
    .all(from, to)
    .map(toCalendarEvent)
}

export function getEvent(id: number): CalendarEvent | null {
  const row = getDb()
    .prepare<[number], CalendarEventRow>(`SELECT ${EVENT_FIELDS} FROM calendar_events WHERE id = ?`)
    .get(id)
  return row ? toCalendarEvent(row) : null
}

/**
 * Drag-and-drop reschedule. When the event projects an assignment's due date,
 * the assignment moves too — otherwise the calendar and the binder would
 * disagree about when the work was due.
 */
export function moveEvent(eventId: number, date: string): CalendarEvent {
  const db = getDb()
  const event = getEvent(eventId)
  if (!event) throw new Error(`Calendar event ${eventId} not found`)

  const move = db.transaction(() => {
    db.prepare('UPDATE calendar_events SET date = ? WHERE id = ?').run(date, eventId)
    if (event.assignmentId && event.kind === 'due') {
      db.prepare('UPDATE assignments SET due_date = ?, updated_at = ? WHERE id = ?').run(
        date,
        now(),
        event.assignmentId
      )
    }
  })
  move()

  return getEvent(eventId)!
}

export function createEvent(event: Omit<CalendarEvent, 'id' | 'createdAt'>): CalendarEvent {
  const result = getDb()
    .prepare(
      `INSERT INTO calendar_events (assignment_id, class_id, title, date, kind, color, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.assignmentId ?? null,
      event.classId ?? null,
      event.title,
      event.date,
      event.kind,
      event.color ?? null,
      now()
    )
  return getEvent(Number(result.lastInsertRowid))!
}

export function deleteEvent(eventId: number): void {
  getDb().prepare('DELETE FROM calendar_events WHERE id = ?').run(eventId)
}

/**
 * Grading load per day: how many essays the teacher can expect to have to read
 * because work is due that day. Uses roster size when nothing is uploaded yet,
 * since the point is to warn *before* the pile lands.
 */
export function gradingLoad(from: string, to: string): { date: string; essays: number; assignments: number }[] {
  return getDb()
    .prepare<[string, string], { date: string; essays: number; assignments: number }>(
      `SELECT a.due_date AS date,
              SUM(MAX(
                (SELECT COUNT(*) FROM essays e WHERE e.assignment_id = a.id),
                (SELECT COUNT(*) FROM students s WHERE s.class_id = a.class_id AND s.archived = 0)
              )) AS essays,
              COUNT(*) AS assignments
       FROM assignments a
       WHERE a.archived = 0 AND a.due_date IS NOT NULL AND a.due_date >= ? AND a.due_date <= ?
       GROUP BY a.due_date`
    )
    .all(from, to)
}

/** Assignments past due that still have ungraded essays sitting in the queue. */
export function pendingReminders(): { assignment: AssignmentWithStats; pending: number; daysOverdue: number }[] {
  const today = new Date().toISOString().slice(0, 10)

  const rows = getDb()
    .prepare<[string], AssignmentStatsRow & { pending: number }>(
      `${STATS_SELECT}
       WHERE a.archived = 0 AND a.due_date IS NOT NULL AND a.due_date <= ?
         AND (SELECT COUNT(*) FROM essays e
              WHERE e.assignment_id = a.id AND e.status NOT IN ('finalized','failed')) > 0
       ORDER BY a.due_date`
    )
    .all(today)

  return rows.map((row) => {
    const assignment = toAssignmentWithStats(row)
    const pending = assignment.essayCount - assignment.finalizedCount
    const due = new Date(`${assignment.dueDate}T00:00:00`)
    const daysOverdue = Math.max(
      0,
      Math.round((Date.now() - due.getTime()) / (1000 * 60 * 60 * 24))
    )
    return { assignment, pending, daysOverdue }
  })
}
