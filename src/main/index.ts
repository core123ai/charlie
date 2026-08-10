import { app, BrowserWindow, dialog, shell } from 'electron'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

let mainWindow: BrowserWindow | null = null

/**
 * Startup failures (a corrupt database, a missing native module) would
 * otherwise close the window instantly with nothing on screen. Log them and
 * say so, rather than vanishing.
 */
function logFatal(context: string, error: unknown): string {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
  const line = `[${new Date().toISOString()}] ${context}\n${message}\n\n`
  try {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'charlie-error.log'), line)
  } catch {
    // Nothing more we can do if even logging fails.
  }
  console.error(line)
  return message
}

process.on('uncaughtException', (error) => logFatal('Uncaught exception', error))
process.on('unhandledRejection', (reason) => logFatal('Unhandled rejection', reason))

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    // Kept modest on purpose: at 150% Windows scaling a 1080-wide minimum is
    // physically wider than a 1536px laptop screen, which forces the window
    // off-screen and clips the right-hand column.
    minWidth: 900,
    minHeight: 600,
    show: false,
    // The glass UI paints its own backdrop; a matching base color prevents a
    // white flash between window creation and first paint.
    backgroundColor: '#eef1f7',
    title: 'Charlie',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Anything that isn't the app itself opens in the user's browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  try {
    const { registerIpc } = await import('./ipc/index')
    registerIpc(() => mainWindow)
  } catch (error) {
    const message = logFatal('Failed to start Charlie', error)
    dialog.showErrorBox(
      'Charlie could not start',
      `${message}\n\nDetails were written to:\n${join(app.getPath('userData'), 'charlie-error.log')}`
    )
    app.quit()
    return
  }

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
