/**
 * Stands in for `@anthropic-ai/sdk`. Returns Anthropic's *own* response shape
 * — content blocks, `usage.input_tokens`, `stop_reason` — so the provider's
 * block-narrowing and refusal handling are genuinely exercised rather than
 * fed an OpenAI-shaped object.
 */
import { recordWire, nextOutcome, buildGradingBody } from './wire.mjs'

export class APIError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
    this.name = 'APIError'
  }
}

class Messages {
  async create(params, options) {
    const outcome = nextOutcome('anthropic')
    recordWire('anthropic', { params, signalPassed: options?.signal !== undefined })

    if (outcome === 'transient') throw new APIError(429, 'rate_limit_error')
    if (outcome === 'auth') throw new APIError(401, 'authentication_error')

    if (outcome === 'refusal') {
      return {
        id: 'msg_fake',
        model: params.model,
        // A refusal is an HTTP 200 with empty content — the case that breaks
        // code which reads content[0] without checking stop_reason first.
        content: [],
        stop_reason: 'refusal',
        stop_details: { type: 'refusal', category: 'cyber' },
        usage: { input_tokens: 100, output_tokens: 0 }
      }
    }

    if (outcome === 'truncated') {
      return {
        id: 'msg_fake',
        model: params.model,
        content: [{ type: 'text', text: '{"criterionScores": [' }],
        stop_reason: 'max_tokens',
        usage: { input_tokens: 100, output_tokens: params.max_tokens ?? 0 }
      }
    }

    const schema = params.output_config?.format?.schema
    const body = buildGradingBody(schema, params.messages?.[0]?.content ?? '')

    return {
      id: 'msg_fake',
      model: params.model,
      // Thinking blocks precede text on a reasoning model; including one
      // proves the provider filters to text blocks rather than taking [0].
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: body }
      ],
      stop_reason: 'end_turn',
      usage: {
        input_tokens: Math.ceil(JSON.stringify(params.messages).length / 4),
        output_tokens: 420
      }
    }
  }
}

export default class Anthropic {
  constructor(options) {
    this.apiKey = options?.apiKey
    this.messages = new Messages()
  }
}
Anthropic.APIError = APIError
