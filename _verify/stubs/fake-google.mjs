/**
 * Stands in for `@google/genai`. Returns the Interactions API's own shape —
 * `output_text` plus `usage.total_input_tokens` / `total_output_tokens` /
 * `total_thought_tokens` — so the provider's defensive usage reading and
 * thinking-token folding are exercised for real.
 */
import { recordWire, nextOutcome, buildGradingBody } from './wire.mjs'

class GoogleError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
    this.name = 'GoogleError'
  }
}

class Interactions {
  async create(params) {
    const outcome = nextOutcome('google')
    recordWire('google', { params })

    if (outcome === 'transient') throw new GoogleError(429, 'RESOURCE_EXHAUSTED')
    if (outcome === 'auth') throw new GoogleError(403, 'PERMISSION_DENIED')
    if (outcome === 'badjson') {
      return { id: 'int_fake', model: params.model, output_text: 'not json at all', usage: usage(params) }
    }
    if (outcome === 'fenced') {
      // Gemini sometimes wraps JSON in a markdown fence even in JSON mode.
      const body = buildGradingBody(params.response_format?.schema, params.input)
      return {
        id: 'int_fake',
        model: params.model,
        output_text: '```json\n' + body + '\n```',
        usage: usage(params)
      }
    }

    const body = buildGradingBody(params.response_format?.schema, params.input)
    return { id: 'int_fake', model: params.model, output_text: body, usage: usage(params) }
  }
}

function usage(params) {
  return {
    total_input_tokens: Math.ceil((String(params.input).length + String(params.system_instruction ?? '').length) / 4),
    total_output_tokens: 380,
    // Billed as output — the provider must fold these in or under-report cost.
    total_thought_tokens: 120,
    total_tokens: 900
  }
}

export class GoogleGenAI {
  constructor(options) {
    this.apiKey = options?.apiKey
    this.interactions = new Interactions()
  }
}

export default { GoogleGenAI }
