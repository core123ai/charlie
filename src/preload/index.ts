import { contextBridge, ipcRenderer } from 'electron'
import {
  EVENT_DATA_CHANGED,
  EVENT_PROGRESS,
  IPC_CHANNELS,
  type CharlieApi,
  type DataTopic,
  type ProgressEvent
} from '../shared/ipc'

/**
 * Builds `window.charlie` by walking IPC_CHANNELS and nesting each
 * `namespace:method` name into an object. Because main registers handlers from
 * the same list, neither side can grow a method the other doesn't know about.
 */
function buildApi(): CharlieApi {
  const api: Record<string, Record<string, unknown>> = {}

  for (const channel of IPC_CHANNELS) {
    const [namespace, method] = channel.split(':')
    api[namespace] ??= {}
    api[namespace][method] = (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
  }

  api.onProgress = ((handler: (event: ProgressEvent) => void) => {
    const listener = (_e: unknown, payload: ProgressEvent): void => handler(payload)
    ipcRenderer.on(EVENT_PROGRESS, listener)
    return () => ipcRenderer.removeListener(EVENT_PROGRESS, listener)
  }) as never

  api.onDataChanged = ((handler: (topic: DataTopic) => void) => {
    const listener = (_e: unknown, topic: DataTopic): void => handler(topic)
    ipcRenderer.on(EVENT_DATA_CHANGED, listener)
    return () => ipcRenderer.removeListener(EVENT_DATA_CHANGED, listener)
  }) as never

  return api as unknown as CharlieApi
}

contextBridge.exposeInMainWorld('charlie', buildApi())
