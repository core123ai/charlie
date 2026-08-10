/**
 * OpenAI provider.
 *
 * Quirks this file owns:
 *
 * - The **GPT-5 family rejects `temperature` and `max_tokens` outright** with
 *   a 400 ("Unsupported parameter"). It takes `max_completion_tokens`, and
 *   its consistency knob is `reasoning_effort` rather than a sampling
 *   temperature. Legacy 4o/4.1 models are the mirror image and reject
 *   `reasoning_effort`.
 * - `testApiKey` asks for 16 output tokens rather than 1: a reasoning model
 *   spends its budget thinking before it emits anything, so a 1-token cap
 *   comes back empty.
 * - Structured output is `response_format: {type: 'json_schema', strict: true}`.
 *   Strict mode is why `buildGradingSchema` marks every key required and sets
 *   `additionalProperties: false`.
 */

import OpenAI from 'openai'
import { providerInfo } from '@shared/llm'
import type { ProviderId } from '@shared/llm'
import { getApiKey } from './keys'
import { runWithRetry } from './retry'
import { parseJsonLoose, validateAgainstSchema } from './schema'
import {
  MalformedResponseError,
  MissingApiKeyError,
  type Determinism,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse
} from './types'

/** GPT-5* and the o-series take reasoning params; everything else is legacy. */
export function isReasoningModel(model: string): boolean {
  return /^(gpt-5|o[1-9])/i.test(model)
}

interface TuningParams {
  temperature?: number
  max_tokens?: number
  max_completion_tokens?: number
  reasoning_effort?: 'low' | 'medium' | 'high'
}

const EFFORT: Record<Determinism, 'low' | 'medium' | 'high'> = {
  strict: 'low',
  balanced: 'medium',
  thorough: 'high'
}

const TEMPERATURE: Record<Determinism, number> = {
  strict: 0,
  balanced: 0.2,
  thorough: 0.2
}

export function tuningParams(
  model: string,
  determinism: Determinism,
  maxOutputTokens?: number
): TuningParams {
  if (isReasoningModel(model)) {
    return {
      reasoning_effort: EFFORT[determinism],
      ...(maxOutputTokens ? { max_completion_tokens: maxOutputTokens } : {})
    }
  }
  return {
    temperature: TEMPERATURE[determinism],
    ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {})
  }
}

/** A fresh client per call: the key can change at any time from Settings. */
function client(): OpenAI {
  const key = getApiKey('openai')
  if (!key) throw new MissingApiKeyError(providerInfo('openai').label)
  return new OpenAI({ apiKey: key })
}

function isRetryable(error: unknown): boolean {
  if (error instanceof MissingApiKeyError) return false
  if (error instanceof OpenAI.APIError) {
    const status = error.status
    return status === 429 || (status != null && status >= 500)
  }
  // A non-APIError here is a network-layer failure — worth another try.
  return true
}

export const openaiProvider: LLMProvider = {
  id: 'openai' as ProviderId,

  describeError(error: unknown): string {
    if (error instanceof MissingApiKeyError) return error.message
    if (error instanceof MalformedResponseError) return error.message

    if (error instanceof OpenAI.APIError) {
      if (error.status === 401) return 'That OpenAI key was rejected. Check it in Settings.'
      if (error.status === 403) return 'This OpenAI key is not allowed to use the selected model.'
      if (error.status === 404) {
        return 'That model is not available on your OpenAI account. Pick another in Settings.'
      }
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
  },

  async testApiKey(model: string) {
    try {
      await client().chat.completions.create({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        ...tuningParams(model, 'strict', 16)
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
        const completion = await api.chat.completions.create(
          {
            model: request.model,
            ...tuningParams(request.model, request.determinism, request.maxOutputTokens),
            messages: [
              { role: 'system', content: request.system },
              { role: 'user', content: request.user }
            ],
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: request.schemaName,
                strict: true,
                schema: request.schema
              }
            }
          },
          { signal: request.signal }
        )

        const content = completion.choices[0]?.message?.content
        if (!content) throw new MalformedResponseError('the response was empty')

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
          promptTokens: completion.usage?.prompt_tokens ?? 0,
          completionTokens: completion.usage?.completion_tokens ?? 0,
          model: completion.model || request.model
        }
      },
      { isRetryable, signal: request.signal }
    )

    return { ...outcome.value, provider: 'openai', attempts: outcome.attempts }
  }
}
