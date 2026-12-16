// Data layer shared by the app API (/api) and the Claude connector (/mcp).

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  API_KEY: string; // secret: `npx wrangler secret put API_KEY`
  TZ?: string; // e.g. America/Bogota
  PROFILE?: string; // secret, optional: who the athlete is (name, size, goal), given to Claude and the meal analysis
  OPENAI_API_KEY?: string; // secret, optional: enables photo meal analysis in the app
  OPENAI_MODEL?: string; // optional override, default gpt-6-luna
  OPENAI_BASE_URL?: string; // optional, for local testing
}

export const KINDS = ["weight_reps", "reps", "time", "distance", "height"] as const;
export const SESSION_TYPES = ["court", "gym", "athletic", "mobility", "other"] as const;

export class UserError extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function today(env: Env): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: env.TZ || "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function checkDate(env: Env, d?: string | null): string {
  if (!d || d === "today") return today(env);
  if (d === "yesterday") return addDays(today(env), -1);
  if (!DATE_RE.test(d)) throw new UserError(`Bad date "${d}". Use YYYY-MM-DD.`);
  return d;
}

export function addDays(date: string, n: number): string {
  const t = new Date(date + "T12:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** Monday of the week containing `date`. */
export function weekStart(date: string): string {
  const t = new Date(date + "T12:00:00Z");
  const dow = (t.getUTCDay() + 6) % 7; // Mon=0
  return addDays(date, -dow);
}

const num = (v: unknown, def = 0): number => {
  if (v === undefined || v === null || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UserError(`Bad number: ${v}`);
  return n;
};

/* ---------------- categories & exercises ---------------- */

export async function listCategories(env: Env) {
  const r = await env.DB.prepare("SELECT id, name, color FROM categories ORDER BY sort, name").all();
  return r.results;
}

async function categoryId(env: Env, name: string): Promise<number> {
  const row = await env.DB.prepare("SELECT id FROM categories WHERE name = ?").bind(name).first<{ id: number }>();
  if (row) return row.id;
  const cats = (await listCategories(env)).map((c: any) => c.name).join(", ");
  throw new UserError(`Unknown category "${name}". Categories: ${cats}`);
}

export async function listExercises(env: Env, opts: { category?: string; search?: string; includeArchived?: boolean } = {}) {
  let sql = `SELECT e.id, e.name, c.name AS category, c.color, e.kind, e.notes, e.archived,
      (SELECT MAX(date) FROM sets s WHERE s.exercise_id = e.id) AS last_done,
      (SELECT COUNT(*) FROM sets s WHERE s.exercise_id = e.id) AS total_sets
    FROM exercises e JOIN categories c ON c.id = e.category_id WHERE 1=1`;
  const args: unknown[] = [];
  if (!opts.includeArchived) sql += " AND e.archived = 0";
  if (opts.category) { sql += " AND c.name = ?"; args.push(opts.category); }
  if (opts.search) { sql += " AND e.name LIKE ?"; args.push(`%${opts.search}%`); }
  sql += " ORDER BY c.sort, e.name";
  return (await env.DB.prepare(sql).bind(...args).all()).results;
}

export async function addExercise(env: Env, p: { name: string; category: string; kind?: string; notes?: string }) {
  const name = (p.name || "").trim();
  if (!name) throw new UserError("Exercise name is required.");
  const kind = p.kind || "weight_reps";
  if (!KINDS.includes(kind as any)) throw new UserError(`kind must be one of ${KINDS.join(", ")}`);
  const cid = await categoryId(env, p.category);
  const dup = await env.DB.prepare("SELECT id FROM exercises WHERE name = ?").bind(name).first();
  if (dup) throw new UserError(`An exercise called "${name}" already exists (id ${(dup as any).id}).`);
  const r = await env.DB.prepare("INSERT INTO exercises (name, category_id, kind, notes) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(name, cid, kind, p.notes ?? null).first<{ id: number }>();
  return { id: r!.id, name, category: p.category, kind };
}

export async function updateExercise(env: Env, id: number, p: { name?: string; category?: string; kind?: string; notes?: string; archived?: boolean }) {
  const fields: string[] = [];
  const args: unknown[] = [];
  if (p.name !== undefined) { fields.push("name = ?"); args.push(p.name.trim()); }
  if (p.category !== undefined) { fields.push("category_id = ?"); args.push(await categoryId(env, p.category)); }
  if (p.kind !== undefined) {
    if (!KINDS.includes(p.kind as any)) throw new UserError(`kind must be one of ${KINDS.join(", ")}`);
    fields.push("kind = ?"); args.push(p.kind);
  }
  if (p.notes !== undefined) { fields.push("notes = ?"); args.push(p.notes); }
  if (p.archived !== undefined) { fields.push("archived = ?"); args.push(p.archived ? 1 : 0); }
  if (!fields.length) throw new UserError("Nothing to update.");
  const r = await env.DB.prepare(`UPDATE exercises SET ${fields.join(", ")} WHERE id = ?`).bind(...args, id).run();
  if (!r.meta.changes) throw new UserError(`No exercise with id ${id}.`);
  return { ok: true, id };
}

/** Find an exercise by id or (case-insensitive) name, with suggestions when not found. */
export async function resolveExercise(env: Env, ref: string | number): Promise<{ id: number; name: string; kind: string }> {
  if (typeof ref === "number" || /^\d+$/.test(String(ref))) {
    const r = await env.DB.prepare("SELECT id, name, kind FROM exercises WHERE id = ?").bind(Number(ref)).first<any>();
    if (r) return r;
    throw new UserError(`No exercise with id ${ref}.`);
  }
  const name = String(ref).trim();
  const exact = await env.DB.prepare("SELECT id, name, kind FROM exercises WHERE name = ?").bind(name).first<any>();
  if (exact) return exact;
  const words = name.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const all = (await env.DB.prepare("SELECT id, name, kind FROM exercises WHERE archived = 0").all<any>()).results;
  const scored = all
    .map((e) => ({ e, score: words.filter((w) => e.name.toLowerCase().includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score && scored[0].score === words.length)) {
    return scored[0].e;
  }
  const hint = scored.slice(0, 6).map((x) => `"${x.e.name}" (id ${x.e.id})`).join(", ");
  throw new UserError(
    `No exercise named "${name}".` + (hint ? ` Did you mean: ${hint}?` : "") + " Use add_exercise to create it, or pass the exact name or id."
  );
}

/* ---------------- sets ---------------- */

export interface SetInput {
  weight_kg?: number; reps?: number; seconds?: number; distance_m?: number; height_cm?: number; comment?: string;
}

export async function addSets(env: Env, date: string, exercise: string | number, sets: SetInput[], source = "app") {
  if (!Array.isArray(sets) || !sets.length) throw new UserError("At least one set is required.");
  const ex = await resolveExercise(env, exercise);
  const stmt = env.DB.prepare(
    `INSERT INTO sets (date, exercise_id, weight_kg, reps, seconds, distance_m, height_cm, comment, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  );
  const batch = sets.map((s) =>
    stmt.bind(date, ex.id, num(s.weight_kg), Math.round(num(s.reps)), Math.round(num(s.seconds)), num(s.distance_m), num(s.height_cm), s.comment ?? null, source)
  );
  const res = await env.DB.batch(batch);
  const ids = res.map((r: any) => r.results?.[0]?.id);
  return { exercise: ex.name, exercise_id: ex.id, date, set_ids: ids, count: ids.length };
}

export async function updateSet(env: Env, id: number, p: SetInput & { date?: string }) {
  const fields: string[] = [];
  const args: unknown[] = [];
  for (const k of ["weight_kg", "reps", "seconds", "distance_m", "height_cm"] as const) {
    if (p[k] !== undefined) { fields.push(`${k} = ?`); args.push(num(p[k])); }
  }
  if (p.comment !== undefined) { fields.push("comment = ?"); args.push(p.comment); }
  if (p.date !== undefined) { fields.push("date = ?"); args.push(p.date); }
  if (!fields.length) throw new UserError("Nothing to update.");
  const r = await env.DB.prepare(`UPDATE sets SET ${fields.join(", ")} WHERE id = ?`).bind(...args, id).run();
  if (!r.meta.changes) throw new UserError(`No set with id ${id}.`);
  return { ok: true, id };
}

const TABLES: Record<string, string> = { set: "sets", session: "sessions", shooting: "shooting", jump_test: "jump_tests", body_weight: "body_weight" };

export async function deleteEntry(env: Env, type: string, id: number) {
  const table = TABLES[type];
  if (!table) throw new UserError(`type must be one of ${Object.keys(TABLES).join(", ")}`);
  const r = await env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
  if (!r.meta.changes) throw new UserError(`No ${type} with id ${id}.`);
  return { ok: true, deleted: type, id };
}

/* ---------------- reading ---------------- */

export async function getDay(env: Env, date: string) {
  const [sets, sessions, shooting, jumps] = await Promise.all([
    env.DB.prepare(
      `SELECT s.id, s.exercise_id, e.name AS exercise, c.name AS category, c.color, e.kind,
              s.weight_kg, s.reps, s.seconds, s.distance_m, s.height_cm, s.comment
       FROM sets s JOIN exercises e ON e.id = s.exercise_id JOIN categories c ON c.id = e.category_id
       WHERE s.date = ? ORDER BY s.id`
    ).bind(date).all<any>(),
    env.DB.prepare("SELECT id, type, minutes, rpe, notes FROM sessions WHERE date = ? ORDER BY id").bind(date).all(),
    env.DB.prepare("SELECT id, drill, makes, attempts, notes FROM shooting WHERE date = ? ORDER BY id").bind(date).all(),
    env.DB.prepare("SELECT id, standing_reach_cm, best_reach_cm, notes FROM jump_tests WHERE date = ?").bind(date).all(),
  ]);
  // group sets by exercise, keeping first-seen order
  const groups: any[] = [];
  const byId = new Map<number, any>();
  for (const s of sets.results) {
    let g = byId.get(s.exercise_id);
    if (!g) {
      g = { exercise_id: s.exercise_id, exercise: s.exercise, category: s.category, color: s.color, kind: s.kind, sets: [] };
      byId.set(s.exercise_id, g);
      groups.push(g);
    }
    g.sets.push({ id: s.id, weight_kg: s.weight_kg, reps: s.reps, seconds: s.seconds, distance_m: s.distance_m, height_cm: s.height_cm, comment: s.comment });
  }
  return { date, exercises: groups, sessions: sessions.results, shooting: shooting.results, jump_tests: jumps.results };
}

/** Dates with training between from..to, with the categories trained. For the calendar. */
export async function trainingDates(env: Env, from: string, to: string) {
  const r = await env.DB.prepare(
    `SELECT s.date, GROUP_CONCAT(DISTINCT c.name) AS categories, COUNT(*) AS sets
     FROM sets s JOIN exercises e ON e.id = s.exercise_id JOIN categories c ON c.id = e.category_id
     WHERE s.date BETWEEN ? AND ? GROUP BY s.date ORDER BY s.date DESC`
  ).bind(from, to).all<any>();
  const other = await env.DB.prepare(
    `SELECT date, 'Basketball' AS cat FROM shooting WHERE date BETWEEN ?1 AND ?2
     UNION SELECT date, CASE type WHEN 'court' THEN 'Basketball' WHEN 'mobility' THEN 'Mobility' ELSE NULL END FROM sessions WHERE date BETWEEN ?1 AND ?2`
  ).bind(from, to).all<any>();
  const map = new Map<string, any>();
  for (const row of r.results) map.set(row.date, { date: row.date, categories: row.categories.split(","), sets: row.sets });
  for (const o of other.results) {
    if (!o.cat) continue;
    const m = map.get(o.date) || { date: o.date, categories: [], sets: 0 };
    if (!m.categories.includes(o.cat)) m.categories.push(o.cat);
    map.set(o.date, m);
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Estimated 1RM (Epley), only for 1-12 reps. */
const e1rm = (w: number, r: number) => (r > 0 && r <= 12 && w > 0 ? Math.round(w * (1 + r / 30) * 10) / 10 : 0);

export async function exerciseHistory(env: Env, exercise: string | number, limitDays = 10) {
  const ex = await resolveExercise(env, exercise);
  const days = await env.DB.prepare(
    "SELECT DISTINCT date FROM sets WHERE exercise_id = ? ORDER BY date DESC LIMIT ?"
  ).bind(ex.id, limitDays).all<any>();
  const dates = days.results.map((d) => d.date);
  let rows: any[] = [];
  if (dates.length) {
    rows = (await env.DB.prepare(
      `SELECT id, date, weight_kg, reps, seconds, distance_m, height_cm, comment FROM sets
       WHERE exercise_id = ? AND date >= ? ORDER BY date DESC, id`
    ).bind(ex.id, dates[dates.length - 1]).all<any>()).results;
  }
  const history = dates.map((d) => ({ date: d, sets: rows.filter((r) => r.date === d) }));
  const rec = await env.DB.prepare(
    `SELECT MAX(weight_kg) AS max_weight, MAX(reps) AS max_reps, MAX(seconds) AS max_seconds,
            MAX(height_cm) AS max_height, MAX(distance_m) AS max_distance, COUNT(*) AS total_sets,
            MIN(date) AS first_date FROM sets WHERE exercise_id = ?`
  ).bind(ex.id).first<any>();
  const all = (await env.DB.prepare("SELECT date, weight_kg, reps FROM sets WHERE exercise_id = ?").bind(ex.id).all<any>()).results;
  let best = { e1rm: 0, date: null as string | null, weight_kg: 0, reps: 0 };
  for (const s of all) {
    const v = e1rm(s.weight_kg, s.reps);
    if (v > best.e1rm) best = { e1rm: v, date: s.date, weight_kg: s.weight_kg, reps: s.reps };
  }
  return { exercise: ex.name, exercise_id: ex.id, kind: ex.kind, records: { ...rec, best_estimated_1rm: best }, history };
}

/* ---------------- basketball & jumps ---------------- */

export async function addSession(env: Env, p: { date: string; type: string; minutes?: number; rpe?: number; notes?: string }) {
  if (!SESSION_TYPES.includes(p.type as any)) throw new UserError(`type must be one of ${SESSION_TYPES.join(", ")}`);
  if (p.rpe !== undefined && p.rpe !== null && (p.rpe < 1 || p.rpe > 10)) throw new UserError("rpe must be 1-10.");
  const r = await env.DB.prepare("INSERT INTO sessions (date, type, minutes, rpe, notes) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(p.date, p.type, p.minutes ?? null, p.rpe ?? null, p.notes ?? null).first<{ id: number }>();
  return { id: r!.id, ...p };
}

export async function addShooting(env: Env, p: { date: string; drill: string; makes: number; attempts: number; notes?: string }) {
  const makes = Math.round(num(p.makes)), attempts = Math.round(num(p.attempts));
  if (!p.drill) throw new UserError("drill is required (e.g. Free throws).");
  if (attempts <= 0 || makes > attempts) throw new UserError("makes must be between 0 and attempts, attempts > 0.");
  const r = await env.DB.prepare("INSERT INTO shooting (date, drill, makes, attempts, notes) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(p.date, p.drill.trim(), makes, attempts, p.notes ?? null).first<{ id: number }>();
  return { id: r!.id, date: p.date, drill: p.drill, makes, attempts, pct: Math.round((makes / attempts) * 1000) / 10 };
}

export async function shootingStats(env: Env, days = 30, drill?: string) {
  const from = addDays(today(env), -days);
  let sql = "SELECT id, date, drill, makes, attempts, notes FROM shooting WHERE date >= ?";
  const args: unknown[] = [from];
  if (drill) { sql += " AND drill = ? COLLATE NOCASE"; args.push(drill); }
  const rows = (await env.DB.prepare(sql + " ORDER BY date DESC, id DESC").bind(...args).all<any>()).results;
  const byDrill: Record<string, { makes: number; attempts: number; pct?: number }> = {};
  for (const r of rows) {
    const d = (byDrill[r.drill] ||= { makes: 0, attempts: 0 });
    d.makes += r.makes; d.attempts += r.attempts;
  }
  for (const d of Object.values(byDrill)) d.pct = Math.round((d.makes / d.attempts) * 1000) / 10;
  return { since: from, totals: byDrill, entries: rows };
}

export async function addJumpTest(env: Env, p: { date: string; standing_reach_cm: number; best_reach_cm: number; notes?: string }) {
  const sr = num(p.standing_reach_cm), br = num(p.best_reach_cm);
  if (!sr || !br || br < sr) throw new UserError("Need standing_reach_cm and best_reach_cm (best reach must be higher).");
  const r = await env.DB.prepare("INSERT INTO jump_tests (date, standing_reach_cm, best_reach_cm, notes) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(p.date, sr, br, p.notes ?? null).first<{ id: number }>();
  return { id: r!.id, date: p.date, vertical_cm: br - sr, cm_to_rim: Math.max(0, 305 - br), cm_to_dunk_zone: Math.max(0, 320 - br) };
}

export async function listJumpTests(env: Env) {
  const rows = (await env.DB.prepare("SELECT * FROM jump_tests ORDER BY date").all<any>()).results;
  return rows.map((r) => ({ ...r, vertical_cm: r.best_reach_cm - r.standing_reach_cm, cm_to_rim: Math.max(0, 305 - r.best_reach_cm), cm_to_dunk_zone: Math.max(0, 320 - r.best_reach_cm) }));
}

export async function addBodyWeight(env: Env, date: string, kg: number) {
  kg = num(kg);
  if (kg < 30 || kg > 250) throw new UserError("Body weight must be in kg (30-250).");
  const r = await env.DB.prepare("INSERT INTO body_weight (date, kg) VALUES (?, ?) RETURNING id").bind(date, num(kg)).first<{ id: number }>();
  return { id: r!.id, date, kg };
}

/* ---------------- weekly summary (for plan-rule checks) ---------------- */

export async function weekSummary(env: Env, date: string) {
  const start = weekStart(date);
  const end = addDays(start, 6);
  const sets = (await env.DB.prepare(
    `SELECT s.date, c.name AS category, e.name AS exercise, s.weight_kg, s.reps, s.height_cm
     FROM sets s JOIN exercises e ON e.id = s.exercise_id JOIN categories c ON c.id = e.category_id
     WHERE s.date BETWEEN ? AND ?`
  ).bind(start, end).all<any>()).results;
  const sessions = (await env.DB.prepare("SELECT date, type, minutes, rpe, notes FROM sessions WHERE date BETWEEN ? AND ?").bind(start, end).all<any>()).results;
  const shots = (await env.DB.prepare("SELECT date, drill, makes, attempts FROM shooting WHERE date BETWEEN ? AND ?").bind(start, end).all<any>()).results;

  const days = [] as any[];
  for (let i = 0; i < 7; i++) {
    const d = addDays(start, i);
    const ds = sets.filter((s) => s.date === d);
    const cats: Record<string, number> = {};
    for (const s of ds) cats[s.category] = (cats[s.category] || 0) + 1;
    const exercises = [...new Set(ds.map((s) => s.exercise))];
    const legs = ds.filter((s) => s.category === "Legs");
    const jumps = ds.filter((s) => s.category === "Jumps");
    days.push({
      date: d,
      weekday: new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
      sets_by_category: cats,
      exercises,
      legs_sets: legs.length,
      legs_top_weight_kg: legs.reduce((m, s) => Math.max(m, s.weight_kg), 0),
      jump_sets: jumps.length,
      jump_contacts: jumps.reduce((m, s) => m + (s.reps || 0), 0),
      sessions: sessions.filter((s) => s.date === d),
      shooting: shots.filter((s) => s.date === d),
      rest_day: !ds.length && !sessions.some((s) => s.date === d && s.type !== "mobility") && !shots.some((s) => s.date === d),
    });
  }
  return {
    week: { start, end },
    note: "Plan rules to check: at least one easy day between heavy legs and hard plyos; no heavy legs the day before hard plyos; max 2 hard plyo/jump days; no hard plyos on court days; 1 full rest day; 3 court, 4 gym, 3 athletic per week.",
    days,
  };
}
