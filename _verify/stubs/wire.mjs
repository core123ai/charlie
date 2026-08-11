/**
 * Shared state for the three fake SDKs: records what each provider actually
 * put on the wire, and lets a test script script per-call outcomes so the
 * retry and error-mapping paths can be driven deterministically.
 */

globalThis.__charlieWire ??= []
globalThis.__charlieOutcomes ??= {}

export function recordWire(provider, entry) {
  globalThis.__charlieWire.push({ provider, ...entry })
}

export function wireLog() {
  return globalThis.__charlieWire
}

export function resetWire() {
  globalThis.__charlieWire = []
  globalThis.__charlieOutcomes = {}
}

/** Queue outcomes for a provider: 'ok' | 'transient' | 'auth' | 'badjson' | 'refusal'. */
export function scriptOutcomes(provider, outcomes) {
  globalThis.__charlieOutcomes[provider] = [...outcomes]
}

export function nextOutcome(provider) {
  const queue = globalThis.__charlieOutcomes[provider]
  if (!queue || queue.length === 0) return 'ok'
  return queue.shift()
}

/**
 * Builds a schema-valid grading body from whatever schema the provider sent,
 * pulling verbatim quotes out of the essay so anchoring is genuinely exercised.
 */
export function buildGradingBody(schema, userPrompt) {
  const props = schema?.properties ?? {}
  const criterionIds = props.criterionScores?.items?.properties?.criterionId?.enum ?? []
  const annotationIds = props.annotations?.items?.properties?.criterionId?.enum ?? criterionIds

  const essay = (String(userPrompt).match(/"""\n([\s\S]*?)\n"""/) ?? [, ''])[1] ?? ''
  const maxima = [...String(userPrompt).matchAll(/Max score: (\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]))

  const sentences = essay
    .split(/(?<=[.?!])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 200)

  const criterionScores = criterionIds.map((id, i) => {
    const max = maxima[i] ?? 4
    const score = Math.max(1, Math.round(max * (i % 2 === 0 ? 1 : 0.75)))
    return {
      criterionId: id,
      score,
      citedLevelScore: score,
      rationale: `Matches the level-${score} descriptor.`,
      feedback: 'A concrete next step.'
    }
  })

  const kinds = ['praise', 'deduction', 'suggestion', 'praise']
  // The sentinel for "no criterion" is whatever the schema's enum carries
  // beyond the real ids — an empty string.
  const sentinel = annotationIds.find((id) => !criterionIds.includes(id)) ?? criterionIds[0] ?? ''

  const annotations = sentences.slice(0, 4).map((sentence, i) => ({
    quote: i % 2 === 0 ? sentence.replace(/\s+/g, ' ') : sentence,
    comment: `Comment ${i + 1}.`,
    kind: kinds[i % kinds.length],
    criterionId: i === 3 ? sentinel : (criterionIds[i % criterionIds.length] ?? sentinel)
  }))

  return JSON.stringify({
    criterionScores,
    annotations,
    overallFeedback: 'Overall: a clear argument that needs tighter evidence.'
  })
}
