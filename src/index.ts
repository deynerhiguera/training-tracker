import * as db from "./db";
import type { Env } from "./db";
import { handleMcp } from "./mcp";
import * as nut from "./nutrition";
import * as plan from "./plan";
import * as bodyData from "./body";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, X-Api-Key",
};

/** Constant-time string compare. */
function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function authorized(req: Request, env: Env, pathKey?: string): boolean {
  if (!env.API_KEY) return false; // refuse everything until the secret is set
  const h = req.headers.get("Authorization") || "";
  const bearer = h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
  const key = bearer || req.headers.get("X-Api-Key") || pathKey || "";
  return safeEqual(key, env.API_KEY);
}

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: CORS });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    // ---- Claude connector: /mcp (key in Authorization header) or /mcp/<key> ----
    const mcpMatch = path.match(/^\/mcp(?:\/([^/]+))?\/?$/);
    if (mcpMatch) {
      if (!authorized(req, env, mcpMatch[1])) return json({ error: "Unauthorized" }, 401);
      const res = await handleMcp(req, env);
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    }

    // ---- App API ----
    if (path.startsWith("/api/")) {
      if (!authorized(req, env)) return json({ error: "Unauthorized" }, 401);
      try {
        return await api(req, env, url);
      } catch (e: any) {
        if (e instanceof db.UserError) return json({ error: e.message }, 400);
        console.error(e);
        return json({ error: "Server error: " + (e?.message || e) }, 500);
      }
    }

    // ---- The PWA (static files in /public) ----
    return env.ASSETS.fetch(req);
  },
};

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const p = url.pathname.replace(/^\/api/, "");
  const m = req.method;
  const q = (k: string) => url.searchParams.get(k) || undefined;
  const body = async () => (m === "GET" ? {} : ((await req.json().catch(() => ({}))) as any));
  let r: RegExpMatchArray | null;

  if (p === "/ping") return json({ ok: true, today: db.today(env) });
  if (p === "/categories" && m === "GET") return json(await db.listCategories(env));

  if (p === "/exercises" && m === "GET")
    return json(await db.listExercises(env, { category: q("category"), search: q("search"), includeArchived: q("archived") === "1" }));
  if (p === "/exercises" && m === "POST") return json(await db.addExercise(env, await body()), 201);
  if ((r = p.match(/^\/exercises\/(\d+)$/)) && m === "PATCH") return json(await db.updateExercise(env, +r[1], await body()));
  if ((r = p.match(/^\/exercises\/(\d+)\/history$/)) && m === "GET")
    return json(await db.exerciseHistory(env, +r[1], Math.min(Number(q("days") || 10), 200)));

  if ((r = p.match(/^\/day\/([\w-]+)$/)) && m === "GET") return json(await db.getDay(env, db.checkDate(env, r[1])));
  if (p === "/dates" && m === "GET") {
    const to = db.checkDate(env, q("to"));
    const from = q("from") ? db.checkDate(env, q("from")) : db.addDays(to, -45);
    return json(await db.trainingDates(env, from, to));
  }
  if (p === "/week" && m === "GET") return json(await db.weekSummary(env, db.checkDate(env, q("date"))));

  if (p === "/sets" && m === "POST") {
    const b = await body();
    return json(await db.addSets(env, db.checkDate(env, b.date), b.exercise_id ?? b.exercise, b.sets ?? [b], "app"), 201);
  }
  if ((r = p.match(/^\/sets\/(\d+)$/))) {
    if (m === "PATCH") return json(await db.updateSet(env, +r[1], await body()));
    if (m === "DELETE") return json(await db.deleteEntry(env, "set", +r[1]));
  }

  if (p === "/sessions" && m === "POST") {
    const b = await body();
    return json(await db.addSession(env, { ...b, date: db.checkDate(env, b.date) }), 201);
  }
  if (p === "/shooting" && m === "GET") return json(await db.shootingStats(env, Number(q("days") || 90), q("drill")));
  if (p === "/shooting" && m === "POST") {
    const b = await body();
    return json(await db.addShooting(env, { ...b, date: db.checkDate(env, b.date) }), 201);
  }
  if (p === "/jumps" && m === "GET") return json(await db.listJumpTests(env));
  if (p === "/jumps" && m === "POST") {
    const b = await body();
    return json(await db.addJumpTest(env, { ...b, date: db.checkDate(env, b.date) }), 201);
  }
  // ---- workout plan ----
  if ((r = p.match(/^\/plan\/([\w-]+)$/))) {
    if (m === "GET") return json(await plan.getPlan(env, db.checkDate(env, r[1])));
    if (m === "DELETE") return json(await plan.deletePlan(env, db.checkDate(env, r[1])));
  }
  if ((r = p.match(/^\/plan\/sets\/(\d+)\/done$/)) && m === "POST") return json(await plan.completePlanSet(env, +r[1], await body()), 201);

  // ---- water and tape measurements ----
  if ((r = p.match(/^\/water\/([\w-]+)$/)) && m === "GET") return json(await bodyData.waterDay(env, db.checkDate(env, r[1])));
  if (p === "/water" && m === "POST") {
    const b = await body();
    return json(await bodyData.logWater(env, db.checkDate(env, b.date), b));
  }
  if (p === "/water/settings" && m === "PUT") return json(await bodyData.setWaterSettings(env, await body()));
  if (p === "/measures" && m === "GET") return json(await bodyData.listMeasurements(env));
  if (p === "/measures" && m === "POST") {
    const b = await body();
    return json(await bodyData.logMeasurements(env, db.checkDate(env, b.date), b.values), 201);
  }
  if ((r = p.match(/^\/measures\/(\d+)$/)) && m === "DELETE") return json(await bodyData.deleteMeasurement(env, +r[1]));

  // ---- nutrition ----
  if ((r = p.match(/^\/nutrition\/day\/([\w-]+)$/)) && m === "GET") return json(await nut.nutritionDay(env, db.checkDate(env, r[1])));
  if (p === "/nutrition/range" && m === "GET") {
    const to = db.checkDate(env, q("to"));
    const from = q("from") ? db.checkDate(env, q("from")) : db.addDays(to, -6);
    return json(await nut.nutritionRange(env, from, to));
  }
  if (p === "/nutrition/targets" && m === "GET") return json(await nut.getTargets(env));
  if (p === "/nutrition/targets" && m === "PUT") return json(await nut.setTargets(env, await body()));
  if (p === "/nutrition/recent" && m === "GET") return json(await nut.recentMeals(env));
  if (p === "/nutrition/analyze" && m === "POST") return json(await nut.analyzeMeal(env, await body()));
  if (p === "/meals" && m === "POST") {
    const b = await body();
    return json(await nut.addMeal(env, { ...b, date: db.checkDate(env, b.date) }), 201);
  }
  if ((r = p.match(/^\/meals\/(\d+)$/))) {
    if (m === "GET") return json(await nut.getMeal(env, +r[1]));
    if (m === "PATCH") {
      const b = await body();
      if (b.date !== undefined) b.date = db.checkDate(env, b.date);
      return json(await nut.updateMeal(env, +r[1], b));
    }
    if (m === "DELETE") return json(await nut.deleteMeal(env, +r[1]));
  }
  if (p === "/weight" && m === "GET") return json(await nut.weightTrend(env, Math.min(Number(q("days") || 90), 730)));
  if (p === "/weight" && m === "POST") {
    const b = await body();
    return json(await db.addBodyWeight(env, db.checkDate(env, b.date), b.kg), 201);
  }

  if ((r = p.match(/^\/(session|shooting|jump_test|body_weight)\/(\d+)$/)) && m === "DELETE")
    return json(await db.deleteEntry(env, r[1], +r[2]));

  return json({ error: "Not found" }, 404);
}
