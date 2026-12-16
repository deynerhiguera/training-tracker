#!/usr/bin/env python3
"""Convert a FitNotes backup (.fitnotes = SQLite) into SQL for the training D1 database.

Usage:
  python3 scripts/import_fitnotes.py path/to/FitNotes_Backup.fitnotes > data/fitnotes-import.sql
  npx wrangler d1 execute training --remote --file=data/fitnotes-import.sql

Safe to re-run: exercises are matched by name, and sets that came from FitNotes
are deleted and re-imported, so nothing is duplicated. Sets you logged in the new
app or through Claude are never touched.
"""
import sqlite3
import sys

# FitNotes exercise_type_id -> our kind
KIND = {0: "weight_reps", 1: "distance", 2: "time", 3: "time"}


def q(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(round(v, 3)) if isinstance(v, float) else str(v)
    return "'" + str(v).replace("'", "''") + "'"


def main(path):
    src = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    out = []
    w = out.append

    cats = {cid: name for cid, name in src.execute("SELECT _id, name FROM Category")}
    for name in cats.values():
        w(f"INSERT OR IGNORE INTO categories (name) VALUES ({q(name)});")

    exercises = list(src.execute(
        "SELECT _id, name, category_id, exercise_type_id, notes FROM exercise"))
    for eid, name, cid, etype, notes in exercises:
        cat = cats.get(cid, "Legs")
        kind = KIND.get(etype, "weight_reps")
        w(
            "INSERT INTO exercises (name, category_id, kind, notes, fitnotes_id) "
            f"SELECT {q(name.strip())}, (SELECT id FROM categories WHERE name = {q(cat)}), {q(kind)}, {q(notes)}, {eid} "
            f"WHERE NOT EXISTS (SELECT 1 FROM exercises WHERE name = {q(name.strip())});"
        )
        w(f"UPDATE exercises SET fitnotes_id = {eid} WHERE name = {q(name.strip())};")

    w("DELETE FROM sets WHERE source = 'fitnotes';")
    rows = src.execute(
        "SELECT exercise_id, date, metric_weight, reps, distance, duration_seconds "
        "FROM training_log ORDER BY date, _id")
    batch = []
    n = 0
    for eid, date, weight, reps, dist, secs in rows:
        batch.append(
            f"({q(date)}, (SELECT id FROM exercises WHERE fitnotes_id = {eid}), "
            f"{q(float(weight or 0))}, {int(reps or 0)}, {int(secs or 0)}, {q(float(dist or 0))}, 'fitnotes')"
        )
        n += 1
        if len(batch) == 50:
            w("INSERT INTO sets (date, exercise_id, weight_kg, reps, seconds, distance_m, source) VALUES\n  " + ",\n  ".join(batch) + ";")
            batch = []
    if batch:
        w("INSERT INTO sets (date, exercise_id, weight_kg, reps, seconds, distance_m, source) VALUES\n  " + ",\n  ".join(batch) + ";")

    bw = list(src.execute("SELECT date, body_weight_metric FROM BodyWeight"))
    for date, kg in bw:
        w(f"INSERT INTO body_weight (date, kg) SELECT {q(date)}, {q(float(kg))} WHERE NOT EXISTS (SELECT 1 FROM body_weight WHERE date = {q(date)});")

    print("\n".join(out))
    print(f"-- {len(exercises)} exercises, {n} sets, {len(bw)} body weights", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
