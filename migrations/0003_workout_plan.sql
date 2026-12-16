-- A workout Claude prepares and the app checks off set by set.
-- Kept apart from `sets`, so planned work never counts in history or records.
CREATE TABLE IF NOT EXISTS plans (
  date TEXT PRIMARY KEY,              -- YYYY-MM-DD (local date)
  title TEXT NOT NULL DEFAULT 'Workout',
  notes TEXT
);

CREATE TABLE IF NOT EXISTS plan_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id),
  weight_kg REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0,
  distance_m REAL NOT NULL DEFAULT 0,
  height_cm REAL NOT NULL DEFAULT 0,
  rest_seconds INTEGER NOT NULL DEFAULT 90,
  note TEXT,
  set_id INTEGER                      -- the row in `sets` once done; deleting that set reopens this one
);
CREATE INDEX IF NOT EXISTS idx_plan_sets_date ON plan_sets(date);
