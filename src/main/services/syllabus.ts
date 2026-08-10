import type { AssignmentWithStats } from '@shared/types'
import type { ParsedSyllabusItem, SyllabusParseRequest } from '@shared/ipc'
import { createAssignment } from '../db/repos/assignments'
import { recordCost } from '../db/repos/grades'
import { getSettings } from '../db/repos/settings'
import { computeCost, describeApiError, getClient, tuningParams, withRetry } from './openai'

/**
 * Turns a pasted syllabus into calendar entries.
 *
 * A cheap regex pass handles the common "Sept 14 — Essay 1: ..." table rows.
 * Anything less tabular goes to the model, which is far better at reading a
 * prose course outline than a pattern ever will be.
 */
export async function parseSyllabus(req: SyllabusParseRequest): Promise<ParsedSyllabusItem[]> {
  const local = parseSyllabusLocally(req.text, req.schoolYearStart)
  // A handful of hits from a long document means the regex only caught
  // fragments; let the model read the whole thing instead.
  if (local.length >= 4 && local.length >= countLikelyRows(req.text) * 0.6) return local

  try {
    return await parseSyllabusWithAi(req)
  } catch (error) {
    if (local.length > 0) return local
    throw new Error(describeApiError(error))
  }
}

function countLikelyRows(text: string): number {
  return text.split(/\r?\n/).filter((line) => /\b(essay|paper|assignment|project|response|analysis)\b/i.test(line))
    .length
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Resolves a month/day with no year against the school year. A school year
 * starting in August runs into the next calendar year, so January belongs to
 * the following year, not the one the syllabus was written in.
 */
function resolveYear(month: number, schoolYearStart: string): number {
  const start = new Date(`${schoolYearStart}T00:00:00`)
  const startYear = Number.isNaN(start.getTime()) ? new Date().getFullYear() : start.getFullYear()
  const startMonth = Number.isNaN(start.getTime()) ? 8 : start.getMonth() + 1
  return month >= startMonth ? startYear : startYear + 1
}

export function parseSyllabusLocally(text: string, schoolYearStart: string): ParsedSyllabusItem[] {
  const items: ParsedSyllabusItem[] = []

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.length < 6) continue

    let month: number | null = null
    let day: number | null = null
    let year: number | null = null

    // "September 14" / "Sept. 14, 2026"
    const named = line.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*,\s*(\d{4}))?/)
    if (named && MONTHS[named[1].toLowerCase()]) {
      month = MONTHS[named[1].toLowerCase()]
      day = Number(named[2])
      year = named[3] ? Number(named[3]) : null
    } else {
      // "9/14" or "09/14/2026"
      const numeric = line.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)
      if (numeric) {
        month = Number(numeric[1])
        day = Number(numeric[2])
        if (numeric[3]) {
          const raw = Number(numeric[3])
          year = raw < 100 ? 2000 + raw : raw
        }
      }
    }

    if (month == null || day == null || month < 1 || month > 12 || day < 1 || day > 31) continue

    // Everything after the date, minus the leading separators, is the title.
    const title = line
      .replace(/^.*?\d{1,2}(?:\/\d{1,4})?(?:\s*,\s*\d{4})?/, '')
      .replace(/^[\s\-–—:•|]+/, '')
      .trim()

    if (!title || title.length < 3) continue

    items.push({
      title: title.slice(0, 140),
      dueDate: `${year ?? resolveYear(month, schoolYearStart)}-${pad(month)}-${pad(day)}`,
      description: null,
      confidence: 0.75
    })
  }

  return items
}

async function parseSyllabusWithAi(req: SyllabusParseRequest): Promise<ParsedSyllabusItem[]> {
  const settings = getSettings()
  const client = getClient()

  const completion = await withRetry(() =>
    client.chat.completions.create({
      model: settings.model,
      // Extraction, not judgement — no sampling spread on legacy models, and
      // the cheapest reasoning budget on the GPT-5 family.
      ...tuningParams(settings.model, { temperature: 0, effort: 'low' }),
      messages: [
        {
          role: 'system',
          content: `You extract graded writing assignments from a course syllabus.

Return ONLY items a student would hand in and a teacher would grade: essays, papers, written responses,
projects with a written deliverable. Skip readings, lectures, discussions, exams, quizzes, and holidays.

Dates: the school year begins ${req.schoolYearStart}. A syllabus date with no year that falls in a month
before the start month belongs to the FOLLOWING calendar year. Return every date as YYYY-MM-DD.
If an item has no determinable date, set dueDate to null rather than guessing.

confidence is your 0-1 certainty that the item is a graded writing assignment with the date you assigned.`
        },
        { role: 'user', content: req.text.slice(0, 40_000) }
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'syllabus_items',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['items'],
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['title', 'dueDate', 'description', 'confidence'],
                  properties: {
                    title: { type: 'string' },
                    dueDate: { type: ['string', 'null'] },
                    description: { type: ['string', 'null'] },
                    confidence: { type: 'number' }
                  }
                }
              }
            }
          }
        }
      }
    })
  )

  const promptTokens = completion.usage?.prompt_tokens ?? 0
  const completionTokens = completion.usage?.completion_tokens ?? 0
  recordCost({
    scope: 'syllabus',
    refId: req.classId,
    model: settings.model,
    promptTokens,
    completionTokens,
    costUsd: computeCost(settings.model, promptTokens, completionTokens)
  })

  const content = completion.choices[0]?.message?.content
  if (!content) return []

  const parsed = JSON.parse(content) as { items: ParsedSyllabusItem[] }
  return (parsed.items ?? []).filter((item) => item.title?.trim())
}

/** Writes the reviewed items into real assignments (and calendar entries). */
export function commitSyllabus(
  classId: number,
  items: ParsedSyllabusItem[],
  rubricId: number | null
): AssignmentWithStats[] {
  return items
    .filter((item) => item.title.trim())
    .map((item) =>
      createAssignment({
        classId,
        title: item.title.trim(),
        promptText: item.description,
        rubricId,
        dueDate: item.dueDate,
        stage: 'final'
      })
    )
}
