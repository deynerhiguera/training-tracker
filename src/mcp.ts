// Minimal stateless MCP server (Streamable HTTP, JSON responses) for Claude custom connectors.
import * as db from "./db";
import type { Env } from "./db";
import * as nut from "./nutrition";
import * as plan from "./plan";
import * as body from "./body";

const SERVER_INFO = { name: "training-tracker", version: "1.0.0" };
const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `A personal training log (gym, plyometrics/jumps, basketball court sessions, shooting, vertical jump tests).
Dates are YYYY-MM-DD in the user's local time; omit date for today. Weights are kg.
Before logging, use list_exercises if unsure of the exact exercise name; create missing ones with add_exercise.
When the user asks for a routine or is about to train, save it with plan_workout (not log_sets): the app shows it as a checklist, and each ticked set is logged with its rest timer. Use get_plan to see progress and adjust what is left. Use log_sets only for work already done.
Water is counted in bottles (log_water); get_nutrition_day includes it, so remind the user when behind.
Tape measurements in cm go in log_measurements; get_measurements shows the trend.
Use get_week_summary to check the plan rules (easy day between heavy legs and hard plyos, max 2 hard plyo days, no plyos on court days, 1 rest day).
Nutrition: when the user sends a food photo or describes a meal, estimate each food (cooked grams, kcal, protein, carbs, fat; include oils and sauces), show the estimate briefly, then log it with log_meal. Use get_nutrition_day to say what is left for the day, and get_body_weight for the trend (7-day average).`;

const setSchema = {
  type: "object",
  properties: {
    weight_kg: { type: "number", description: "Load in kg (0 for bodyweight)" },
    reps: { type: "integer" },
    seconds: { type: "integer", description: "For timed exercises (plank, isometrics)" },
    distance_m: { type: "number" },
    height_cm: { type: "number", description: "Jump/box height in cm" },
    comment: { type: "string" },
  },
};

const mealItemSchema = {
  type: "object",
  required: ["food", "grams", "kcal", "protein_g", "carbs_g", "fat_g"],
  properties: {
    food: { type: "string" },
    grams: { type: "number", description: "Cooked/edible weight in grams" },
    kcal: { type: "number" },
    protein_g: { type: "number" },
    carbs_g: { type: "number" },
    fat_g: { type: "number" },
  },
};

const dateProp = { type: "string", description: "YYYY-MM-DD, 'today' or 'yesterday'. Default today." };

type Tool = { name: string; description: string; inputSchema: any; readOnly?: boolean; run: (env: Env, a: any) => Promise<unknown> };

const TOOLS: Tool[] = [
  {
    name: "list_exercises",
    description: "List exercises (id, name, category, kind, last time done). Filter by category or search text.",
    readOnly: true,
    inputSchema: { type: "object", properties: { category: { type: "string" }, search: { type: "string" }, include_archived: { type: "boolean" } } },
    run: (env, a) => db.listExercises(env, { category: a.category, search: a.search, includeArchived: a.include_archived }),
  },
  {
    name: "list_categories",
    description: "List exercise categories.",
    readOnly: true,
    inputSchema: { type: "object", properties: {} },
    run: (env) => db.listCategories(env),
  },
  {
    name: "add_exercise",
    description: "Create a new exercise. kind: weight_reps (default), reps, time, distance, height.",
    inputSchema: {
      type: "object",
      required: ["name", "category"],
      properties: { name: { type: "string" }, category: { type: "string", description: "e.g. Legs, Jumps, Chest" }, kind: { type: "string", enum: [...db.KINDS] }, notes: { type: "string" } },
    },
    run: (env, a) => db.addExercise(env, a),
  },
  {
    name: "update_exercise",
    description: "Rename an exercise, change its category/kind/notes, or archive it.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "integer" }, name: { type: "string" }, category: { type: "string" }, kind: { type: "string", enum: [...db.KINDS] }, notes: { type: "string" }, archived: { type: "boolean" } },
    },
    run: (env, a) => db.updateExercise(env, a.id, a),
  },
  {
    name: "log_sets",
    description: "Log sets for one or more exercises on a date. Example: quarter squat 100 kg 3x5 -> three sets {weight_kg:100, reps:5}.",
    inputSchema: {
      type: "object",
      required: ["entries"],
      properties: {
        date: dateProp,
        entries: {
          type: "array",
          items: {
            type: "object",
            required: ["exercise", "sets"],
            properties: { exercise: { type: ["string", "integer"], description: "Exact exercise name or id" }, sets: { type: "array", items: setSchema } },
          },
        },
      },
    },
    run: async (env, a) => {
      const date = db.checkDate(env, a.date);
      // resolve every exercise first so a typo doesn't leave a half-logged workout
      for (const e of a.entries || []) await db.resolveExercise(env, e.exercise);
      const out = [];
      for (const e of a.entries) out.push(await db.addSets(env, date, e.exercise, e.sets, "claude"));
      return { logged: out };
    },
  },
  {
    name: "plan_workout",
    description: "Put a workout in the app as a checklist to do set by set (not yet logged). Replaces the sets still pending on that date and keeps the ones already done, so when adjusting mid-workout send only what is left.",
    inputSchema: {
      type: "object",
      required: ["exercises"],
      properties: {
        date: dateProp,
        title: { type: "string", description: "e.g. Heavy legs" },
        notes: { type: "string", description: "Short coaching note shown on the workout screen" },
        exercises: {
          type: "array",
          description: "In the order to do them",
          items: {
            type: "object",
            required: ["exercise", "sets"],
            properties: {
              exercise: { type: ["string", "integer"], description: "Exact exercise name or id" },
              rest_seconds: { type: "integer", description: "Rest after each set, used by the app's timer (default 90)" },
              note: { type: "string", description: "Cue for this exercise" },
              sets: { type: "array", items: setSchema, description: "One object per set, with the target values" },
            },
          },
        },
      },
    },
    run: (env, a) => plan.savePlan(env, db.checkDate(env, a.date), a),
  },
  {
    name: "get_plan",
    description: "The planned workout for a date with progress: which sets are done and what was actually done.",
    readOnly: true,
    inputSchema: { type: "object", properties: { date: dateProp } },
    run: (env, a) => plan.getPlan(env, db.checkDate(env, a.date)),
  },
  {
    name: "delete_plan",
    description: "Remove the planned workout for a date. Sets already logged stay.",
    inputSchema: { type: "object", properties: { date: dateProp } },
    run: (env, a) => plan.deletePlan(env, db.checkDate(env, a.date)),
  },
  {
    name: "update_set",
    description: "Edit a logged set by id (ids come from get_day or get_history).",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "integer" }, date: { type: "string" }, ...setSchema.properties } },
    run: (env, a) => db.updateSet(env, a.id, a),
  },
  {
    name: "delete_entry",
    description: "Delete one entry by id. type: set, session, shooting, jump_test, body_weight, meal.",
    inputSchema: { type: "object", required: ["type", "id"], properties: { type: { type: "string", enum: ["set", "session", "shooting", "jump_test", "body_weight", "meal"] }, id: { type: "integer" } } },
    run: (env, a) => (a.type === "meal" ? nut.deleteMeal(env, a.id) : db.deleteEntry(env, a.type, a.id)),
  },
  {
    name: "get_day",
    description: "Everything logged on a date: sets grouped by exercise, sessions, shooting, jump tests.",
    readOnly: true,
    inputSchema: { type: "object", properties: { date: dateProp } },
    run: (env, a) => db.getDay(env, db.checkDate(env, a.date)),
  },
  {
    name: "get_training_dates",
    description: "Which dates had training (and which categories) in a range. Default last 30 days.",
    readOnly: true,
    inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } } },
    run: (env, a) => {
      const to = db.checkDate(env, a.to);
      const from = a.from ? db.checkDate(env, a.from) : db.addDays(to, -30);
      return db.trainingDates(env, from, to);
    },
  },
  {
    name: "get_history",
    description: "History of one exercise: last N training days with sets, plus records (max weight, best estimated 1RM, etc.).",
    readOnly: true,
    inputSchema: { type: "object", required: ["exercise"], properties: { exercise: { type: ["string", "integer"] }, days: { type: "integer", description: "How many past training days (default 10)" } } },
    run: (env, a) => db.exerciseHistory(env, a.exercise, Math.min(a.days || 10, 100)),
  },
  {
    name: "get_week_summary",
    description: "Day-by-day summary of the week (Mon-Sun) containing a date: categories, leg load, jump contacts, court sessions, shooting, rest days. Use it to check the plan rules.",
    readOnly: true,
    inputSchema: { type: "object", properties: { date: dateProp } },
    run: (env, a) => db.weekSummary(env, db.checkDate(env, a.date)),
  },
  {
    name: "log_session",
    description: "Log a training session: court (basketball), gym, athletic (plyos/jumps/isometrics), mobility or other. Optional minutes, RPE 1-10, notes.",
    inputSchema: {
      type: "object",
      required: ["type"],
      properties: { date: dateProp, type: { type: "string", enum: [...db.SESSION_TYPES] }, minutes: { type: "integer" }, rpe: { type: "integer" }, notes: { type: "string" } },
    },
    run: (env, a) => db.addSession(env, { ...a, date: db.checkDate(env, a.date) }),
  },
  {
    name: "log_shooting",
    description: "Log a shooting drill as makes/attempts, e.g. Free throws 38/50, Spot-ups 62/100.",
    inputSchema: {
      type: "object",
      required: ["drill", "makes", "attempts"],
      properties: { date: dateProp, drill: { type: "string" }, makes: { type: "integer" }, attempts: { type: "integer" }, notes: { type: "string" } },
    },
    run: (env, a) => db.addShooting(env, { ...a, date: db.checkDate(env, a.date) }),
  },
  {
    name: "get_shooting_stats",
    description: "Shooting percentages per drill over the last N days (default 30), with entries.",
    readOnly: true,
    inputSchema: { type: "object", properties: { days: { type: "integer" }, drill: { type: "string" } } },
    run: (env, a) => db.shootingStats(env, a.days || 30, a.drill),
  },
  {
    name: "log_jump_test",
    description: "Log a vertical jump test: standing reach and best jump reach in cm. Returns vertical and cm left to the rim (305) and dunk zone (~320).",
    inputSchema: {
      type: "object",
      required: ["standing_reach_cm", "best_reach_cm"],
      properties: { date: dateProp, standing_reach_cm: { type: "number" }, best_reach_cm: { type: "number" }, notes: { type: "string" } },
    },
    run: (env, a) => db.addJumpTest(env, { ...a, date: db.checkDate(env, a.date) }),
  },
  {
    name: "get_jump_tests",
    description: "All vertical jump tests over time.",
    readOnly: true,
    inputSchema: { type: "object", properties: {} },
    run: (env) => db.listJumpTests(env),
  },
  {
    name: "log_body_weight",
    description: "Log body weight in kg.",
    inputSchema: { type: "object", required: ["kg"], properties: { date: dateProp, kg: { type: "number" } } },
    run: (env, a) => db.addBodyWeight(env, db.checkDate(env, a.date), a.kg),
  },
  {
    name: "get_body_weight",
    description: "Body weight trend: daily weights with 7-day average, latest average and change over 28 days.",
    readOnly: true,
    inputSchema: { type: "object", properties: { days: { type: "integer", description: "How far back (default 90)" } } },
    run: (env, a) => nut.weightTrend(env, Math.min(a.days || 90, 730)),
  },
  {
    name: "log_meal",
    description: "Log a meal with its foods. Each item: food, grams (cooked/edible weight), kcal, protein_g, carbs_g, fat_g. Estimate from a photo or description when no numbers are given.",
    inputSchema: {
      type: "object",
      required: ["items"],
      properties: {
        date: dateProp,
        name: { type: "string", description: "e.g. Breakfast, Lunch, Post-workout shake" },
        notes: { type: "string" },
        items: { type: "array", items: mealItemSchema },
      },
    },
    run: (env, a) => nut.addMeal(env, { ...a, date: db.checkDate(env, a.date), source: "claude" }),
  },
  {
    name: "update_meal",
    description: "Edit a logged meal by id: rename, move date, or replace its items (send the full new item list).",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "integer" }, date: { type: "string" }, name: { type: "string" }, notes: { type: "string" }, items: { type: "array", items: mealItemSchema } },
    },
    run: (env, a) => nut.updateMeal(env, a.id, { ...a, date: a.date !== undefined ? db.checkDate(env, a.date) : undefined }),
  },
  {
    name: "get_nutrition_day",
    description: "Meals and items logged on a date, totals vs daily targets, what is left, water bottles, and that day's body weight.",
    readOnly: true,
    inputSchema: { type: "object", properties: { date: dateProp } },
    run: async (env, a) => {
      const date = db.checkDate(env, a.date);
      const [food, water] = await Promise.all([nut.nutritionDay(env, date), body.waterDay(env, date)]);
      return { ...food, water };
    },
  },
  {
    name: "log_water",
    description: "Water in bottles. add: bottles to add to the day (negative to correct), or bottles: set the day's total.",
    inputSchema: { type: "object", properties: { date: dateProp, add: { type: "number" }, bottles: { type: "number" } } },
    run: (env, a) => body.logWater(env, db.checkDate(env, a.date), a),
  },
  {
    name: "set_water_goal",
    description: "Change the bottle size (ml) and/or daily goal in bottles.",
    inputSchema: { type: "object", properties: { bottle_ml: { type: "integer" }, goal_bottles: { type: "number" } } },
    run: (env, a) => body.setWaterSettings(env, a),
  },
  {
    name: "log_measurements",
    description: "Save tape measurements in cm (right side for arm, forearm, thigh, calf). Same day and body part replaces the value.",
    inputSchema: {
      type: "object",
      required: ["values"],
      properties: { date: dateProp, values: { type: "object", properties: Object.fromEntries(body.SITES.map((s) => [s, { type: "number" }])) } },
    },
    run: (env, a) => body.logMeasurements(env, db.checkDate(env, a.date), a.values),
  },
  {
    name: "get_measurements",
    description: "All tape measurements over time (cm).",
    readOnly: true,
    inputSchema: { type: "object", properties: {} },
    run: (env) => body.listMeasurements(env),
  },
  {
    name: "get_nutrition_summary",
    description: "Daily kcal/protein/carbs/fat over a date range (default last 7 days), averages on logged days, and days hitting targets.",
    readOnly: true,
    inputSchema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } } },
    run: (env, a) => {
      const to = db.checkDate(env, a.to);
      const from = a.from ? db.checkDate(env, a.from) : db.addDays(to, -6);
      return nut.nutritionRange(env, from, to);
    },
  },
  {
    name: "get_recent_meals",
    description: "Recent distinct meals with items and totals (last 45 days). Useful to re-log a usual meal.",
    readOnly: true,
    inputSchema: { type: "object", properties: {} },
    run: (env) => nut.recentMeals(env),
  },
  {
    name: "set_nutrition_targets",
    description: "Change daily targets (any of kcal, protein_g, carbs_g, fat_g).",
    inputSchema: { type: "object", properties: { kcal: { type: "number" }, protein_g: { type: "number" }, carbs_g: { type: "number" }, fat_g: { type: "number" } } },
    run: (env, a) => nut.setTargets(env, a),
  },
];

const toolList = TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  inputSchema: t.inputSchema,
  annotations: { readOnlyHint: !!t.readOnly, destructiveHint: t.name === "delete_entry" || t.name === "delete_plan" },
}));

type RpcReq = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: any };

async function handleOne(env: Env, msg: RpcReq): Promise<object | null> {
  const isNotification = msg.id === undefined || msg.id === null;
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });

  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return ok({
        protocolVersion: SUPPORTED.includes(asked) ? asked : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: env.PROFILE ? `${INSTRUCTIONS}\nAbout the user: ${env.PROFILE}` : INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: toolList });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return err(-32602, `Unknown tool: ${msg.params?.name}`);
      try {
        const data = await tool.run(env, msg.params?.arguments || {});
        return ok({ content: [{ type: "text", text: JSON.stringify(data, null, 1) }] });
      } catch (e: any) {
        const text = e instanceof db.UserError ? e.message : `Server error: ${e?.message || e}`;
        return ok({ content: [{ type: "text", text }], isError: true });
      }
    }
    case "resources/list":
      return ok({ resources: [] });
    case "prompts/list":
      return ok({ prompts: [] });
    default:
      if (isNotification) return null; // notifications/initialized etc.
      return err(-32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcp(req: Request, env: Env): Promise<Response> {
  if (req.method === "GET") {
    // No server-initiated stream in this stateless server.
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }
  if (req.method === "DELETE") return new Response(null, { status: 204 });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const msgs: RpcReq[] = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(msgs.map((m) => handleOne(env, m)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? out : out[0]);
}
