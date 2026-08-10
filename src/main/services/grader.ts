import { randomUUID } from 'node:crypto'
import type { Annotation, CriterionScore, RubricVersion, Tone } from '@shared/types'
import type { ProviderId } from '@shared/llm'
import { buildGradingSchema, complete, describeError, normalizeGradeJson } from './llm'

// ---------------------------------------------------------------------------
// Tone
// ---------------------------------------------------------------------------

/**
 * Tone changes how feedback is *worded*, never how strictly it is scored —
 * the rubric decides the number. Saying this explicitly in the prompt stops
 * the model from quietly inflating grades when asked to be encouraging.
 */
const TONE_GUIDANCE: Record<Tone, string> = {
  encouraging: `Write warmly and supportively, as a teacher who wants this student to keep writing.
Open each criterion's feedback by naming something the student genuinely did, then give one concrete next step.
Frame shortcomings as the next thing to learn rather than as failures. Avoid sarcasm and avoid faint praise.
Scoring is UNAFFECTED by tone: apply the rubric exactly as written.`,

  balanced: `Write plainly and professionally: what worked, what did not, what to do next.
Be specific and concrete. No padding, no harshness.
Scoring is UNAFFECTED by tone: apply the rubric exactly as written.`,

  rigorous: `Write with the exacting standards of an AP reader. Name weaknesses directly and precisely,
including ones a generous reader might overlook. Do not soften with unearned praise, but never be cruel or personal —
critique the writing, not the student. Every criticism must point at specific text.
Scoring is UNAFFECTED by tone: apply the rubric exactly as written.`
}

// ---------------------------------------------------------------------------
// Prompt construction
// ---------------------------------------------------------------------------

export interface GradeEssayRequest {
  provider: ProviderId
  model: string
  tone: Tone
  rubricVersion: RubricVersion
  assignmentTitle: string
  essayPrompt: string | null
  studentName: string | null
  essayText: string
  /** Teacher's steering notes captured during calibration review. */
  calibrationNotes?: string | null
  /** Flags OCR text so the model doesn't deduct for scanning artifacts. */
  fromOcr?: boolean
  signal?: AbortSignal
}

export interface GradeEssayResult {
  criterionScores: CriterionScore[]
  annotations: Annotation[]
  overallFeedback: string
  promptTokens: number
  completionTokens: number
  costUsd: number
  model: string
  provider: ProviderId
  /** >1 means a transient failure or malformed response was retried. */
  attempts: number
}

function buildSystemPrompt(req: GradeEssayRequest): string {
  const parts: string[] = [
    `You are an experienced high school teacher grading a student essay against a rubric.
You grade consistently, cite evidence, and never invent text that is not in the essay.`,
    '',
    'HOW TO SCORE',
    `- For each criterion, choose the ONE score level whose descriptor best matches the essay.`,
    `- Report that level's score in "score" and repeat that same number in "citedLevelScore".`,
    `- "rationale" must quote or paraphrase the matched level descriptor and say why the essay meets it
  and not the level above. This is what the teacher sees when they ask "explain this grade", so every
  deduction must trace back to specific rubric language.`,
    `- Judge only what the criterion covers. Do not let strong writing rescue a weak thesis, or vice versa.`,
    `- Use the full range of the scale. If the essay earns the top level, award it.`,
    '',
    'ANNOTATIONS',
    `- Produce 4 to 10 annotations anchored to the essay.`,
    `- "quote" MUST be copied VERBATIM from the essay text, character for character, 4 to 30 words long.
  Do not paraphrase, do not fix the student's spelling, do not add ellipses. If you cannot copy it exactly, omit it.`,
    `- Mix "praise", "deduction", and "suggestion". Every criterion that lost points needs at least one
  "deduction" annotation showing where.`,
    '',
    'TONE',
    TONE_GUIDANCE[req.tone]
  ]

  if (req.fromOcr) {
    parts.push(
      '',
      'THIS ESSAY WAS SCANNED FROM HANDWRITING',
      `Odd spacing, dropped punctuation, and garbled single characters are scanning artifacts, not student errors.
Do not deduct for them. Judge spelling and grammar only where a mistake is clearly the student's.`
    )
  }

  if (req.calibrationNotes?.trim()) {
    parts.push(
      '',
      'TEACHER CALIBRATION NOTES',
      `The teacher reviewed your earlier grades on this batch and gave this guidance. It overrides your
default judgement wherever they conflict:`,
      req.calibrationNotes.trim()
    )
  }

  return parts.join('\n')
}

function buildUserPrompt(req: GradeEssayRequest): string {
  const rubricBlock = req.rubricVersion.criteria
    .map((c) => {
      const levels = [...c.levels]
        .sort((a, b) => b.score - a.score)
        .map((l) => `    - ${l.score} (${l.label}): ${l.descriptor}`)
        .join('\n')
      return [
        `  CRITERION id="${c.id}" name="${c.name}"`,
        `    Max score: ${c.maxScore}   Weight: ${c.weight}`,
        c.description ? `    What it measures: ${c.description}` : null,
        '    Score levels:',
        levels
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n\n')

  return [
    `ASSIGNMENT: ${req.assignmentTitle}`,
    req.essayPrompt ? `\nESSAY PROMPT GIVEN TO STUDENTS:\n${req.essayPrompt}` : '',
    `\nRUBRIC:\n${rubricBlock}`,
    `\nSTUDENT ESSAY${req.studentName ? ` (by ${req.studentName})` : ''}:`,
    '"""',
    req.essayText,
    '"""',
    `\nGrade this essay. Return one entry in criterionScores for every criterion id listed above — ${req.rubricVersion.criteria.length} in total.`
  ]
    .filter(Boolean)
    .join('\n')
}

interface RawGrade {
  criterionScores: {
    criterionId: string
    score: number
    citedLevelScore: number
    rationale: string
    feedback: string
  }[]
  annotations: {
    quote: string
    comment: string
    kind: 'praise' | 'deduction' | 'suggestion'
    criterionId: string | null
  }[]
  overallFeedback: string
}

// ---------------------------------------------------------------------------
// Quote anchoring
// ---------------------------------------------------------------------------

/** Collapses whitespace and smart punctuation so quotes survive round-tripping. */
function normalizeForMatch(text: string): string {
  return text
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

/**
 * Locates a model-supplied quote inside the essay.
 *
 * Exact match first. Failing that, we search a whitespace-normalized copy of
 * the essay and map the hit back to real offsets through an index table —
 * models reliably reproduce the words but not the line breaks. Quotes that
 * still don't match get offsets of -1 and are shown as unanchored comments
 * rather than being dropped.
 */
export function anchorQuote(
  essayText: string,
  quote: string
): { start: number; end: number; matched: boolean } {
  const trimmed = quote.trim()
  if (!trimmed) return { start: -1, end: -1, matched: false }

  const exact = essayText.indexOf(trimmed)
  if (exact !== -1) return { start: exact, end: exact + trimmed.length, matched: true }

  // Build a normalized essay plus a map from normalized index -> source index.
  const map: number[] = []
  let normalized = ''
  let pendingSpace = false

  for (let i = 0; i < essayText.length; i++) {
    const ch = essayText[i]
    if (/\s/.test(ch)) {
      pendingSpace = normalized.length > 0
      continue
    }
    if (pendingSpace) {
      normalized += ' '
      map.push(i)
      pendingSpace = false
    }
    normalized += normalizeForMatch(ch)
    map.push(i)
  }

  const needle = normalizeForMatch(trimmed)
  const hit = normalized.indexOf(needle)
  if (hit === -1) return { start: -1, end: -1, matched: false }

  const start = map[hit]
  const lastIndex = Math.min(hit + needle.length - 1, map.length - 1)
  return { start, end: map[lastIndex] + 1, matched: true }
}

// ---------------------------------------------------------------------------
// The grading call
// ---------------------------------------------------------------------------

export async function gradeEssay(req: GradeEssayRequest): Promise<GradeEssayResult> {
  const criteria = req.rubricVersion.criteria
  if (criteria.length === 0) {
    throw new Error('That rubric has no criteria yet. Add at least one before grading.')
  }

  // Charlie owns the prompt and the schema; the provider owns the wire format.
  // `balanced` is the grading default — each provider maps it to whatever its
  // own consistency knob is (a sampling temperature, a reasoning effort, or a
  // thinking level), because none of them agree on what that knob is called.
  const response = await complete(req.provider, {
    model: req.model,
    system: buildSystemPrompt(req),
    user: buildUserPrompt(req),
    schema: buildGradingSchema(criteria.map((c) => c.id)),
    schemaName: 'essay_grade',
    determinism: 'balanced',
    // Generous on purpose: on several current models this ceiling covers
    // reasoning as well as the answer, so a value sized to the JSON alone
    // truncates mid-response.
    maxOutputTokens: 8000,
    signal: req.signal
  })

  const raw = normalizeGradeJson(response.json) as RawGrade

  // --- Map scores back onto the rubric, clamping anything out of range ------

  const byId = new Map(criteria.map((c) => [c.id, c]))
  const returned = new Map(raw.criterionScores.map((cs) => [cs.criterionId, cs]))

  const criterionScores: CriterionScore[] = criteria.map((criterion) => {
    const result = returned.get(criterion.id)
    const levels = [...criterion.levels].sort((a, b) => b.score - a.score)

    if (!result) {
      // The model skipped a criterion. Record it as unscored rather than
      // guessing — the teacher will see a 0 flagged for review.
      return {
        criterionId: criterion.id,
        criterionName: criterion.name,
        score: 0,
        maxScore: criterion.maxScore,
        rationale: 'The AI did not return a score for this criterion. Please score it yourself.',
        citedLevel: '',
        citedLevelScore: 0,
        feedback: '',
        editedFeedback: null,
        editedScore: null
      }
    }

    const score = Math.max(0, Math.min(criterion.maxScore, result.score))
    // Resolve the cited level to the descriptor the teacher will actually read.
    const cited =
      levels.find((l) => l.score === result.citedLevelScore) ??
      levels.find((l) => l.score === Math.round(score)) ??
      levels.reduce<(typeof levels)[number] | undefined>(
        (best, l) =>
          best === undefined || Math.abs(l.score - score) < Math.abs(best.score - score) ? l : best,
        undefined
      )

    return {
      criterionId: criterion.id,
      criterionName: criterion.name,
      score,
      maxScore: criterion.maxScore,
      rationale: result.rationale,
      citedLevel: cited ? `${cited.score} — ${cited.label}: ${cited.descriptor}` : '',
      citedLevelScore: cited?.score ?? score,
      feedback: result.feedback,
      editedFeedback: null,
      editedScore: null
    }
  })

  // --- Anchor annotations to the essay text --------------------------------

  const annotations: Annotation[] = raw.annotations.map((a) => {
    const { start, end } = anchorQuote(req.essayText, a.quote)
    return {
      id: randomUUID(),
      criterionId: a.criterionId && byId.has(a.criterionId) ? a.criterionId : null,
      quote: a.quote,
      start,
      end,
      comment: a.comment,
      kind: a.kind
    }
  })

  return {
    criterionScores,
    annotations,
    overallFeedback: raw.overallFeedback,
    promptTokens: response.promptTokens,
    completionTokens: response.completionTokens,
    costUsd: response.costUsd,
    model: response.model,
    provider: response.provider,
    attempts: response.attempts
  }
}

export { describeError }
