/**
 * The provider and model catalogue.
 *
 * Lives in `shared/` because both sides need it: the main process prices
 * grades and builds requests, the Settings screen renders the dropdowns.
 * Nothing here may import from `main/` or `renderer/` — it is bundled into
 * both, and it must stay free of any provider SDK so the renderer doesn't
 * pull one in.
 *
 * Adding a provider is three edits: a `ProviderId`, a `PROVIDERS` entry, and
 * an implementation of `LLMProvider` in `main/services/llm/`.
 */

export type ProviderId = 'openai' | 'anthropic' | 'google' | 'mock'

export interface ModelPrice {
  /** USD per 1M input tokens. */
  input: number
  /** USD per 1M output tokens. */
  output: number
}

export interface ModelInfo extends ModelPrice {
  id: string
  label: string
  /** Hidden from the Settings dropdown; still priced for historical grades. */
  legacy?: boolean
}

export interface ProviderInfo {
  id: ProviderId
  label: string
  /** Where the teacher gets a key. Shown under the key field. */
  keyUrl: string
  /** Shape hint so an obviously-wrong paste can be caught before a round trip. */
  keyPrefix: string | null
  defaultModel: string
  models: ModelInfo[]
  /** Kept out of Settings; selectable only by the test harness. */
  hidden?: boolean
}

// ---------------------------------------------------------------------------
// The catalogue
// ---------------------------------------------------------------------------

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPrefix: 'sk-',
    defaultModel: 'gpt-5.6-terra',
    models: [
      { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra — best value for grading', input: 2, output: 12 },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol — most careful reader', input: 5, output: 30 },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna — fastest and cheapest', input: 0.2, output: 1.2 },

      // Priced but not offered: `cost_entries` records the model used at the
      // time, so historical grades must keep costing what they cost.
      { id: 'gpt-5.6', label: 'GPT-5.6 (alias → Sol)', input: 5, output: 30, legacy: true },
      { id: 'gpt-5.5', label: 'GPT-5.5', input: 5, output: 30, legacy: true },
      { id: 'gpt-5.4', label: 'GPT-5.4', input: 2.5, output: 15, legacy: true },
      { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', input: 0.75, output: 4.5, legacy: true },
      { id: 'gpt-5.4-nano', label: 'GPT-5.4 nano', input: 0.2, output: 1.25, legacy: true },
      { id: 'gpt-4o', label: 'GPT-4o', input: 2.5, output: 10, legacy: true },
      { id: 'gpt-4o-mini', label: 'GPT-4o mini', input: 0.15, output: 0.6, legacy: true },
      { id: 'gpt-4.1', label: 'GPT-4.1', input: 2, output: 8, legacy: true },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini', input: 0.4, output: 1.6, legacy: true },
      { id: 'gpt-4.1-nano', label: 'GPT-4.1 nano', input: 0.1, output: 0.4, legacy: true },
      { id: 'o4-mini', label: 'o4-mini', input: 1.1, output: 4.4, legacy: true }
    ]
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keyPrefix: 'sk-ant-',
    defaultModel: 'claude-sonnet-5',
    models: [
      { id: 'claude-sonnet-5', label: 'Claude Sonnet 5 — best value for grading', input: 3, output: 15 },
      { id: 'claude-opus-5', label: 'Claude Opus 5 — most careful reader', input: 5, output: 25 },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 — fastest and cheapest', input: 1, output: 5 },

      { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', input: 5, output: 25, legacy: true },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', input: 3, output: 15, legacy: true },
      { id: 'claude-fable-5', label: 'Claude Fable 5', input: 10, output: 50, legacy: true }
    ]
  },
  {
    id: 'google',
    label: 'Google (Gemini)',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPrefix: null,
    defaultModel: 'gemini-3.6-flash',
    models: [
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash — best value for grading', input: 1.5, output: 7.5 },
      { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro — most careful reader', input: 2, output: 12 },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite — fastest and cheapest', input: 0.3, output: 2.5 },

      { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', input: 1.5, output: 9, legacy: true },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', input: 1.25, output: 10, legacy: true },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', input: 0.3, output: 2.5, legacy: true }
    ]
  },
  {
    id: 'mock',
    label: 'Mock (testing only)',
    keyUrl: '',
    keyPrefix: null,
    defaultModel: 'mock-standard',
    hidden: true,
    models: [
      { id: 'mock-standard', label: 'Mock — well-formed responses', input: 1, output: 5 },
      { id: 'mock-flaky', label: 'Mock — injects malformed responses', input: 1, output: 5 }
    ]
  }
]

export const DEFAULT_PROVIDER: ProviderId = 'openai'

/**
 * Sonnet 5 carries an introductory rate ($2/$10) through 2026-08-31; it is
 * priced here at the standard $3/$15. Estimates therefore read slightly high
 * until then, which is the direction this app has always erred in — a teacher
 * should never be surprised by a bill.
 */
export function providerInfo(provider: ProviderId): ProviderInfo {
  return PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0]
}

/** Providers offered in Settings. */
export function visibleProviders(): ProviderInfo[] {
  return PROVIDERS.filter((p) => !p.hidden)
}

/** Models offered in Settings for a provider. */
export function modelsFor(provider: ProviderId): ModelInfo[] {
  return providerInfo(provider).models.filter((m) => !m.legacy)
}

export function defaultModelFor(provider: ProviderId): string {
  return providerInfo(provider).defaultModel
}

/**
 * Price lookup. An unknown model falls back to the provider's default model's
 * rate so an estimate is never silently zero.
 */
export function priceFor(provider: ProviderId, model: string): ModelPrice {
  const info = providerInfo(provider)
  const found = info.models.find((m) => m.id === model)
  if (found) return { input: found.input, output: found.output }
  const fallback = info.models.find((m) => m.id === info.defaultModel)
  return fallback ? { input: fallback.input, output: fallback.output } : { input: 0, output: 0 }
}

export function computeCost(
  provider: ProviderId,
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const price = priceFor(provider, model)
  return (promptTokens / 1_000_000) * price.input + (completionTokens / 1_000_000) * price.output
}

/**
 * Rough token estimate for pre-flight cost warnings. English prose runs about
 * four characters per token; this deliberately errs high. Close enough across
 * all three providers — their tokenizers differ, but not enough to change what
 * a teacher decides.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6)
}

/** A model string that no longer belongs to its provider shouldn't blank the dropdown. */
export function isSelectableModel(provider: ProviderId, model: string): boolean {
  return modelsFor(provider).some((m) => m.id === model)
}
