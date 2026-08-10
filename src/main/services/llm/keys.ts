/**
 * Per-provider API key storage.
 *
 * One encrypted file per provider (`openai.key`, `anthropic.key`, …) so the
 * teacher can save keys for several providers and switch between them without
 * re-entering anything. Keys are never written to the database and never
 * cross IPC after being set — the renderer only ever learns *which* providers
 * have a key, never the key itself.
 */

import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROVIDERS, type ProviderId } from '@shared/llm'

function keyFile(provider: ProviderId): string {
  return join(app.getPath('userData'), `${provider}.key`)
}

/**
 * Charlie stored a single `openai.key` before it was multi-provider. Rename it
 * on first access so an existing install keeps working without the teacher
 * noticing anything happened.
 */
function migrateLegacyKeyFile(): void {
  const legacy = join(app.getPath('userData'), 'openai.key')
  const target = keyFile('openai')
  if (legacy !== target && existsSync(legacy) && !existsSync(target)) {
    renameSync(legacy, target)
  }
}

export function setApiKey(provider: ProviderId, key: string): void {
  const trimmed = key.trim()
  if (!trimmed) {
    clearApiKey(provider)
    return
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'This system cannot encrypt secrets, so Charlie will not store your API key. ' +
        'Check that your OS keychain / credential store is available.'
    )
  }
  writeFileSync(keyFile(provider), safeStorage.encryptString(trimmed))
}

export function getApiKey(provider: ProviderId): string | null {
  migrateLegacyKeyFile()
  const file = keyFile(provider)
  if (!existsSync(file)) return null
  try {
    return safeStorage.decryptString(readFileSync(file))
  } catch {
    // A key encrypted under a different OS user/profile can't be read back.
    return null
  }
}

export function clearApiKey(provider: ProviderId): void {
  const file = keyFile(provider)
  if (existsSync(file)) unlinkSync(file)
}

export function hasApiKey(provider: ProviderId): boolean {
  migrateLegacyKeyFile()
  return existsSync(keyFile(provider))
}

/** Which providers currently have a key saved — the only thing the renderer sees. */
export function keyPresence(): Record<ProviderId, boolean> {
  const presence = {} as Record<ProviderId, boolean>
  for (const provider of PROVIDERS) presence[provider.id] = hasApiKey(provider.id)
  return presence
}
