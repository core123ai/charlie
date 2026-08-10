/**
 * Portable schema handling.
 *
 * Charlie asks all three providers for the same JSON shape, but their
 * structured-output modes accept different JSON Schema subsets. Rather than
 * maintain three schemas that can drift, `buildSchema` emits one written to
 * the *intersection* of what they all accept, and each provider applies a
 * small adaptation on top.
 *
 * The intersection rules, and why:
 *
 * - **No nullable unions.** OpenAI strict mode accepts `type: ["string",
 *   "null"]`, and Gemini documents it, but Claude's structured outputs
 *   document only the scalar types plus `anyOf`. Rather than bet on it, a
 *   field that may be absent uses an empty-string sentinel and is normalized
 *   back to `null` on the way in — see `NO_CRITERION`.
 * - **Every object carries `additionalProperties: false` and lists every key
 *   in `required`.** OpenAI strict mode requires both. The other two tolerate
 *   it, so it costs nothing to always emit.
 * - **No numeric or string constraints** (`minimum`, `maxLength`, …). Claude
 *   drops them; relying on them for correctness would silently differ by
 *   provider. Range clamping happens in Charlie's own code instead.
 */

import type { JsonSchema } from './types'

/**
 * Sentinel for "this annotation isn't tied to a criterion". A nullable union
 * would say this more honestly, but not portably — see the module comment.
 * Normalized back to `null` by `normalizeGradeJson`.
 */
export const NO_CRITERION = ''

/** The grading response shape, as all three providers are asked for it. */
export function buildGradingSchema(criterionIds: string[]): JsonSchema {
  const criterionEnum = [...criterionIds]
  const annotationEnum = [...criterionIds, NO_CRITERION]

  return {
    type: 'object',
    additionalProperties: false,
    required: ['criterionScores', 'annotations', 'overallFeedback'],
    properties: {
      criterionScores: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['criterionId', 'score', 'citedLevelScore', 'rationale', 'feedback'],
          properties: {
            criterionId: { type: 'string', enum: criterionEnum },
            score: { type: 'number' },
            citedLevelScore: { type: 'number' },
            rationale: { type: 'string' },
            feedback: { type: 'string' }
          }
        }
      },
      annotations: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['quote', 'comment', 'kind', 'criterionId'],
          properties: {
            quote: { type: 'string' },
            comment: { type: 'string' },
            kind: { type: 'string', enum: ['praise', 'deduction', 'suggestion'] },
            // Empty string means "not tied to a criterion" — see NO_CRITERION.
            criterionId: { type: 'string', enum: annotationEnum }
          }
        }
      },
      overallFeedback: { type: 'string' }
    }
  }
}

/**
 * Maps the wire shape back onto Charlie's internal shape. The only difference
 * is the criterion sentinel, but keeping the conversion in one named place
 * means a future provider quirk has somewhere to live that isn't the grader.
 */
export function normalizeGradeJson(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw
  const value = raw as { annotations?: { criterionId?: string }[] }
  if (!Array.isArray(value.annotations)) return raw

  return {
    ...value,
    annotations: value.annotations.map((a) => ({
      ...a,
      criterionId: a.criterionId === NO_CRITERION ? null : a.criterionId
    }))
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Checks a parsed response against the subset of JSON Schema `buildSchema`
 * emits. This is not a general JSON Schema implementation — it exists so a
 * provider can tell "well-formed JSON of the wrong shape" from "the response
 * Charlie asked for", and retry the former.
 *
 * Returns null when valid, or a short human-readable reason when not.
 */
export function validateAgainstSchema(value: unknown, schema: JsonSchema, path = '$'): string | null {
  const type = schema.type as string | undefined

  if (type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return `${path} should be an object, got ${describe(value)}`
    }
    const record = value as Record<string, unknown>
    const required = (schema.required as string[] | undefined) ?? []
    for (const key of required) {
      if (!(key in record)) return `${path}.${key} is missing`
    }
    const properties = (schema.properties as Record<string, JsonSchema> | undefined) ?? {}
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) return `${path}.${key} is not an expected field`
      }
    }
    for (const [key, sub] of Object.entries(properties)) {
      if (!(key in record)) continue
      const problem = validateAgainstSchema(record[key], sub, `${path}.${key}`)
      if (problem) return problem
    }
    return null
  }

  if (type === 'array') {
    if (!Array.isArray(value)) return `${path} should be an array, got ${describe(value)}`
    const items = schema.items as JsonSchema | undefined
    if (!items) return null
    for (const [index, entry] of value.entries()) {
      const problem = validateAgainstSchema(entry, items, `${path}[${index}]`)
      if (problem) return problem
    }
    return null
  }

  if (type === 'string') {
    if (typeof value !== 'string') return `${path} should be a string, got ${describe(value)}`
    const allowed = schema.enum as string[] | undefined
    if (allowed && !allowed.includes(value)) {
      return `${path} is "${value}", which is not one of the allowed values`
    }
    return null
  }

  if (type === 'number' || type === 'integer') {
    if (typeof value !== 'number' || Number.isNaN(value)) {
      return `${path} should be a number, got ${describe(value)}`
    }
    return null
  }

  if (type === 'boolean') {
    if (typeof value !== 'boolean') return `${path} should be a boolean, got ${describe(value)}`
    return null
  }

  return null
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  return typeof value
}

/**
 * Some providers wrap JSON in a markdown fence even in JSON mode. Cheap to
 * tolerate, and cheaper than a retry.
 */
export function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim()
  const unfenced = trimmed.startsWith('```')
    ? trimmed.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
    : trimmed
  return JSON.parse(unfenced)
}
