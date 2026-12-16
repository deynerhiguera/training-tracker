// Training Tracker PWA. Plain JavaScript, no build step.
"use strict";

/* ============ helpers ============ */
const $ = (s) => document.querySelector(s);
const view = $("#view");
const show = (...kids) => view.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false && k !== ""));
const topEl = $("#top");

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") {
      for (const [sk, sv] of Object.entries(v)) {
        if (sk.startsWith("--")) el.style.setProperty(sk, sv); // CSS variables need setProperty
        else el.style[sk] = sv;
      }
    }
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

const KEY = "tt_api_key";
async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    method: opts.method || "GET",
    headers: { Authorization: "Bearer " + localStorage.getItem(KEY), "Content-Type": "application/json" },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { localStorage.removeItem(KEY); location.hash = "#/setup"; throw new Error("Wrong key"); }
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = err ? "err" : ""; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
}

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return iso(d); };
function niceDate(s) {
  const t = todayIso();
  if (s === t) return "Today";
  if (s === addDays(t, -1)) return "Yesterday";
  if (s === addDays(t, 1)) return "Tomorrow";
  return new Date(s + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
}
const kg = (n) => (Math.round(n * 100) / 100).toString();
const mmss = (s) => `${Math.floor(s / 60)}:${pad(s % 60)}`;

function fmtSet(kind, s) {
  switch (kind) {
    case "time": return mmss(s.seconds) + (s.weight_kg ? ` · ${kg(s.weight_kg)} kg` : "");
    case "distance": return `${kg(s.distance_m)} m` + (s.seconds ? ` · ${mmss(s.seconds)}` : "");
    case "height": return `${kg(s.height_cm)} cm` + (s.reps ? ` × ${s.reps}` : "");
    case "reps": return `${s.reps} reps` + (s.weight_kg ? ` · ${kg(s.weight_kg)} kg` : "");
    default: return s.weight_kg ? `${kg(s.weight_kg)} kg × ${s.reps}` : `BW × ${s.reps}`;
  }
}

function header(title, left, right) {
  topEl.replaceChildren(left || h("span", { style: { width: "40px" } }), h("h1", {}, title), right || h("span", { style: { width: "40px" } }));
}
const iconBtn = (txt, onclick, label) => h("button", { class: "icon", onclick, "aria-label": label || txt }, txt);
const back = () => iconBtn("‹", () => history.back(), "Back");

// small cache so screens feel instant
const cache = { exercises: null, categories: null };
async function exercises(force) {
  if (!cache.exercises || force) cache.exercises = await api("/exercises");
  return cache.exercises;
}
async function categories() {
  if (!cache.categories) cache.categories = await api("/categories");
  return cache.categories;
}

/* ============ rest timer ============ */
// In the Android app the timer is native: it lives in the notification bar and rings even if the app is closed.
// In a plain browser it falls back to the on-screen bar below.
const RT = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.RestTimer;
const TIMER = "tt_timer";
const timer = { end: 0, id: 0, label: "", secs: Number(localStorage.getItem("tt_rest") || 90) };
const webSound = () => ({ volume: 100, duration: 10, vibrate: true, ...JSON.parse(localStorage.getItem("tt_sound") || "{}") });

async function startTimer(secs = timer.secs, label = "") {
  if (!secs) return;
  if (RT) {
    try {
      const state = await RT.askPermission();
      await RT.start({ seconds: secs, label });
      if (state.notifications) return toast(`Rest ${mmss(secs)} · in your notifications`);
      toast("Allow notifications to see the timer there", true);
    } catch (e) { toast("Timer: " + e.message, true); }
  }
  runBar(Date.now() + secs * 1000, label);
}

function runBar(end, label) {
  timer.end = end; timer.label = label;
  clearInterval(timer.id);
  const el = $("#timer");
  el.hidden = false; el.className = "";
  const save = () => localStorage.setItem(TIMER, JSON.stringify({ end: timer.end, label }));
  const time = h("b");
  el.replaceChildren(
    h("span", {}, "⏱"), time,
    h("button", { onclick: () => { timer.end += 30000; save(); tick(); } }, "+30s"),
    h("button", { onclick: stopTimer }, "✕")
  );
  const tick = () => {
    const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
    time.textContent = left ? mmss(left) : "Go!";
    if (left) return;
    clearInterval(timer.id); el.className = "done";
    localStorage.removeItem(TIMER);
    if (!RT) ring(); // the Android app already rings natively
    timer.id = setTimeout(() => { silence(); el.hidden = true; }, webSound().duration * 1000); // leaves the native alarm ringing
  };
  save(); tick();
  if (timer.end > Date.now()) timer.id = setInterval(tick, 500);
}

function stopTimer() {
  clearInterval(timer.id); clearTimeout(timer.id); silence();
  localStorage.removeItem(TIMER);
  $("#timer").hidden = true;
  if (RT) RT.stop();
}

let audioCtx = null, beeps = [];
// Browsers only allow sound after a tap, so unlock the audio on the first one.
addEventListener("pointerdown", () => {
  if (!RT) { audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); }
}, { capture: true });

function ring() {
  const s = webSound();
  silence();
  if (audioCtx) {
    for (let t = 0; t < s.duration; t += 0.5) {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain(), at = audioCtx.currentTime + t;
      osc.type = "square"; osc.frequency.value = t % 1 ? 1320 : 988;
      gain.gain.value = s.volume / 100;
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(at); osc.stop(at + 0.3);
      beeps.push(osc);
    }
  }
  if (s.vibrate && navigator.vibrate) navigator.vibrate(Array(Math.ceil(s.duration)).fill([600, 400]).flat());
}
function silence() {
  beeps.forEach((o) => { try { o.stop(); } catch (e) { /* already stopped */ } });
  beeps = [];
  if (navigator.vibrate) navigator.vibrate(0);
}

// The browser bar survives a reload or the app being closed in the background.
const saved = JSON.parse(localStorage.getItem(TIMER) || "null");
if (saved && saved.end > Date.now()) runBar(saved.end, saved.label);
else localStorage.removeItem(TIMER);

/* ============ screens ============ */

function setupScreen() {
  header("Connect");
  const input = h("input", { type: "password", placeholder: "Your API key", autocomplete: "off" });
  show(
    h("p", {}, "Paste the API key you set with ", h("code", {}, "wrangler secret put API_KEY"), ". It stays on this phone."),
    input, h("div", { class: "spacer" }),
    h("button", {
      class: "btn primary",
      onclick: async () => {
        localStorage.setItem(KEY, input.value.trim());
        try { await api("/ping"); toast("Connected ✔"); location.hash = "#/log"; } catch (e) { toast(e.message, true); }
      },
    }, "Save")
  );
}

/* ---- Notification status ---- */
// Says what is wrong when the timer can't reach the notification bar. Null when all is well.
async function notificationCard() {
  const inApp = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
  if (!inApp) return null;
  const warn = (title, text, button) => h("div", { class: "card", style: { "--c": "var(--bad)" } },
    h("h3", {}, title), h("p", { class: "muted small" }, text), button);
  if (!RT) return warn("Update the app", "This installed version can't show notifications or ring. Install the new Training APK over it.");
  const state = await RT.getState();
  if (state.notifications) return null;
  return warn("Notifications are off", "Without them the rest timer doesn't show in your notification bar.",
    h("button", { class: "btn primary", onclick: async () => {
      const after = await RT.askPermission(); // Android's dialog, while it still offers one
      if (after.notifications) return route();
      if (RT.openSettings) await RT.openSettings();
      else toast("Settings → Apps → Training → Notifications", true);
    } }, "Turn on notifications"));
}

/* ---- Water: bottles per day ---- */
function waterCard(date, first) {
  const card = h("div", { class: "card water" });
  const draw = (w) => {
    const change = async (add) => {
      card.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try { draw(await api("/water", { method: "POST", body: { date, add } })); }
      catch (e) { toast(e.message, true); draw(w); }
    };
    const setting = (key, label) => h("div", {}, h("label", {}, label), h("input", { type: "number", inputmode: "decimal", value: w[key], onchange: async (e) => {
      try { await api("/water/settings", { method: "PUT", body: { [key]: Number(e.target.value) } }); draw(await api(`/water/${date}`)); }
      catch (err) { toast(err.message, true); }
    } }));
    const settings = h("div", { class: "row", hidden: true }, setting("bottle_ml", "Bottle size (ml)"), setting("goal_bottles", "Bottles per day"));
    card.replaceChildren(
      h("h3", {}, "💧 Water", h("small", {}, `${w.bottles} / ${w.goal_bottles} bottles · ${w.liters} L`)),
      h("div", { class: "bar" }, h("i", { style: { width: Math.min(100, (w.bottles / w.goal_bottles) * 100) + "%" } })),
      h("div", { class: "row", style: { marginTop: "10px" } },
        h("button", { class: "btn", style: { flex: "0 0 56px" }, "aria-label": "Remove half a bottle", onclick: () => change(-0.5) }, "−"),
        h("button", { class: "btn", onclick: () => change(0.5) }, "+ ½"),
        h("button", { class: "btn water-add", onclick: () => change(1) }, "+ 1 bottle")),
      h("div", { class: "week" }, w.week.map((d) => h("div", { class: d.bottles >= w.goal_bottles ? "hit" : "" },
        h("b", {}, d.bottles || "·"), h("span", {}, new Date(d.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "narrow" }))))),
      h("button", { class: "link plain", onclick: () => (settings.hidden = !settings.hidden) }, `Bottle ${w.bottle_ml} ml · edit`),
      settings);
  };
  draw(first);
  return card;
}

/* ---- Body: tape measurements (the jump tests are the other half of this tab) ---- */
const SITES = [
  ["waist", "Waist", "At the navel, relaxed"], ["chest", "Chest", "Across the nipples, after breathing out"],
  ["shoulders", "Shoulders", "Around the widest point"], ["arm", "Arm", "Right, flexed, at the peak"],
  ["forearm", "Forearm", "Right, widest point"], ["thigh", "Thigh", "Right, halfway between hip and knee"],
  ["calf", "Calf", "Right, widest point"], ["hips", "Hips", "Around the widest part"], ["neck", "Neck", "Just below the Adam's apple"],
];
const bodyTabs = (on) => h("div", { class: "cats" }, [["body", "📏 Measures"], ["jumps", "🚀 Vertical jump"]].map(([to, label]) =>
  h("button", { class: on === to ? "on" : "", onclick: () => location.replace("#/" + to) }, label)));

async function bodyScreen(site) {
  header("Body");
  const all = await api("/measures");
  const history = (k) => all.filter((m) => m.site === k);
  const diff = (a, b) => { const d = Math.round((a - b) * 10) / 10; return d > 0 ? `+${d}` : String(d); };
  const inputs = {};
  const rows = SITES.map(([k, label, how]) => {
    const past = history(k), last = past[past.length - 1], prev = past[past.length - 2];
    inputs[k] = h("input", { type: "number", inputmode: "decimal", step: "0.1", placeholder: last ? String(last.cm) : "cm" });
    return h("div", { class: "measure" },
      h("a", { class: "grow", href: `#/body/${k}` }, h("b", {}, label),
        h("div", { class: "muted small" }, last ? `${last.cm} cm · ${niceDate(last.date)}${prev ? ` · ${diff(last.cm, prev.cm)}` : ""}` : how)),
      inputs[k]);
  });
  const save = h("button", { class: "btn primary" }, "Save measurements");
  save.onclick = async () => {
    const values = Object.fromEntries(Object.entries(inputs).filter(([, i]) => i.value !== "").map(([k, i]) => [k, Number(i.value)]));
    if (!Object.keys(values).length) return toast("Type at least one measurement", true);
    save.disabled = true;
    try { await api("/measures", { method: "POST", body: { date: todayIso(), values } }); toast("Measurements saved"); route(); }
    catch (e) { toast(e.message, true); save.disabled = false; }
  };

  const info = SITES.find(([k]) => k === site);
  if (info) {
    header(info[1], back());
    const past = history(site);
    return show(
      h("p", { class: "muted small" }, "How to measure: " + info[2].toLowerCase() + "."),
      past.length > 1 ? [h("p", {}, `${diff(past[past.length - 1].cm, past[0].cm)} cm since ${niceDate(past[0].date)}`),
        chart(past.map((m) => ({ x: m.date, y: m.cm })), `${info[1]} (cm)`)] : "",
      past.length ? "" : h("div", { class: "empty" }, "No measurements yet."),
      [...past].reverse().map((m) => h("div", { class: "list-item" },
        h("div", { class: "grow" }, `${m.cm} cm`, h("div", { class: "muted small" }, niceDate(m.date))),
        h("button", { class: "icon", "aria-label": "Delete", style: { background: "none", border: 0 }, onclick: async () => {
          if (!confirm(`Delete ${m.cm} cm from ${niceDate(m.date)}?`)) return;
          try { await api(`/measures/${m.id}`, { method: "DELETE" }); route(); } catch (e) { toast(e.message, true); }
        } }, "🗑"))));
  }
  show(bodyTabs("body"),
    h("p", { class: "muted small" }, "Measure in the morning, before eating, with the tape snug but not tight. Every 2 to 4 weeks is enough. Fill only what you measured; tap a name for its history."),
    h("div", { class: "card" }, rows), save);
}

/* ---- Log (a day) ---- */
async function logScreen(date) {
  date = date || todayIso();
  header(niceDate(date),
    iconBtn("‹", () => (location.hash = `#/log/${addDays(date, -1)}`), "Previous day"),
    iconBtn("›", () => (location.hash = `#/log/${addDays(date, 1)}`), "Next day"));
  const [day, plan] = await Promise.all([api(`/day/${date}`), api(`/plan/${date}`).catch(() => ({ total: 0 }))]);
  const kids = [await notificationCard()];
  if (plan.total) kids.push(planCard(plan));
  if (!plan.total && !day.exercises.length && !day.shooting.length && !day.sessions.length) kids.push(h("div", { class: "empty" }, "Nothing logged yet."));
  for (const g of day.exercises) {
    kids.push(h("a", { class: "card", href: `#/ex/${g.exercise_id}/${date}`, style: { "--c": g.color } },
      h("h3", {}, g.exercise, h("small", {}, g.category)),
      h("div", { class: "sets" }, g.sets.map((s) => h("span", { class: "chip" }, fmtSet(g.kind, s))))));
  }
  for (const s of day.shooting) {
    kids.push(h("div", { class: "card", style: { "--c": "#ff7f27" } },
      h("h3", {}, "🏀 " + s.drill, h("small", {}, `${Math.round((s.makes / s.attempts) * 100)}%`)),
      h("span", { class: "chip" }, `${s.makes}/${s.attempts}`)));
  }
  for (const s of day.sessions) {
    kids.push(h("div", { class: "card" },
      h("h3", {}, "Session: " + s.type, h("small", {}, [s.minutes && `${s.minutes} min`, s.rpe && `RPE ${s.rpe}`].filter(Boolean).join(" · "))),
      s.notes && h("div", { class: "muted small" }, s.notes)));
  }
  kids.push(h("a", { class: "btn " + (plan.done < plan.total ? "ghost" : "primary"), href: `#/pick/${date}` }, "+ Add exercise"),
    h("div", { class: "spacer" }), h("a", { class: "link", href: "#/timer" }, "⏱ Timer and sound"));
  show(...kids);
}

/* ---- Workout plan from Claude ---- */
function planCard(plan) {
  const finished = plan.done === plan.total;
  return h("a", { class: "card plan", href: `#/workout/${plan.date}` },
    h("h3", {}, "✨ " + plan.title, h("small", {}, `${plan.done}/${plan.total} sets`)),
    h("div", { class: "bar" }, h("i", { style: { width: (plan.done / plan.total) * 100 + "%" } })),
    h("div", { class: "muted small", style: { margin: "8px 0" } }, plan.exercises.map((g) => g.exercise).join(" · ")),
    h("span", { class: "btn primary" }, finished ? "✔ Completed" : plan.done ? "Continue workout" : "Start workout"));
}

const SET_FIELDS = {
  weight_reps: [["weight_kg", "Weight (kg)", 2.5], ["reps", "Reps", 1]],
  reps: [["reps", "Reps", 1], ["weight_kg", "Extra weight (kg)", 2.5]],
  time: [["seconds", "Seconds", 5], ["weight_kg", "Weight (kg)", 2.5]],
  distance: [["distance_m", "Distance (m)", 10], ["seconds", "Seconds", 5]],
  height: [["height_cm", "Height (cm)", 1], ["reps", "Reps", 1]],
};

function setInputs(kind, values) {
  const inputs = {};
  const els = (SET_FIELDS[kind] || SET_FIELDS.weight_reps).map(([k, label, step]) => {
    const inp = h("input", { type: "number", inputmode: "decimal", step: "any", value: values[k] ?? 0 });
    inputs[k] = inp;
    const bump = (d) => { inp.value = Math.max(0, Math.round((Number(inp.value || 0) + d) * 100) / 100); };
    return h("div", { class: "stepper" }, h("div", { class: "lbl" }, label),
      h("div", { class: "ctl" }, h("button", { onclick: () => bump(-step) }, "−"), inp, h("button", { onclick: () => bump(step) }, "+")));
  });
  return { els, read: () => Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, Number(i.value || 0)])) };
}

async function workoutScreen(date) {
  date = date || todayIso();
  const plan = await api(`/plan/${date}`);
  header(plan.title || "Workout", back(), iconBtn("⏱", () => (location.hash = "#/timer"), "Timer and sound"));
  if (!plan.total) return show(h("div", { class: "empty" }, "No workout planned. Ask Claude to plan one."));

  // the next set to do: first pending one, in Claude's order
  const pending = plan.exercises.flatMap((g) => g.sets.filter((s) => !s.done).map((s) => ({ g, s })));
  const next = pending.sort((a, b) => a.s.id - b.s.id)[0];
  const top = [
    plan.notes && h("p", { class: "muted small" }, plan.notes),
    h("div", { class: "row small" }, h("div", { class: "bar" }, h("i", { style: { width: (plan.done / plan.total) * 100 + "%" } })),
      h("b", { style: { flex: "0 0 auto" } }, `${plan.done}/${plan.total}`)),
    h("div", { class: "spacer" }),
  ];

  let focus;
  if (next) {
    const { g, s } = next;
    const prevDone = [...g.sets].reverse().find((x) => x.done);
    // keep the weight he actually used on the previous set of this exercise
    const inp = setInputs(g.kind, prevDone ? { ...s, weight_kg: prevDone.actual.weight_kg } : s);
    const doneBtn = h("button", { class: "btn primary big" }, "✓ Done, start rest");
    doneBtn.onclick = async () => {
      doneBtn.disabled = true;
      try {
        await api(`/plan/sets/${s.id}/done`, { method: "POST", body: inp.read() });
        const after = pending[1];
        if (after) startTimer(s.rest_seconds, `Next: ${after.g.exercise} · ${fmtSet(after.g.kind, after.s)}`);
        else toast("Workout complete 💪");
        route();
      } catch (e) { toast(e.message, true); doneBtn.disabled = false; }
    };
    focus = h("div", { class: "focus", style: { "--c": g.color } },
      h("div", { class: "muted small" }, `Set ${g.sets.indexOf(s) + 1} of ${g.sets.length} · rest ${mmss(s.rest_seconds)}`),
      h("h3", {}, g.exercise),
      h("div", { class: "muted small" }, `Target ${fmtSet(g.kind, s)}${g.note ? " · " + g.note : ""}`),
      h("div", { class: "spacer" }), inp.els, doneBtn);
  } else {
    focus = h("div", { class: "focus done" }, h("h3", {}, "Workout complete 💪"), h("div", { class: "muted small" }, `${plan.done} sets logged`));
  }

  show(...top, focus, h("h2", {}, "Plan"),
    plan.exercises.map((g) => h("a", { class: "card", href: `#/ex/${g.exercise_id}/${date}`, style: { "--c": g.color } },
      h("h3", {}, g.exercise, h("small", {}, `${g.sets.filter((s) => s.done).length}/${g.sets.length}`)),
      h("div", { class: "sets" }, g.sets.map((s) => h("span", { class: "chip" + (s.done ? " ok" : "") + (next && next.s.id === s.id ? " next" : "") },
        (s.done ? "✓ " : "") + fmtSet(g.kind, s.done ? s.actual : s)))))),
    h("button", { class: "btn ghost", onclick: async () => {
      if (!confirm("Remove this plan? Sets you already did stay logged.")) return;
      try { await api(`/plan/${date}`, { method: "DELETE" }); history.back(); } catch (e) { toast(e.message, true); }
    } }, "Remove plan"));
}

/* ---- Timer and sound settings ---- */
async function timerScreen() {
  header("Timer and sound", back());
  const s = RT ? await RT.getState() : webSound();
  const save = async (change) => {
    if (RT) await RT.saveSettings(change);
    else localStorage.setItem("tt_sound", JSON.stringify({ ...webSound(), ...change }));
  };
  const volume = h("input", { type: "range", min: 10, max: 100, step: 5, value: s.volume, onchange: (e) => save({ volume: Number(e.target.value) }) });
  const duration = h("select", { onchange: (e) => save({ duration: Number(e.target.value) }) },
    [3, 5, 10, 20, 30, 60].map((n) => h("option", { value: n, selected: n === s.duration }, `${n} seconds`)));
  const vibrate = h("input", { type: "checkbox", checked: s.vibrate, onchange: (e) => save({ vibrate: e.target.checked }) });
  const rest = h("select", { onchange: (e) => { timer.secs = Number(e.target.value); localStorage.setItem("tt_rest", timer.secs); } },
    [30, 45, 60, 90, 120, 150, 180, 240, 300].map((n) => h("option", { value: n, selected: n === timer.secs }, mmss(n))));
  show(
    await notificationCard(),
    h("label", {}, "Default rest"), rest,
    h("label", {}, "Volume"), volume,
    h("label", {}, "Rings for"), duration,
    h("label", { class: "check" }, vibrate, "Vibrate"),
    RT ? [h("label", {}, "Sound"), h("button", { class: "btn", onclick: async () => { await RT.pickSound(); route(); } }, `🔔 ${s.soundName}`)] : "",
    h("div", { class: "spacer" }),
    h("button", { class: "btn primary", onclick: () => (RT ? RT.test() : ring()) }, "▶ Test sound"),
    h("div", { class: "spacer" }),
    h("button", { class: "btn ghost", onclick: stopTimer }, "■ Stop"),
    h("p", { class: "muted small" }, RT
      ? "Rings on the alarm volume, so it sounds even with media muted. With headphones it keeps your current volume."
      : "In a browser the sound only plays while this page is open. Install the Android app for alarms that ring when it is closed.")
  );
}

/* ---- Pick an exercise ---- */
async function pickScreen(date, mode = "log") {
  header(mode === "log" ? "Add exercise" : "Exercises", mode === "log" ? back() : null,
    iconBtn("＋", () => (location.hash = `#/new/${date || ""}`), "New exercise"));
  const [exs, cats] = await Promise.all([exercises(true), categories()]);
  let cat = sessionStorage.getItem("tt_cat") || "";
  let search = "";
  const listEl = h("div");
  const catsEl = h("div", { class: "cats" });
  const searchEl = h("input", { type: "search", placeholder: "Search…", oninput: (e) => { search = e.target.value.toLowerCase(); render(); } });

  function render() {
    catsEl.replaceChildren(
      h("button", { class: cat ? "" : "on", onclick: () => { cat = ""; sessionStorage.setItem("tt_cat", ""); render(); } }, "All"),
      ...cats.filter((c) => exs.some((e) => e.category === c.name)).map((c) =>
        h("button", { class: cat === c.name ? "on" : "", style: { "--c": c.color }, onclick: () => { cat = c.name; sessionStorage.setItem("tt_cat", cat); render(); } }, c.name))
    );
    let items = exs.filter((e) => (!cat || e.category === cat) && (!search || e.name.toLowerCase().includes(search)));
    if (!cat && !search) items = [...items].sort((a, b) => (b.last_done || "").localeCompare(a.last_done || ""));
    listEl.replaceChildren(...items.map((e) =>
      h("a", { class: "list-item", style: { "--c": e.color }, href: mode === "log" ? `#/ex/${e.id}/${date}` : `#/exh/${e.id}` },
        h("div", { class: "grow" }, e.name, h("div", { class: "muted small" }, e.category + (e.last_done ? ` · last ${niceDate(e.last_done)}` : ""))),
        h("span", { class: "muted" }, "›"))),
      items.length ? "" : h("div", { class: "empty" }, "No exercises. Tap ＋ to add one."));
  }
  render();
  show(searchEl, h("div", { class: "spacer" }), catsEl, listEl);
}

/* ---- New exercise ---- */
async function newExerciseScreen(date) {
  header("New exercise", back());
  const cats = await categories();
  const name = h("input", { placeholder: "e.g. Depth Jump" });
  const cat = h("select", {}, cats.map((c) => h("option", { value: c.name, selected: c.name === sessionStorage.getItem("tt_cat") }, c.name)));
  const kind = h("select", {},
    h("option", { value: "weight_reps" }, "Weight and reps"), h("option", { value: "reps" }, "Reps only"),
    h("option", { value: "time" }, "Time (isometrics, plank)"), h("option", { value: "height" }, "Height (box / jump cm)"),
    h("option", { value: "distance" }, "Distance"));
  show(
    h("label", {}, "Name"), name, h("label", {}, "Category"), cat, h("label", {}, "Measured by"), kind, h("div", { class: "spacer" }),
    h("button", {
      class: "btn primary",
      onclick: async () => {
        try {
          const ex = await api("/exercises", { method: "POST", body: { name: name.value, category: cat.value, kind: kind.value } });
          cache.exercises = null; toast("Exercise added");
          location.replace(date ? `#/ex/${ex.id}/${date}` : `#/exh/${ex.id}`);
        } catch (e) { toast(e.message, true); }
      },
    }, "Save"));
}

/* ---- Log sets for one exercise (like FitNotes) ---- */
async function exerciseScreen(id, date) {
  const [hist, day] = await Promise.all([api(`/exercises/${id}/history?days=3`), api(`/day/${date}`)]);
  const kind = hist.kind;
  header(hist.exercise, back(), iconBtn("📈", () => (location.hash = `#/exh/${id}`), "History"));
  const todays = (day.exercises.find((g) => g.exercise_id === Number(id)) || { sets: [] }).sets;
  const prev = hist.history.find((d) => d.date !== date);
  const last = todays[todays.length - 1] || (prev && prev.sets[0]) || {};
  let selected = null;

  const { els: steppers, read } = setInputs(kind, Object.fromEntries((SET_FIELDS[kind] || SET_FIELDS.weight_reps).map(([k]) => [k, last[k]])));
  const inputs = {};
  (SET_FIELDS[kind] || SET_FIELDS.weight_reps).forEach(([k], i) => (inputs[k] = steppers[i].querySelector("input")));
  const comment = h("input", { placeholder: "Comment (optional)" });

  const values = () => ({ ...read(), comment: comment.value || undefined });
  const saveBtn = h("button", { class: "btn primary" }, "Save set");
  const clearBtn = h("button", { class: "btn danger", hidden: true }, "Delete");
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    try {
      if (selected) await api(`/sets/${selected.id}`, { method: "PATCH", body: values() });
      else await api("/sets", { method: "POST", body: { date, exercise_id: Number(id), sets: [values()] } });
      if (date === todayIso()) startTimer(timer.secs, hist.exercise); // new or updated set: rest starts
      route();
    } catch (e) { toast(e.message, true); saveBtn.disabled = false; }
  };
  clearBtn.onclick = async () => {
    if (!selected) return;
    try { await api(`/sets/${selected.id}`, { method: "DELETE" }); route(); } catch (e) { toast(e.message, true); }
  };

  const setsEl = h("div", {}, todays.map((s, i) => {
    const row = h("div", { class: "set-row" }, h("span", { class: "muted" }, `Set ${i + 1}`), h("b", {}, fmtSet(kind, s)));
    row.onclick = () => {
      const was = selected === s;
      document.querySelectorAll(".set-row").forEach((r) => r.classList.remove("sel"));
      selected = was ? null : s;
      if (selected) {
        row.classList.add("sel");
        for (const k in inputs) inputs[k].value = s[k] ?? 0;
        comment.value = s.comment || "";
      }
      saveBtn.textContent = selected ? "Update set" : "Save set";
      clearBtn.hidden = !selected;
    };
    return row;
  }));

  const r = hist.records;
  show(
    h("div", { class: "muted small", style: { textAlign: "center", marginBottom: "8px" } }, niceDate(date)),
    ...steppers, comment, h("div", { class: "spacer" }),
    h("div", { class: "row" }, saveBtn, clearBtn),
    h("h2", {}, todays.length ? "This session" : "No sets yet"), setsEl,
    prev ? [h("h2", {}, `Last time · ${niceDate(prev.date)}`), h("div", { class: "sets" }, prev.sets.map((s) => h("span", { class: "chip" }, fmtSet(kind, s))))] : "",
    kind === "weight_reps" && r.max_weight ? h("p", { class: "muted small" }, `Best: ${kg(r.max_weight)} kg · est. 1RM ${kg(r.best_estimated_1rm.e1rm)} kg`) : "",
    h("h2", {}, "Rest timer"),
    h("div", { class: "row" }, [60, 90, 120, 180].map((s) =>
      h("button", { class: "btn" + (s === timer.secs ? " primary" : ""), onclick: () => { timer.secs = s; localStorage.setItem("tt_rest", s); route(); } }, mmss(s)))),
    h("div", { class: "spacer" }), h("a", { class: "link", href: "#/timer" }, "⏱ Timer and sound")
  );
}

/* ---- Exercise history + chart ---- */
async function exerciseHistoryScreen(id) {
  const [hist, cats] = await Promise.all([api(`/exercises/${id}/history?days=60`), categories()]);
  const ex = (await exercises()).find((e) => e.id === Number(id)) || {};
  header(hist.exercise, back(), iconBtn("✎", () => editBox.hidden = !editBox.hidden, "Edit"));
  const key = { weight_reps: "weight_kg", reps: "reps", time: "seconds", distance: "distance_m", height: "height_cm" }[hist.kind] || "weight_kg";
  const pts = [...hist.history].reverse().map((d) => ({ x: d.date, y: Math.max(...d.sets.map((s) => s[key] || 0)) }));

  const name = h("input", { value: hist.exercise });
  const cat = h("select", {}, cats.map((c) => h("option", { value: c.name, selected: c.name === ex.category }, c.name)));
  const editBox = h("div", { hidden: true, class: "card" },
    h("label", {}, "Name"), name, h("label", {}, "Category"), cat, h("div", { class: "spacer" }),
    h("div", { class: "row" },
      h("button", { class: "btn primary", onclick: async () => {
        try { await api(`/exercises/${id}`, { method: "PATCH", body: { name: name.value, category: cat.value } }); cache.exercises = null; toast("Saved"); route(); } catch (e) { toast(e.message, true); }
      } }, "Save"),
      h("button", { class: "btn danger", onclick: async () => {
        await api(`/exercises/${id}`, { method: "PATCH", body: { archived: true } }); cache.exercises = null; toast("Archived"); history.back();
      } }, "Archive")));

  show(
    editBox,
    h("a", { class: "btn primary", href: `#/ex/${id}/${todayIso()}` }, "Log today"), h("div", { class: "spacer" }),
    pts.length > 1 ? chart(pts, `Top ${key.replace("_", " ")} per session`) : "",
    hist.history.map((d) => h("div", { class: "card" }, h("h3", {}, niceDate(d.date), h("small", {}, d.date)),
      h("div", { class: "sets" }, d.sets.map((s) => h("span", { class: "chip" }, fmtSet(hist.kind, s)))))),
    hist.history.length ? "" : h("div", { class: "empty" }, "No sets yet.")
  );
}

/* ---- Simple SVG line chart ---- */
function chart(pts, title, opts = {}) {
  const W = 340, H = 170, P = 28;
  const ys = pts.map((p) => p.y).concat(opts.lines ? opts.lines.map((l) => l.y) : []);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (min === max) { min -= 1; max += 1; }
  const span = max - min; min -= span * 0.1; max += span * 0.1;
  const X = (i) => P + (i * (W - P - 10)) / Math.max(1, pts.length - 1);
  const Y = (v) => H - 20 - ((v - min) / (max - min)) * (H - 40);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const ns = "http://www.w3.org/2000/svg";
  const s = (tag, a, txt) => { const e = document.createElementNS(ns, tag); for (const k in a) e.setAttribute(k, a[k]); if (txt) e.textContent = txt; return e; };
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", preserveAspectRatio: "none" });
  svg.append(s("text", { x: 8, y: 14 }, title));
  for (const l of opts.lines || []) {
    svg.append(s("line", { x1: P, x2: W - 10, y1: Y(l.y), y2: Y(l.y), stroke: "#c9ced6", "stroke-dasharray": "4 4" }));
    svg.append(s("text", { x: W - 12, y: Y(l.y) - 3, "text-anchor": "end" }, l.label));
  }
  const hi = Math.max(...pts.map((p) => p.y)), lo = Math.min(...pts.map((p) => p.y));
  svg.append(s("text", { x: 4, y: Y(hi) + 3 }, kg(hi)));
  if (lo !== hi) svg.append(s("text", { x: 4, y: Y(lo) + 3 }, kg(lo)));
  svg.append(s("path", { d: path, fill: "none", stroke: "#ff7a1a", "stroke-width": 2.5, "stroke-linejoin": "round" }));
  pts.forEach((p, i) => svg.append(s("circle", { cx: X(i), cy: Y(p.y), r: 3, fill: "#ff7a1a" })));
  svg.append(s("text", { x: P, y: H - 5 }, pts[0].x.slice(5)));
  svg.append(s("text", { x: W - 10, y: H - 5, "text-anchor": "end" }, pts[pts.length - 1].x.slice(5)));
  return svg;
}

/* ---- History calendar ---- */
async function historyScreen(month) {
  const base = month ? new Date(month + "-01T12:00:00") : new Date();
  const y = base.getFullYear(), m = base.getMonth();
  const first = new Date(y, m, 1, 12), monthKey = `${y}-${pad(m + 1)}`;
  const prevKey = iso(new Date(y, m - 1, 1, 12)).slice(0, 7), nextKey = iso(new Date(y, m + 1, 1, 12)).slice(0, 7);
  header(first.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    iconBtn("‹", () => (location.hash = `#/history/${prevKey}`)), iconBtn("›", () => (location.hash = `#/history/${nextKey}`)));
  const start = addDays(iso(first), -((first.getDay() + 6) % 7));
  const [dates, cats, week] = await Promise.all([api(`/dates?from=${start}&to=${addDays(start, 41)}`), categories(), api(`/week?date=${todayIso()}`)]);
  const color = Object.fromEntries(cats.map((c) => [c.name, c.color]));
  const byDate = Object.fromEntries(dates.map((d) => [d.date, d]));
  const cells = ["M", "T", "W", "T", "F", "S", "S"].map((d) => h("div", { class: "h" }, d));
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i), info = byDate[d];
    cells.push(h("a", { href: `#/log/${d}`, class: [d.slice(0, 7) !== monthKey && "out", d === todayIso() && "today", info && "has"].filter(Boolean).join(" ") },
      Number(d.slice(8)), h("span", { class: "dots" }, (info ? info.categories : []).slice(0, 4).map((c) => h("i", { style: { "--c": color[c] || "#888" } })))));
  }
  const legend = h("div", { class: "sets", style: { marginTop: "10px" } }, cats.map((c) => h("span", { class: "chip small", style: { borderLeft: `6px solid ${c.color}` } }, c.name)));
  const wk = week.days.map((d) => h("div", { class: "row small", style: { padding: "4px 0" } },
    h("b", { style: { flex: "0 0 44px" } }, d.weekday),
    h("span", { class: "muted", style: { flex: 1 } }, d.date > todayIso() ? "—" : d.rest_day ? "Rest" : [Object.keys(d.sets_by_category).join(", "), d.sessions.map((s) => s.type).join(", "), d.shooting.length && "shooting"].filter(Boolean).join(" · "))));
  show(h("div", { class: "cal" }, cells), legend, h("h2", {}, "This week"), h("div", { class: "card" }, wk));
}

/* ---- Court: shooting + sessions ---- */
const DRILLS = ["Free throws", "Spot-ups", "Mid-range", "Threes", "Layups", "Floaters"];
async function courtScreen() {
  header("Court");
  const stats = await api("/shooting?days=90");
  let drill = localStorage.getItem("tt_drill") || DRILLS[0];
  const makes = h("input", { type: "number", inputmode: "numeric", placeholder: "Makes" });
  const attempts = h("input", { type: "number", inputmode: "numeric", value: drill === "Free throws" ? 50 : 100 });
  const drillSel = h("select", { onchange: (e) => { drill = e.target.value; localStorage.setItem("tt_drill", drill); } },
    [...new Set([...DRILLS, ...Object.keys(stats.totals)])].map((d) => h("option", { selected: d === drill }, d)));

  const sType = h("select", {}, ["court", "athletic", "gym", "mobility", "other"].map((t) => h("option", {}, t)));
  const sMin = h("input", { type: "number", inputmode: "numeric", placeholder: "Minutes" });
  const sRpe = h("input", { type: "number", inputmode: "numeric", placeholder: "RPE 1-10", min: 1, max: 10 });
  const sNotes = h("textarea", { placeholder: "Notes: what you worked on, how it felt" });

  const ft = stats.entries.filter((e) => e.drill === "Free throws").reverse();
  const daily = {};
  for (const e of ft) { const d = (daily[e.date] ||= { m: 0, a: 0 }); d.m += e.makes; d.a += e.attempts; }
  const ftPts = Object.entries(daily).map(([x, v]) => ({ x, y: Math.round((v.m / v.a) * 100) }));

  show(
    h("h2", {}, "Shooting"),
    h("label", {}, "Drill"), drillSel,
    h("div", { class: "row" }, h("div", {}, h("label", {}, "Makes"), makes), h("div", {}, h("label", {}, "Attempts"), attempts)),
    h("div", { class: "spacer" }),
    h("button", { class: "btn primary", onclick: async () => {
      try {
        const r = await api("/shooting", { method: "POST", body: { drill, makes: Number(makes.value), attempts: Number(attempts.value) } });
        toast(`${r.drill}: ${r.makes}/${r.attempts} (${r.pct}%)`); route();
      } catch (e) { toast(e.message, true); }
    } }, "Save shooting"),
    h("h2", {}, "Last 90 days"),
    h("div", { class: "stat" }, Object.entries(stats.totals).slice(0, 6).map(([d, t]) => h("div", {}, h("b", {}, `${t.pct}%`), h("span", {}, `${d} · ${t.makes}/${t.attempts}`)))),
    ftPts.length > 1 ? chart(ftPts, "Free throw % per day") : "",
    stats.entries.slice(0, 10).map((e) => h("div", { class: "list-item" },
      h("div", { class: "grow" }, `${e.drill} ${e.makes}/${e.attempts}`, h("div", { class: "muted small" }, niceDate(e.date))),
      h("button", { class: "icon", style: { background: "none", border: 0 }, onclick: async () => { await api(`/shooting/${e.id}`, { method: "DELETE" }); route(); } }, "🗑"))),
    h("h2", {}, "Log a session"),
    h("div", { class: "row" }, sType, sMin, sRpe), h("div", { class: "spacer" }), sNotes, h("div", { class: "spacer" }),
    h("button", { class: "btn", onclick: async () => {
      try {
        await api("/sessions", { method: "POST", body: { type: sType.value, minutes: Number(sMin.value) || undefined, rpe: Number(sRpe.value) || undefined, notes: sNotes.value || undefined } });
        toast("Session saved"); route();
      } catch (e) { toast(e.message, true); }
    } }, "Save session")
  );
}

/* ---- Jumps: vertical tests ---- */
async function jumpsScreen() {
  header("Body");
  const tests = await api("/jumps");
  const last = tests[tests.length - 1];
  const best = tests.reduce((b, t) => (!b || t.best_reach_cm > b.best_reach_cm ? t : b), null);
  const sr = h("input", { type: "number", inputmode: "decimal", value: last ? last.standing_reach_cm : "", placeholder: "cm" });
  const br = h("input", { type: "number", inputmode: "decimal", placeholder: "cm" });
  const notes = h("input", { placeholder: "Notes (optional)" });
  const pct = (v) => Math.max(0, Math.min(100, v));
  show(
    bodyTabs("jumps"),
    best ? h("div", { class: "stat" },
      h("div", {}, h("b", {}, `${kg(best.vertical_cm)}`), h("span", {}, "best vertical (cm)")),
      h("div", {}, h("b", {}, `${kg(best.cm_to_rim)}`), h("span", {}, "cm to rim")),
      h("div", {}, h("b", {}, `${kg(best.cm_to_dunk_zone)}`), h("span", {}, "cm to dunk zone"))) : h("p", { class: "muted" }, "First Sunday of each month, rested: 3 jumps with arms, best touch counts."),
    best ? h("div", { class: "card" },
      h("div", { class: "small muted" }, `Best reach ${kg(best.best_reach_cm)} cm → rim 305 cm`),
      h("div", { class: "bar" }, h("i", { style: { width: pct((best.best_reach_cm - 250) / (305 - 250) * 100) + "%" } })),
      h("div", { class: "spacer" }),
      h("div", { class: "small muted" }, "→ dunk zone ~320 cm"),
      h("div", { class: "bar" }, h("i", { style: { width: pct((best.best_reach_cm - 250) / (320 - 250) * 100) + "%" } }))) : "",
    tests.length > 1 ? chart(tests.map((t) => ({ x: t.date, y: t.best_reach_cm })), "Best jump reach (cm)", { lines: [{ y: 305, label: "rim" }, { y: 320, label: "dunk" }] }) : "",
    h("h2", {}, "New test"),
    h("div", { class: "row" }, h("div", {}, h("label", {}, "Standing reach"), sr), h("div", {}, h("label", {}, "Best jump reach"), br)),
    h("label", {}, "Notes"), notes, h("div", { class: "spacer" }),
    h("button", { class: "btn primary", onclick: async () => {
      try {
        const r = await api("/jumps", { method: "POST", body: { standing_reach_cm: Number(sr.value), best_reach_cm: Number(br.value), notes: notes.value || undefined } });
        toast(`Vertical ${kg(r.vertical_cm)} cm`); route();
      } catch (e) { toast(e.message, true); }
    } }, "Save test"),
    h("h2", {}, "All tests"),
    [...tests].reverse().map((t) => h("div", { class: "list-item" },
      h("div", { class: "grow" }, `${kg(t.vertical_cm)} cm vertical`, h("div", { class: "muted small" }, `${t.date} · reach ${kg(t.best_reach_cm)} / standing ${kg(t.standing_reach_cm)}`)),
      h("button", { class: "icon", style: { background: "none", border: 0 }, onclick: async () => { await api(`/jump_test/${t.id}`, { method: "DELETE" }); route(); } }, "🗑")))
  );
}

/* ---- Food: macros vs targets, meals, body weight ---- */
const MAC = [["kcal", "Calories", ""], ["protein_g", "Protein", "g"], ["carbs_g", "Carbs", "g"], ["fat_g", "Fat", "g"]];
const MAC_COLOR = { kcal: "#ff7a1a", protein_g: "#e5484d", carbs_g: "#3b82f6", fat_g: "#eab308" };
const fmt0 = (n) => Math.round(n).toLocaleString("en-US");
const DRAFT = "tt_draft";
let draft = JSON.parse(localStorage.getItem(DRAFT) || "null"); // meal being reviewed before saving
const keepDraft = () => { if (draft && !draft.id) localStorage.setItem(DRAFT, JSON.stringify(draft)); };

function macroLine(t) {
  return `${fmt0(t.kcal)} kcal · P ${fmt0(t.protein_g)} · C ${fmt0(t.carbs_g)} · F ${fmt0(t.fat_g)}`;
}

/** Shrink a phone photo to max 1280 px JPEG so upload is fast and cheap. */
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("Couldn't read that photo"));
    img.src = URL.createObjectURL(file);
  });
}

function startDraft(date, est, source) {
  draft = {
    id: null, date, name: est.meal_name || est.name || "Meal", source, notes: est.notes || "", confidence: est.confidence,
    items: (est.items || []).map((it) => ({ ...it, base: { ...it } })),
  };
  keepDraft();
  location.hash = "#/meal/draft";
}

async function analyzeAndReview(date, body, btn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = "Analyzing… (about 10 s)";
  try {
    const est = await api("/nutrition/analyze", { method: "POST", body });
    if (!est.items.length) { toast(est.notes || "No food found", true); return; }
    startDraft(date, est, body.image ? "photo" : "app");
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = old; }
}

async function foodScreen(date) {
  date = date || todayIso();
  header("Food · " + niceDate(date),
    iconBtn("‹", () => (location.hash = `#/food/${addDays(date, -1)}`), "Previous day"),
    iconBtn("›", () => (location.hash = `#/food/${addDays(date, 1)}`), "Next day"));
  const [day, wt, water] = await Promise.all([api(`/nutrition/day/${date}`), api("/weight?days=60"), api(`/water/${date}`)]);
  const t = day.totals, g = day.targets;

  const bars = MAC.map(([k, label, unit]) => {
    const pct = g[k] ? Math.min(100, (t[k] / g[k]) * 100) : 0;
    const left = g[k] - t[k];
    return h("div", { class: "macro" },
      h("div", { class: "row small" }, h("b", {}, label), h("span", { class: "muted", style: { textAlign: "right" } },
        `${fmt0(t[k])} / ${fmt0(g[k])}${unit} · ${left >= 0 ? fmt0(left) + unit + " left" : fmt0(-left) + unit + " over"}`)),
      h("div", { class: "bar" }, h("i", { style: { width: pct + "%", background: MAC_COLOR[k] } })));
  });

  const note = h("input", { placeholder: "Note (optional): \"2 eggs, cooked in butter\"" });
  const camIn = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const galIn = h("input", { type: "file", accept: "image/*", hidden: true });
  const photoBtn = h("button", { class: "btn primary", onclick: () => camIn.click() }, "📷 Photo of my meal");
  const photoIn = h("span", {}, camIn, galIn);
  camIn.onchange = galIn.onchange = async (ev) => {
    const inp = ev.target, f = inp.files[0]; inp.value = "";
    if (!f) return;
    try {
      const image = await shrinkPhoto(f);
      await analyzeAndReview(date, { image, media_type: "image/jpeg", text: note.value || undefined }, photoBtn);
    } catch (e) { toast(e.message, true); }
  };
  const describeBtn = h("button", { class: "btn" }, "✍️ Describe it");
  describeBtn.onclick = () => {
    if (!note.value.trim()) { note.placeholder = "Type what you ate, e.g. \"2 arepas with cheese, 3 eggs, juice\""; note.focus(); return; }
    analyzeAndReview(date, { text: note.value }, describeBtn);
  };

  const meals = day.meals.map((m) => h("a", { class: "card", href: `#/meal/${m.id}`, style: { "--c": "#20a35a" } },
    h("h3", {}, m.name, h("small", {}, `${fmt0(m.totals.kcal)} kcal`)),
    h("div", { class: "muted small" }, `P ${fmt0(m.totals.protein_g)} · C ${fmt0(m.totals.carbs_g)} · F ${fmt0(m.totals.fat_g)}`),
    h("div", { class: "sets", style: { marginTop: "6px" } }, m.items.map((i) => h("span", { class: "chip small" }, `${i.food}${i.grams ? " " + fmt0(i.grams) + " g" : ""}`)))));

  // body weight
  const kgIn = h("input", { type: "number", inputmode: "decimal", step: "0.1", placeholder: "kg", value: day.body_weight ? day.body_weight.kg : "" });
  const pts = wt.daily.map((d) => ({ x: d.date, y: d.avg7 }));
  const change = wt.change_28d_kg;

  show(
    h("div", { class: "card" }, h("h3", {}, "Today vs targets", h("a", { class: "small", href: "#/targets", style: { color: "var(--accent)" } }, "Edit targets")), bars),
    waterCard(date, water),
    note, h("div", { class: "spacer" }),
    h("div", { class: "row" }, photoBtn, describeBtn), photoIn,
    h("div", { class: "small", style: { textAlign: "center", marginTop: "6px" } }, h("a", { href: "javascript:void 0", style: { color: "var(--accent)" }, onclick: () => galIn.click() }, "or pick a photo from the gallery")),
    h("div", { class: "spacer" }),
    h("div", { class: "row" },
      h("a", { class: "btn ghost", href: `#/repeat/${date}` }, "↺ Repeat a meal"),
      h("button", { class: "btn ghost", onclick: () => startDraft(date, { name: "Meal", items: [{ food: "", grams: 0, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }] }, "app") }, "＋ Enter manually")),
    h("h2", {}, day.meals.length ? "Meals" : "No meals yet"), meals,
    h("h2", {}, "Body weight"),
    h("div", { class: "row" }, kgIn, h("button", { class: "btn", style: { flex: "0 0 110px" }, onclick: async () => {
      try { await api("/weight", { method: "POST", body: { date, kg: Number(kgIn.value) } }); toast("Weight saved"); route(); } catch (e) { toast(e.message, true); }
    } }, "Save")),
    h("p", { class: "muted small" }, wt.latest_avg7 ? `7-day average ${wt.latest_avg7} kg` + (change !== null ? ` · ${change >= 0 ? "+" : ""}${change} kg in 4 weeks (goal +0.25 to +0.5)` : "") : "Weigh yourself 2–3 mornings a week, after the bathroom, before eating."),
    pts.length > 1 ? chart(pts, "Body weight, 7-day average (kg)") : ""
  );
}

function scaleItem(it, grams) {
  const b = it.base;
  it.grams = grams;
  if (b && b.grams > 0) {
    const f = grams / b.grams;
    for (const [k] of MAC) it[k] = Math.round(b[k] * f * 10) / 10;
  }
}

async function mealScreen(id) {
  if (id !== "draft") {
    const m = await api(`/meals/${id}`);
    draft = { id: m.id, date: m.date, name: m.name, notes: m.notes || "", source: m.source, items: m.items.map((it) => ({ ...it, base: { ...it } })) };
  }
  if (id === "draft" && (!draft || draft.id)) draft = JSON.parse(localStorage.getItem(DRAFT) || "null");
  if (!draft) { location.replace("#/food"); return; }
  const d = draft;
  header(d.id ? "Edit meal" : "Check and save", back());
  const name = h("input", { value: d.name, oninput: (e) => (d.name = e.target.value) });
  const totalEl = h("div", { class: "card", style: { "--c": "#20a35a" } });
  const sumUp = () => {
    const t = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
    for (const it of d.items) for (const [k] of MAC) t[k] += Number(it[k]) || 0;
    totalEl.replaceChildren(h("h3", {}, "Total", h("small", {}, niceDate(d.date))), h("b", {}, macroLine(t)));
  };
  const list = h("div");
  const renderItems = () => {
    list.replaceChildren(...d.items.map((it, idx) => {
      const line = h("div", { class: "muted small" });
      const upd = () => { line.textContent = macroLine(it); sumUp(); };
      const macros = h("div", { class: "row", hidden: !!it.food && !!it.base?.grams }, MAC.map(([k, label]) =>
        h("div", {}, h("label", {}, label), h("input", { type: "number", inputmode: "decimal", value: it[k], oninput: (e) => { it[k] = Number(e.target.value) || 0; it.base = null; upd(); } }))));
      const grams = h("input", { type: "number", inputmode: "decimal", value: it.grams, style: { flex: "0 0 90px" },
        oninput: (e) => { scaleItem(it, Number(e.target.value) || 0); macros.querySelectorAll("input").forEach((inp, i) => (inp.value = it[MAC[i][0]])); upd(); } });
      upd();
      return h("div", { class: "card" },
        h("div", { class: "row" },
          h("input", { value: it.food, placeholder: "Food", oninput: (e) => (it.food = e.target.value) }),
          grams, h("span", { class: "muted", style: { flex: "0 0 14px" } }, "g"),
          h("button", { class: "icon", style: { background: "none", border: 0, flex: "0 0 32px" }, onclick: () => { d.items.splice(idx, 1); renderItems(); } }, "✕")),
        h("div", { class: "row", style: { marginTop: "6px" } }, line,
          h("button", { class: "small", style: { flex: "0 0 auto", background: "none", border: 0, color: "var(--accent)" }, onclick: () => (macros.hidden = !macros.hidden) }, "edit macros")),
        macros);
    }));
    sumUp();
  };
  renderItems();
  const save = h("button", { class: "btn primary" }, d.id ? "Save changes" : "Save meal");
  save.onclick = async () => {
    const items = d.items.filter((i) => i.food.trim()).map(({ base, id, ...rest }) => rest);
    if (!items.length) { toast("Add at least one food", true); return; }
    save.disabled = true;
    try {
      const body = { date: d.date, name: d.name, items };
      if (d.id) await api(`/meals/${d.id}`, { method: "PATCH", body });
      else await api("/meals", { method: "POST", body: { ...body, source: d.source, notes: d.notes || undefined } });
      toast("Meal saved"); const dt = d.date; draft = null; if (!d.id) localStorage.removeItem(DRAFT); location.replace(`#/food/${dt}`);
    } catch (e) { toast(e.message, true); save.disabled = false; }
  };
  show(
    !d.id && d.notes ? h("p", { class: "muted small" }, (d.confidence ? `Confidence: ${d.confidence}. ` : "") + d.notes + " Check the grams; macros update as you change them.") : "",
    h("label", {}, "Meal name"), name, h("div", { class: "spacer" }),
    list,
    h("button", { class: "btn ghost", onclick: () => { d.items.push({ food: "", grams: 0, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, base: null }); renderItems(); } }, "＋ Add food"),
    h("div", { class: "spacer" }), totalEl, save,
    d.id ? [h("div", { class: "spacer" }), h("button", { class: "btn danger", onclick: async () => {
      try { await api(`/meals/${d.id}`, { method: "DELETE" }); toast("Meal deleted"); const dt = d.date; draft = null; location.replace(`#/food/${dt}`); } catch (e) { toast(e.message, true); }
    } }, "Delete meal")] : ""
  );
}

async function repeatScreen(date) {
  header("Repeat a meal", back());
  const recent = await api("/nutrition/recent");
  show(
    recent.length ? "" : h("div", { class: "empty" }, "Meals you log will show up here."),
    recent.map((m) => h("div", { class: "list-item", onclick: () => startDraft(date || todayIso(), { name: m.name, items: m.items }, "app") },
      h("div", { class: "grow" }, m.name, h("div", { class: "muted small" }, `${macroLine(m.totals)} · last ${niceDate(m.last_date)}`)),
      h("span", { class: "muted" }, "›")))
  );
}

async function targetsScreen() {
  header("Daily targets", back());
  const g = await api("/nutrition/targets");
  const inputs = {};
  show(
    h("p", { class: "muted small" }, "Starting point for lean gain. If your 7-day average weight doesn't rise in 3 weeks, add about 200 kcal (mostly carbs)."),
    MAC.map(([k, label, unit]) => { inputs[k] = h("input", { type: "number", inputmode: "numeric", value: g[k] }); return [h("label", {}, `${label}${unit ? " (" + unit + ")" : " (kcal)"}`), inputs[k]]; }),
    h("div", { class: "spacer" }),
    h("button", { class: "btn primary", onclick: async () => {
      const body = {}; for (const [k] of MAC) body[k] = Number(inputs[k].value);
      try { await api("/nutrition/targets", { method: "PUT", body }); toast("Targets saved"); history.back(); } catch (e) { toast(e.message, true); }
    } }, "Save")
  );
}

/* ============ router ============ */
async function route() {
  const parts = (location.hash.replace(/^#\/?/, "") || "log").split("/");
  const [name, a, b] = parts;
  if (!localStorage.getItem(KEY) && name !== "setup") { location.hash = "#/setup"; return; }
  const tab = { workout: "log", timer: "log", log: "log", pick: "log", ex: "log", new: "log", history: "history", exercises: "exercises", exh: "exercises", court: "court", jumps: "body", body: "body", food: "food", meal: "food", repeat: "food", targets: "food" }[name];
  document.querySelectorAll("#tabs a").forEach((x) => x.classList.toggle("on", x.dataset.tab === tab));
  try {
    switch (name) {
      case "setup": return setupScreen();
      case "workout": return await workoutScreen(a);
      case "timer": return await timerScreen();
      case "log": return await logScreen(a);
      case "pick": return await pickScreen(a, "log");
      case "new": return await newExerciseScreen(a);
      case "ex": return await exerciseScreen(a, b || todayIso());
      case "exercises": return await pickScreen(todayIso(), "browse");
      case "exh": return await exerciseHistoryScreen(a);
      case "history": return await historyScreen(a);
      case "court": return await courtScreen();
      case "jumps": return await jumpsScreen();
      case "body": return await bodyScreen(a);
      case "food": return await foodScreen(a);
      case "meal": return await mealScreen(a);
      case "repeat": return await repeatScreen(a);
      case "targets": return await targetsScreen();
      default: location.hash = "#/log";
    }
  } catch (e) {
    show(h("div", { class: "empty" }, "⚠️ " + e.message, h("div", { class: "spacer" }), h("button", { class: "btn", onclick: route }, "Retry")));
  }
}
const LAST = "tt_last";
const remember = () => { keepDraft(); localStorage.setItem(LAST, JSON.stringify({ hash: location.hash, at: Date.now() })); };
window.addEventListener("hashchange", () => { view.scrollTop = 0; remember(); route(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return remember();
  // Back from another app: show what Claude may have changed, unless he is typing.
  const typing = view.contains(document.activeElement) && document.activeElement.matches("input, textarea, select");
  if (!typing && /^(#\/?)?$|^#\/(log|workout|food|history|timer)/.test(location.hash)) route();
});

// If Android closed the app while in the background, reopen on the same screen.
const last = JSON.parse(localStorage.getItem(LAST) || "null");
if (["", "#/log"].includes(location.hash) && last && Date.now() - last.at < 3 * 3600e3 && last.hash && !["#/log", "#/setup"].includes(last.hash)) {
  history.replaceState(null, "", "#/log"); // so Back still has somewhere to go
  history.pushState(null, "", last.hash);
}
route();

// Ask for notifications when the app opens, not only when the first timer starts.
if (RT) RT.askPermission().then((s) => { if (s.notifications && /^#\/(log|timer)/.test(location.hash)) route(); }).catch(() => {});

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

// Inside the Android app: dark status bar icons on our light background
try {
  const bars = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SystemBars;
  if (bars && bars.setStyle) bars.setStyle({ style: "LIGHT" });
} catch (e) { /* not in the app */ }
