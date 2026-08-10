import OpenAI from 'openai'
import { getApiKey } from '../db/repos/settings'

/**
 * USD per 1M tokens. Used for the cost tracker and pre-batch estimates.
 * Prices change; unknown models fall back to GPT-4o's rate so an estimate is
 * never silently zero.
 */
export const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4.1': { input: 2, output: 8 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
  'o4-mini': { input: 1.1, output: 4.4 }
}

const FALLBACK_PRICING = MODEL_PRICING['gpt-4o']

/** Models offered in Settings, cheapest-capable first in each tier. */
export const AVAILABLE_MODELS = [
  { id: 'gpt-4o', label: 'GPT-4o — best judgement (recommended)' },
  { id: 'gpt-4.1', label: 'GPT-4.1 — strong, long context' },
  { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini — fast and inexpensive' },
  { id: 'gpt-4o-mini', label: 'GPT-4o mini — cheapest' }
]

export function priceFor(model: string): { input: number; output: number } {
  return MODEL_PRICING[model] ?? FALLBACK_PRICING
}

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
      max_tokens: 1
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
