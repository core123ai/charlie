import Database from 'better-sqlite3'
import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { MIGRATIONS } from './migrations'

export type Db = Database.Database

let db: Db | null = null

/** Where uploaded originals and generated exports live, beside the database. */
export function storageDir(...parts: string[]): string {
  const dir = join(app.getPath('userData'), ...parts)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Opens (and on first run creates) the local database. Everything Charlie
 * knows lives in this single file — there is no server and nothing leaves the
 * machine except the essay text sent to OpenAI during grading.
 */
export function getDb(): Db {
  if (db) return db

  const dir = storageDir()
  const file = join(dir, 'charlie.db')

  db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  // Grading batches write many rows in a row; NORMAL keeps that snappy while
  // still being crash-safe under WAL.
  db.pragma('synchronous = NORMAL')

  runMigrations(db)
  return db
}

function runMigrations(database: Db): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `)

  const applied = new Set(
    database
      .prepare<[], { version: number }>('SELECT version FROM schema_migrations')
      .all()
      .map((r) => r.version)
  )

  const record = database.prepare(
    'INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)'
  )

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue
    const run = database.transaction(() => {
      database.exec(migration.sql)
      record.run(migration.version, new Date().toISOString())
    })
    run()
  }
}

export function closeDb(): void {
  db?.close()
  db = null
}

/** ISO timestamp used for every `createdAt`/`updatedAt` column. */
export function now(): string {
  return new Date().toISOString()
}

/** Parses a JSON text column, falling back rather than throwing on bad data. */
export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
