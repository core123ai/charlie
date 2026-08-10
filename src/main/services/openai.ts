import OpenAI from 'openai'
import { priceFor } from '@shared/models'
import { getApiKey } from '../db/repos/settings'

// The model catalogue and the per-family parameter rules live in
// `shared/models.ts` so the Settings dropdown reads the same list. Re-exported
// here because this module is what the rest of `main/` already imports.
export {
  AVAILABLE_MODELS,
  DEFAULT_MODEL,
  MODEL_PRICING,
  isReasoningModel,
  priceFor,
  tuningParams
} from '@shared/models'
export type { ModelPrice, TuningOptions, TuningParams } from '@shared/models'

import { tuningParams } from '@shared/models'

export function computeCost(model: string, promptTokens: number, completionTokens: number): number {
  const price = priceFor(model)
  return (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output
}

/**
 * Rough token estimate for pre-flight cost warnings. English prose runs about
 * four characters per token; this deliberately errs high so the teacher is
 * never surprised by a bill.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6)
}

export class MissingApiKeyError extends Error {
  constructor() {
    super('No OpenAI API key is saved. Add one in Settings before grading.')
    this.name = 'MissingApiKeyError'
  }
}

/**
 * A fresh client per call: the key can be changed or cleared at any time from
 * Settings, and caching a client would keep using the old one.
 */
export function getClient(): OpenAI {
  const key = getApiKey()
  if (!key) throw new MissingApiKeyError()
  return new OpenAI({ apiKey: key })
}

/** Round-trips a minimal request to prove the saved key actually works. */
export async function testApiKey(model: string): Promise<{ ok: boolean; message: string }> {
  try {
    const client = getClient()
    await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: 'ping' }],
      // A reasoning model spends its budget thinking before it emits anything,
      // so a 1-token cap would come back empty. 16 is still effectively free
      // and proves the round trip.
      ...tuningParams(model, { maxOutputTokens: 16, effort: 'low' })
    })
    return { ok: true, message: `Connected. ${model} is responding.` }
  } catch (error) {
    return { ok: false, message: describeApiError(error) }
  }
}

/** Turns SDK errors into something a teacher can act on. */
export function describeApiError(error: unknown): string {
  if (error instanceof MissingApiKeyError) return error.message

  if (error instanceof OpenAI.APIError) {
    if (error.status === 401) return 'That API key was rejected. Check it in Settings.'
    if (error.status === 403) return 'This key is not allowed to use the selected model.'
    if (error.status === 404) return 'That model is not available on your account. Pick another in Settings.'
    if (error.status === 429) {
      return 'OpenAI rate-limited the request, or the account is out of credit. Wait a moment and retry.'
    }
    if (error.status && error.status >= 500) return 'OpenAI had a server error. Try again shortly.'
    return error.message
  }

  if (error instanceof Error) {
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(error.message)) {
      return 'Could not reach OpenAI. Check the internet connection.'
    }
    return error.message
  }

  return 'Unknown error talking to OpenAI.'
}

/**
 * Retries the transient failures (rate limits, 5xx, network blips) that would
 * otherwise abandon an essay partway through a 30-essay batch. Auth and model
 * errors are permanent and rethrow immediately.
 */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      const status = error instanceof OpenAI.APIError ? error.status : undefined
      const retryable = status === 429 || (status != null && status >= 500) || status === undefined
      if (!retryable || attempt === attempts - 1) throw error
      // 1s, 3s, 9s — long enough for a per-minute rate limit window to roll.
      await new Promise((resolve) => setTimeout(resolve, 1000 * 3 ** attempt))
    }
  }
  throw lastError
}
