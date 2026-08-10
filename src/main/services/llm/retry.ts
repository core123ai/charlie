/**
 * The retry loop every provider shares.
 *
 * Two things get retried, and the second is the reason this isn't just a
 * `withRetry` around the network call:
 *
 * 1. **Transient API failures** — rate limits, 5xx, network blips. Each
 *    provider decides what counts, since only it can read its own SDK's error
 *    type.
 * 2. **Malformed responses** — valid HTTP, but the body isn't the JSON
 *    Charlie asked for. Structured output modes make this rare, not
 *    impossible, and abandoning one essay out of a thirty-essay batch over a
 *    single bad parse is the wrong behavior. Parsing therefore happens
 *    *inside* the retry, not after it.
 *
 * Permanent failures (bad key, unknown model, no permission) rethrow on the
 * first attempt — retrying those just makes the teacher wait longer for the
 * same error.
 */

import { MalformedResponseError, PermanentProviderError } from './types'

export interface RetryOptions {
  attempts?: number
  /** Provider-specific: is this SDK error worth trying again? */
  isRetryable: (error: unknown) => boolean
  signal?: AbortSignal
}

export interface RetryOutcome<T> {
  value: T
  attempts: number
}

/** 1s, 3s, 9s — long enough for a per-minute rate-limit window to roll. */
function backoffMs(attempt: number): number {
  return 1000 * 3 ** attempt
}

export async function runWithRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions
): Promise<RetryOutcome<T>> {
  const attempts = options.attempts ?? 3
  let lastError: unknown

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (options.signal?.aborted) throw new Error('Cancelled.')

    try {
      return { value: await operation(), attempts: attempt + 1 }
    } catch (error) {
      lastError = error

      // A malformed response is always worth one more try — the same prompt
      // usually produces a well-formed answer on the next pass. A permanent
      // failure never is, whatever the provider's own predicate says.
      const retryable =
        !(error instanceof PermanentProviderError) &&
        (error instanceof MalformedResponseError || options.isRetryable(error))
      if (!retryable || attempt === attempts - 1) throw error

      await sleep(backoffMs(attempt), options.signal)
    }
  }

  throw lastError
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('Cancelled.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
