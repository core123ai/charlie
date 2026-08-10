/**
 * The provider registry.
 *
 * Everything in `main/` that wants to talk to a model goes through here and
 * never imports a provider file directly — that is what keeps grading,
 * syllabus parsing and the key test from drifting apart when a vendor changes
 * its API.
 */

import { computeCost, providerInfo, type ProviderId } from '@shared/llm'
import { anthropicProvider } from './anthropic'
import { googleProvider } from './google'
import { mockProvider } from './mock'
import { openaiProvider } from './openai'
import type { LLMProvider, LLMRequest, LLMResponse } from './types'

const REGISTRY: Record<ProviderId, LLMProvider> = {
  openai: openaiProvider,
  anthropic: anthropicProvider,
  google: googleProvider,
  mock: mockProvider
}

export function getProvider(id: ProviderId): LLMProvider {
  const provider = REGISTRY[id]
  if (!provider) throw new Error(`No implementation registered for provider "${id}".`)
  return provider
}

/**
 * Sends a request and prices the result. The cost is computed here rather than
 * in each provider so a new provider cannot forget to do it, and so pricing
 * always comes from the one catalogue.
 */
export async function complete(
  provider: ProviderId,
  request: LLMRequest
): Promise<LLMResponse & { costUsd: number }> {
  const response = await getProvider(provider).complete(request)
  return {
    ...response,
    costUsd: computeCost(provider, response.model, response.promptTokens, response.completionTokens)
  }
}

/** Humanizes an error using the provider that raised it. */
export function describeError(provider: ProviderId, error: unknown): string {
  try {
    return getProvider(provider).describeError(error)
  } catch {
    return error instanceof Error ? error.message : String(error)
  }
}

export function testApiKey(
  provider: ProviderId,
  model: string
): Promise<{ ok: boolean; message: string }> {
  return getProvider(provider).testApiKey(model)
}

export function providerLabel(provider: ProviderId): string {
  return providerInfo(provider).label
}

export * from './types'
export { buildGradingSchema, normalizeGradeJson, NO_CRITERION } from './schema'
export { clearApiKey, getApiKey, hasApiKey, keyPresence, setApiKey } from './keys'
