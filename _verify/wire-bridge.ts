/** Typed view of the fakes' shared wire log (see scratchpad/wire.mjs). */
export interface WireEntry {
  provider: string
  params: unknown
  signalPassed?: boolean
}

interface WireGlobals {
  __charlieWire?: WireEntry[]
  __charlieOutcomes?: Record<string, string[]>
}

const g = globalThis as unknown as WireGlobals

export function wireLog(): WireEntry[] {
  return g.__charlieWire ?? []
}

export function resetWire(): void {
  g.__charlieWire = []
  g.__charlieOutcomes = {}
}

export function scriptOutcomes(provider: string, outcomes: string[]): void {
  g.__charlieOutcomes ??= {}
  g.__charlieOutcomes[provider] = [...outcomes]
}
