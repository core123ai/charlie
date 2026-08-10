/**
 * The model catalogue — pricing, the Settings dropdown, and the per-family
 * parameter rules.
 *
 * This lives in `shared/` because both sides need it: the main process prices
 * grades and builds request parameters, and the Settings screen renders the
 * dropdown. It used to be duplicated, with a hand-copied mirror of the model
 * list in `screens/Settings.tsx`; the two had already drifted. Keep it here.
 *
 * Nothing in this file may import from `main/` or `renderer/` — it is bundled
 * into both.
 */

export interface ModelPrice {
  /** USD per 1M input tokens. */
  input: number
  /** USD per 1M output tokens. */
  output: number
}

/**
 * Legacy rows are kept deliberately: `cost_entries` records the model string
 * used at the time, so a grade recorded against GPT-4o has to keep costing
 * what GPT-4o cost. Unknown models fall back to the default model's rate so an
 * estimate is never silently zero.
 */
export const MODEL_PRICING: Record<string, ModelPrice> = {
  // Current — GPT-5.6, GA 2026-07-09, repriced 2026-07-30.
  'gpt-5.6-sol': { input: 5, output: 30 },
  'gpt-5.6-terra': { input: 2, output: 12 },
  'gpt-5.6-luna': { input: 0.2, output: 1.2 },
  // The bare alias routes to Sol, so it has to price as Sol.
  'gpt-5.6': { input: 5, output: 30 },

  // Legacy — no longer offered in Settings, priced only so historical grades
  // and their cost entries still add up correctly.
  'gpt-5.5': { input: 5, output: 30 },
  'gpt-5.4': { input: 2.5, output: 15 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5 },
  'gpt-5.4-nano': { input: 0.2, output: 1.25 },
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4.1': { input: 2, output: 8 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'o4-mini': { input: 1.1, output: 4.4 }
}

/** What a fresh install grades with. */
export const DEFAULT_MODEL = 'gpt-5.6-terra'

/** Models offered in Settings, most capable first. */
export const AVAILABLE_MODELS: { id: string; label: string }[] = [
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra — best value for grading (recommended)' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol — most careful reader, ~2.5× the cost' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna — fastest and cheapest, for drafts' }
]

export function priceFor(model: string): ModelPrice {
  return MODEL_PRICING[model] ?? MODEL_PRICING[DEFAULT_MODEL]
}

// ---------------------------------------------------------------------------
// Per-model parameter shapes
// ---------------------------------------------------------------------------

/**
 * The GPT-5 family rejects `temperature` and `max_tokens` outright — the API
 * answers 400 with "Unsupported parameter: 'temperature' is not supported with
 * this model." Its equivalents are `max_completion_tokens` and, in place of a
 * sampling knob, `reasoning_effort`. The legacy 4o/4.1 models are the mirror
 * image and reject `reasoning_effort`.
 *
 * All three call sites (grading, syllabus parsing, the key test) go through
 * `tuningParams`, so switching models can't half-break one of them.
 */
export function isReasoningModel(model: string): boolean {
  return /^(gpt-5|o[1-9])/i.test(model)
}

export interface TuningOptions {
  /** Sampling temperature. Applied to legacy models only. */
  temperature?: number
  /** Reasoning budget. Applied to the GPT-5 family only. */
  effort?: 'low' | 'medium' | 'high'
  /** Cap on generated tokens, sent under whichever key the model accepts. */
  maxOutputTokens?: number
}

export interface TuningParams {
  temperature?: number
  max_tokens?: number
  max_completion_tokens?: number
  reasoning_effort?: 'low' | 'medium' | 'high'
}

export function tuningParams(model: string, options: TuningOptions = {}): TuningParams {
  const { temperature, effort, maxOutputTokens } = options

  if (isReasoningModel(model)) {
    return {
      ...(effort ? { reasoning_effort: effort } : {}),
      ...(maxOutputTokens ? { max_completion_tokens: maxOutputTokens } : {})
    }
  }

  return {
    ...(temperature != null ? { temperature } : {}),
    ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {})
  }
}
