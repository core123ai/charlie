/**
 * Stands in for the `openai` package at the network boundary.
 * Charlie's own provider file (services/llm/openai.ts) runs unmodified against
 * it, so this tests the real param building and response parsing.
 */
import { recordWire, nextOutcome, buildGradingBody } from './wire.mjs'

export class APIError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
    this.name = 'APIError'
  }
}

class Completions {
  async create(params, options) {
    const outcome = nextOutcome('openai')
    recordWire('openai', { params, signalPassed: options?.signal !== undefined })

    if (outcome === 'transient') throw new APIError(429, 'Rate limit exceeded')
    if (outcome === 'auth') throw new APIError(401, 'Incorrect API key provided')
    if (outcome === 'badjson') {
      return { choices: [{ message: { content: '{"criterionScores": [' } }], usage: usage(params) }
    }

    const schema = params.response_format?.json_schema?.schema
    const body = buildGradingBody(schema, params.messages.find((m) => m.role === 'user')?.content ?? '')
    return {
      choices: [{ message: { content: body }, finish_reason: 'stop' }],
      usage: usage(params),
      model: params.model
    }
  }
}

function usage(params) {
  const chars = JSON.stringify(params.messages).length
  return { prompt_tokens: Math.ceil(chars / 4), completion_tokens: 400 }
}

export default class OpenAI {
  constructor(options) {
    this.apiKey = options?.apiKey
    this.chat = { completions: new Completions() }
  }
}
OpenAI.APIError = APIError
