import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSettings, CsvFormat } from '@shared/types'
import { DEFAULT_MODEL } from '@shared/models'
import { getDb, now, parseJson } from '../index'

/** Values used until the teacher changes anything in Settings. */
const DEFAULTS: Omit<AppSettings, 'hasApiKey'> = {
  model: DEFAULT_MODEL,
  defaultTone: 'balanced',
  teacherName: '',
  schoolYear: '',
  costWarningThreshold: 5,
  calibrationCount: 3,
  heatWarn: 25,
  heatHigh: 60,
  csvFormatId: 'charlie-default',
  driveFolderPath: null
}

function keyFile(): string {
  return join(app.getPath('userData'), 'openai.key')
}

/**
 * The API key is never stored in the database and never crosses IPC after
 * being set. On disk it is encrypted with the OS keychain (DPAPI on Windows);
 * if the platform can't encrypt, we refuse to write plaintext.
 */
export function setApiKey(key: string): void {
  const trimmed = key.trim()
  if (!trimmed) {
    clearApiKey()
    return
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'This system cannot encrypt secrets, so Charlie will not store your API key. ' +
        'Check that your OS keychain / credential store is available.'
    )
  }
  writeFileSync(keyFile(), safeStorage.encryptString(trimmed))
}

export function getApiKey(): string | null {
  const file = keyFile()
  if (!existsSync(file)) return null
  try {
    return safeStorage.decryptString(readFileSync(file))
  } catch {
    // A key encrypted under a different OS user/profile can't be read back.
    return null
  }
}

export function clearApiKey(): void {
  const file = keyFile()
  if (existsSync(file)) unlinkSync(file)
}

export function hasApiKey(): boolean {
  return existsSync(keyFile())
}

export function getSettings(): AppSettings {
  const db = getDb()
  const rows = db.prepare<[], { key: string; value: string }>('SELECT key, value FROM settings').all()
  const stored: Record<string, unknown> = {}
  for (const row of rows) stored[row.key] = parseJson<unknown>(row.value, row.value)

  return {
    ...DEFAULTS,
    ...(stored as Partial<AppSettings>),
    hasApiKey: hasApiKey()
  }
}

export function updateSettings(patch: Partial<Omit<AppSettings, 'hasApiKey'>>): AppSettings {
  const db = getDb()
  const stmt = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  const write = db.transaction(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      stmt.run(key, JSON.stringify(value))
    }
  })
  write()
  return getSettings()
}

// ---------------------------------------------------------------------------
// CSV export formats
// ---------------------------------------------------------------------------

/**
 * Built-in formats covering the common school gradebooks. They are returned
 * alongside any the teacher defines, and cannot be deleted.
 */
export const BUILTIN_CSV_FORMATS: CsvFormat[] = [
  {
    id: 'charlie-default',
    name: 'Charlie (full detail)',
    delimiter: ',',
    includeHeader: true,
    columns: [
      { header: 'Last Name', field: 'studentLastName' },
      { header: 'First Name', field: 'studentFirstName' },
      { header: 'Student ID', field: 'studentExternalId' },
      { header: 'Class', field: 'className' },
      { header: 'Assignment', field: 'assignmentTitle' },
      { header: 'Due', field: 'dueDate' },
      { header: 'Score', field: 'pointsEarned' },
      { header: 'Out Of', field: 'pointsPossible' },
      { header: 'Percent', field: 'percent' },
      { header: 'Letter', field: 'letterGrade' },
      { header: 'Status', field: 'submissionState' }
    ]
  },
  {
    id: 'google-classroom',
    name: 'Google Classroom',
    delimiter: ',',
    includeHeader: true,
    columns: [
      { header: 'Last Name', field: 'studentLastName' },
      { header: 'First Name', field: 'studentFirstName' },
      { header: 'Email Address', field: 'studentEmail' },
      { header: 'Grade', field: 'pointsEarned' }
    ]
  },
  {
    id: 'powerschool',
    name: 'PowerSchool import',
    delimiter: ',',
    includeHeader: true,
    columns: [
      { header: 'Student_Number', field: 'studentExternalId' },
      { header: 'Assignment', field: 'assignmentTitle' },
      { header: 'Points', field: 'pointsEarned' },
      { header: 'Comment', field: 'overallFeedback' }
    ]
  },
  {
    id: 'canvas',
    name: 'Canvas gradebook',
    delimiter: ',',
    includeHeader: true,
    columns: [
      { header: 'Student', field: 'studentFullName' },
      { header: 'ID', field: 'studentExternalId' },
      { header: 'Assignment', field: 'assignmentTitle' },
      { header: 'Score', field: 'pointsEarned' }
    ]
  }
]

export function listCsvFormats(): CsvFormat[] {
  const db = getDb()
  const rows = db
    .prepare<[], { id: string; definition: string }>('SELECT id, definition FROM csv_formats')
    .all()
  const custom = rows
    .map((r) => parseJson<CsvFormat | null>(r.definition, null))
    .filter((f): f is CsvFormat => f !== null)
  return [...BUILTIN_CSV_FORMATS, ...custom]
}

export function saveCsvFormat(format: CsvFormat): CsvFormat[] {
  if (BUILTIN_CSV_FORMATS.some((f) => f.id === format.id)) {
    throw new Error(`"${format.name}" is a built-in format. Duplicate it under a new name to edit.`)
  }
  const db = getDb()
  db.prepare(
    `INSERT INTO csv_formats (id, name, definition, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, definition = excluded.definition`
  ).run(format.id, format.name, JSON.stringify(format), now())
  return listCsvFormats()
}

export function deleteCsvFormat(id: string): CsvFormat[] {
  getDb().prepare('DELETE FROM csv_formats WHERE id = ?').run(id)
  return listCsvFormats()
}

export function getCsvFormat(id: string): CsvFormat {
  const found = listCsvFormats().find((f) => f.id === id)
  if (!found) throw new Error(`Unknown CSV format "${id}"`)
  return found
}
