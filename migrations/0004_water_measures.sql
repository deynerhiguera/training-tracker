-- Water, counted in bottles per day
CREATE TABLE IF NOT EXISTS water (
  date TEXT PRIMARY KEY,              -- YYYY-MM-DD (local date)
  bottles REAL NOT NULL DEFAULT 0
);

-- Single row (id = 1): bottle size and daily goal
CREATE TABLE IF NOT EXISTS water_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bottle_ml INTEGER NOT NULL,
  goal_bottles REAL NOT NULL
);
INSERT OR IGNORE INTO water_settings (id, bottle_ml, goal_bottles) VALUES (1, 500, 6);

-- Tape measurements: one value per body part per day
CREATE TABLE IF NOT EXISTS measurements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  site TEXT NOT NULL,
  cm REAL NOT NULL,
  UNIQUE (date, site)
);
