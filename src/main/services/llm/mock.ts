/**
 * Mock provider — a stand-in for a real API at the network boundary.
 *
 * Everything on Charlie's side of the boundary still runs for real: prompt
 * construction, the portable schema, response parsing, local schema
 * validation, quote anchoring, score clamping, cost recording, retry. This
 * module only supplies the bytes the network would have.
 *
 * It reads the criterion ids out of the schema it was handed and pulls its
 * quotes verbatim from the essay in the user prompt, so quote anchoring is
 * genuinely exercised rather than fed pre-matched offsets. Some quotes have
 * their internal whitespace collapsed on purpose — that is what a real model
 * does with a sentence that wrapped across two lines, and it is the case that
 * forces `anchorQuote` down its normalized-search fallback.
 *
 * Two models:
 *
 * - `mock-standard` always returns a well-formed response.
 * - `mock-flaky` injects a deterministic cycle of failures — a transient API
 *   error, malformed JSON, and a schema-valid-but-wrong-shape response — so
 *   the retry path can be tested without waiting for a real provider to
 *   misbehave. The cycle is deterministic rather than random so a failing
 *   test is reproducible.
 */

import type { ProviderId } from '@shared/llm'
import { runWithRetry } from './retry'
import { NO_CRITERION, parseJsonLoose, validateAgainstSchema } from './schema'
import {
  MalformedResponseError,
  type JsonSchema,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse
} from './types'

/** Bumped per *wire attempt*, so a retry gets a different injected outcome. */
let attemptCounter = 0

/** Bumped per essay, so grades vary across a batch. */
let essayCounter = 0

export function resetMock(): void {
  attemptCounter = 0
  essayCounter = 0
}

export interface MockStats {
  attempts: number
  essays: number
}

export function mockStats(): MockStats {
  return { attempts: attemptCounter, essays: essayCounter }
}

/** A transient failure shaped like a rate limit, so `isRetryable` says yes. */
class MockTransientError extends Error {
  readonly status = 429
  constructor() {
    super('Mock provider: simulated rate limit')
    this.name = 'MockTransientError'
  }
}

/** Deterministic per-essay spread so histograms and averages aren't flat. */
function scoreFor(essayIndex: number, maxScore: number, criterionIndex: number): number {
  const table = [
    [1, 0.75, 1, 0.5],
    [0.75, 0.5, 0.75, 0.75],
    [0.5, 1, 0.5, 1],
    [1, 1, 0.75, 0.75]
  ]
  const row = table[essayIndex % table.length]
  return Math.round(maxScore * row[criterionIndex % row.length])
}

function criterionIdsFrom(schema: JsonSchema): string[] {
  const properties = schema.properties as Record<string, JsonSchema> | undefined
  const items = properties?.criterionScores?.items as JsonSchema | undefined
  const itemProps = items?.properties as Record<string, JsonSchema> | undefined
  const ids = itemProps?.criterionId?.enum
  return Array.isArray(ids) ? (ids as string[]) : []
}

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 200)
}

/** Builds a well-formed grading response for the request it was given. */
function wellFormed(request: LLMRequest, essayIndex: number): string {
  const criterionIds = criterionIdsFrom(request.schema)

  // Charlie wraps the essay in triple quotes and prints each criterion's max.
  const essay = (request.user.match(/"""\n([\s\S]*?)\n"""/) ?? [, ''])[1] ?? ''
  const maxima = [...request.user.matchAll(/Max score: (\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]))

  const criterionScores = criterionIds.map((id, i) => {
    const max = maxima[i] ?? 4
    const score = scoreFor(essayIndex, max, i)
    return {
      criterionId: id,
      score,
      citedLevelScore: score,
      rationale: `Matches the level-${score} descriptor: the essay does this consistently, but not yet with full control throughout.`,
      feedback: 'One concrete next step, tied to what this essay actually did.'
    }
  })

  const kinds = ['praise', 'deduction', 'suggestion', 'praise'] as const
  const annotations = sentencesOf(essay)
    .slice(0, 4)
    .map((sentence, i) => ({
      // Collapse whitespace on half of them — a real model reproduces the
      // words of a wrapped sentence but not its line breaks.
      quote: i % 2 === 0 ? sentence.replace(/\s+/g, ' ') : sentence,
      comment: `Comment ${i + 1} on this passage.`,
      kind: kinds[i % kinds.length],
      // Exercise the sentinel: the last annotation is tied to no criterion.
      criterionId: i === 3 ? NO_CRITERION : (criterionIds[i % criterionIds.length] ?? NO_CRITERION)
    }))

  return JSON.stringify({
    criterionScores,
    annotations,
    overallFeedback:
      'Overall: a clear line of argument that needs tighter evidence and a sharper counterargument.'
  })
}

/** Valid JSON, wrong shape — `score` as a string, which local validation catches. */
function wrongShape(request: LLMRequest): string {
  const criterionIds = criterionIdsFrom(request.schema)
  return JSON.stringify({
    criterionScores: criterionIds.map((id) => ({
      criterionId: id,
      score: 'three',
      citedLevelScore: 3,
      rationale: 'x',
      feedback: 'x'
    })),
    annotations: [],
    overallFeedback: 'x'
  })
}

export const mockProvider: LLMProvider = {
  id: 'mock' as ProviderId,

  describeError(error: unknown): string {
    if (error instanceof MalformedResponseError) return error.message
    return error instanceof Error ? error.message : String(error)
  },

  async testApiKey(model: string) {
    return { ok: true, message: `Connected. ${model} is responding (mock provider).` }
  },

  async complete(request: LLMRequest): Promise<LLMResponse> {
    const essayIndex = essayCounter++
    const flaky = request.model === 'mock-flaky'

    const outcome = await runWithRetry(
      async () => {
        const attempt = attemptCounter++

        if (flaky) {
          // Deterministic failure cycle: every 3rd attempt is transient, every
          // 5th is unparseable, every 7th is the wrong shape. The offsets are
          // coprime so a single essay rarely burns all its retries.
          if (attempt % 3 === 2) throw new MockTransientError()
          if (attempt % 5 === 4) return handle('{"criterionScores": [', request)
          if (attempt % 7 === 6) return handle(wrongShape(request), request)
        }

        return handle(wellFormed(request, essayIndex), request)
      },
      {
        isRetryable: (error) => error instanceof MockTransientError,
        signal: request.signal
      }
    )

    return { ...outcome.value, provider: 'mock', attempts: outcome.attempts }
  }
}

/** The parse-and-validate path, identical in shape to the real providers'. */
function handle(
  content: string,
  request: LLMRequest
): { json: unknown; promptTokens: number; completionTokens: number; model: string } {
  let json: unknown
  try {
    json = parseJsonLoose(content)
  } catch {
    throw new MalformedResponseError('it was not valid JSON')
  }

  const problem = validateAgainstSchema(json, request.schema)
  if (problem) throw new MalformedResponseError(problem)

  return {
    json,
    promptTokens: Math.ceil((request.system.length + request.user.length) / 4),
    completionTokens: Math.ceil(content.length / 4),
    model: request.model
  }
}
