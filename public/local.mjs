// No-account mode: the same API as the server, but everything lives in this browser.
import { cleanTalk, talkEvent, talkPracticedToday, TALKXP } from "./talk.mjs";
import { newPet, cleanPet, stageOf, petEdit, shopBuy, STARTER_POINTS } from "./pet.mjs";
import { addDays, daysBetween, isDay, nextReview, summarize, mergeBest, mastery, addHist, pullDue, cleanCard, cleanQuestion, mergeMissed, fcEvent, FC, lessonCoins, fcCustom, openClean, openEvent, OPENXP, missClean, lessonsClean } from "./shared.mjs";

const KEY = "sm-guest-data";
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY) || "null"); if (d) return d; } catch {}
  return { user: { id: "guest", name: "", xp: 0, streak: 0, best_streak: 0, last_study_day: null, daily_goal: 2, remind_hour: 18 }, courses: [], days: {} };
}
function save(d) {
  try { localStorage.setItem(KEY, JSON.stringify(d)); }
  catch { throw Object.assign(new Error("This device is out of storage space for Study Mania. Create an account to keep going."), { status: 507 }); }
}
export const hasGuestData = () => { try { return !!JSON.parse(localStorage.getItem(KEY) || "null")?.courses?.length; } catch { return false; } };
export const guestExport = () => load();
export const clearGuest = () => { try { localStorage.removeItem(KEY); } catch {} };

const talkSum = (t) => ({ id: t.id, title: t.title, kind: t.kind, date: t.date, color: t.color || 0, slides: (t.data?.slides || []).length, qa: (t.data?.qa || []).length });
const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
function streakState(u, day) {
  const streak = u.streak || 0;
  if (u.paused_since) return { streak, protectedBy: 0 };
  if (!u.last_study_day || u.last_study_day === day || u.last_study_day === addDays(day, -1)) return { streak, protectedBy: 0 };
  const missed = daysBetween(u.last_study_day, day) - 1;
  return missed <= (u.freezes || 0) ? { streak, protectedBy: missed } : { streak: 0, protectedBy: 0 };
}
function endBreakLocal(u, day) {
  const y = addDays(day, -1);
  if ((u.streak || 0) > 0 && !(u.last_study_day > y)) u.last_study_day = y;
  u.paused_since = null;
}
function pubUser(u, day) {
  const st = streakState(u, day);
  return { ...u, streak: st.streak, freezes: u.freezes || 0, freeze_needed: st.protectedBy, guest: true, email: null, username: null, has_security: false, points: u.points || 0, pet: cleanPet(u.pet) };
}
function todayInfo(d, day) {
  const recent = Object.entries(d.days).filter(([k]) => k > addDays(day, -28)).sort().map(([k, v]) => ({ day: k, ...v }));
  const t = d.days[day] || {};
  return { xp: t.xp || 0, rounds: t.rounds || 0, lessons: t.lessons || 0, reviews: t.reviews || 0, recent };
}
function planFields(b, course = {}) {
  const int = (v, lo, hi, d) => { const n = parseInt(v, 10); return isNaN(n) ? d : Math.min(hi, Math.max(lo, n)); };
  const opt = (k, f) => (b[k] === null ? null : b[k] !== undefined ? f(b[k]) : course[k] ?? null);
  return {
    exam_date: b.exam_date === null ? null : isDay(b.exam_date) ? b.exam_date : course.exam_date ?? null,
    review_days: b.review_days !== undefined ? int(b.review_days, 0, 30, 3) : course.review_days ?? 3,
    finish_by: b.finish_by === null ? null : isDay(b.finish_by) ? b.finish_by : course.finish_by ?? null,
    as_you_go: b.as_you_go !== undefined ? (b.as_you_go ? 1 : 0) : course.as_you_go ?? 0,
    keep_up_days: b.keep_up_days !== undefined ? int(b.keep_up_days, 1, 30, 3) : course.keep_up_days ?? 3,
    more_total: opt("more_total", (v) => int(v, 1, 99, null)),
    more_have: opt("more_have", (v) => int(v, 0, 99, null)),
    more_every: opt("more_every", (v) => (["class", "week", "unsure"].includes(v) ? v : "unsure")),
    more_share: opt("more_share", (v) => Math.min(0.95, Math.max(0.2, +v || 0.75))),
    notes_done: b.notes_done !== undefined ? (b.notes_done ? 1 : 0) : course.notes_done ?? 0,
  };
}
function addContent(c, cards, questions, day) {
  const have = new Set(c.cards.map((k) => k.term.toLowerCase()));
  let skipped = 0;
  const nc = (Array.isArray(cards) ? cards : []).map(cleanCard).filter(Boolean)
    .filter((k) => { const t = k.term.toLowerCase(); if (have.has(t)) { skipped++; if (k.important) { const o = c.cards.find((x) => x.term.toLowerCase() === t); if (o) o.important = 1; } return false; } have.add(t); return true; })
    .slice(0, Math.max(0, 800 - c.cards.length)).map((k) => ({ ...k, id: uid(), added_day: day }));
  const haveQ = new Set(c.questions.map((q) => q.q.toLowerCase()));
  const nq = (Array.isArray(questions) ? questions : []).map(cleanQuestion).filter(Boolean).filter((q) => { const t = q.q.toLowerCase(); if (haveQ.has(t)) return false; haveQ.add(t); return true; }).map((q) => ({ ...q, id: uid(), added_day: day }));
  c.cards.push(...nc); c.questions.push(...nq);
  return { added: nc.length, skipped, questions: nq.length };
}

export async function localApi(path, method, body, day) {
  const d = load();
  const b = body || {};

  if (path === "/me" && method === "GET") {
    return { user: pubUser(d.user, day), courses: d.courses.map((c) => summarize(c, c.cards, c.progress, day)), talks: (d.talks || []).map(talkSum), today: todayInfo(d, day) };
  }
  // ---------- 🎤 presentations (same rules as src/talks.js) ----------
  if (path.startsWith("/talks")) {
    d.talks = d.talks || [];
    if (path === "/talks" && method === "POST") {
      const t = cleanTalk(b); if (!t.title) fail("Give it a name.");
      if (d.talks.length >= 50) fail("That's a lot of presentations. Delete an old one first.");
      const id = uid(); d.talks.push({ id, ...t, progress: {}, xp_rec: null, created_at: Date.now() }); save(d); return { id };
    }
    const m = path.match(/^\/talks\/([\w-]+)(\/practice)?$/), t = m && d.talks.find((x) => x.id === m[1]);
    if (!t) fail("That presentation wasn't found.", 404);
    if (!m[2] && method === "GET") return { talk: { ...t, xp_rec: undefined }, xp_today: t.xp_rec?.day === day ? t.xp_rec.xp : 0, cap: TALKXP.CAP };
    if (!m[2] && method === "PATCH") {
      const c = cleanTalk({ title: b.title ?? t.title, kind: b.kind ?? t.kind, date: b.date !== undefined ? b.date : t.date, color: b.color ?? t.color, data: b.data ?? t.data });
      Object.assign(t, { ...c, title: c.title || t.title }); if (b.progress !== undefined) t.progress = b.progress || {}; save(d); return { ok: true };
    }
    if (!m[2] && method === "DELETE") { d.talks = d.talks.filter((x) => x !== t); save(d); return { ok: true }; }
    if (m[2] && method === "POST") {
      let rec = t.xp_rec, delta = 0, note = null, lit = false;
      if (b.ev) ({ rec, delta, note } = talkEvent(rec, day, b.ev, Date.now()));
      t.xp_rec = rec; if (b.progress) t.progress = b.progress;
      const u = d.user;
      if (delta) { u.xp = (u.xp || 0) + delta; u.points = (u.points || 0) + Math.floor(delta / 2); const x = d.days[day] || {}; d.days[day] = { ...x, xp: (x.xp || 0) + delta }; }
      const left = d.courses.reduce((a, c) => a + (c.paused ? 0 : summarize(c, c.cards, c.progress, day).plan?.todayLeft || 0), 0);
      if (b.ev?.type === "done" && talkPracticedToday(rec, day) && u.last_study_day !== day && !u.paused_since && !left) {
        const st = streakState(u, day);
        if (st.protectedBy) { u.freezes = (u.freezes || 0) - st.protectedBy; u.streak = (u.streak || 0) + 1; } else u.streak = st.streak ? (u.streak || 0) + 1 : 1;
        u.best_streak = Math.max(u.best_streak || 0, u.streak); u.last_study_day = day; lit = true;
      }
      save(d); return { delta, note, xp_today: rec?.day === day ? rec.xp : 0, cap: TALKXP.CAP, streak_lit: lit };
    }
  }
  if (path === "/me" && method === "PATCH") {
    if (b.name !== undefined) d.user.name = String(b.name).slice(0, 60);
    if (b.daily_goal !== undefined) d.user.daily_goal = Math.min(10, Math.max(1, parseInt(b.daily_goal, 10) || 2));
    save(d); return { user: pubUser(d.user, day) };
  }
  if (path === "/courses" && method === "POST") {
    if (d.user.paused_since) endBreakLocal(d.user, day);
    if (!String(b.name || "").trim()) fail("Give the subject a name.");
    const c = { id: uid(), name: String(b.name).trim().slice(0, 80), color: (parseInt(b.color, 10) || 0) % 8, ...planFields(b), cards: [], questions: [], progress: {}, exams: [], created_at: day };
    const r = addContent(c, b.cards, b.questions, day);
    d.courses.push(c); save(d); return { id: c.id, ...r };
  }
  const m = path.match(/^\/courses\/([\w-]+)(\/[\w-]+)?$/);
  if (m) {
    const c = d.courses.find((x) => x.id === m[1]);
    if (!c) fail("That subject wasn't found.", 404);
    const sub = m[2] || "";
    if (!sub && method === "GET") {
      const { cards, questions, progress, exams, ...course } = c;
      return { course, cards, questions, progress, exams: [...exams].reverse().slice(0, 10) };
    }
    if (!sub && method === "PATCH") { Object.assign(c, planFields(b, c)); if (b.name) c.name = String(b.name).slice(0, 80); save(d); return { ok: true }; }
    if (sub === "/finish" && method === "POST") { c.archived = b.on ? 1 : 0; save(d); return { ok: true }; }
    if (sub === "/important" && method === "POST") { const ids = new Set((b.ids || []).map(String)); c.cards.forEach((k) => { if (ids.has(k.id)) k.important = b.on === false ? 0 : 1; }); save(d); return { ok: true, marked: ids.size }; }
    if (sub === "/shared-auto" && method === "POST") { c.shared_auto = b.on ? 1 : 0; save(d); return { ok: true }; }
    if (sub === "/batch" && method === "POST") {
      const from = String(b.name || "").slice(0, 40), to = String(b.rename || "").trim().slice(0, 40);
      if (!from) fail("Which batch?");
      if (b.delete) c.questions = c.questions.filter((q) => q.batch !== from);
      else { if (!to || to.toLowerCase() === "original") fail("Pick a different name."); c.questions.forEach((q) => { if (q.batch === from) q.batch = to; }); }
      save(d); return { ok: true };
    }
    if (sub === "/pause" && method === "POST") { c.paused = b.on ? 1 : 0; save(d); return { ok: true }; }
    if (!sub && method === "DELETE") { d.courses = d.courses.filter((x) => x !== c); save(d); return { ok: true }; }
    if (sub === "/cards" && method === "POST") { const r = addContent(c, b.cards, b.questions, day); save(d); return r; }
    if (sub === "/update-cards" && method === "POST") {
      let n = 0;
      for (const raw of b.cards || []) { const k = c.cards.find((x) => x.id === String(raw.id)), cc = cleanCard(raw); if (k && cc) { const { topic, added_day, important } = k; Object.assign(k, cc, { topic, added_day, important: important || 0 }); n++; } }
      save(d); return { ok: true, updated: n };
    }
    if (sub === "/delete-cards" && method === "POST") {
      const ids = new Set((b.ids || []).map(String));
      c.cards = c.cards.filter((k) => !ids.has(k.id));
      for (const id of ids) delete c.progress[id];
      const topics = new Set(c.cards.map((k) => k.topic || ""));
      c.questions = c.questions.filter((q) => topics.has(q.topic || ""));
      c.missed = mergeMissed(c.missed, [], [...ids]);
      save(d); return { ok: true, deleted: ids.size };
    }
    if (sub === "/game-best" && method === "POST") {
      c.games = JSON.stringify(mergeBest(c.games, String(b.kind || ""), b.score));
      save(d); return { games: JSON.parse(c.games) };
    }
    if (sub === "/missed" && method === "POST") {
      const ids = new Set(c.cards.map((k) => k.id));
      c.missed = mergeMissed(c.missed, (b.add || []).filter((x) => ids.has(String(x))), b.remove).filter((x) => ids.has(x));
      save(d); return { missed: c.missed };
    }
    if (sub === "/known" && method === "POST") {
      for (const id of b.card_ids || []) {
        if (b.known) { const p = c.progress[id]; c.progress[id] = p?.learned_at ? { ...p, box: Math.max(p.box || 0, 2) } : { box: 2, due: addDays(day, 2), learned_at: addDays(day, -1) }; }
        else delete c.progress[id];
      }
      save(d); return { ok: true };
    }
  }
  if (/^\/shared\/|^\/courses\/[\w-]+\/(share|unshare)$/.test(path)) fail("Shared study sets need a free account. Make one in Settings, it keeps everything you've done.", 403);
  const fm = path.match(/^\/fc\/([\w-]+)(\/custom|\/open|\/miss|\/lessons)?$/);
  if (fm) {
    const c = d.courses.find((x) => x.id === fm[1]);
    if (!c) fail("That subject wasn't found.", 404);
    const f = (c.fc ||= {}), today = () => (f.rec?.day === day ? f.rec.xp + (f.rec.bonus || 0) : 0);
    if (method === "GET") return { state: f.state || null, ts: f.ts || 0, xp_today: today(), cap: FC.CAP, custom: f.custom || null, open: f.open || [], open_state: f.open_state || null, open_xp: f.open_rec?.day === day ? f.open_rec.xp : 0, open_cap: OPENXP.CAP, miss: f.miss || [], lessons: f.lessons || [] };
    if (fm[2] === "/lessons") { f.lessons = lessonsClean(b.lessons); save(d); return { lessons: f.lessons }; }
    if (fm[2] === "/miss") { f.miss = missClean(b.miss); save(d); return { miss: f.miss }; }
    if (fm[2] === "/open") { f.open = openClean(b.open); f.open_state = b.state && Array.isArray(b.state.q) ? { q: b.state.q, done: b.state.done || 0, total: b.state.total || 0 } : null;
      let delta = 0, note = null; const u = d.user;
      if (b.ev) ({ rec: f.open_rec, delta, note } = openEvent(f.open_rec, day, b.ev, Date.now()));
      if (delta) { u.xp = (u.xp || 0) + delta; u.points = (u.points || 0) + delta; const t = d.days[day] || {}; d.days[day] = { ...t, xp: (t.xp || 0) + delta }; }
      save(d); return { open: f.open, delta, note, open_xp: f.open_rec?.day === day ? f.open_rec.xp : 0, open_cap: OPENXP.CAP, xp: u.xp || 0, points: u.points || 0 }; }
    if (fm[2]) { f.custom = fcCustom(b.custom); save(d); return { custom: f.custom }; }
    let delta = 0, note = null;
    if ((b.ts || 0) >= (f.ts || 0)) { f.state = b.state ?? null; f.ts = b.ts || 0; }
    if (b.ev) ({ rec: f.rec, delta, note } = fcEvent(f.rec, day, b.ev, Date.now(), c.cards.length * 2));
    const u = d.user;
    if (delta) { u.xp = Math.max(0, (u.xp || 0) + delta); u.points = Math.max(0, (u.points || 0) + delta); const t = d.days[day] || {}; d.days[day] = { ...t, xp: Math.max(0, (t.xp || 0) + delta) }; }
    save(d); return { delta, note, xp_today: today(), cap: FC.CAP, xp: u.xp || 0, points: u.points || 0 };
  }
  if (path === "/study" && method === "POST") {
    const c = d.courses.find((x) => x.id === b.course_id);
    if (!c) fail("That subject wasn't found.", 404);
    d.rounds ||= [];
    if (b.round_id && d.rounds.includes(b.round_id)) return { user: pubUser(d.user, day), today: todayInfo(d, day), duplicate: true };
    if (b.round_id) { d.rounds.push(b.round_id); if (d.rounds.length > 300) d.rounds = d.rounds.slice(-300); }
    // Same as the server: every answer feeds the "Know it" score; practice answers only move the schedule when wrong.
    for (const r of b.results || []) {
      if (!c.cards.some((k) => k.id === r.card_id)) continue;
      const prev = c.progress[r.card_id], ok = !!r.ok;
      if (r.mode === "practice" && !prev?.learned_at) continue;
      let box = prev?.box ?? 0, due = prev?.due || null;
      if (r.mode !== "practice" || !ok) ({ box, due } = nextReview(prev?.box, ok, r.mode === "learn" ? "learn" : "review", day, c.exam_date, (prev?.wrong_count || 0) > 0 || !ok));
      const next = { box, due, learned_at: prev?.learned_at || day, right_count: (prev?.right_count || 0) + (ok ? 1 : 0), wrong_count: (prev?.wrong_count || 0) + (ok ? 0 : 1), hist: addHist(prev?.hist, ok), last_seen: day };
      next.due = pullDue(next.due, mastery(next, day), day);
      c.progress[r.card_id] = next;
    }
    if (b.exam?.total > 0) c.exams.push({ day, score: b.exam.score, total: b.exam.total });
    if (b.counts !== false && b.drill) c.drill_day = day;
    const xp = Math.min(800, Math.max(0, parseInt(b.xp, 10) || 0));
    const u = d.user, counts = b.counts !== false, lights = counts && b.streak !== false;
    if (u.paused_since && lights) endBreakLocal(u, day);
    let usedFreeze = 0, earnedFreeze = false;
    u.xp = (u.xp || 0) + xp; u.points = (u.points || 0) + lessonCoins(xp, b.kind);
    if (lights && u.last_study_day !== day) {
      const st = streakState(u, day);
      if (st.protectedBy) { usedFreeze = st.protectedBy; u.freezes = (u.freezes || 0) - usedFreeze; u.streak = (u.streak || 0) + 1; }
      else u.streak = st.streak ? (u.streak || 0) + 1 : 1;
      u.best_streak = Math.max(u.best_streak || 0, u.streak); u.last_study_day = day;
    }
    const t = d.days[day] || {}, isLesson = counts && b.kind === "lesson";
    d.days[day] = { xp: (t.xp || 0) + xp, rounds: (t.rounds || 0) + (counts ? 1 : 0), lessons: (t.lessons || 0) + (isLesson ? 1 : 0), reviews: (t.reviews || 0) + (counts && !isLesson ? 1 : 0) };
    save(d); return { user: pubUser(u, day), today: todayInfo(d, day), used_freeze: usedFreeze, earned_freeze: earnedFreeze };
  }
  // ---------- pet, shop (same rules as the server) ----------
  if (path === "/pet/claim" && method === "POST") {
    const u = d.user; if (!cleanPet(u.pet)) { u.pet = newPet(day); u.points = (u.points || 0) + STARTER_POINTS; save(d); }
    return { user: pubUser(u, day) };
  }
  if (path === "/pet" && method === "POST") {
    const u = d.user, pet = cleanPet(u.pet); if (!pet) fail("Claim your egg first.");
    const r = petEdit(pet, b, u.xp); if (r.error) fail(r.error);
    u.pet = pet; save(d); return { user: pubUser(u, day) };
  }
  if (path === "/shop/buy" && method === "POST") {
    const u = d.user, pet = cleanPet(u.pet);
    const r = shopBuy(pet, { points: u.points || 0, freezes: u.freezes || 0, xp: u.xp }, String(b.item || ""), day);
    if (r.error) fail(r.error);
    u.points = r.points; u.freezes = r.freezes; if (pet) u.pet = pet; save(d); return { user: pubUser(u, day) };
  }
  if (path === "/pet/grow" && method === "POST") {
    const u = d.user, pet = cleanPet(u.pet); if (!pet) return { user: pubUser(u, day), grew: false };
    const before = stageOf(pet.days).id;
    if (pet.lastGrow === day) return { user: pubUser(u, day), grew: false, before, after: before };
    pet.days += 1; pet.lastGrow = day; u.pet = pet; save(d);
    return { user: pubUser(u, day), grew: true, before, after: stageOf(pet.days).id };
  }
  if (path === "/rank-count") return { n: null };
  if (path === "/break" && method === "POST") { if (b.on) d.user.paused_since = day; else endBreakLocal(d.user, day); save(d); return { user: pubUser(d.user, day) }; }
  if (path.startsWith("/push")) fail("Daily reminders need an account. Create one in Settings.");
  if (path === "/logout") return { ok: true };
  fail("That isn't available without an account.", 404);
}
