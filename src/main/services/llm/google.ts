/**
 * Google (Gemini) provider.
 *
 * Built on the **Interactions API** (`client.interactions.create`), which is
 * Google's recommended surface for new projects as of June 2026 and the only
 * one new models and features land on. The older `generateContent` remains
 * supported but is legacy.
 *
 * Quirks this file owns:
 *
 * - **No `temperature`.** The Interactions API's `generation_config` has no
 *   sampling parameters at all — verified against the installed SDK's types,
 *   where `temperature` appears only on the legacy `generateContent` config.
 *   Determinism is expressed through `thinking_level`.
 * - **`thinking_level`, not effort or budget** — `minimal | low | medium | high`.
 * - **A different structured-output shape again**: `response_format` is
 *   `{type: 'text', mime_type: 'application/json', schema}`, where the other
 *   two nest the schema under a `json_schema` key.
 * - **The prompt is split differently.** There is no message array: the system
 *   prompt is `system_instruction` and the user turn is a plain `input` string.
 * - **Token usage uses `total_input_tokens` / `total_output_tokens`**, and
 *   thinking tokens are reported separately in `total_thought_tokens`. They
 *   are billed as output, so they're added to the completion count rather than
 *   dropped — otherwise a thinking-heavy grade would under-report its cost.
 */

import { GoogleGenAI } from '@google/genai'
import { providerInfo } from '@shared/llm'
import type { ProviderId } from '@shared/llm'
import { getApiKey } from './keys'
import { runWithRetry } from './retry'
import { parseJsonLoose, validateAgainstSchema } from './schema'
import {
  MalformedResponseError,
  MissingApiKeyError,
  type Determinism,
  type JsonSchema,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse
} from './types'

const THINKING: Record<Determinism, 'minimal' | 'low' | 'medium' | 'high'> = {
  strict: 'low',
  balanced: 'medium',
  thorough: 'high'
}

function client(): GoogleGenAI {
  const key = getApiKey('google')
  if (!key) throw new MissingApiKeyError(providerInfo('google').label)
  return new GoogleGenAI({ apiKey: key })
}

/**
 * Gemini's schema handling derives from the OpenAPI 3.0 schema object. Recent
 * versions accept `additionalProperties`, but it carries no meaning there and
 * older deployments reject it outright — so it is stripped rather than relied
 * on. Charlie does not depend on it for correctness on any provider: the
 * response is validated locally regardless.
 */
export function adaptSchema(schema: JsonSchema): JsonSchema {
  if (schema === null || typeof schema !== 'object') return schema

  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties') continue
    if (key === 'properties' && value && typeof value === 'object') {
      const properties: Record<string, unknown> = {}
      for (const [name, sub] of Object.entries(value as Record<string, JsonSchema>)) {
        properties[name] = adaptSchema(sub)
      }
      out[key] = properties
    } else if (key === 'items' && value && typeof value === 'object') {
      out[key] = adaptSchema(value as JsonSchema)
    } else {
      out[key] = value
    }
  }
  return out
}

function statusOf(error: unknown): number | undefined {
  if (error === null || typeof error !== 'object') return undefined
  const candidate = error as { status?: unknown; code?: unknown }
  if (typeof candidate.status === 'number') return candidate.status
  if (typeof candidate.code === 'number') return candidate.code
  return undefined
}

function isRetryable(error: unknown): boolean {
  if (error instanceof MissingApiKeyError) return false
  const status = statusOf(error)
  if (status === undefined) return true
  return status === 429 || status >= 500
}

/** Usage field names differ from the other two; read defensively. */
function usageOf(interaction: unknown): { prompt: number; completion: number } {
  const usage = (interaction as { usage?: Record<string, unknown> } | null)?.usage
  if (!usage) return { prompt: 0, completion: 0 }

  const num = (key: string): number => (typeof usage[key] === 'number' ? (usage[key] as number) : 0)

  return {
    prompt: num('total_input_tokens'),
    // Thinking tokens bill as output — folding them in keeps the cost tracker
    // honest on models that reason before answering.
    completion: num('total_output_tokens') + num('total_thought_tokens')
  }
}

export const googleProvider: LLMProvider = {
  id: 'google' as ProviderId,

  describeError(error: unknown): string {
    if (error instanceof MissingApiKeyError) return error.message
    if (error instanceof MalformedResponseError) return error.message

    const status = statusOf(error)
    if (status === 400) return 'Google rejected the request. The selected model may not support JSON output.'
    if (status === 401 || status === 403) {
      return 'That Google API key was rejected, or it is not allowed to use the selected model.'
    }
    if (status === 404) {
      return 'That model is not available on your Google account. Pick another in Settings.'
    }
    if (status === 429) {
      return 'Google rate-limited the request, or the project is out of quota. Wait a moment and retry.'
    }
    if (status !== undefined && status >= 500) return 'Google had a server error. Try again shortly.'

    if (error instanceof Error) {
      if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed/i.test(error.message)) {
        return 'Could not reach Google. Check the internet connection.'
      }
      return error.message
    }
    return 'Unknown error talking to Google.'
  },

  async testApiKey(model: string) {
    try {
      await client().interactions.create({
        model,
        input: 'ping',
        generation_config: { max_output_tokens: 16, thinking_level: 'minimal' }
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
        const interaction = await api.interactions.create({
          model: request.model,
          system_instruction: request.system,
          input: request.user,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: adaptSchema(request.schema)
          },
          generation_config: {
            max_output_tokens: request.maxOutputTokens,
            thinking_level: THINKING[request.determinism]
          }
        })

        const content = interaction.output_text
        if (!content) throw new MalformedResponseError('the response contained no text')

        let json: unknown
        try {
          json = parseJsonLoose(content)
        } catch {
          throw new MalformedResponseError('it was not valid JSON')
        }

        const problem = validateAgainstSchema(json, request.schema)
        if (problem) throw new MalformedResponseError(problem)

        const usage = usageOf(interaction)
        return {
          json,
          promptTokens: usage.prompt,
          completionTokens: usage.completion,
          model: interaction.model || request.model
        }
      },
      { isRetryable, signal: request.signal }
    )

    return { ...outcome.value, provider: 'google', attempts: outcome.attempts }
  }
}
