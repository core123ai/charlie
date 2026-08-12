# Charlie

AI-assisted essay grading for a high school teacher (Economics, Personal Finance,
Government). Electron + React + TypeScript, everything stored locally, grading
runs on the teacher's own API key, with OpenAI, Anthropic or Google as the
provider.

## Running it

```bash
npm install
npm run dev          # hot-reloading dev build
npm run build        # typecheck + production bundles into out/
npm run dist         # Windows NSIS installer into dist/
npm run smoke        # migrations + provider conformance + full pipeline, no keys needed
npm run release      # build and publish a new version to GitHub Releases

# Regenerate the app icon after changing build/icon-source.png:
node tools/make-icon.mjs build/icon-source.png build/icon.ico
```

First run: open **Settings**, pick a provider, and paste that provider's API
key. Keys are encrypted with the OS credential store (DPAPI on Windows) and
written one file per provider (`openai.key`, `anthropic.key`, `google.key`) in
the app's userData folder — never to the database, and never back across IPC.
Saving keys for several providers lets the teacher switch between them without
re-entering anything.

## Layout

```
src/
  shared/          types + the IPC contract both sides compile against
  main/
    db/            better-sqlite3 connection, migrations, repositories
    services/      grading, PDF/OCR extraction, exports, job runner
      llm/         one file per provider behind a shared interface
    ipc/           one handler per channel in shared/ipc.ts
  preload/         builds window.charlie by walking IPC_CHANNELS
  renderer/
    design-system/ the glass component library — screens import only from here
    screens/       one file per route
```

Data lives in `%APPDATA%/Charlie`: `charlie.db` (SQLite, WAL), `essays/`
(archived originals), `exports/`, `ocr-cache/`.

## Things worth knowing before changing them

**Rubric versions are immutable.** Saving a rubric mints a new version rather
than editing the current one, and grades reference a *version*, not a rubric.
That is what lets a grade recorded last September still cite the exact wording
the student was graded against. Assignments pin a version at creation so a mid-
batch rubric edit can't shift what half the class was graded on.

**Teacher edits never overwrite AI output.** `editedScore` / `editedFeedback`
sit alongside the originals; `effectiveScore()` in `db/mappers.ts` is the single
place that decides which wins. Every total is recomputed from the effective
values on write, so `percent` in the database is never stale.

**Tone changes wording, not scores.** The prompt says so explicitly, because
models otherwise inflate grades when asked to be encouraging.

**Quote anchoring is best-effort.** The model is told to copy excerpts verbatim;
`anchorQuote()` falls back to a whitespace-normalized search and records
`start: -1` when it still can't find one. Unanchored comments are shown in the
review pane and listed in the PDF, just not highlighted.

**Gradients must not fade to `transparent`.** The CSS keyword means transparent
*black*, which drags every colored fade through grey. Fade to a zero-alpha twin
of the same hue instead — `--bg-veil-1` / `--bg-veil-1-out` and friends.

## Where things save

Nothing is written outside `%APPDATA%/Charlie` (or whatever `--user-data-dir`
points at). Verified across a real process restart: settings, the encrypted API
key, custom export formats, rosters, rubrics, assignments, essays, grades, and
the archived upload files all survive.

- **API keys** — one encrypted file per provider, via the OS credential store.
  Never in the database, never sent back over IPC. Which providers *have* a key
  is the only thing the renderer sees.
- **Settings** — `settings` table, one JSON-encoded row per key. Every field in
  the Settings screen writes through on change or blur; there is no Save button.
- **Uploads** — the original file is *copied* into `essays/` under a UUID name at
  import time, because teachers move and delete their downloads and the
  annotated-PDF export needs the source months later.
- **Export formats** — built-ins are code; teacher-defined ones live in the
  `csv_formats` table. Built-ins can't be overwritten, only duplicated.

## Testing without a UI

`src/main` has no Electron-only coupling beyond `app.getPath` and `safeStorage`,
so the whole backend can be driven from Node by bundling it with esbuild and
aliasing `electron` to a stub. That is how the export pipeline, binder queries,
and CSV formats were verified. For anything needing real `safeStorage`, bundle
the same way but leave `electron` external and run it under Electron with a
scratch `--user-data-dir`.

To screenshot the UI without taking over the desktop, load `out/renderer/index.html`
in a `BrowserWindow` with `offscreen: true` and drive it via
`webContents.executeJavaScript`. **Do not use `show: false`** — a hidden window
freezes CSS animations, so every element using `animation-fill-mode: both`
(modals, toasts, `.cx-stagger` lists) stays stuck at opacity 0 and looks broken.

## Dependency notes

- **better-sqlite3 must stay at v13+.** v13 ships N-API prebuilds (one `.node`
  per platform, ABI-stable), so there is nothing to compile — which matters
  because this machine has no MSVC toolchain. Do not add it to `allowScripts`;
  its install script is `node-gyp rebuild` and would fail. `npmRebuild` is off
  in `electron-builder.yml` for the same reason.
- **Electron must stay at v35+.** better-sqlite3 13 targets `NAPI_VERSION=10`,
  which needs Node 22. Electron 33/34 ship Node 20 and the native module
  hard-crashes the process at load with no JS error.
- OCR downloads `eng.traineddata` on first use and caches it in `ocr-cache/`;
  that one call needs internet.
- Scanned PDFs (no text layer) are rejected with a message asking for page
  photos instead — rasterizing a PDF would need a canvas backend we don't ship.

## Not built

- Google Drive is folder-import only (point it at a synced folder); there is no
  OAuth Drive client.
- Auto-reminders are in-app only (Calendar + Dashboard), not notifications.
