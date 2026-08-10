import { randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import { EVENT_DATA_CHANGED, EVENT_PROGRESS, type DataTopic, type ProgressEvent } from '@shared/ipc'

type WindowGetter = () => BrowserWindow | null

let getWindow: WindowGetter = () => null

export function setWindowGetter(getter: WindowGetter): void {
  getWindow = getter
}

function send(channel: string, payload: unknown): void {
  const win = getWindow()
  if (!win || win.isDestroyed()) return
  win.webContents.send(channel, payload)
}

export function emitProgress(event: ProgressEvent): void {
  send(EVENT_PROGRESS, event)
}

/** Tells the renderer a data family changed so open screens can refetch. */
export function emitDataChanged(...topics: DataTopic[]): void {
  for (const topic of topics) send(EVENT_DATA_CHANGED, topic)
}

// ---------------------------------------------------------------------------
// Cancellable background jobs
// ---------------------------------------------------------------------------

const controllers = new Map<string, AbortController>()

export interface Job {
  id: string
  signal: AbortSignal
}

export function startJob(): Job {
  const id = randomUUID()
  const controller = new AbortController()
  controllers.set(id, controller)
  return { id, signal: controller.signal }
}

export function cancelJob(jobId: string): void {
  controllers.get(jobId)?.abort()
  controllers.delete(jobId)
}

export function finishJob(jobId: string): void {
  controllers.delete(jobId)
}

/**
 * Wraps a long-running batch: emits a progress event per item, keeps going
 * when a single item fails, and always emits a terminal event so the UI can
 * never be left showing a spinner forever.
 */
export async function runBatch<T>(
  job: Job,
  kind: ProgressEvent['kind'],
  items: T[],
  label: (item: T, index: number) => string,
  handler: (item: T, index: number) => Promise<void>
): Promise<{ completed: number; failed: number; errors: string[] }> {
  const errors: string[] = []
  let completed = 0
  let failed = 0

  for (const [index, item] of items.entries()) {
    if (job.signal.aborted) break

    emitProgress({
      jobId: job.id,
      kind,
      current: index,
      total: items.length,
      label: label(item, index)
    })

    try {
      await handler(item, index)
      completed++
    } catch (error) {
      failed++
      errors.push(`${label(item, index)}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  emitProgress({
    jobId: job.id,
    kind,
    current: items.length,
    total: items.length,
    label: job.signal.aborted ? 'Cancelled' : 'Done',
    done: true,
    error: errors.length ? errors.join('\n') : undefined
  })

  finishJob(job.id)
  return { completed, failed, errors }
}
