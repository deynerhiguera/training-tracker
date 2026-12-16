-- Nutrition: meals with food items, daily targets
CREATE TABLE IF NOT EXISTS meals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,                -- YYYY-MM-DD (local date)
  name TEXT NOT NULL,                -- e.g. Breakfast, Lunch, Post-workout shake
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'app', -- app | photo | claude
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_meals_date ON meals(date);

CREATE TABLE IF NOT EXISTS meal_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  food TEXT NOT NULL,
  grams REAL NOT NULL DEFAULT 0,
  kcal REAL NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_meal_items_meal ON meal_items(meal_id);

-- Single row (id = 1): daily targets
CREATE TABLE IF NOT EXISTS nutrition_targets (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  kcal REAL NOT NULL,
  protein_g REAL NOT NULL,
  carbs_g REAL NOT NULL,
  fat_g REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Example starting targets for lean gain (edit in the app)
INSERT OR IGNORE INTO nutrition_targets (id, kcal, protein_g, carbs_g, fat_g) VALUES (1, 3300, 150, 450, 80);

CREATE INDEX IF NOT EXISTS idx_body_weight_date ON body_weight(date);
