/**
 * Provider conformance test.
 *
 * Drives the REAL provider implementations — services/llm/{openai,anthropic,
 * google,mock}.ts — with each vendor SDK replaced by a fake at the network
 * boundary. Everything on Charlie's side runs unmodified: schema adaptation,
 * request construction, response parsing, local validation, retry, error
 * mapping.
 *
 * What this proves, per provider:
 *   1. The request carries the parameters that provider accepts, and none it
 *      rejects (the failure mode that would 400 in production).
 *   2. The same portable schema round-trips through its structured-output mode.
 *   3. Its own response shape parses into Charlie's internal shape.
 *   4. Transient failures retry; permanent ones don't.
 *   5. Errors come back as something a teacher can act on.
 */
import { complete, describeError, buildGradingSchema, normalizeGradeJson } from '../src/main/services/llm'
import { setApiKey } from '../src/main/services/llm/keys'
import { validateAgainstSchema } from '../src/main/services/llm/schema'
import type { LLMRequest } from '../src/main/services/llm/types'
import type { ProviderId } from '../src/shared/llm'
import { PROVIDERS, computeCost } from '../src/shared/llm'

// The fakes publish here; imported through the alias so the bundle shares state.
import { wireLog, resetWire, scriptOutcomes } from './wire-bridge'

const results: { area: string; check: string; ok: boolean; note: string }[] = []
let area = ''
const section = (name: string): void => {
  area = name
  console.log(`\n=== ${name} ===`)
}
const check = (name: string, ok: boolean, note = ''): boolean => {
  results.push({ area, check: name, ok, note })
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + note : ''}`)
  return ok
}

const CRITERIA = ['c-thesis', 'c-evidence', 'c-counter', 'c-writing']

const ESSAY = `Jordan Rivera

Does federalism still protect liberty in practice?

The framers split authority between the states and the national government
because they distrusted concentrated power. That split still does real work.
When one level of government overreaches, the other retains standing to resist
it, and an ordinary citizen gains a second forum in which to be heard.

Critics answer that federalism mostly manufactures confusion. In an emergency,
fifty conflicting rules can cost lives. That objection has real force.`

function gradingRequest(model: string): LLMRequest {
  const rubric = CRITERIA.map(
    (id, i) =>
      `  CRITERION id="${id}" name="Criterion ${i + 1}"\n    Max score: 4   Weight: 1\n    Score levels:\n    - 4 (Exemplary): Fully meets the standard.`
  ).join('\n\n')

  return {
    model,
    system: 'You are an experienced high school teacher grading a student essay against a rubric.',
    user: `ASSIGNMENT: Essay 2\n\nRUBRIC:\n${rubric}\n\nSTUDENT ESSAY:\n"""\n${ESSAY}\n"""\n`,
    schema: buildGradingSchema(CRITERIA),
    schemaName: 'essay_grade',
    determinism: 'balanced',
    maxOutputTokens: 8000
  }
}

function lastRequest(provider: ProviderId): Record<string, unknown> {
  const entries = wireLog().filter((e) => e.provider === provider)
  return (entries[entries.length - 1]?.params ?? {}) as Record<string, unknown>
}

function keysOf(obj: unknown): string[] {
  return obj && typeof obj === 'object' ? Object.keys(obj as object) : []
}

async function main(): Promise<void> {
  // Every provider needs a key present before it will build a client.
  for (const provider of PROVIDERS) setApiKey(provider.id, `test-key-${provider.id}`)

  // -----------------------------------------------------------------------
  section('Portable schema')
  const schema = buildGradingSchema(CRITERIA)
  const json = JSON.stringify(schema)
  check('no nullable unions anywhere', !json.includes('"null"'), 'all three accept the result')
  check('every object forbids extra keys', (json.match(/"additionalProperties":false/g) ?? []).length === 3)
  check('annotation criterion carries the empty-string sentinel', json.includes('""'))
  check('no unsupported numeric/string constraints', !/minimum|maxLength|minLength/.test(json))

  // -----------------------------------------------------------------------
  for (const providerId of ['openai', 'anthropic', 'google', 'mock'] as ProviderId[]) {
    const info = PROVIDERS.find((p) => p.id === providerId)!
    const model = info.defaultModel

    section(`${info.label} — happy path (${model})`)
    resetWire()

    const response = await complete(providerId, gradingRequest(model))

    check('returned parsed JSON', response.json !== null && typeof response.json === 'object')
    const problem = validateAgainstSchema(response.json, schema)
    check('response matches the requested schema', problem === null, problem ?? 'valid')

    const normalized = normalizeGradeJson(response.json) as {
      criterionScores: { criterionId: string }[]
      annotations: { criterionId: string | null }[]
    }
    check(
      'one score per criterion',
      normalized.criterionScores.length === CRITERIA.length,
      `${normalized.criterionScores.length}/${CRITERIA.length}`
    )
    check(
      'sentinel normalized back to null',
      normalized.annotations.some((a) => a.criterionId === null),
      'internal Grade model unchanged'
    )
    check('token usage reported', response.promptTokens > 0 && response.completionTokens > 0,
      `${response.promptTokens} in / ${response.completionTokens} out`)
    check('cost priced from the catalogue', response.costUsd > 0, `$${response.costUsd.toFixed(5)}`)
    check(
      'cost matches an independent computation',
      Math.abs(
        response.costUsd - computeCost(providerId, response.model, response.promptTokens, response.completionTokens)
      ) < 1e-12
    )
    check('single attempt when nothing fails', response.attempts === 1)
  }

  // -----------------------------------------------------------------------
  section('OpenAI — request shape')
  {
    resetWire()
    await complete('openai', gradingRequest('gpt-5.6-terra'))
    const params = lastRequest('openai')
    const sent = keysOf(params)
    check('sent to the requested model', params.model === 'gpt-5.6-terra', String(params.model))
    check('no `temperature` on a GPT-5 model', !sent.includes('temperature'))
    check('no `max_tokens` on a GPT-5 model', !sent.includes('max_tokens'))
    check('uses `max_completion_tokens`', sent.includes('max_completion_tokens'))
    check('uses `reasoning_effort`', params.reasoning_effort === 'medium', String(params.reasoning_effort))
    const rf = params.response_format as { type?: string; json_schema?: { strict?: boolean } }
    check('structured output requested', rf?.type === 'json_schema')
    check('strict mode on', rf?.json_schema?.strict === true)

    // The legacy branch is the mirror image and must still work.
    resetWire()
    await complete('openai', gradingRequest('gpt-4o'))
    const legacy = keysOf(lastRequest('openai'))
    check('legacy model gets `temperature`', legacy.includes('temperature'))
    check('legacy model gets `max_tokens`', legacy.includes('max_tokens'))
    check('legacy model gets no `reasoning_effort`', !legacy.includes('reasoning_effort'))
  }

  section('Anthropic — request shape')
  {
    resetWire()
    await complete('anthropic', gradingRequest('claude-sonnet-5'))
    const params = lastRequest('anthropic')
    const sent = keysOf(params)
    check('no `temperature` (removed on current Claude)', !sent.includes('temperature'))
    check('no `top_p` / `top_k`', !sent.includes('top_p') && !sent.includes('top_k'))
    check('`max_tokens` present and generous', (params.max_tokens as number) >= 4000, String(params.max_tokens))
    check('no `thinking` sent (not portable across model generations)', !sent.includes('thinking'))
    check('system prompt is its own field, not a message', typeof params.system === 'string')
    const oc = params.output_config as { effort?: string; format?: { type?: string } }
    check('effort and format share output_config', oc?.effort === 'medium' && oc?.format?.type === 'json_schema')
  }

  section('Google — request shape')
  {
    resetWire()
    await complete('google', gradingRequest('gemini-3.6-flash'))
    const params = lastRequest('google')
    const sent = keysOf(params)
    check('no `temperature` (absent from the Interactions API)', !sent.includes('temperature'))
    check('system prompt uses `system_instruction`', typeof params.system_instruction === 'string')
    check('user turn is a plain `input` string', typeof params.input === 'string')
    const rf = params.response_format as { type?: string; mime_type?: string; schema?: unknown }
    check('response_format is Gemini-shaped', rf?.type === 'text' && rf?.mime_type === 'application/json')
    check(
      'additionalProperties stripped for the OpenAPI subset',
      !JSON.stringify(rf?.schema).includes('additionalProperties')
    )
    const gc = params.generation_config as { thinking_level?: string; max_output_tokens?: number }
    check('uses `thinking_level`', gc?.thinking_level === 'medium', String(gc?.thinking_level))
    check('max_output_tokens passed through', (gc?.max_output_tokens ?? 0) > 0)
  }

  // -----------------------------------------------------------------------
  section('Retry and error handling')
  {
    // Transient failure then success — must recover, not abandon the essay.
    for (const providerId of ['openai', 'anthropic', 'google'] as ProviderId[]) {
      resetWire()
      scriptOutcomes(providerId, ['transient', 'ok'])
      const info = PROVIDERS.find((p) => p.id === providerId)!
      const r = await complete(providerId, gradingRequest(info.defaultModel))
      check(`${info.label}: recovers from a transient failure`, r.attempts === 2, `${r.attempts} attempts`)
    }

    // Permanent failure — must NOT burn retries.
    for (const providerId of ['openai', 'anthropic', 'google'] as ProviderId[]) {
      resetWire()
      scriptOutcomes(providerId, ['auth', 'auth', 'auth'])
      const info = PROVIDERS.find((p) => p.id === providerId)!
      let message = ''
      try {
        await complete(providerId, gradingRequest(info.defaultModel))
      } catch (error) {
        message = describeError(providerId, error)
      }
      const calls = wireLog().filter((e) => e.provider === providerId).length
      check(`${info.label}: a rejected key is not retried`, calls === 1, `${calls} call(s)`)
      check(`${info.label}: rejected key gives a teacher-readable message`,
        /key|allowed/i.test(message), message.slice(0, 70))
    }

    // Malformed body — retried, because abandoning one essay in a batch is worse.
    resetWire()
    scriptOutcomes('openai', ['badjson', 'ok'])
    const recovered = await complete('openai', gradingRequest('gpt-5.6-terra'))
    check('malformed JSON is retried, not abandoned', recovered.attempts === 2, `${recovered.attempts} attempts`)

    // Gemini's markdown fence — tolerated without a retry.
    resetWire()
    scriptOutcomes('google', ['fenced'])
    const fenced = await complete('google', gradingRequest('gemini-3.6-flash'))
    check('a fenced JSON body is tolerated', fenced.attempts === 1)

    // Anthropic refusal — a 200 that must not be read as content.
    resetWire()
    scriptOutcomes('anthropic', ['refusal'])
    let refusalMessage = ''
    try {
      await complete('anthropic', gradingRequest('claude-sonnet-5'))
    } catch (error) {
      refusalMessage = describeError('anthropic', error)
    }
    check('a refusal (HTTP 200, empty content) is caught, not crashed on',
      /declined/i.test(refusalMessage), refusalMessage.slice(0, 78))

    // Anthropic truncation — max_tokens mid-JSON is malformed, so retried.
    resetWire()
    scriptOutcomes('anthropic', ['truncated', 'ok'])
    const untruncated = await complete('anthropic', gradingRequest('claude-sonnet-5'))
    check('a truncated response retries', untruncated.attempts === 2, `${untruncated.attempts} attempts`)

    // Mock's own fault injection drives the same path with no SDK at all.
    resetWire()
    const flaky = await complete('mock', gradingRequest('mock-flaky'))
    check('mock-flaky still returns a valid grade', validateAgainstSchema(flaky.json, schema) === null,
      `${flaky.attempts} attempt(s)`)
  }

  // -----------------------------------------------------------------------
  section('Google usage folding')
  {
    resetWire()
    const r = await complete('google', gradingRequest('gemini-3.6-flash'))
    check('thinking tokens folded into output (they bill as output)',
      r.completionTokens === 380 + 120, `${r.completionTokens} = 380 + 120 thought`)
  }

  const failed = results.filter((r) => !r.ok)
  console.log('\n' + '='.repeat(66))
  console.log(`${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length) {
    console.log('\nFAILURES:')
    for (const f of failed) console.log(`  [${f.area}] ${f.check}${f.note ? '  — ' + f.note : ''}`)
  }
  console.log('='.repeat(66))
  process.exit(failed.length ? 1 : 0)
}

void main().catch((error) => {
  console.error('\nHARNESS CRASHED:', error)
  process.exit(2)
})
