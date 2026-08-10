import { randomUUID } from 'node:crypto'
import type { EssayPrompt, RubricCriterion, RubricVersion, RubricWithVersion, Subject } from '@shared/types'
import type { RubricInput } from '@shared/ipc'
import { getDb, now } from '../index'
import {
  toPrompt,
  toRubric,
  toRubricVersion,
  type PromptRow,
  type RubricRow,
  type RubricVersionRow
} from '../mappers'

const RUBRIC_FIELDS =
  'id, name, subject, description, current_version_id, archived, created_at, updated_at'
const VERSION_FIELDS = 'id, rubric_id, version, criteria, total_points, notes, created_at'

/**
 * A criterion contributes `weight * maxScore` to the rubric total, so a
 * double-weighted 4-point criterion is worth 8 of the rubric's points.
 */
export function computeTotalPoints(criteria: RubricCriterion[]): number {
  return criteria.reduce((sum, c) => sum + c.maxScore * c.weight, 0)
}

/** Fills in ids and sorts levels so stored criteria are always well-formed. */
export function normalizeCriteria(criteria: RubricCriterion[]): RubricCriterion[] {
  return criteria.map((c) => ({
    ...c,
    id: c.id || randomUUID(),
    name: c.name.trim(),
    weight: c.weight > 0 ? c.weight : 1,
    maxScore: c.maxScore > 0 ? c.maxScore : 4,
    levels: [...c.levels].sort((a, b) => b.score - a.score)
  }))
}

function hydrate(rubricRow: RubricRow): RubricWithVersion {
  const db = getDb()
  const rubric = toRubric(rubricRow)

  const versionRow = rubric.currentVersionId
    ? db
        .prepare<[number], RubricVersionRow>(`SELECT ${VERSION_FIELDS} FROM rubric_versions WHERE id = ?`)
        .get(rubric.currentVersionId)
    : undefined

  const { count } = db
    .prepare<[number], { count: number }>(
      'SELECT COUNT(*) AS count FROM rubric_versions WHERE rubric_id = ?'
    )
    .get(rubric.id)!

  return {
    ...rubric,
    currentVersion: versionRow ? toRubricVersion(versionRow) : null,
    versionCount: count
  }
}

export function listRubrics(subject?: Subject, includeArchived = false): RubricWithVersion[] {
  const db = getDb()
  const clauses: string[] = []
  const params: unknown[] = []
  if (!includeArchived) clauses.push('archived = 0')
  if (subject) {
    clauses.push('subject = ?')
    params.push(subject)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''

  return db
    .prepare<unknown[], RubricRow>(
      `SELECT ${RUBRIC_FIELDS} FROM rubrics ${where} ORDER BY subject, name COLLATE NOCASE`
    )
    .all(...params)
    .map(hydrate)
}

export function getRubric(id: number): RubricWithVersion | null {
  const row = getDb()
    .prepare<[number], RubricRow>(`SELECT ${RUBRIC_FIELDS} FROM rubrics WHERE id = ?`)
    .get(id)
  return row ? hydrate(row) : null
}

export function createRubric(input: RubricInput): RubricWithVersion {
  const db = getDb()
  const ts = now()
  const criteria = normalizeCriteria(input.criteria)

  const create = db.transaction(() => {
    const rubricId = Number(
      db
        .prepare(
          `INSERT INTO rubrics (name, subject, description, current_version_id, archived, created_at, updated_at)
           VALUES (?, ?, ?, NULL, 0, ?, ?)`
        )
        .run(input.name.trim(), input.subject, input.description ?? null, ts, ts).lastInsertRowid
    )

    const versionId = Number(
      db
        .prepare(
          `INSERT INTO rubric_versions (rubric_id, version, criteria, total_points, notes, created_at)
           VALUES (?, 1, ?, ?, ?, ?)`
        )
        .run(rubricId, JSON.stringify(criteria), computeTotalPoints(criteria), input.notes ?? null, ts)
        .lastInsertRowid
    )

    db.prepare('UPDATE rubrics SET current_version_id = ? WHERE id = ?').run(versionId, rubricId)
    return rubricId
  })

  return getRubric(create())!
}

/**
 * Saving criteria always mints a new version rather than mutating the current
 * one — that immutability is what lets a grade recorded last September still
 * cite the exact wording the student was graded against.
 */
export function saveRubricVersion(
  rubricId: number,
  criteria: RubricCriterion[],
  notes?: string | null
): RubricWithVersion {
  const db = getDb()
  const rubric = getRubric(rubricId)
  if (!rubric) throw new Error(`Rubric ${rubricId} not found`)

  const normalized = normalizeCriteria(criteria)
  const ts = now()

  const save = db.transaction(() => {
    const { maxVersion } = db
      .prepare<[number], { maxVersion: number | null }>(
        'SELECT MAX(version) AS maxVersion FROM rubric_versions WHERE rubric_id = ?'
      )
      .get(rubricId)!

    const versionId = Number(
      db
        .prepare(
          `INSERT INTO rubric_versions (rubric_id, version, criteria, total_points, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          rubricId,
          (maxVersion ?? 0) + 1,
          JSON.stringify(normalized),
          computeTotalPoints(normalized),
          notes ?? null,
          ts
        ).lastInsertRowid
    )

    db.prepare('UPDATE rubrics SET current_version_id = ?, updated_at = ? WHERE id = ?').run(
      versionId,
      ts,
      rubricId
    )
  })
  save()

  return getRubric(rubricId)!
}

export function updateRubricMeta(
  rubricId: number,
  patch: { name?: string; subject?: Subject; description?: string | null }
): RubricWithVersion {
  const rubric = getRubric(rubricId)
  if (!rubric) throw new Error(`Rubric ${rubricId} not found`)

  getDb()
    .prepare('UPDATE rubrics SET name = ?, subject = ?, description = ?, updated_at = ? WHERE id = ?')
    .run(
      patch.name?.trim() ?? rubric.name,
      patch.subject ?? rubric.subject,
      patch.description !== undefined ? patch.description : rubric.description,
      now(),
      rubricId
    )
  return getRubric(rubricId)!
}

export function listRubricVersions(rubricId: number): RubricVersion[] {
  return getDb()
    .prepare<[number], RubricVersionRow>(
      `SELECT ${VERSION_FIELDS} FROM rubric_versions WHERE rubric_id = ? ORDER BY version DESC`
    )
    .all(rubricId)
    .map(toRubricVersion)
}

export function getRubricVersion(versionId: number): RubricVersion | null {
  const row = getDb()
    .prepare<[number], RubricVersionRow>(`SELECT ${VERSION_FIELDS} FROM rubric_versions WHERE id = ?`)
    .get(versionId)
  return row ? toRubricVersion(row) : null
}

/**
 * Restoring copies the old criteria forward as a brand-new version instead of
 * repointing at the old row, so history stays strictly append-only.
 */
export function restoreRubricVersion(rubricId: number, versionId: number): RubricWithVersion {
  const version = getRubricVersion(versionId)
  if (!version || version.rubricId !== rubricId) {
    throw new Error('That version does not belong to this rubric')
  }
  return saveRubricVersion(rubricId, version.criteria, `Restored from v${version.version}`)
}

export function duplicateRubric(rubricId: number, name: string): RubricWithVersion {
  const source = getRubric(rubricId)
  if (!source) throw new Error(`Rubric ${rubricId} not found`)

  return createRubric({
    name: name.trim() || `${source.name} (copy)`,
    subject: source.subject,
    description: source.description,
    // Fresh criterion ids: the copy is a separate rubric, not a shared one.
    criteria: (source.currentVersion?.criteria ?? []).map((c) => ({ ...c, id: randomUUID() })),
    notes: `Duplicated from "${source.name}"`
  })
}

export function archiveRubric(rubricId: number, archived: boolean): void {
  getDb()
    .prepare('UPDATE rubrics SET archived = ?, updated_at = ? WHERE id = ?')
    .run(archived ? 1 : 0, now(), rubricId)
}

export function deleteRubric(rubricId: number): void {
  const db = getDb()
  const { count } = db
    .prepare<[number], { count: number }>(
      `SELECT COUNT(*) AS count FROM grades g
       JOIN rubric_versions rv ON rv.id = g.rubric_version_id
       WHERE rv.rubric_id = ?`
    )
    .get(rubricId)!

  if (count > 0) {
    throw new Error(
      `This rubric has ${count} recorded grade${count === 1 ? '' : 's'} attached. Archive it instead of deleting.`
    )
  }
  db.prepare('DELETE FROM rubrics WHERE id = ?').run(rubricId)
}

// ---------------------------------------------------------------------------
// Prompt library (reusable assignment packages)
// ---------------------------------------------------------------------------

const PROMPT_FIELDS =
  'id, title, subject, prompt_text, rubric_id, suggested_month, suggested_day, instructions, tags, created_at, updated_at'

export function listPrompts(subject?: Subject): EssayPrompt[] {
  const db = getDb()
  const sql = `SELECT ${PROMPT_FIELDS} FROM prompts ${
    subject ? 'WHERE subject = ?' : ''
  } ORDER BY subject, title COLLATE NOCASE`
  const rows = subject
    ? db.prepare<[Subject], PromptRow>(sql).all(subject)
    : db.prepare<[], PromptRow>(sql).all()
  return rows.map(toPrompt)
}

export function getPrompt(id: number): EssayPrompt | null {
  const row = getDb()
    .prepare<[number], PromptRow>(`SELECT ${PROMPT_FIELDS} FROM prompts WHERE id = ?`)
    .get(id)
  return row ? toPrompt(row) : null
}

export function createPrompt(input: Omit<EssayPrompt, 'id' | 'createdAt' | 'updatedAt'>): EssayPrompt {
  const ts = now()
  const result = getDb()
    .prepare(
      `INSERT INTO prompts (title, subject, prompt_text, rubric_id, suggested_month, suggested_day, instructions, tags, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.title.trim(),
      input.subject,
      input.promptText,
      input.rubricId ?? null,
      input.suggestedMonth ?? null,
      input.suggestedDay ?? null,
      input.instructions ?? null,
      JSON.stringify(input.tags ?? []),
      ts,
      ts
    )
  return getPrompt(Number(result.lastInsertRowid))!
}

export function updatePrompt(id: number, patch: Partial<EssayPrompt>): EssayPrompt {
  const existing = getPrompt(id)
  if (!existing) throw new Error(`Prompt ${id} not found`)

  getDb()
    .prepare(
      `UPDATE prompts SET title = ?, subject = ?, prompt_text = ?, rubric_id = ?, suggested_month = ?,
         suggested_day = ?, instructions = ?, tags = ?, updated_at = ? WHERE id = ?`
    )
    .run(
      patch.title?.trim() ?? existing.title,
      patch.subject ?? existing.subject,
      patch.promptText ?? existing.promptText,
      patch.rubricId !== undefined ? patch.rubricId : existing.rubricId,
      patch.suggestedMonth !== undefined ? patch.suggestedMonth : existing.suggestedMonth,
      patch.suggestedDay !== undefined ? patch.suggestedDay : existing.suggestedDay,
      patch.instructions !== undefined ? patch.instructions : existing.instructions,
      JSON.stringify(patch.tags ?? existing.tags),
      now(),
      id
    )
  return getPrompt(id)!
}

export function deletePrompt(id: number): void {
  getDb().prepare('DELETE FROM prompts WHERE id = ?').run(id)
}
