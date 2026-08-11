// Minimal electron stub so src/main can be driven from plain Node.
// ESM, because it gets bundled into an ESM output.
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const root = path.join(os.tmpdir(), 'charlie-verify-profile')
fs.mkdirSync(root, { recursive: true })

export const app = {
  getPath: () => root,
  getVersion: () => '0.1.0-verify'
}

// Reports encryption as available so the real setApiKey/getApiKey path runs
// (Charlie refuses to store a key otherwise). The "encryption" here is
// identity — this is a scratch profile in temp, holding a dummy key.
export const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s, 'utf8'),
  decryptString: (b) => Buffer.from(b).toString('utf8')
}

export const ipcMain = { handle: () => {} }
export const shell = {}
export const dialog = {}
export class BrowserWindow {}

export default { app, safeStorage, ipcMain, shell, dialog, BrowserWindow }
