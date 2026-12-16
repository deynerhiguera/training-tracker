-- Training tracker schema (Cloudflare D1 / SQLite)
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT NOT NULL DEFAULT '#888888',
  sort INTEGER NOT NULL DEFAULT 0
);

-- kind: how the exercise is measured
--   weight_reps | reps | time | distance | height
CREATE TABLE IF NOT EXISTS exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  kind TEXT NOT NULL DEFAULT 'weight_reps',
  notes TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  fitnotes_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,                -- YYYY-MM-DD (local date)
  exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  weight_kg REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0,
  distance_m REAL NOT NULL DEFAULT 0,
  height_cm REAL NOT NULL DEFAULT 0,
  comment TEXT,
  source TEXT NOT NULL DEFAULT 'app', -- app | claude | fitnotes
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sets_date ON sets(date);
CREATE INDEX IF NOT EXISTS idx_sets_exercise_date ON sets(exercise_id, date);

-- One row per training session (court, gym, athletic, mobility, rest...)
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  type TEXT NOT NULL,                -- court | gym | athletic | mobility | other
  minutes INTEGER,
  rpe INTEGER,                       -- 1-10, how hard it felt
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date);

CREATE TABLE IF NOT EXISTS shooting (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  drill TEXT NOT NULL,               -- e.g. Free throws, Spot-ups, Threes
  makes INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shooting_date ON shooting(date);

CREATE TABLE IF NOT EXISTS jump_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  standing_reach_cm REAL NOT NULL,
  best_reach_cm REAL NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS body_weight (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  kg REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO categories (name, color, sort) VALUES
  ('Abs', '#1abc9c', 1), ('Back', '#3498db', 2), ('Biceps', '#e67e22', 3),
  ('Cardio', '#95a5a6', 4), ('Chest', '#e74c3c', 5), ('Jumps', '#f1c40f', 6),
  ('Legs', '#9b59b6', 7), ('Shoulders', '#2ecc71', 8), ('Triceps', '#fd79a8', 9),
  ('Mobility', '#00cec9', 10), ('Basketball', '#ff7f27', 11);
