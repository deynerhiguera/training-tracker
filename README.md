# Training Tracker

A personal workout tracker (replaces FitNotes) that Claude can read and write.

- **Android app**: an installable web app (PWA) in `public/`
- **Claude connector**: a remote MCP server at `/mcp`
- **Database**: Cloudflare D1 (SQLite), schema in `migrations/`
- **Server**: one Cloudflare Worker (`src/`) serves the app, the API (`/api`) and the connector

Everything runs on Cloudflare's free plan.

## First-time setup (about 20 minutes, on your Mac)

Run these in Terminal, inside this folder.

```bash
# 1. Install the tools and create your settings files
npm install
cp wrangler.example.jsonc wrangler.jsonc
cp capacitor.config.example.json capacitor.config.json   # then put your own URL in it

# 2. Log in to Cloudflare (opens the browser; create a free account if you don't have one)
npx wrangler login

# 3. Create the database. Copy the "database_id" it prints into wrangler.jsonc
npx wrangler d1 create training

# 4. Create the tables
npm run db:migrate

# 5. Import your FitNotes history
#    (data/fitnotes-import.sql is already generated from your backup.
#     For a newer backup, regenerate it first:
#     python3 scripts/import_fitnotes.py ~/Downloads/FitNotes_Backup_XXXX.fitnotes > data/fitnotes-import.sql)
npx wrangler d1 execute training --remote --file=data/fitnotes-import.sql

# 6. Put it online. It prints your URL: https://training-tracker.<you>.workers.dev
npm run deploy

# 7. Create your secret key and save it (paste it when asked).
#    Keep a copy in your password manager: the app and Claude both need it.
openssl rand -hex 24
npx wrangler secret put API_KEY

# Optional: tell Claude and the meal analysis who you are (name, size, goal), kept private
npx wrangler secret put PROFILE
```

Re-running the import is safe: FitNotes sets are replaced, and anything you logged in the new app or through Claude is kept.

## Build the Android app (real APK)

The `android/` folder is a Capacitor project. The app is a real Android app named **Training**
that loads your live site, so every `npm run deploy` updates the app too, with no rebuild needed.

1. `npm install`, then `npx cap open android` (opens Android Studio). Wait for "Gradle sync" to finish.
2. Plug in your phone with USB debugging on, choose it at the top, and press the green ▶ **Run**.
   Or: **Build → Build App Bundle(s) / APK(s) → Build APK(s)**, then copy
   `android/app/build/outputs/apk/debug/app-debug.apk` to your phone and open it.
3. Open **Training**, paste your key, and you're in.

Only rebuild the APK when you change `capacitor.config.json`, the icon or the `android/` folder.

## Or: install as a web app (no Android Studio)

1. Open your `https://training-tracker.<you>.workers.dev` URL in **Chrome**.
2. Paste your key and tap **Save**.
3. Chrome menu **⋮** → **Add to Home screen** (or **Install app**).

## Connect it to Claude

1. In Claude (web or desktop): **Settings → Connectors → Add custom connector**.
2. Name: `Training`. URL: `https://training-tracker.<you>.workers.dev/mcp`
3. Authentication: **API key**, sent as `Authorization: Bearer <your key>`.
   - If your screen doesn't offer an API key option, use this URL instead, with no
     authentication: `https://training-tracker.<you>.workers.dev/mcp/<your key>`.
     Treat that URL like a password.
4. It then works in the Claude phone app too. Try: *"Log quarter squats 100 kg 3x5 today."*

Tools Claude gets: `list_exercises`, `add_exercise`, `update_exercise`, `log_sets`, `update_set`,
`delete_entry`, `get_day`, `get_training_dates`, `get_history`, `get_week_summary`,
`plan_workout`, `get_plan`, `delete_plan`, `log_water`, `set_water_goal`, `log_measurements`, `get_measurements`, `log_session`, `log_shooting`, `get_shooting_stats`, `log_jump_test`, `get_jump_tests`, `log_body_weight`,
`get_body_weight`, `log_meal`, `update_meal`, `get_nutrition_day`, `get_nutrition_summary`, `get_recent_meals`,
`set_nutrition_targets`.

## Guided workouts and rest timer

Ask Claude for a routine ("plan my heavy legs day"). It appears on the Log tab as a checklist; tap **Done** on each
set to log it and start the rest timer. Updating a set of today also starts the timer.

In the Android app the timer shows in the notification bar and rings on the alarm volume, even if the app is closed.
Sound, volume, length and vibration are under **Timer and sound**. It needs the tables from
`migrations/0003_workout_plan.sql` (`npm run db:migrate`, then `npm run deploy`) and a rebuilt APK.

## Water and body measurements

Count bottles of water from the Food tab (bottle size and daily goal are editable; it starts at 500 ml and
6 bottles). The Body tab keeps tape measurements with their history, next to the vertical jump tests.
Tables: `migrations/0004_water_measures.sql`.

## Food tracking (Food tab)

Log meals with kcal, protein, carbs and fat, compare them with your daily targets, and track body weight
(7-day average). A meal can come from a photo, a short description, a past meal, or manual entry.

Photo and description analysis uses the OpenAI API (model `gpt-6-luna`, well under $0.01 per photo).
To turn it on, once:

```bash
npm run db:migrate                     # creates the food tables
npx wrangler secret put OPENAI_API_KEY # paste your key from platform.openai.com/api-keys
npm run deploy
```

Without the key, everything else in the Food tab still works, and you can send food photos to Claude in chat
instead: it logs them through the connector. Optional: set a different model with an `OPENAI_MODEL` var.

## Save the code on GitHub

1. On github.com create an **empty private** repo called `training-tracker` (no README).
2. Then:

```bash
git remote add origin https://github.com/YOUR-USER/training-tracker.git
git push -u origin main
```

Your training data and FitNotes backup are in `.gitignore`, so they never go to GitHub.

## Making changes

```bash
npm run db:migrate:local      # once, creates a local test database
npx wrangler d1 execute training --local --file=data/fitnotes-import.sql   # optional test data
npm run dev                   # app at http://localhost:8787, key = the one in .dev.vars
npm run check                 # type check
npm run deploy                # publish
```

Create `.dev.vars` with `API_KEY=dev-key-123` for local testing.
New database changes go in a new file `migrations/0002_something.sql`, then `npm run db:migrate`.
