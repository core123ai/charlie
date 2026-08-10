import { useCallback, useEffect, useRef, useState } from 'react'
import type { DataTopic, ProgressEvent } from '@shared/ipc'

/** The preload bridge. Every renderer call to main goes through here. */
export const api = window.charlie

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------

export interface QueryState<T> {
  data: T | undefined
  loading: boolean
  error: string | null
  refresh: () => void
}

/**
 * Fetch-on-mount with a manual refresh, plus automatic refetching when main
 * says a relevant data family changed. Charlie's screens are read-mostly views
 * over a local database, so this is all the caching layer the app needs.
 *
 * `deps` must be stable primitives — the fetcher is intentionally not a
 * dependency, since inline arrow functions would refetch on every render.
 */
export function useQuery<T>(
  fetcher: () => Promise<T>,
  deps: unknown[] = [],
  watch: DataTopic[] = []
): QueryState<T> {
  const [data, setData] = useState<T>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher

  const watchKey = watch.join(',')

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    fetcherRef
      .current()
      .then((result) => {
        if (cancelled) return
        setData(result)
        setError(null)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  const refresh = useCallback(() => setTick((t) => t + 1), [])

  useEffect(() => {
    if (!watchKey) return
    const topics = watchKey.split(',') as DataTopic[]
    return api.onDataChanged((topic) => {
      if (topics.includes(topic)) refresh()
    })
  }, [watchKey, refresh])

  return { data, loading, error, refresh }
}

/** Wraps a mutation with busy state and a normalized error message. */
export function useAction<Args extends unknown[], R>(
  action: (...args: Args) => Promise<R>
): {
  run: (...args: Args) => Promise<R | undefined>
  busy: boolean
  error: string | null
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const actionRef = useRef(action)
  actionRef.current = action

  const run = useCallback(async (...args: Args): Promise<R | undefined> => {
    setBusy(true)
    setError(null)
    try {
      return await actionRef.current(...args)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])

  return { run, busy, error }
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

export interface JobProgress {
  jobId: string
  kind: ProgressEvent['kind']
  current: number
  total: number
  label: string
  done: boolean
  error?: string
}

/**
 * Tracks one background job. Pass the jobId returned by an import/grading call;
 * the hook clears itself once the terminal event arrives.
 */
export function useJobProgress(jobId: string | null): JobProgress | null {
  const [progress, setProgress] = useState<JobProgress | null>(null)

  useEffect(() => {
    if (!jobId) {
      setProgress(null)
      return
    }
    return api.onProgress((event) => {
      if (event.jobId !== jobId) return
      setProgress({
        jobId: event.jobId,
        kind: event.kind,
        current: event.current,
        total: event.total,
        label: event.label,
        done: Boolean(event.done),
        error: event.error
      })
    })
  }, [jobId])

  return progress
}

// ---------------------------------------------------------------------------
// Formatting helpers shared across screens
// ---------------------------------------------------------------------------

export function formatPercent(value: number | null | undefined, digits = 1): string {
  return value == null ? '—' : `${value.toFixed(digits)}%`
}

export function formatUsd(value: number): string {
  if (value === 0) return '$0.00'
  if (value < 0.01) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}

export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

export function letterGrade(percent: number): string {
  if (percent >= 97) return 'A+'
  if (percent >= 93) return 'A'
  if (percent >= 90) return 'A-'
  if (percent >= 87) return 'B+'
  if (percent >= 83) return 'B'
  if (percent >= 80) return 'B-'
  if (percent >= 77) return 'C+'
  if (percent >= 73) return 'C'
  if (percent >= 70) return 'C-'
  if (percent >= 67) return 'D+'
  if (percent >= 63) return 'D'
  if (percent >= 60) return 'D-'
  return 'F'
}

/** "Sep 14, 2026" from an ISO date, without a timezone shifting the day. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(`${iso.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

export function relativeDays(iso: string | null | undefined): string {
  if (!iso) return ''
  const target = new Date(`${iso.slice(0, 10)}T00:00:00`).getTime()
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00').getTime()
  const days = Math.round((target - today) / 86_400_000)

  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  if (days > 0) return `in ${days} days`
  return `${Math.abs(days)} days ago`
}

/** YYYY-MM-DD in local time — the format every date column uses. */
export function toIsoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function todayIso(): string {
  return toIsoDate(new Date())
}
