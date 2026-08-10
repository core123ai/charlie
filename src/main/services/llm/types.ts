/**
 * The provider-agnostic surface every LLM provider implements.
 *
 * The split is deliberate: Charlie owns the *prompt* and the *schema* (they
 * encode how this app grades, which must not vary by vendor), and a provider
 * owns the *wire format* — how those get expressed as request parameters, and
 * how a response gets turned back into JSON and a token count.
 *
 * That means no grading logic belongs in a provider file, and no vendor
 * parameter names belong outside one.
 */

import type { ProviderId } from '@shared/llm'

/** A JSON Schema object, portable across all three providers. See schema.ts. */
export type JsonSchema = Record<string, unknown>

/**
 * How tightly to pin the model down.
 *
 * Providers express this differently and some cannot express it at all —
 * legacy OpenAI models take a sampling temperature, the GPT-5 family takes
 * `reasoning_effort`, Claude takes `output_config.effort`, and Gemini's
 * Interactions API takes `thinking_level` and has no temperature at all. The
 * caller states intent; each provider maps it.
 */
export type Determinism = 'strict' | 'balanced' | 'thorough'

export interface LLMRequest {
  model: string
  system: string
  user: string
  /** Portable JSON Schema the response must match. */
  schema: JsonSchema
  /** Schema name, where the provider needs one (OpenAI does). */
  schemaName: string
  determinism: Determinism
  /**
   * Ceiling on generated tokens. Required by Anthropic, optional elsewhere.
   * Must leave headroom for reasoning: on several current models the cap
   * covers thinking *and* the answer, so a tight value truncates mid-response.
   */
  maxOutputTokens: number
  signal?: AbortSignal
}

export interface LLMResponse {
  /** Parsed and schema-shaped. Providers guarantee this is valid JSON. */
  json: unknown
  promptTokens: number
  completionTokens: number
  /** Echoed back — a provider may resolve an alias to a concrete model. */
  model: string
  provider: ProviderId
  /**
   * How many attempts the provider needed. >1 means a transient failure or a
   * malformed response was retried; surfaced so the smoke test can assert the
   * retry path actually ran.
   */
  attempts: number
}

export interface KeyTestResult {
  ok: boolean
  message: string
}

export interface LLMProvider {
  readonly id: ProviderId

  /**
   * Round-trips a minimal request to prove the stored key works against the
   * given model. Never throws — a failure is a message the teacher can act on.
   */
  testApiKey(model: string): Promise<KeyTestResult>

  /**
   * Sends a structured-output request and returns parsed JSON.
   *
   * Implementations must retry transient failures *and* malformed responses,
   * and must throw an already-humanized message (via `describeError`) on
   * permanent failure.
   */
  complete(request: LLMRequest): Promise<LLMResponse>

  /** Turns a vendor SDK error into something a teacher can act on. */
  describeError(error: unknown): string
}

/** Thrown when a provider is selected but no key has been saved for it. */
export class MissingApiKeyError extends Error {
  constructor(providerLabel: string) {
    super(`No ${providerLabel} API key is saved. Add one in Settings before grading.`)
    this.name = 'MissingApiKeyError'
  }
}

/**
 * A failure that will recur no matter how many times it is sent — a safety
 * refusal, a rejected key, an unknown model. Retrying one of these burns the
 * teacher's money to arrive at the same answer, so the retry loop stops on it
 * even though it is not an SDK error type the provider would recognize.
 */
export class PermanentProviderError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PermanentProviderError'
  }
}

/** Thrown when a response parses but does not match the requested schema. */
export class MalformedResponseError extends Error {
  constructor(detail: string) {
    super(`The model returned a response Charlie could not read: ${detail}`)
    this.name = 'MalformedResponseError'
  }
}
