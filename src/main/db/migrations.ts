/**
 * Schema history. Migrations are append-only: never edit a shipped one, add a
 * new version instead, or existing installs will diverge from fresh ones.
 */
export interface Migration {
  version: number
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      -- Key/value app settings. The OpenAI key is NOT here; it lives in an
      -- encrypted file written via Electron's safeStorage.
      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE classes (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        subject     TEXT NOT NULL,
        period      TEXT,
        color       TEXT NOT NULL DEFAULT '#3b82f6',
        term        TEXT,
        tone        TEXT,
        archived    INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX idx_classes_archived ON classes(archived);

      CREATE TABLE students (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        first_name  TEXT NOT NULL,
        last_name   TEXT NOT NULL,
        external_id TEXT,
        email       TEXT,
        aliases     TEXT NOT NULL DEFAULT '[]',
        archived    INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX idx_students_class ON students(class_id);

      CREATE TABLE rubrics (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        name               TEXT NOT NULL,
        subject            TEXT NOT NULL,
        description        TEXT,
        current_version_id INTEGER,
        archived           INTEGER NOT NULL DEFAULT 0,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL
      );
      CREATE INDEX idx_rubrics_subject ON rubrics(subject, archived);

      -- Immutable snapshots. Grades reference a version, never a rubric, so
      -- editing a rubric can never retroactively change a recorded score.
      CREATE TABLE rubric_versions (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        rubric_id    INTEGER NOT NULL REFERENCES rubrics(id) ON DELETE CASCADE,
        version      INTEGER NOT NULL,
        criteria     TEXT NOT NULL,
        total_points REAL NOT NULL DEFAULT 0,
        notes        TEXT,
        created_at   TEXT NOT NULL,
        UNIQUE (rubric_id, version)
      );
      CREATE INDEX idx_rubric_versions_rubric ON rubric_versions(rubric_id);

      CREATE TABLE prompts (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        title           TEXT NOT NULL,
        subject         TEXT NOT NULL,
        prompt_text     TEXT NOT NULL,
        rubric_id       INTEGER REFERENCES rubrics(id) ON DELETE SET NULL,
        suggested_month INTEGER,
        suggested_day   INTEGER,
        instructions    TEXT,
        tags            TEXT NOT NULL DEFAULT '[]',
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );

      CREATE TABLE assignments (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        class_id          INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
        title             TEXT NOT NULL,
        prompt_text       TEXT,
        prompt_id         INTEGER REFERENCES prompts(id) ON DELETE SET NULL,
        rubric_id         INTEGER REFERENCES rubrics(id) ON DELETE SET NULL,
        rubric_version_id INTEGER REFERENCES rubric_versions(id) ON DELETE SET NULL,
        due_date          TEXT,
        assigned_date     TEXT,
        points_possible   REAL,
        stage             TEXT NOT NULL DEFAULT 'final',
        tone              TEXT,
        notes             TEXT,
        archived          INTEGER NOT NULL DEFAULT 0,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
      );
      CREATE INDEX idx_assignments_class ON assignments(class_id, archived);
      CREATE INDEX idx_assignments_due ON assignments(due_date);

      CREATE TABLE calendar_events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        assignment_id INTEGER REFERENCES assignments(id) ON DELETE CASCADE,
        class_id      INTEGER REFERENCES classes(id) ON DELETE CASCADE,
        title         TEXT NOT NULL,
        date          TEXT NOT NULL,
        kind          TEXT NOT NULL DEFAULT 'due',
        color         TEXT,
        created_at    TEXT NOT NULL
      );
      CREATE INDEX idx_calendar_date ON calendar_events(date);
      CREATE INDEX idx_calendar_assignment ON calendar_events(assignment_id);

      CREATE TABLE essays (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        assignment_id    INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
        student_id       INTEGER REFERENCES students(id) ON DELETE SET NULL,
        stage            TEXT NOT NULL DEFAULT 'final',
        source           TEXT NOT NULL,
        original_path    TEXT,
        original_name    TEXT,
        text             TEXT NOT NULL DEFAULT '',
        layout           TEXT,
        word_count       INTEGER NOT NULL DEFAULT 0,
        status           TEXT NOT NULL DEFAULT 'uploaded',
        submission_state TEXT NOT NULL DEFAULT 'submitted',
        submitted_at     TEXT,
        ocr_confidence   REAL,
        detected_name    TEXT,
        error            TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL
      );
      CREATE INDEX idx_essays_assignment ON essays(assignment_id);
      CREATE INDEX idx_essays_student ON essays(student_id);
      CREATE INDEX idx_essays_status ON essays(status);

      CREATE TABLE grades (
        id                      INTEGER PRIMARY KEY AUTOINCREMENT,
        essay_id                INTEGER NOT NULL UNIQUE REFERENCES essays(id) ON DELETE CASCADE,
        rubric_version_id       INTEGER NOT NULL REFERENCES rubric_versions(id),
        criterion_scores        TEXT NOT NULL,
        annotations             TEXT NOT NULL DEFAULT '[]',
        overall_feedback        TEXT NOT NULL DEFAULT '',
        edited_overall_feedback TEXT,
        points_earned           REAL NOT NULL DEFAULT 0,
        points_possible         REAL NOT NULL DEFAULT 0,
        percent                 REAL NOT NULL DEFAULT 0,
        tone                    TEXT NOT NULL DEFAULT 'balanced',
        model                   TEXT NOT NULL DEFAULT '',
        prompt_tokens           INTEGER NOT NULL DEFAULT 0,
        completion_tokens       INTEGER NOT NULL DEFAULT 0,
        cost_usd                REAL NOT NULL DEFAULT 0,
        finalized_at            TEXT,
        is_calibration          INTEGER NOT NULL DEFAULT 0,
        created_at              TEXT NOT NULL,
        updated_at              TEXT NOT NULL
      );
      CREATE INDEX idx_grades_percent ON grades(percent);
      CREATE INDEX idx_grades_finalized ON grades(finalized_at);

      -- Every billable API call, so the cost tracker never has to guess.
      CREATE TABLE cost_entries (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        scope             TEXT NOT NULL,
        ref_id            INTEGER,
        model             TEXT NOT NULL,
        prompt_tokens     INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd          REAL NOT NULL DEFAULT 0,
        created_at        TEXT NOT NULL
      );
      CREATE INDEX idx_cost_created ON cost_entries(created_at);

      CREATE TABLE csv_formats (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        definition TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `
  },
  {
    version: 2,
    sql: `
      -- Full-text search over essay text powers the binder's free-text box.
      -- An external-content table keeps a single copy of the text, in essays.
      CREATE VIRTUAL TABLE essays_fts USING fts5(
        text,
        detected_name,
        content='essays',
        content_rowid='id',
        tokenize='porter unicode61'
      );

      CREATE TRIGGER essays_fts_ai AFTER INSERT ON essays BEGIN
        INSERT INTO essays_fts(rowid, text, detected_name)
        VALUES (new.id, new.text, COALESCE(new.detected_name, ''));
      END;

      CREATE TRIGGER essays_fts_ad AFTER DELETE ON essays BEGIN
        INSERT INTO essays_fts(essays_fts, rowid, text, detected_name)
        VALUES ('delete', old.id, old.text, COALESCE(old.detected_name, ''));
      END;

      CREATE TRIGGER essays_fts_au AFTER UPDATE ON essays BEGIN
        INSERT INTO essays_fts(essays_fts, rowid, text, detected_name)
        VALUES ('delete', old.id, old.text, COALESCE(old.detected_name, ''));
        INSERT INTO essays_fts(rowid, text, detected_name)
        VALUES (new.id, new.text, COALESCE(new.detected_name, ''));
      END;
    `
  },
  {
    version: 3,
    sql: `
      -- Charlie became multi-provider. A model id only prices correctly under
      -- the provider it belongs to, so spend has to record both.
      --
      -- Existing rows default to 'openai' because that is the only provider
      -- that existed when they were written — backfilling any other value
      -- would misprice historical grades.
      ALTER TABLE cost_entries ADD COLUMN provider TEXT NOT NULL DEFAULT 'openai';
      CREATE INDEX idx_cost_provider ON cost_entries(provider);
    `
  }
]
