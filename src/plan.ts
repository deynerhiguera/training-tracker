// Workout plans: Claude writes them through the connector, the app checks them off.
import * as db from "./db";
import type { Env, SetInput } from "./db";

export interface PlanExercise {
  exercise: string | number;
  rest_seconds?: number;
  note?: string;
  sets: SetInput[];
}

const FIELDS = ["weight_kg", "reps", "seconds", "distance_m", "height_cm"] as const;

export async function getPlan(env: Env, date: string) {
  const head = await env.DB.prepare("SELECT title, notes FROM plans WHERE date = ?").bind(date).first<any>();
  const rows = (await env.DB.prepare(
    `SELECT p.*, e.name AS exercise, e.kind, c.color, s.id AS done_id,
            s.weight_kg AS a_weight_kg, s.reps AS a_reps, s.seconds AS a_seconds, s.distance_m AS a_distance_m, s.height_cm AS a_height_cm
     FROM plan_sets p
     JOIN exercises e ON e.id = p.exercise_id
     JOIN categories c ON c.id = e.category_id
     LEFT JOIN sets s ON s.id = p.set_id
     WHERE p.date = ? ORDER BY p.id`
  ).bind(date).all<any>()).results;

  const exercises: any[] = [];
  const byId = new Map<number, any>();
  for (const r of rows) {
    let g = byId.get(r.exercise_id);
    if (!g) {
      g = { exercise_id: r.exercise_id, exercise: r.exercise, kind: r.kind, color: r.color, rest_seconds: r.rest_seconds, note: r.note, sets: [] };
      byId.set(r.exercise_id, g);
      exercises.push(g);
    }
    const planned = Object.fromEntries(FIELDS.map((f) => [f, r[f]]));
    const actual = r.done_id ? Object.fromEntries(FIELDS.map((f) => [f, r["a_" + f]])) : null;
    g.sets.push({ id: r.id, ...planned, rest_seconds: r.rest_seconds, done: !!r.done_id, set_id: r.done_id, actual });
  }
  return { date, title: head?.title ?? null, notes: head?.notes ?? null, total: rows.length, done: rows.filter((r) => r.done_id).length, exercises };
}

/** Replaces the sets still pending on that date; sets already done are kept. */
export async function savePlan(env: Env, date: string, p: { title?: string; notes?: string; exercises: PlanExercise[] }) {
  if (!Array.isArray(p.exercises) || !p.exercises.length) throw new db.UserError("At least one exercise is required.");
  const number = (v: unknown) => {
    const n = Number(v ?? 0);
    if (!Number.isFinite(n) || n < 0) throw new db.UserError(`Bad number: ${v}`);
    return n;
  };
  // resolve and validate everything before deleting anything
  const rows: unknown[][] = [];
  for (const e of p.exercises) {
    const ex = await db.resolveExercise(env, e.exercise);
    if (!Array.isArray(e.sets) || !e.sets.length) throw new db.UserError(`"${ex.name}" needs at least one set.`);
    const rest = Math.min(900, Math.round(number(e.rest_seconds ?? 90)));
    for (const s of e.sets) rows.push([date, ex.id, ...FIELDS.map((f) => number(s[f])), rest, e.note ?? null]);
  }
  const insert = env.DB.prepare(
    `INSERT INTO plan_sets (date, exercise_id, weight_kg, reps, seconds, distance_m, height_cm, rest_seconds, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO plans (date, title, notes) VALUES (?1, ?2, ?3)
       ON CONFLICT(date) DO UPDATE SET title = ?2, notes = ?3`
    ).bind(date, p.title?.trim() || "Workout", p.notes ?? null),
    env.DB.prepare("DELETE FROM plan_sets WHERE date = ? AND (set_id IS NULL OR set_id NOT IN (SELECT id FROM sets))").bind(date),
    ...rows.map((r) => insert.bind(...r)),
  ]);
  return getPlan(env, date);
}

/** Log a planned set as done, with the values actually lifted. */
export async function completePlanSet(env: Env, id: number, actual: SetInput) {
  const row = await env.DB.prepare(
    `SELECT p.*, s.id AS done_id FROM plan_sets p LEFT JOIN sets s ON s.id = p.set_id WHERE p.id = ?`
  ).bind(id).first<any>();
  if (!row) throw new db.UserError("That planned set no longer exists. The plan was probably changed.");
  if (row.done_id) return { ok: true, already_done: true, set_id: row.done_id };
  const values = Object.fromEntries(FIELDS.map((f) => [f, actual[f] ?? row[f]]));
  const logged = await db.addSets(env, row.date, row.exercise_id, [{ ...values, comment: actual.comment }], "app");
  await env.DB.prepare("UPDATE plan_sets SET set_id = ? WHERE id = ?").bind(logged.set_ids[0], id).run();
  return { ok: true, set_id: logged.set_ids[0] };
}

export async function deletePlan(env: Env, date: string) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM plan_sets WHERE date = ?").bind(date),
    env.DB.prepare("DELETE FROM plans WHERE date = ?").bind(date),
  ]);
  return { ok: true, date };
}
