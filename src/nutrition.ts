// Nutrition: meals, daily targets, body weight trend, and photo/text meal analysis (OpenAI API).
import { UserError, addDays, today, type Env } from "./db";

export interface ItemInput { food: string; grams?: number; kcal?: number; protein_g?: number; carbs_g?: number; fat_g?: number }
export interface Totals { kcal: number; protein_g: number; carbs_g: number; fat_g: number }

const MACROS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
const r1 = (n: number) => Math.round(n * 10) / 10;

function nonNeg(v: unknown, field: string): number {
  if (v === undefined || v === null || v === "") return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new UserError(`Bad ${field}: ${v}`);
  return n;
}

function cleanItems(items: ItemInput[]): Required<ItemInput>[] {
  if (!Array.isArray(items) || !items.length) throw new UserError("A meal needs at least one food item.");
  return items.map((it) => {
    const food = String(it?.food ?? "").trim();
    if (!food) throw new UserError("Every item needs a food name.");
    const out: any = { food, grams: nonNeg(it.grams, "grams") };
    for (const k of MACROS) out[k] = nonNeg(it[k], k);
    // fill kcal from macros when left out
    if (!out.kcal && (out.protein_g || out.carbs_g || out.fat_g)) out.kcal = Math.round(out.protein_g * 4 + out.carbs_g * 4 + out.fat_g * 9);
    return out;
  });
}

function sum(items: Totals[]): Totals {
  const t = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  for (const it of items) for (const k of MACROS) t[k] += Number(it[k]) || 0;
  for (const k of MACROS) t[k] = k === "kcal" ? Math.round(t[k]) : r1(t[k]);
  return t;
}

/* ---------------- targets ---------------- */

export async function getTargets(env: Env): Promise<Totals> {
  const row = await env.DB.prepare("SELECT kcal, protein_g, carbs_g, fat_g FROM nutrition_targets WHERE id = 1").first<Totals>();
  return row || { kcal: 3300, protein_g: 150, carbs_g: 450, fat_g: 80 };
}

export async function setTargets(env: Env, p: Partial<Totals>) {
  const cur = await getTargets(env);
  const next: any = { ...cur };
  let changed = false;
  for (const k of MACROS) if (p[k] !== undefined && p[k] !== null) { next[k] = nonNeg(p[k], k); changed = true; }
  if (!changed) throw new UserError("Give at least one of kcal, protein_g, carbs_g, fat_g.");
  await env.DB.prepare(
    `INSERT INTO nutrition_targets (id, kcal, protein_g, carbs_g, fat_g, updated_at) VALUES (1, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(id) DO UPDATE SET kcal = excluded.kcal, protein_g = excluded.protein_g, carbs_g = excluded.carbs_g, fat_g = excluded.fat_g, updated_at = excluded.updated_at`
  ).bind(next.kcal, next.protein_g, next.carbs_g, next.fat_g).run();
  return next as Totals;
}

/* ---------------- meals ---------------- */

export async function addMeal(env: Env, p: { date: string; name?: string; notes?: string; items: ItemInput[]; source?: string }) {
  const items = cleanItems(p.items);
  const name = (p.name || "").trim() || "Meal";
  const source = ["app", "photo", "claude"].includes(p.source || "") ? p.source! : "app";
  const meal = await env.DB.prepare("INSERT INTO meals (date, name, notes, source) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(p.date, name, p.notes ?? null, source).first<{ id: number }>();
  await insertItems(env, meal!.id, items);
  return { id: meal!.id, date: p.date, name, items, totals: sum(items) };
}

async function insertItems(env: Env, mealId: number, items: Required<ItemInput>[]) {
  const stmt = env.DB.prepare("INSERT INTO meal_items (meal_id, food, grams, kcal, protein_g, carbs_g, fat_g) VALUES (?, ?, ?, ?, ?, ?, ?)");
  await env.DB.batch(items.map((it) => stmt.bind(mealId, it.food, it.grams, it.kcal, it.protein_g, it.carbs_g, it.fat_g)));
}

export async function updateMeal(env: Env, id: number, p: { date?: string; name?: string; notes?: string; items?: ItemInput[] }) {
  const exists = await env.DB.prepare("SELECT id FROM meals WHERE id = ?").bind(id).first();
  if (!exists) throw new UserError(`No meal with id ${id}.`);
  const fields: string[] = [], args: unknown[] = [];
  if (p.date !== undefined) { fields.push("date = ?"); args.push(p.date); }
  if (p.name !== undefined) { fields.push("name = ?"); args.push(p.name.trim() || "Meal"); }
  if (p.notes !== undefined) { fields.push("notes = ?"); args.push(p.notes); }
  if (fields.length) await env.DB.prepare(`UPDATE meals SET ${fields.join(", ")} WHERE id = ?`).bind(...args, id).run();
  if (p.items !== undefined) {
    const items = cleanItems(p.items);
    await env.DB.prepare("DELETE FROM meal_items WHERE meal_id = ?").bind(id).run();
    await insertItems(env, id, items);
  }
  if (!fields.length && p.items === undefined) throw new UserError("Nothing to update.");
  return getMeal(env, id);
}

export async function deleteMeal(env: Env, id: number) {
  const [, r] = await env.DB.batch([
    env.DB.prepare("DELETE FROM meal_items WHERE meal_id = ?").bind(id),
    env.DB.prepare("DELETE FROM meals WHERE id = ?").bind(id),
  ]);
  if (!r.meta.changes) throw new UserError(`No meal with id ${id}.`);
  return { ok: true, deleted: "meal", id };
}

async function mealsBetween(env: Env, from: string, to: string) {
  const meals = (await env.DB.prepare("SELECT id, date, name, notes, source FROM meals WHERE date BETWEEN ? AND ? ORDER BY date, id").bind(from, to).all<any>()).results;
  if (!meals.length) return [];
  const items = (await env.DB.prepare(
    `SELECT i.id, i.meal_id, i.food, i.grams, i.kcal, i.protein_g, i.carbs_g, i.fat_g
     FROM meal_items i JOIN meals m ON m.id = i.meal_id WHERE m.date BETWEEN ? AND ? ORDER BY i.id`
  ).bind(from, to).all<any>()).results;
  return meals.map((m) => {
    const its = items.filter((i) => i.meal_id === m.id).map(({ meal_id, ...rest }) => rest);
    return { ...m, items: its, totals: sum(its) };
  });
}

export async function getMeal(env: Env, id: number) {
  const m = await env.DB.prepare("SELECT date FROM meals WHERE id = ?").bind(id).first<{ date: string }>();
  if (!m) throw new UserError(`No meal with id ${id}.`);
  return (await mealsBetween(env, m.date, m.date)).find((x) => x.id === id);
}

export async function nutritionDay(env: Env, date: string) {
  const [meals, targets, weight] = await Promise.all([
    mealsBetween(env, date, date),
    getTargets(env),
    env.DB.prepare("SELECT id, kg FROM body_weight WHERE date = ? ORDER BY id DESC LIMIT 1").bind(date).first<any>(),
  ]);
  const totals = sum(meals.map((m) => m.totals));
  const remaining: any = {};
  for (const k of MACROS) remaining[k] = k === "kcal" ? Math.round(targets[k] - totals[k]) : r1(targets[k] - totals[k]);
  return { date, totals, targets, remaining, meals, body_weight: weight || null };
}

/** Per-day totals over a range plus averages over the days that have food logged. */
export async function nutritionRange(env: Env, from: string, to: string) {
  const [meals, targets] = await Promise.all([mealsBetween(env, from, to), getTargets(env)]);
  const days: any[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const dm = meals.filter((m) => m.date === d);
    days.push({ date: d, meals: dm.length, ...sum(dm.map((m) => m.totals)) });
  }
  const logged = days.filter((d) => d.meals > 0);
  const avg: any = {};
  for (const k of MACROS) avg[k] = logged.length ? r1(logged.reduce((s, d) => s + d[k], 0) / logged.length) : 0;
  const hit = (k: keyof Totals, pct: number) => logged.filter((d) => d[k] >= targets[k] * pct).length;
  return {
    from, to, targets, days_logged: logged.length, average_on_logged_days: avg,
    days_hitting: { kcal_90pct: hit("kcal", 0.9), protein_90pct: hit("protein_g", 0.9) },
    days,
  };
}

/** Recent distinct meals (by name + foods) to repeat with one tap. */
export async function recentMeals(env: Env, limit = 12) {
  const from = addDays(today(env), -45);
  const meals = (await mealsBetween(env, from, today(env))).reverse();
  const seen = new Set<string>();
  const out: any[] = [];
  for (const m of meals) {
    const key = m.name.toLowerCase() + "|" + m.items.map((i: any) => i.food.toLowerCase()).sort().join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: m.id, name: m.name, last_date: m.date, items: m.items.map(({ id, ...rest }: any) => rest), totals: m.totals });
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------------- body weight ---------------- */

/** Daily weights (mean of that day's entries) with a 7-day rolling average. */
export async function weightTrend(env: Env, days = 90) {
  const from = addDays(today(env), -days);
  const rows = (await env.DB.prepare("SELECT id, date, kg FROM body_weight WHERE date >= ? ORDER BY date, id").bind(from).all<any>()).results;
  const byDay = new Map<string, number[]>();
  for (const r of rows) byDay.set(r.date, [...(byDay.get(r.date) || []), r.kg]);
  const daily = [...byDay.entries()].map(([date, v]) => ({ date, kg: r1(v.reduce((a, b) => a + b, 0) / v.length) }));
  const withAvg = daily.map((d) => {
    const win = daily.filter((x) => x.date > addDays(d.date, -7) && x.date <= d.date);
    return { ...d, avg7: r1(win.reduce((s, x) => s + x.kg, 0) / win.length) };
  });
  const last = withAvg[withAvg.length - 1];
  const monthAgo = [...withAvg].reverse().find((d) => last && d.date <= addDays(last.date, -28));
  return {
    entries: rows.slice(-20).reverse(),
    daily: withAvg,
    latest_avg7: last?.avg7 ?? null,
    change_28d_kg: last && monthAgo ? r1(last.avg7 - monthAgo.avg7) : null,
    goal_note: "Lean gain target: +0.25 to +0.5 kg per month on the 7-day average. If flat for 3 weeks, add ~200 kcal/day.",
  };
}

/* ---------------- photo / text meal analysis (OpenAI API) ---------------- */

export interface MealEstimate {
  meal_name: string;
  items: { food: string; grams: number; kcal: number; protein_g: number; carbs_g: number; fat_g: number }[];
  confidence: "low" | "medium" | "high";
  notes: string;
}

const num_ = { type: "number" };
const ESTIMATE_SCHEMA = {
  type: "object",
  properties: {
    meal_name: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { food: { type: "string" }, grams: num_, kcal: num_, protein_g: num_, carbs_g: num_, fat_g: num_ },
        required: ["food", "grams", "kcal", "protein_g", "carbs_g", "fat_g"],
        additionalProperties: false,
      },
    },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    notes: { type: "string" },
  },
  required: ["meal_name", "items", "confidence", "notes"],
  additionalProperties: false,
};

const SYSTEM = `You estimate the nutrition of a meal for an athlete's food log (details about the athlete may follow).
Return one item per distinct food, with the edible cooked weight in grams and its kcal, protein, carbs and fat for that weight.
- Use typical Colombian and Latin American foods when they fit (arepa, arroz, frijoles, plátano maduro, patacón, huevo, carne asada, pollo, papa criolla, aguacate, queso campesino, bocadillo, panela, avena, etc.).
- Judge portions from plates, cutlery, hands and packaging. When a label is readable, use it.
- Include cooking oil, butter, sauces and drinks you can see or that the dish normally contains, as separate items.
- Use realistic food-database values (USDA or Colombian tables). kcal should roughly equal 4*protein + 4*carbs + 9*fat.
- meal_name: short, in English (e.g. "Breakfast: arepa, eggs and coffee").
- notes: one short sentence on what was hardest to judge, so the user knows which grams to check.
- When the user describes the meal or sends a correction, trust it over what the photo seems to show (the user may write in Spanish; keep food names in English, adding the Spanish name in parentheses when useful, e.g. "Cassava (yuca)"). Use the photo for portion sizes.
- For homemade dishes the user lists ingredients for (e.g. a pancake made with banana and oats), estimate from those ingredients.
If the image has no food, return an empty items list and say so in notes.`;

export async function analyzeMeal(env: Env, p: { image?: string; media_type?: string; text?: string }): Promise<MealEstimate> {
  if (!env.OPENAI_API_KEY) {
    throw new UserError("Photo analysis isn't set up yet: add the OPENAI_API_KEY secret (see README). Meanwhile, send the photo to Claude in chat and it will log it.");
  }
  if (!p.image && !p.text?.trim()) throw new UserError("Send a photo or describe the meal.");
  const content: any[] = [];
  if (p.image) {
    const mt = p.media_type || "image/jpeg";
    if (!["image/jpeg", "image/png", "image/webp"].includes(mt)) throw new UserError("Use a JPEG, PNG or WebP photo.");
    const data = p.image.replace(/^data:[^,]+,/, "");
    if (data.length > 7_000_000) throw new UserError("Photo too large. Try again (the app shrinks photos automatically).");
    content.push({ type: "input_image", image_url: `data:${mt};base64,${data}`, detail: "auto" });
  }
  content.push({
    type: "input_text",
    text: p.text?.trim() ? `${p.image ? "Notes from me about this meal" : "My meal"}: ${p.text.trim().slice(0, 1000)}` : "Estimate this meal.",
  });

  const res = await fetch((env.OPENAI_BASE_URL || "https://api.openai.com/v1") + "/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: env.OPENAI_MODEL || "gpt-6-luna",
      reasoning: { effort: "low" },
      max_output_tokens: 8000,
      store: false,
      input: [
        { role: "system", content: env.PROFILE ? `${SYSTEM}\nAbout the athlete: ${env.PROFILE}` : SYSTEM },
        { role: "user", content },
      ],
      text: { format: { type: "json_schema", name: "meal_estimate", schema: ESTIMATE_SCHEMA, strict: true } },
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    if (res.status === 401) throw new UserError("The OPENAI_API_KEY secret is wrong. Set it again with wrangler secret put.");
    if (res.status === 429) throw new UserError("OpenAI says: " + msg + " (out of credit or too many requests).");
    throw new UserError("OpenAI error: " + msg);
  }
  let text = "", refusal = "";
  for (const item of data.output || []) {
    if (item.type !== "message") continue;
    for (const c of item.content || []) {
      if (c.type === "output_text") text += c.text;
      if (c.type === "refusal") refusal += c.refusal;
    }
  }
  if (refusal) throw new UserError("The model couldn't analyze this one. Try another photo or type the meal.");
  if (data.status === "incomplete" || !text) throw new UserError("Couldn't get an estimate. Try again.");
  let out: MealEstimate;
  try { out = JSON.parse(text); } catch { throw new UserError("Couldn't read the estimate. Try again."); }
  out.items = (out.items || []).map((it) => ({
    food: it.food, grams: Math.round(it.grams), kcal: Math.round(it.kcal),
    protein_g: r1(it.protein_g), carbs_g: r1(it.carbs_g), fat_g: r1(it.fat_g),
  }));
  return out;
}
