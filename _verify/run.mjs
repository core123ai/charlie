/**
 * Test runner — `npm run smoke`.
 *
 * Charlie's main process has no Electron-only coupling beyond `app.getPath`
 * and `safeStorage`, so the whole backend can be driven from plain Node by
 * bundling it with esbuild and aliasing `electron` to a stub. Each vendor SDK
 * is aliased to a fake at the network boundary, so provider code runs for real
 * without a key or a round trip.
 *
 * Suites:
 *   migrate    — schema migrations against an already-populated database
 *   providers  — every provider's request shape, parsing, retry, errors
 *   smoke      — the whole pipeline end to end on a scratch profile
 *
 * Pass a suite name to run just one: `npm run smoke -- providers`
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const stubs = join(here, 'stubs')
// Inside the project on purpose: the bundles keep better-sqlite3 and the
// other native/lazy deps external, and Node resolves those relative to the
// bundle's own location — from a temp dir they are unfindable.
const outDir = join(here, '.build')

const SUITES = ['migrate', 'providers', 'smoke']
const requested = process.argv.slice(2).filter((a) => SUITES.includes(a))
const toRun = requested.length ? requested : SUITES

const profile = join(tmpdir(), 'charlie-verify-profile')

/**
 * Each suite gets a fresh profile, not just each run. The providers suite
 * saves a key for every provider; without this the smoke suite would inherit
 * them and its "starts empty" checks would pass for the wrong reason.
 */
const resetProfile = () => rmSync(profile, { recursive: true, force: true })

resetProfile()
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const alias = (name, target) => `--alias:${name}=${target.replace(/\\/g, '/')}`

let failed = 0
for (const suite of toRun) {
  const bundle = join(outDir, `${suite}.mjs`)

  execFileSync(
    'npx',
    [
      'esbuild',
      join(here, `${suite}.ts`),
      '--bundle',
      '--format=esm',
      '--platform=node',
      `--outfile=${bundle}`,
      alias('electron', join(stubs, 'electron-stub.mjs')),
      alias('@shared', join(root, 'src/shared')),
      alias('openai', join(stubs, 'fake-openai.mjs')),
      alias('@anthropic-ai/sdk', join(stubs, 'fake-anthropic.mjs')),
      alias('@google/genai', join(stubs, 'fake-google.mjs')),
      '--external:better-sqlite3',
      '--external:pdfjs-dist',
      '--external:tesseract.js',
      '--external:mammoth',
      '--log-level=error'
    ],
    { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }
  )

  console.log(`\n${'#'.repeat(68)}\n#  ${suite}\n${'#'.repeat(68)}`)
  resetProfile()
  try {
    execFileSync(process.execPath, [bundle], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, CHARLIE_FIXTURES: join(here, 'fixtures') }
    })
  } catch {
    failed++
  }
}

if (failed > 0) {
  console.error(`\n${failed} suite(s) failed.`)
  process.exit(1)
}
console.log('\nAll suites passed.')
