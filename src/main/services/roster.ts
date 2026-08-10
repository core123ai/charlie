/**
 * Roster matching: figuring out which student an uploaded file belongs to.
 *
 * Two signals are available and neither is reliable alone — the filename
 * (often "Rivera_Sofia_essay2.pdf", sometimes "final draft (3).pdf") and the
 * first lines of the essay itself (a name in a heading block). We score both
 * against the roster and only auto-assign when one candidate clearly wins.
 */

export interface RosterEntry {
  id: number
  firstName: string
  lastName: string
  aliases: string[]
}

export interface MatchResult {
  studentId: number | null
  /** 0-1. Below AUTO_ASSIGN_THRESHOLD the essay is left for manual matching. */
  confidence: number
  /** The name Charlie believes it read, shown in the review UI. */
  detectedName: string | null
}

/** Below this we ask rather than guess; a mis-filed essay is worse than a prompt. */
export const AUTO_ASSIGN_THRESHOLD = 0.62

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Levenshtein distance, capped in practice by the short strings involved. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)

  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      )
    }
    previous = current
  }

  return previous[b.length]
}

/** 1 for identical, decaying with edit distance relative to length. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  const longest = Math.max(a.length, b.length)
  return 1 - editDistance(a, b) / longest
}

/**
 * Pulls candidate names out of the top of an essay. Teachers' heading blocks
 * put the name on one of the first few lines, usually alone or after a label.
 */
export function extractNameCandidates(text: string): string[] {
  const candidates: string[] = []
  const lines = text.split('\n').slice(0, 8)

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.length > 60) continue

    // "Name: Sofia Rivera" / "Student — Sofia Rivera"
    const labelled = line.match(/^(?:name|student|by)\s*[:\-–—]\s*(.+)$/i)
    if (labelled) {
      candidates.push(labelled[1].trim())
      continue
    }

    // A bare line of 2-4 capitalized words is very likely a name.
    const words = line.split(/\s+/)
    if (words.length >= 2 && words.length <= 4 && words.every((w) => /^[A-Z][a-zA-Z'’\-]*[.,]?$/.test(w))) {
      candidates.push(line.replace(/[.,]$/, ''))
    }
  }

  return candidates
}

/** Splits a filename into the word-ish tokens that might be a name. */
export function filenameTokens(filename: string): string {
  return normalize(
    filename
      .replace(/\.[a-z0-9]+$/i, '')
      // Strip the noise words that cluster around downloaded essays.
      .replace(/\b(final|draft|rough|copy|essay|paper|v\d+|\d{1,2}[-_.]\d{1,2}([-_.]\d{2,4})?)\b/gi, ' ')
      .replace(/[_\-.()[\]]+/g, ' ')
      .replace(/\d+/g, ' ')
  )
}

function scoreAgainstEntry(candidate: string, entry: RosterEntry): number {
  const normalizedCandidate = normalize(candidate)
  if (!normalizedCandidate) return 0

  const first = normalize(entry.firstName)
  const last = normalize(entry.lastName)
  const forms = [
    `${first} ${last}`,
    `${last} ${first}`,
    ...entry.aliases.map((a) => normalize(a)),
    ...entry.aliases.map((a) => `${normalize(a)} ${last}`)
  ].filter(Boolean)

  let best = 0
  for (const form of forms) best = Math.max(best, similarity(normalizedCandidate, form))

  // A candidate string that simply contains both names (e.g. a filename with
  // extra words) is a strong signal even though whole-string similarity is low.
  const words = new Set(normalizedCandidate.split(' '))
  if (first && last && words.has(first) && words.has(last)) best = Math.max(best, 0.94)
  // Surname alone is suggestive but not enough on its own.
  else if (last && words.has(last) && last.length >= 4) best = Math.max(best, 0.66)

  return best
}

/**
 * Picks the best student for an upload. The runner-up matters: two students
 * who both score well (the Martinez twins) means neither should be
 * auto-assigned, so we discount when the top two are close.
 */
export function matchStudent(
  roster: RosterEntry[],
  filename: string,
  essayText: string
): MatchResult {
  if (roster.length === 0) return { studentId: null, confidence: 0, detectedName: null }

  const fromFile = filenameTokens(filename)
  const fromText = extractNameCandidates(essayText)

  const scored = roster.map((entry) => {
    // The essay's own heading outranks the filename when both are present.
    const textScore = Math.max(0, ...fromText.map((c) => scoreAgainstEntry(c, entry)))
    const fileScore = scoreAgainstEntry(fromFile, entry)
    return {
      entry,
      score: Math.max(textScore * 1.0, fileScore * 0.92),
      detected: textScore >= fileScore ? (fromText[0] ?? null) : filename
    }
  })

  scored.sort((a, b) => b.score - a.score)
  const best = scored[0]
  const runnerUp = scored[1]

  if (!best || best.score < 0.5) {
    return { studentId: null, confidence: best?.score ?? 0, detectedName: fromText[0] ?? null }
  }

  let confidence = best.score
  if (runnerUp && best.score - runnerUp.score < 0.12) {
    // Ambiguous between two roster members — force a manual decision.
    confidence = Math.min(confidence, AUTO_ASSIGN_THRESHOLD - 0.02)
  }

  return {
    studentId: confidence >= AUTO_ASSIGN_THRESHOLD ? best.entry.id : null,
    confidence,
    detectedName: best.detected ?? fromText[0] ?? null
  }
}
