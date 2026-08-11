/**
 * Automatic updates.
 *
 * An installed Charlie asks GitHub Releases whether a newer version exists,
 * downloads it quietly in the background, and then waits — it never installs
 * behind the teacher's back. When an update is ready the UI offers a Restart
 * button, and only that button (or `updates:install`) triggers the install.
 *
 * Design constraints worth keeping:
 *
 * - **Silence on failure.** A teacher opening Charlie to grade at 7am should
 *   never meet an error dialog because a release server was unreachable. Every
 *   failure path here ends in a status the UI can ignore, never a thrown error
 *   or a modal.
 * - **Nothing happens in development.** Without a packaged `app-update.yml`
 *   electron-updater throws on the first call, so dev builds report
 *   `unsupported` and stop there.
 * - **No install on quit.** `autoInstallOnAppQuit` is off on purpose: closing
 *   the app is not consent to replace it. The explicit Restart button is the
 *   only path, which is what "ask before installing" has to mean if it means
 *   anything.
 */

import { app } from 'electron'
import type { BrowserWindow } from 'electron'
import electronUpdater from 'electron-updater'
import type { UpdateStatus } from '@shared/ipc'

// electron-updater is CommonJS; destructuring the default export is the
// documented way to reach it from an ESM main process.
const { autoUpdater } = electronUpdater

type Notify = () => void

let status: UpdateStatus = {
  state: 'idle',
  currentVersion: '0.0.0',
  availableVersion: null,
  downloadPercent: null,
  message: null
}

let notify: Notify = () => {}
let wired = false

/** How long after launch to look. Late enough not to compete with startup. */
const FIRST_CHECK_DELAY_MS = 8_000
/** Charlie is a long-running window; check again for teachers who never quit. */
const RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

export function getUpdateStatus(): UpdateStatus {
  return { ...status, currentVersion: app.getVersion() }
}

function setStatus(next: Partial<UpdateStatus>): void {
  status = { ...status, ...next }
  notify()
}

function wireEvents(): void {
  if (wired) return
  wired = true

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = false
  // electron-updater logs to console by default; keep release builds quiet.
  autoUpdater.logger = null

  autoUpdater.on('checking-for-update', () => setStatus({ state: 'checking', message: null }))

  autoUpdater.on('update-not-available', () => {
    setStatus({ state: 'idle', availableVersion: null, downloadPercent: null, message: null })
  })

  autoUpdater.on('update-available', (info) => {
    setStatus({
      state: 'downloading',
      availableVersion: info.version,
      downloadPercent: 0,
      message: null
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    setStatus({ state: 'downloading', downloadPercent: Math.round(progress.percent) })
  })

  autoUpdater.on('update-downloaded', (info) => {
    setStatus({
      state: 'ready',
      availableVersion: info.version,
      downloadPercent: 100,
      message: null
    })
  })

  autoUpdater.on('error', (error) => {
    // Offline, rate-limited, no release published yet, or no network at all.
    // None of these are the teacher's problem, so they stay out of her way.
    setStatus({
      state: 'idle',
      downloadPercent: null,
      message: error instanceof Error ? error.message : String(error)
    })
  })
}

/**
 * Runs a check. Never throws: an unreachable feed, a missing release, or a
 * development build all resolve to a status rather than an error.
 */
export async function checkForUpdates(): Promise<UpdateStatus> {
  // Already downloaded — checking again would only undo the ready state.
  if (status.state === 'ready') return getUpdateStatus()

  if (!app.isPackaged) {
    setStatus({ state: 'unsupported', message: 'Updates only run in an installed build.' })
    return getUpdateStatus()
  }

  try {
    wireEvents()
    await autoUpdater.checkForUpdates()
  } catch (error) {
    setStatus({
      state: 'idle',
      message: error instanceof Error ? error.message : String(error)
    })
  }
  return getUpdateStatus()
}

/**
 * Quits and installs the downloaded update. Returns false when nothing is
 * ready, so the caller can say so rather than appearing to do nothing.
 */
export function installUpdate(): boolean {
  if (status.state !== 'ready') return false
  // isSilent: false shows the installer's own progress, which is the only
  // feedback during the seconds the app is gone. isForceRunAfter: true brings
  // Charlie back up so a restart really is just a restart.
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
  return true
}

/**
 * Starts the background schedule. Called once at startup; safe to call when
 * the app is unpackaged, where it does nothing.
 */
export function initUpdater(getWindow: () => BrowserWindow | null, onChange: Notify): void {
  notify = () => {
    const win = getWindow()
    if (win && !win.isDestroyed()) onChange()
  }
  status = { ...status, currentVersion: app.getVersion() }

  if (!app.isPackaged) {
    status = { ...status, state: 'unsupported' }
    return
  }

  setTimeout(() => void checkForUpdates(), FIRST_CHECK_DELAY_MS).unref()
  setInterval(() => void checkForUpdates(), RECHECK_INTERVAL_MS).unref()
}
