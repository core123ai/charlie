/**
 * Verifies migration 3 against a database that already has 1 and 2 applied and
 * carries pre-multi-provider cost rows — the state a real install is in.
 */
import Database from 'better-sqlite3'
import { MIGRATIONS } from '../src/main/db/migrations'

const db = new Database(':memory:')
db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);`)

// Apply only the migrations that existed before Charlie was multi-provider.
for (const m of MIGRATIONS.filter((m) => m.version <= 2)) {
  db.exec(m.sql)
  db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, '2026-01-01')
}

// A grade recorded under the old single-provider schema.
db.prepare(
  `INSERT INTO cost_entries (scope, ref_id, model, prompt_tokens, completion_tokens, cost_usd, created_at)
   VALUES ('grade', 1, 'gpt-4o', 1000, 500, 0.0075, '2026-01-02T10:00:00Z')`
).run()

const before = db.prepare<[], { c: number }>('SELECT COUNT(*) c FROM cost_entries').get()!.c

// Now the upgrade.
const v3 = MIGRATIONS.find((m) => m.version === 3)!
db.exec(v3.sql)

const row = db
  .prepare<[], { provider: string; model: string; cost_usd: number }>(
    'SELECT provider, model, cost_usd FROM cost_entries'
  )
  .get()!

let fail = 0
const check = (name: string, ok: boolean, note = ''): void => {
  if (!ok) fail++
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${note ? '  — ' + note : ''}`)
}

console.log('=== migration 3 on an existing database ===')
check('migration applies without error', true)
check('no rows lost', db.prepare<[], { c: number }>('SELECT COUNT(*) c FROM cost_entries').get()!.c === before)
check('historical row backfilled to openai', row.provider === 'openai', row.provider)
check('its model is untouched', row.model === 'gpt-4o', row.model)
check('its recorded cost is untouched', Math.abs(row.cost_usd - 0.0075) < 1e-9, String(row.cost_usd))
check(
  'new rows can carry another provider',
  (() => {
    db.prepare(
      `INSERT INTO cost_entries (scope, ref_id, provider, model, prompt_tokens, completion_tokens, cost_usd, created_at)
       VALUES ('grade', 2, 'anthropic', 'claude-sonnet-5', 900, 400, 0.0087, '2026-08-10T10:00:00Z')`
    ).run()
    return db.prepare<[], { c: number }>("SELECT COUNT(*) c FROM cost_entries WHERE provider='anthropic'").get()!.c === 1
  })()
)
check('index created', db.prepare<[], { c: number }>("SELECT COUNT(*) c FROM sqlite_master WHERE type='index' AND name='idx_cost_provider'").get()!.c === 1)

console.log(fail === 0 ? '\nALL PASS' : `\n${fail} FAILURES`)
process.exit(fail ? 1 : 0)
