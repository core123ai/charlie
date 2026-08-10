import type { Tone } from '@shared/types'
import type { GradeRequest } from '@shared/ipc'
import { getAssignmentPlain } from '../db/repos/assignments'
import { getClass } from '../db/repos/classes'
import { getEssay, setEssayStatus } from '../db/repos/essays'
import { recordCost, upsertGrade } from '../db/repos/grades'
import { getRubricVersion } from '../db/repos/rubrics'
import { getSettings } from '../db/repos/settings'
import { gradeEssay } from './grader'
import { describeError } from './llm'
import { estimateTokens, priceFor } from '@shared/llm'
import { emitDataChanged, runBatch, startJob, type Job } from './jobs'

/**
 * Tone resolution order, most specific first: the teacher's explicit choice
 * for this batch, then the assignment, then the class, then the global default.
 */
function resolveTone(assignmentId: number, override?: Tone): Tone {
  if (override) return override
  const assignment = getAssignmentPlain(assignmentId)
  if (assignment?.tone) return assignment.tone
  if (assignment) {
    const cls = getClass(assignment.classId)
    if (cls?.tone) return cls.tone
  }
  return getSettings().defaultTone
}

async function gradeOne(essayId: number, req: GradeRequest, signal: AbortSignal): Promise<void> {
  const essay = getEssay(essayId)
  if (!essay) throw new Error(`Essay ${essayId} not found`)
  if (!essay.text.trim()) throw new Error('This essay has no text to grade.')

  const assignment = getAssignmentPlain(essay.assignmentId)
  if (!assignment) throw new Error('The assignment this essay belongs to is missing.')
  if (!assignment.rubricVersionId) {
    throw new Error(`"${assignment.title}" has no rubric attached. Choose one before grading.`)
  }

  const rubricVersion = getRubricVersion(assignment.rubricVersionId)
  if (!rubricVersion) throw new Error('The rubric version for this assignment could not be loaded.')

  const settings = getSettings()
  setEssayStatus(essayId, 'grading')

  try {
    const result = await gradeEssay({
      provider: settings.provider,
      model: settings.model,
      tone: resolveTone(essay.assignmentId, req.tone),
      rubricVersion,
      assignmentTitle: assignment.title,
      essayPrompt: assignment.promptText,
      studentName: essay.studentName,
      essayText: essay.text,
      calibrationNotes: req.calibrationNotes,
      fromOcr: essay.source === 'image',
      signal
    })

    const grade = upsertGrade({
      essayId,
      rubricVersionId: rubricVersion.id,
      criterionScores: result.criterionScores,
      annotations: result.annotations,
      overallFeedback: result.overallFeedback,
      tone: resolveTone(essay.assignmentId, req.tone),
      model: result.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      costUsd: result.costUsd,
      isCalibration: req.calibration ?? false
    })

    recordCost({
      scope: req.calibration ? 'calibration' : 'grade',
      refId: grade.id,
      provider: result.provider,
      model: result.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      costUsd: result.costUsd
    })
  } catch (error) {
    const message = describeError(settings.provider, error)
    setEssayStatus(essayId, 'failed', message)
    throw new Error(message)
  }
}

export function runGrading(req: GradeRequest): Job {
  const job = startJob()

  void runBatch(
    job,
    'grade',
    req.essayIds,
    (essayId, index) => {
      const essay = getEssay(essayId)
      return essay?.studentName ?? essay?.originalName ?? `Essay ${index + 1}`
    },
    async (essayId) => {
      await gradeOne(essayId, req, job.signal)
      emitDataChanged('grades', 'essays')
    }
  ).then(() => emitDataChanged('grades', 'essays', 'assignments', 'costs'))

  return job
}

/**
 * Pre-flight cost estimate. Output length is fairly stable per essay because
 * the response schema fixes the shape, so we model it as a flat per-essay
 * figure rather than scaling with input.
 */
const ESTIMATED_OUTPUT_TOKENS_PER_ESSAY = 900

export function estimateBatch(essayIds: number[]): {
  essays: number
  estimatedTokens: number
  estimatedUsd: number
} {
  const settings = getSettings()
  const price = priceFor(settings.provider, settings.model)

  let promptTokens = 0
  let counted = 0

  for (const id of essayIds) {
    const essay = getEssay(id)
    if (!essay) continue
    counted++

    const assignment = getAssignmentPlain(essay.assignmentId)
    const rubricVersion = assignment?.rubricVersionId
      ? getRubricVersion(assignment.rubricVersionId)
      : null

    // The rubric and instructions are resent with every essay, so they count
    // once per essay, not once per batch.
    const rubricText = JSON.stringify(rubricVersion?.criteria ?? [])
    promptTokens +=
      estimateTokens(essay.text) +
      estimateTokens(rubricText) +
      estimateTokens(assignment?.promptText ?? '') +
      600 // system prompt and scaffolding
  }

  const completionTokens = counted * ESTIMATED_OUTPUT_TOKENS_PER_ESSAY

  return {
    essays: counted,
    estimatedTokens: promptTokens + completionTokens,
    estimatedUsd:
      (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output
  }
}
