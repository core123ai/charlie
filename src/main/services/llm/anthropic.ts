/**
 * Anthropic (Claude) provider.
 *
 * Quirks this file owns:
 *
 * - **No sampling parameters at all.** `temperature`, `top_p` and `top_k` are
 *   removed on Claude Opus 5 and rejected as non-default on Sonnet 5 — a 400,
 *   not a warning. Consistency is expressed through `output_config.effort`.
 * - **`max_tokens` is required, and it caps thinking *plus* the answer.**
 *   Thinking is on by default on Opus 5 and adaptive on Sonnet 5, so a value
 *   sized to the answer alone truncates mid-response. Charlie's callers pass a
 *   deliberately generous ceiling.
 * - **`thinking` is never sent.** Each offered model has a sensible default
 *   (adaptive on Sonnet 5 / Opus 5), and the configuration that turns it on is
 *   not the same across model generations — `{type: 'adaptive'}` is 4.6-and-
 *   later only, so sending it would break Haiku 4.5. Omitting it is the one
 *   portable choice.
 * - **A refusal is an HTTP 200.** Safety classifiers can decline a request and
 *   return `stop_reason: "refusal"` with an empty or partial `content`. Code
 *   that reads `content[0]` unconditionally breaks on it, so `stop_reason` is
 *   checked first.
 * - Structured output is `output_config.format`, which shares the object with
 *   `effort`.
 *
 * Server-side refusal fallbacks (the `fallbacks` parameter) are deliberately
 * not enabled: they are a beta that would put a beta header on every grading
 * call, and the categories that trigger a refusal — cyber, bio — are not ones
 * a high-school economics or government essay reaches. The refusal is instead
 * surfaced as a clear message telling the teacher to grade that essay by hand.
 */

import Anthropic from '@anthropic-ai/sdk'
import { providerInfo } from '@shared/llm'
import type { ProviderId } from '@shared/llm'
import { getApiKey } from './keys'
import { runWithRetry } from './retry'
import { parseJsonLoose, validateAgainstSchema } from './schema'
import {
  MalformedResponseError,
  MissingApiKeyError,
  PermanentProviderError,
  type Determinism,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse
} from './types'

const EFFORT: Record<Determinism, 'low' | 'medium' | 'high'> = {
  strict: 'low',
  balanced: 'medium',
  thorough: 'high'
}

function client(): Anthropic {
  const key = getApiKey('anthropic')
  if (!key) throw new MissingApiKeyError(providerInfo('anthropic').label)
  return new Anthropic({ apiKey: key })
}

function isRetryable(error: unknown): boolean {
  if (error instanceof MissingApiKeyError) return false
  if (error instanceof Anthropic.APIError) {
    const status = error.status
    return status === 429 || (status != null && status >= 500)
  }
  return true
}

/** Concatenates the text blocks of a response, ignoring thinking and tool blocks. */
function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === 'text')
    .map((block) => block.text)
    .join('')
}

export const anthropicProvider: LLMProvider = {
  id: 'anthropic' as ProviderId,

  describeError(error: unknown): string {
    if (error instanceof MissingApiKeyError) return error.message
    if (error instanceof PermanentProviderError) return error.message
    if (error instanceof MalformedResponseError) return error.message

    if (error instanceof Anthropic.APIError) {
      if (error.status === 401) return 'That Anthropic key was rejected. Check it in Settings.'
      if (error.status === 403) return 'This Anthropic key is not allowed to use the selected model.'
      if (error.status === 404) {
        return 'That model is not available on your Anthropic account. Pick another in Settings.'
      }
      if (error.status === 413) return 'That essay is too long for one Anthropic request.'
      if (error.status === 429) {
        return 'Anthropic rate-limited the request, or the account is out of credit. Wait a moment and retry.'
      }
      if (error.status && error.status >= 500) {
        return 'Anthropic had a server error. Try again shortly.'
      }
      return error.message
    }

    if (error instanceof Error) {
      if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(error.message)) {
        return 'Could not reach Anthropic. Check the internet connection.'
      }
      return error.message
    }
    return 'Unknown error talking to Anthropic.'
  },

  async testApiKey(model: string) {
    try {
      // 16 rather than 1: on a thinking model the cap covers reasoning too, so
      // a 1-token ceiling returns nothing and proves nothing.
      await client().messages.create({
        model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }]
      })
      return { ok: true, message: `Connected. ${model} is responding.` }
    } catch (error) {
      return { ok: false, message: this.describeError(error) }
    }
  },

  async complete(request: LLMRequest): Promise<LLMResponse> {
    const api = client()

    const outcome = await runWithRetry(
      async () => {
        const message = await api.messages.create(
          {
            model: request.model,
            max_tokens: request.maxOutputTokens,
            system: request.system,
            messages: [{ role: 'user', content: request.user }],
            output_config: {
              effort: EFFORT[request.determinism],
              format: { type: 'json_schema', schema: request.schema }
            }
          },
          { signal: request.signal }
        )

        // Check stop_reason before touching content — a refusal returns 200
        // with content that may be empty or partial.
        if (message.stop_reason === 'refusal') {
          const category = message.stop_details?.category ?? 'unspecified'
          throw new PermanentProviderError(
            `Claude declined to grade this essay (safety category: ${category}). ` +
              'This is rare on classroom writing; grade this one by hand, or switch provider in Settings.'
          )
        }
        if (message.stop_reason === 'max_tokens') {
          throw new MalformedResponseError('it was cut off before the JSON finished')
        }

        const content = textOf(message)
        if (!content) throw new MalformedResponseError('the response contained no text')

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
          promptTokens: message.usage?.input_tokens ?? 0,
          completionTokens: message.usage?.output_tokens ?? 0,
          model: message.model || request.model
        }
      },
      { isRetryable, signal: request.signal }
    )

    return { ...outcome.value, provider: 'anthropic', attempts: outcome.attempts }
  }
}
