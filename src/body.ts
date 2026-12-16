// Water (bottles per day) and tape measurements. Shared by the app and the Claude connector.
import * as db from "./db";
import type { Env } from "./db";

export const SITES = ["neck", "shoulders", "chest", "arm", "forearm", "waist", "hips", "thigh", "calf"] as const;

/* ---------------- water ---------------- */

export async function waterDay(env: Env, date: string) {
  const [set, rows] = await Promise.all([
    env.DB.prepare("SELECT bottle_ml, goal_bottles FROM water_settings WHERE id = 1").first<any>(),
    env.DB.prepare("SELECT date, bottles FROM water WHERE date BETWEEN ? AND ?").bind(db.addDays(date, -6), date).all<any>(),
  ]);
  const by = new Map(rows.results.map((r) => [r.date, r.bottles]));
  const bottles = by.get(date) ?? 0;
  const week = Array.from({ length: 7 }, (_, i) => db.addDays(date, i - 6)).map((d) => ({ date: d, bottles: by.get(d) ?? 0 }));
  return { date, bottles, liters: Math.round((bottles * set.bottle_ml) / 100) / 10, ...set, week };
}

/** `add` changes the day's count (negative to undo); `bottles` sets it. */
export async function logWater(env: Env, date: string, p: { add?: number; bottles?: number }) {
  const value = Number(p.bottles ?? p.add);
  if (!Number.isFinite(value) || Math.abs(value) > 30 || (p.bottles !== undefined && value < 0)) throw new db.UserError("Give a sensible number of bottles.");
  const update = p.bottles !== undefined ? "?2" : "MAX(0, bottles + ?2)";
  await env.DB.prepare(`INSERT INTO water (date, bottles) VALUES (?1, MAX(0, ?2)) ON CONFLICT(date) DO UPDATE SET bottles = ${update}`)
    .bind(date, value).run();
  return waterDay(env, date);
}

export async function setWaterSettings(env: Env, p: { bottle_ml?: number; goal_bottles?: number }) {
  const ml = p.bottle_ml === undefined ? null : Math.round(Number(p.bottle_ml));
  const goal = p.goal_bottles === undefined ? null : Number(p.goal_bottles);
  if (ml !== null && !(ml >= 100 && ml <= 5000)) throw new db.UserError("Bottle size must be 100-5000 ml.");
  if (goal !== null && !(goal >= 1 && goal <= 20)) throw new db.UserError("Goal must be 1-20 bottles.");
  await env.DB.prepare("UPDATE water_settings SET bottle_ml = COALESCE(?, bottle_ml), goal_bottles = COALESCE(?, goal_bottles) WHERE id = 1")
    .bind(ml, goal).run();
  return { ok: true };
}

/* ---------------- tape measurements ---------------- */

export async function listMeasurements(env: Env) {
  return (await env.DB.prepare("SELECT id, date, site, cm FROM measurements ORDER BY date, id").all<any>()).results;
}

/** Saving the same body part twice on a day replaces the value. */
export async function logMeasurements(env: Env, date: string, values: Record<string, unknown>) {
  const entries = Object.entries(values || {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (!entries.length) throw new db.UserError("Nothing to save.");
  const insert = env.DB.prepare("INSERT INTO measurements (date, site, cm) VALUES (?, ?, ?) ON CONFLICT(date, site) DO UPDATE SET cm = excluded.cm");
  await env.DB.batch(entries.map(([site, v]) => {
    if (!SITES.includes(site as any)) throw new db.UserError(`Unknown body part "${site}". Use: ${SITES.join(", ")}`);
    const cm = Number(v);
    if (!(cm >= 10 && cm <= 250)) throw new db.UserError(`${site}: ${v} is not a plausible measurement in cm.`);
    return insert.bind(date, site, cm);
  }));
  return { date, saved: Object.fromEntries(entries) };
}

export async function deleteMeasurement(env: Env, id: number) {
  const r = await env.DB.prepare("DELETE FROM measurements WHERE id = ?").bind(id).run();
  if (!r.meta.changes) throw new db.UserError(`No measurement with id ${id}.`);
  return { ok: true, id };
}
