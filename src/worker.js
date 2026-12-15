// Study Mania API (Cloudflare Worker + D1)
import { sendPush } from "./webpush.js";
import { ensureDb } from "./migrate.js";
import { social, shareCoins, SOCIAL_TABLES_DELETE } from "./social.js";
import { library, sharedUpdates, LIBRARY_TABLES_DELETE } from "./library.js";
import { talks, talkList, TALK_TABLES_DELETE } from "./talks.js";
import { newPet, cleanPet, stageOf, petEdit, shopBuy, STARTER_POINTS } from "../public/pet.mjs";
import { addDays, daysBetween, isDay, nextReview, summarize, mergeBest, mastery, addHist, pullDue, cleanCard, cleanQuestion, weekStart, secondReminderHour, mergeMissed, fcEvent, FC, lessonCoins, fcCustom, openClean, openEvent, OPENXP, missClean, lessonsClean } from "../public/shared.mjs";

const SESSION_DAYS = 60;
const MAX_CARDS_PER_COURSE = 800;
const RECOVER_MAX_FAILS = 5;

// ---------- helpers ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
const err = (msg, status = 400) => json({ error: msg }, status);

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const randHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function pbkdf2(secret, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256));
}
// Security answers ignore case, spaces and punctuation ("Mr. Fluffy" = "mr fluffy").
const normAnswer = (a) => String(a || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
function safeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function localNow(tz) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const g = (t) => parts.find((p) => p.type === t).value;
    return { day: `${g("year")}-${g("month")}-${g("day")}`, hour: parseInt(g("hour"), 10) };
  } catch {
    const d = new Date();
    return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
  }
}

function cookieFor(token, url, maxAge) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `sm_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
function readCookie(req, name) {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}
async function currentUser(req, env) {
  const token = readCookie(req, "sm_session");
  if (!token) return null;
  return (await env.DB.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
    .bind(await sha256(token), Date.now()).first()) || null;
}
async function startSession(env, userId, url) {
  const token = randHex(32);
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, Date.now() + SESSION_DAYS * 864e5).run();
  return cookieFor(token, url, SESSION_DAYS * 86400);
}
const getUser = (env, id) => env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
// Usernames: 3-20 letters, numbers, _ or . (stored lowercase)
const cleanUsername = (u) => String(u || "").trim().replace(/^@/, "").toLowerCase();
const usernameProblem = (u) => !/^[a-z0-9_.]{3,20}$/.test(u) ? "Usernames are 3-20 letters, numbers, _ or ." : /^[._]|[._]$/.test(u) ? "Usernames can't start or end with _ or ." : null;
// Sign in / recover with either an email or a username.
const findByLogin = (env, login) => {
  const v = String(login || "").trim().toLowerCase();
  return v.includes("@") && !v.startsWith("@") ? env.DB.prepare("SELECT * FROM users WHERE email = ?").bind(v).first()
    : env.DB.prepare("SELECT * FROM users WHERE username = ?").bind(cleanUsername(v)).first();
};
// Is the streak still alive today? A missed day can be covered by a streak freeze.
function streakState(u, day) {
  const streak = u.streak || 0;
  if (u.paused_since) return { streak, protectedBy: 0 }; // on break: the streak waits
  if (!day || !u.last_study_day || u.last_study_day === day || u.last_study_day === addDays(day, -1)) return { streak, protectedBy: 0 };
  const missed = daysBetween(u.last_study_day, day) - 1;
  return missed <= (u.freezes || 0) ? { streak, protectedBy: missed } : { streak: 0, protectedBy: 0 };
}

function publicUser(u, day) {
  const st = streakState(u, day);
  return {
    id: u.id, email: u.email, username: u.username || null, name: u.name, tz: u.tz, remind_hour: u.remind_hour, daily_goal: u.daily_goal,
    xp: u.xp, streak: st.streak, freezes: u.freezes || 0, freeze_needed: st.protectedBy, best_streak: u.best_streak,
    last_study_day: u.last_study_day, has_security: !!u.sec_q1, lb_hidden: !!u.lb_hidden,
    points: u.points || 0, pet: parsePet(u.pet), paused_since: u.paused_since || null, ...(u.is_mod ? { is_mod: true } : {}),
  };
}

// Ending a break: count it as if you studied yesterday, so the streak carries on today.
async function endBreak(env, user, day) {
  const y = addDays(day, -1), last = user.last_study_day && user.last_study_day > y ? user.last_study_day : y;
  await env.DB.prepare("UPDATE users SET paused_since = NULL, last_study_day = CASE WHEN COALESCE(streak, 0) > 0 THEN ? ELSE last_study_day END WHERE id = ?").bind(last, user.id).run();
}
function parsePet(json) { try { return cleanPet(JSON.parse(json || "null")); } catch { return null; } }
// Just the look of a pet, for the leaderboard (no owned list).
// No pet name on the leaderboard, and an unhatched egg sends nothing about what's inside.
function petLook(json) {
  const p = parsePet(json); if (!p) return null;
  if (stageOf(p.days).id === "egg") return { days: p.days, claimed: p.claimed, wear: {} };
  return { species: p.species, skin: p.skin, eye: p.eye, hair: p.hair, color: p.color, dye: p.dye || null, days: p.days, wear: p.wear, claimed: p.claimed };
}

async function runBatch(env, stmts) {
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
}

async function insertContent(env, courseId, userId, rawCards, rawQuestions, day) {
  const start = await env.DB.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n, COUNT(*) AS c FROM cards WHERE course_id = ?").bind(courseId).first();
  const room = MAX_CARDS_PER_COURSE - (start.c || 0);
  const keepDay = (raw, clean) => { if (clean && isDay(raw.added_day)) clean.added_day = raw.added_day; return clean; };
  // Skip words this subject already has (overlapping slides pasted twice).
  const have = new Set((await env.DB.prepare("SELECT lower(term) AS t FROM cards WHERE course_id = ?").bind(courseId).all()).results.map((r) => r.t));
  let skipped = 0;
  const markOld = []; // an "important" word that's already in the set: mark the existing one instead of adding a copy
  const cards = (Array.isArray(rawCards) ? rawCards : []).map((r) => keepDay(r, cleanCard(r))).filter(Boolean)
    .filter((c) => { const k = c.term.toLowerCase(); if (have.has(k)) { skipped++; if (c.important) markOld.push(k); return false; } have.add(k); return true; })
    .slice(0, Math.max(0, room));
  const haveQ = new Set((await env.DB.prepare("SELECT lower(q) AS q FROM questions WHERE course_id = ?").bind(courseId).all()).results.map((r) => r.q));
  const qs = (Array.isArray(rawQuestions) ? rawQuestions : []).map((r) => keepDay(r, cleanQuestion(r))).filter(Boolean)
    .filter((q) => { const t = q.q.toLowerCase(); if (haveQ.has(t)) return false; haveQ.add(t); return true; }).slice(0, 400);
  const cardStmt = env.DB.prepare(
    `INSERT INTO cards (id, course_id, user_id, ord, added_day, topic, term, full, definition, simple, hook, example, answer, traps, confuse, related, formula, question, parts, scenario, important)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const qStart = await env.DB.prepare("SELECT COALESCE(MAX(ord), -1) + 1 AS n FROM questions WHERE course_id = ?").bind(courseId).first();
  const qStmt = env.DB.prepare("INSERT INTO questions (id, course_id, user_id, ord, added_day, topic, q, choices, answer, why, important, batch) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const ids = [];
  const stmts = cards.map((c, i) => {
    const id = crypto.randomUUID(); ids.push(id);
    return cardStmt.bind(id, courseId, userId, start.n + i, c.added_day || day, c.topic, c.term, c.full, c.definition, c.simple, c.hook, c.example,
      c.answer, JSON.stringify(c.traps), c.confuse, JSON.stringify(c.related), c.formula, c.question, c.parts?.length ? JSON.stringify(c.parts) : null, c.scenario || null, c.important ? 1 : 0);
  }).concat(qs.map((q, i) => qStmt.bind(crypto.randomUUID(), courseId, userId, qStart.n + i, q.added_day || day, q.topic, q.q, JSON.stringify(q.choices), q.answer, q.why, q.important ? 1 : 0, q.batch || null)))
    .concat(markOld.map((t) => env.DB.prepare("UPDATE cards SET important = 1 WHERE course_id = ? AND lower(term) = ?").bind(courseId, t)));
  await runBatch(env, stmts);
  return { added: cards.length, skipped, questions: qs.length, ids };
}

const ownCourse = (env, id, userId) => env.DB.prepare("SELECT * FROM courses WHERE id = ? AND user_id = ?").bind(id, userId).first();

async function courseSummaries(env, userId, day) {
  const courses = (await env.DB.prepare("SELECT * FROM courses WHERE user_id = ? ORDER BY COALESCE(exam_date, finish_by, '9999'), created_at").bind(userId).all()).results;
  const cards = (await env.DB.prepare("SELECT id, course_id, topic, added_day, important FROM cards WHERE user_id = ? ORDER BY course_id, ord").bind(userId).all()).results;
  const prog = (await env.DB.prepare("SELECT card_id, box, due, learned_at, right_count, wrong_count, last_seen, hist FROM progress WHERE user_id = ?").bind(userId).all()).results;
  const progress = Object.fromEntries(prog.map((p) => [p.card_id, p]));
  return courses.map((c) => summarize(c, cards.filter((k) => k.course_id === c.id), progress, day));
}

async function today(env, userId, day) {
  const row = await env.DB.prepare("SELECT xp, rounds, lessons, reviews FROM days WHERE user_id = ? AND day = ?").bind(userId, day).first();
  const { results } = await env.DB.prepare("SELECT day, xp, rounds FROM days WHERE user_id = ? AND day > ? ORDER BY day").bind(userId, addDays(day, -28)).all();
  return { xp: row?.xp || 0, rounds: row?.rounds || 0, lessons: row?.lessons || 0, reviews: row?.reviews || 0, recent: results };
}

// Presentation practice lights the streak only on days with no lessons waiting (same freeze rules as a lesson).
const lessonsLeftToday = async (env, user, day) => (await courseSummaries(env, user.id, day)).reduce((a, c) => a + (c.paused ? 0 : c.plan?.todayLeft || 0), 0);
async function lightStreak(env, user, day) {
  if (user.last_study_day === day) return false;
  let streak = user.streak || 0, freezes = user.freezes || 0;
  const st = streakState(user, day);
  if (st.protectedBy) { freezes -= st.protectedBy; streak += 1; } else streak = st.streak ? streak + 1 : 1;
  await env.DB.prepare("UPDATE users SET streak = ?, freezes = ?, best_streak = MAX(best_streak, ?), last_study_day = ? WHERE id = ?").bind(streak, freezes, streak, day, user.id).run();
  return true;
}
const readBody = async (req) => { try { return await req.json(); } catch { return {}; } };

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

async function sendResetEmail(env, to, link) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM || "Study Mania <onboarding@resend.dev>",
      to: [to],
      subject: "Reset your Study Mania password",
      text: `Someone asked to reset the password for your Study Mania account.\n\nReset it here (the link works for 30 minutes):\n${link}\n\nIf this wasn't you, ignore this email. Your password won't change.`,
      html: `<p>Someone asked to reset the password for your Study Mania account.</p><p><a href="${link}" style="display:inline-block;background:#2f9a7e;color:#fff;padding:12px 18px;border-radius:10px;text-decoration:none;font-weight:bold">Reset my password</a></p><p>The link works for 30 minutes. If this wasn't you, ignore this email. Your password won't change.</p>`,
    }),
  });
  return res.ok;
}

async function setPassword(env, userId, password) {
  const salt = randHex(16);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET pass_hash = ?, salt = ?, reset_hash = NULL, reset_expires = 0, recover_fails = 0, recover_lock_until = 0 WHERE id = ?")
      .bind(await pbkdf2(password, salt), salt, userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId), // sign out everywhere else
  ]);
}

// ---------- routes ----------
async function api(req, env, url) {
  const path = url.pathname.replace(/^\/api/, "");
  const method = req.method;
  const qday = isDay(url.searchParams.get("day")) ? url.searchParams.get("day") : null;

  // Hourly ping from the little reminders Worker. Safe to call any time:
  // each person gets at most one reminder a day, only at their chosen hour.
  if (path === "/cron") {
    // Remember when reminders last ran and what pinged it (Settings shows it, so a missing 15-minute timer is easy to spot).
    const from = new URL(req.url).searchParams.get("from") === "cf" ? "cf" : "gh";
    await env.DB.prepare("INSERT OR REPLACE INTO app_state (k, v) VALUES ('cron_last', ?), ('cron_src', ?)").bind(String(Date.now()), from).run();
    await sendReminders(env); return json({ ok: true });
  }

  if (path === "/config" && method === "GET") return json({ email_reset: !!env.RESEND_API_KEY, push: !!env.VAPID_PUBLIC_KEY });

  if (path === "/signup" && method === "POST") {
    const b = await readBody(req);
    const email = str(b.email, 200).toLowerCase();
    const password = typeof b.password === "string" ? b.password : "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err("Enter a valid email address.");
    if (password.length < 8) return err("Use at least 8 characters for your password.");
    const username = cleanUsername(b.username);
    const uProblem = usernameProblem(username);
    if (uProblem) return err(uProblem);
    if (await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first()) return err("There's already an account with that email. Sign in instead.", 409);
    if (await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(username).first()) return err("That username is taken. Try another.", 409);
    const id = crypto.randomUUID(), salt = randHex(16);
    await env.DB.prepare("INSERT INTO users (id, email, username, name, pass_hash, salt, tz) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(id, email, username, str(b.name, 60) || null, await pbkdf2(password, salt), salt, str(b.tz, 60) || "America/New_York").run();
    return json({ user: publicUser(await getUser(env, id), qday) }, 200, { "set-cookie": await startSession(env, id, url) });
  }

  if (path === "/username-check" && method === "GET") {
    const u = cleanUsername(url.searchParams.get("u"));
    const problem = usernameProblem(u);
    if (problem) return json({ ok: false, reason: problem });
    const taken = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(u).first();
    return json({ ok: !taken, reason: taken ? "That username is taken." : null });
  }

  if (path === "/leaderboard" && method === "GET") {
    const board = url.searchParams.get("board") === "streak" ? "streak" : "week";
    const d = qday || new Date().toISOString().slice(0, 10);
    const me = await currentUser(req, env);
    let rows, mine = null;
    if (board === "week") {
      const since = weekStart(d);
      rows = (await env.DB.prepare(
        `SELECT u.id, u.username, u.streak, u.xp, u.pet, SUM(x.xp) AS score FROM days x JOIN users u ON u.id = x.user_id
         WHERE x.day >= ? AND u.username IS NOT NULL AND COALESCE(u.lb_hidden, 0) = 0
         GROUP BY u.id HAVING score > 0 ORDER BY score DESC, u.streak DESC LIMIT 10`).bind(since).all()).results;
      if (me) {
        const s = (await env.DB.prepare("SELECT COALESCE(SUM(xp), 0) AS score FROM days WHERE user_id = ? AND day >= ?").bind(me.id, since).first()).score;
        const ahead = (await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM (SELECT x.user_id, SUM(x.xp) AS t FROM days x JOIN users u ON u.id = x.user_id
           WHERE x.day >= ? AND u.username IS NOT NULL AND COALESCE(u.lb_hidden, 0) = 0 AND u.id != ? GROUP BY x.user_id HAVING t > ?)`).bind(since, me.id, s).first()).n;
        mine = { score: s, rank: s > 0 ? ahead + 1 : null };
      }
    } else {
      const alive = addDays(d, -1);
      rows = (await env.DB.prepare(
        `SELECT id, username, xp, pet, streak AS score FROM users WHERE username IS NOT NULL AND COALESCE(lb_hidden, 0) = 0
         AND streak > 0 AND last_study_day >= ? ORDER BY streak DESC, xp DESC LIMIT 10`).bind(alive).all()).results;
      if (me) {
        const s = streakState(me, d).streak;
        const ahead = (await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM users WHERE username IS NOT NULL AND COALESCE(lb_hidden, 0) = 0 AND last_study_day >= ? AND streak > ? AND id != ?").bind(alive, s, me.id).first()).n;
        mine = { score: s, rank: s > 0 ? ahead + 1 : null };
      }
    }
    const players = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE username IS NOT NULL").first()).n;
    return json({ board, top: rows.map((r, i) => ({ rank: i + 1, username: r.username, score: r.score, xp: r.xp || 0, pet: petLook(r.pet), me: me?.id === r.id })), me: mine, hidden: !!me?.lb_hidden, players });
  }

  if (path === "/login" && method === "POST") {
    const b = await readBody(req);
    const u = await findByLogin(env, b.login ?? b.email);
    const ok = u && safeEqual(await pbkdf2(String(b.password || ""), u.salt), u.pass_hash);
    if (!ok) return err("That username or email and password don't match. Check them and try again, or tap Forgot password.", 401);
    if (b.tz) await env.DB.prepare("UPDATE users SET tz = ? WHERE id = ?").bind(str(b.tz, 60), u.id).run();
    return json({ user: publicUser(u, qday) }, 200, { "set-cookie": await startSession(env, u.id, url) });
  }

  if (path === "/logout" && method === "POST") {
    const token = readCookie(req, "sm_session");
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
    return json({ ok: true }, 200, { "set-cookie": cookieFor("", url, 0) });
  }

  // ----- forgot password: email link -----
  if (path === "/forgot" && method === "POST") {
    if (!env.RESEND_API_KEY) return err("Email reset isn't set up. Use your security questions instead.", 400);
    const b = await readBody(req);
    const u = await findByLogin(env, b.login ?? b.email);
    if (u && !(u.reset_expires > Date.now() + 25 * 60e3)) { // at most one email every 5 minutes
      const token = randHex(24);
      await env.DB.prepare("UPDATE users SET reset_hash = ?, reset_expires = ? WHERE id = ?").bind(await sha256(token), Date.now() + 30 * 60e3, u.id).run();
      await sendResetEmail(env, u.email, `${url.origin}/#/reset/${token}`);
    }
    return json({ ok: true }); // same answer either way, so nobody can test which emails have accounts
  }
  if (path === "/reset" && method === "POST") {
    const b = await readBody(req);
    if (typeof b.password !== "string" || b.password.length < 8) return err("Use at least 8 characters for your new password.");
    const u = await env.DB.prepare("SELECT * FROM users WHERE reset_hash = ? AND reset_expires > ?").bind(await sha256(String(b.token || "")), Date.now()).first();
    if (!u) return err("That reset link has expired or was already used. Ask for a new one.", 400);
    await setPassword(env, u.id, b.password);
    return json({ user: publicUser(u, qday) }, 200, { "set-cookie": await startSession(env, u.id, url) });
  }

  // ----- forgot password: security questions -----
  if (path === "/recover/questions" && method === "POST") {
    const b = await readBody(req);
    const u = await findByLogin(env, b.login ?? b.email);
    if (!u) return err("There's no account with that username or email.", 404);
    if (!u.sec_q1) return err("This account didn't set up security questions.", 400);
    return json({ questions: [u.sec_q1, u.sec_q2] });
  }
  if (path === "/recover/reset" && method === "POST") {
    const b = await readBody(req);
    const u = await findByLogin(env, b.login ?? b.email);
    if (!u || !u.sec_q1) return err("That account can't be recovered with questions.", 400);
    if (u.recover_lock_until > Date.now()) {
      const mins = Math.ceil((u.recover_lock_until - Date.now()) / 60e3);
      return err(`Too many wrong tries. Wait ${mins} minute${mins > 1 ? "s" : ""} and try again.`, 429);
    }
    if (typeof b.password !== "string" || b.password.length < 8) return err("Use at least 8 characters for your new password.");
    const a = Array.isArray(b.answers) ? b.answers : [];
    const ok = safeEqual(await pbkdf2(normAnswer(a[0]), u.sec_salt), u.sec_a1) & safeEqual(await pbkdf2(normAnswer(a[1]), u.sec_salt), u.sec_a2);
    if (!ok) {
      const fails = (u.recover_fails || 0) + 1;
      const lock = fails >= RECOVER_MAX_FAILS ? Date.now() + 60 * 60e3 : 0;
      await env.DB.prepare("UPDATE users SET recover_fails = ?, recover_lock_until = ? WHERE id = ?").bind(lock ? 0 : fails, lock, u.id).run();
      return err(lock ? "Too many wrong tries. Recovery is locked for 1 hour." : `Those answers don't match. ${RECOVER_MAX_FAILS - fails} tr${RECOVER_MAX_FAILS - fails === 1 ? "y" : "ies"} left.`, 401);
    }
    await setPassword(env, u.id, b.password);
    return json({ user: publicUser(u, qday) }, 200, { "set-cookie": await startSession(env, u.id, url) });
  }

  // Everything below needs a signed-in user.
  const user = await currentUser(req, env);
  if (!user) return err("Sign in to continue.", 401);
  const day = qday || localNow(user.tz).day;

  if (path === "/me" && method === "GET") {
    const courses = await courseSummaries(env, user.id, day), up = await sharedUpdates(env, courses);
    for (const c of courses) { const s = c.shared_from && up[c.shared_from]; if (s) c.shared_by = s.owner; if (s && !s.hidden && s.version > (c.shared_ver || 0)) c.shared_update = { by: s.owner, version: s.version }; }
    const st = (await env.DB.prepare("SELECT k, v FROM app_state WHERE k IN ('cron_last', 'cron_src')").all()).results, sv = Object.fromEntries(st.map((r) => [r.k, r.v]));
    return json({ user: publicUser(user, day), courses, talks: await talkList(env, user.id), today: await today(env, user.id, day), cron: sv.cron_last ? { last: +sv.cron_last, src: sv.cron_src } : null });
  }
  if (path === "/me" && method === "PATCH") {
    const b = await readBody(req);
    const goal = Math.min(10, Math.max(1, parseInt(b.daily_goal ?? user.daily_goal, 10) || 2));
    const hour = parseInt(b.remind_hour ?? user.remind_hour, 10);
    let username = user.username;
    if (b.username !== undefined && cleanUsername(b.username) !== user.username) {
      username = cleanUsername(b.username);
      const problem = usernameProblem(username);
      if (problem) return err(problem);
      if (await env.DB.prepare("SELECT id FROM users WHERE username = ? AND id != ?").bind(username, user.id).first()) return err("That username is taken. Try another.", 409);
    }
    await env.DB.prepare("UPDATE users SET name = ?, tz = ?, remind_hour = ?, daily_goal = ?, username = ?, lb_hidden = ? WHERE id = ?")
      .bind(b.name !== undefined ? str(b.name, 60) : user.name, b.tz ? str(b.tz, 60) : user.tz, isNaN(hour) ? user.remind_hour : Math.min(23, Math.max(0, hour)), goal,
        username, b.lb_hidden !== undefined ? (b.lb_hidden ? 1 : 0) : user.lb_hidden || 0, user.id).run();
    return json({ user: publicUser(await getUser(env, user.id), day) });
  }
  if (path === "/me/security" && method === "POST") {
    const b = await readBody(req);
    const q1 = str(b.q1, 120), q2 = str(b.q2, 120);
    if (!q1 || !q2 || q1 === q2) return err("Pick two different questions.");
    if (normAnswer(b.a1).length < 2 || normAnswer(b.a2).length < 2) return err("Answer both questions.");
    const salt = randHex(16);
    await env.DB.prepare("UPDATE users SET sec_q1 = ?, sec_a1 = ?, sec_q2 = ?, sec_a2 = ?, sec_salt = ?, recover_fails = 0 WHERE id = ?")
      .bind(q1, await pbkdf2(normAnswer(b.a1), salt), q2, await pbkdf2(normAnswer(b.a2), salt), salt, user.id).run();
    return json({ ok: true });
  }

  if (path === "/courses" && method === "POST") {
    if (user.paused_since) await endBreak(env, user, day); // a new class ends the break
    const b = await readBody(req);
    const name = str(b.name, 80);
    if (!name) return err("Give the subject a name.");
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM courses WHERE user_id = ?").bind(user.id).first();
    if (count.n >= 30) return err("You've hit the 30-subject limit. Delete an old one first.");
    const id = crypto.randomUUID(), p = planFields(b);
    await env.DB.prepare("INSERT INTO courses (id, user_id, name, exam_date, review_days, finish_by, as_you_go, keep_up_days, color, more_total, more_have, more_every, more_share, notes_done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, user.id, name, p.exam_date, p.review_days, p.finish_by, p.as_you_go, p.keep_up_days, (parseInt(b.color, 10) || 0) % 8, p.more_total, p.more_have, p.more_every, p.more_share, p.notes_done).run();
    const r = await insertContent(env, id, user.id, b.cards, b.questions, day);
    return json({ id, ...r });
  }

  // Bring a guest's on-device data into their new account.
  if (path === "/import" && method === "POST") {
    const b = await readBody(req);
    const courses = Array.isArray(b.courses) ? b.courses.slice(0, 30) : [];
    for (const c of courses) {
      const id = crypto.randomUUID(), p = planFields(c);
      await env.DB.prepare("INSERT INTO courses (id, user_id, name, exam_date, review_days, finish_by, as_you_go, keep_up_days, color, more_total, more_have, more_every, more_share, notes_done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, user.id, str(c.name, 80) || "My subject", p.exam_date, p.review_days, p.finish_by, p.as_you_go, p.keep_up_days, (parseInt(c.color, 10) || 0) % 8, p.more_total, p.more_have, p.more_every, p.more_share, p.notes_done).run();
      const cards = Array.isArray(c.cards) ? c.cards : [];
      const r = await insertContent(env, id, user.id, cards, c.questions, day);
      const stmts = [];
      cards.forEach((k, i) => {
        const pr = c.progress?.[k.id];
        if (!pr || !r.ids[i]) return;
        stmts.push(env.DB.prepare("INSERT INTO progress (card_id, user_id, course_id, box, due, learned_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(r.ids[i], user.id, id, Math.min(5, Math.max(0, parseInt(pr.box, 10) || 0)), isDay(pr.due) ? pr.due : day, isDay(pr.learned_at) ? pr.learned_at : null));
      });
      (Array.isArray(c.exams) ? c.exams.slice(0, 100) : []).forEach((e) => {
        if (isDay(e.day)) stmts.push(env.DB.prepare("INSERT INTO exams (id, user_id, course_id, day, score, total) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), user.id, id, e.day, parseInt(e.score, 10) || 0, parseInt(e.total, 10) || 0));
      });
      await runBatch(env, stmts);
    }
    const days = Array.isArray(b.days) ? b.days.slice(0, 400) : [];
    await runBatch(env, days.filter((d) => isDay(d.day)).map((d) =>
      env.DB.prepare("INSERT INTO days (user_id, day, xp, rounds) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, day) DO UPDATE SET xp = xp + excluded.xp, rounds = rounds + excluded.rounds")
        .bind(user.id, d.day, parseInt(d.xp, 10) || 0, parseInt(d.rounds, 10) || 0)));
    const gu = b.user || {};
    const gStreak = parseInt(gu.streak, 10) || 0;
    await env.DB.prepare(`UPDATE users SET xp = xp + ?, best_streak = MAX(best_streak, ?, ?),
        streak = CASE WHEN COALESCE(last_study_day, '') < ? THEN ? ELSE streak END,
        last_study_day = CASE WHEN COALESCE(last_study_day, '') < ? THEN ? ELSE last_study_day END WHERE id = ?`)
      .bind(Math.min(1e6, parseInt(gu.xp, 10) || 0), parseInt(gu.best_streak, 10) || 0, gStreak,
        isDay(gu.last_study_day) ? gu.last_study_day : "", gStreak, isDay(gu.last_study_day) ? gu.last_study_day : "", isDay(gu.last_study_day) ? gu.last_study_day : null, user.id).run();
    // Bring the guest's pet and points along if the account doesn't have a pet yet.
    const gp = cleanPet(gu.pet);
    if (gp && !parsePet((await getUser(env, user.id)).pet))
      await env.DB.prepare("UPDATE users SET pet = ?, points = COALESCE(points, 0) + ? WHERE id = ?").bind(JSON.stringify(gp), Math.min(1e6, Math.max(0, parseInt(gu.points, 10) || 0)), user.id).run();
    return json({ ok: true, courses: courses.length });
  }

  { const lib = await library(path, method, req, env, user, day, { json, err, readBody, ownCourse }); if (lib) return lib; }
  if (path.startsWith("/talks")) { const r = await talks(path, method, req, env, user, day, { json, err, readBody, lessonsLeftToday, lightStreak }); if (r) return r; }
  const m = path.match(/^\/courses\/([\w-]+)(\/[\w-]+)?$/);
  if (m) {
    const course = await ownCourse(env, m[1], user.id);
    if (!course) return err("That subject wasn't found.", 404);
    const sub = m[2] || "";

    if (!sub && method === "GET") {
      const cards = (await env.DB.prepare("SELECT * FROM cards WHERE course_id = ? ORDER BY ord").bind(course.id).all()).results
        .map((c) => ({ ...c, traps: JSON.parse(c.traps || "[]"), related: JSON.parse(c.related || "[]"), parts: JSON.parse(c.parts || "[]") }));
      const questions = (await env.DB.prepare("SELECT id, topic, q, choices, answer, why, added_day, important, batch FROM questions WHERE course_id = ? ORDER BY ord").bind(course.id).all()).results
        .map((q) => ({ ...q, choices: JSON.parse(q.choices || "[]") }));
      const prog = (await env.DB.prepare("SELECT card_id, box, due, learned_at, right_count, wrong_count, last_seen, hist FROM progress WHERE course_id = ?").bind(course.id).all()).results;
      const exams = (await env.DB.prepare("SELECT day, score, total FROM exams WHERE course_id = ? ORDER BY day DESC, rowid DESC LIMIT 10").bind(course.id).all()).results;
      const shared = await env.DB.prepare("SELECT id, version, copies, hidden FROM shared_sets WHERE course_id = ?").bind(course.id).first();
      return json({ course, cards, questions, exams, progress: Object.fromEntries(prog.map((p) => [p.card_id, p])), shared: shared || null });
    }
    if (!sub && method === "PATCH") {
      const b = await readBody(req), p = planFields(b, course);
      await env.DB.prepare("UPDATE courses SET name = ?, exam_date = ?, review_days = ?, finish_by = ?, as_you_go = ?, keep_up_days = ?, color = ?, more_total = ?, more_have = ?, more_every = ?, more_share = ?, notes_done = ? WHERE id = ?")
        .bind(str(b.name, 80) || course.name, p.exam_date, p.review_days, p.finish_by, p.as_you_go, p.keep_up_days,
          b.color !== undefined ? (parseInt(b.color, 10) || 0) % 8 : course.color, p.more_total, p.more_have, p.more_every, p.more_share, p.notes_done, course.id).run();
      return json({ ok: true });
    }
    if (sub === "/important" && method === "POST") {
      // ⭐ mark (or unmark) existing words as important. Only changes the flag: progress and everything else stay.
      const b = await readBody(req), ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 1000);
      await runBatch(env, ids.map((cid) => env.DB.prepare("UPDATE cards SET important = ? WHERE id = ? AND course_id = ?").bind(b.on === false ? 0 : 1, cid, course.id)));
      return json({ ok: true, marked: ids.length });
    }
    if (sub === "/shared-auto" && method === "POST") {
      // A class copied from a shared set gets the owner's updates automatically, unless you turn that off.
      const b = await readBody(req);
      await env.DB.prepare("UPDATE courses SET shared_auto = ? WHERE id = ?").bind(b.on ? 1 : 0, course.id).run();
      return json({ ok: true });
    }
    if (sub === "/batch" && method === "POST") {
      // Rename or delete a batch of added practice questions ("Original" can't be touched).
      const b = await readBody(req), from = String(b.name || "").slice(0, 40), to = String(b.rename || "").trim().slice(0, 40);
      if (!from) return err("Which batch?", 400);
      if (b.delete) { await env.DB.prepare("DELETE FROM questions WHERE course_id = ? AND batch = ?").bind(course.id, from).run(); return json({ ok: true }); }
      if (!to || to.toLowerCase() === "original") return err("Pick a different name.", 400);
      await env.DB.prepare("UPDATE questions SET batch = ? WHERE course_id = ? AND batch = ?").bind(to, course.id, from).run();
      return json({ ok: true });
    }
    if (sub === "/pause" && method === "POST") {
      // Pause daily lessons for this class (it still has flashcards, games, review). Never protects the streak.
      const b = await readBody(req);
      await env.DB.prepare("UPDATE courses SET paused = ? WHERE id = ?").bind(b.on ? 1 : 0, course.id).run();
      return json({ ok: true });
    }
    if (sub === "/finish" && method === "POST") {
      const b = await readBody(req);
      await env.DB.prepare("UPDATE courses SET archived = ? WHERE id = ?").bind(b.on ? 1 : 0, course.id).run();
      return json({ ok: true });
    }
    if (!sub && method === "DELETE") {
      await env.DB.prepare("DELETE FROM shared_sets WHERE course_id = ? AND owner_id = ?").bind(course.id, user.id).run(); // a deleted class stops being shared
      await env.DB.batch(["progress", "cards", "questions", "exams"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE course_id = ?`).bind(course.id))
        .concat(env.DB.prepare("DELETE FROM courses WHERE id = ?").bind(course.id)));
      return json({ ok: true });
    }
    if (sub === "/delete-cards" && method === "POST") {
      // Delete a lesson (or everything from one upload) that was added by accident: its words, your progress on them,
      // and practice-exam questions for topics that no longer have any words.
      const b = await readBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 500);
      if (!ids.length) return json({ error: "Nothing to delete." }, 400);
      const ph = ids.map(() => "?").join(",");
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM progress WHERE course_id = ? AND card_id IN (${ph})`).bind(course.id, ...ids),
        env.DB.prepare(`DELETE FROM cards WHERE course_id = ? AND id IN (${ph})`).bind(course.id, ...ids),
        env.DB.prepare("DELETE FROM questions WHERE course_id = ? AND COALESCE(topic, '') NOT IN (SELECT COALESCE(topic, '') FROM cards WHERE course_id = ?)").bind(course.id, course.id),
        env.DB.prepare("UPDATE courses SET missed = ? WHERE id = ?").bind(JSON.stringify(mergeMissed(course.missed, [], ids)), course.id),
      ]);
      return json({ ok: true, deleted: ids.length });
    }
    if (sub === "/game-best" && method === "POST") {
      const b = await readBody(req);
      const best = mergeBest(course.games, String(b.kind || ""), b.score);
      await env.DB.prepare("UPDATE courses SET games = ? WHERE id = ?").bind(JSON.stringify(best), course.id).run();
      return json({ games: best });
    }
    if (sub === "/missed" && method === "POST") {
      // Words you got wrong in this subject (cram, speed round, practice exam). Merged here so two devices don't overwrite each other.
      const b = await readBody(req), ids = new Set((await env.DB.prepare("SELECT id FROM cards WHERE course_id = ?").bind(course.id).all()).results.map((r) => r.id));
      const list = mergeMissed(course.missed, (b.add || []).filter((x) => ids.has(String(x))), b.remove).filter((x) => ids.has(x));
      await env.DB.prepare("UPDATE courses SET missed = ? WHERE id = ?").bind(JSON.stringify(list), course.id).run();
      return json({ missed: list });
    }
    if (sub === "/cards" && method === "POST") {
      const b = await readBody(req);
      return json(await insertContent(env, course.id, user.id, b.cards, b.questions, day));
    }
    if (sub === "/update-cards" && method === "POST") {
      // Fix my study set: correct a word's text in place. Same id, so progress, reviews, flashcard edits all stay.
      const b = await readBody(req);
      const stmts = [];
      for (const raw of (Array.isArray(b.cards) ? b.cards : []).slice(0, 500)) {
        const c = cleanCard(raw), cid = String(raw?.id || "");
        if (!c || !cid) continue;
        stmts.push(env.DB.prepare(`UPDATE cards SET term = ?, full = ?, definition = ?, simple = ?, hook = ?, example = ?, answer = ?, traps = ?, confuse = ?, related = ?, formula = ?, question = ?, parts = ?, scenario = ?
            WHERE id = ? AND course_id = ?`)
          .bind(c.term, c.full, c.definition, c.simple, c.hook, c.example, c.answer, JSON.stringify(c.traps), c.confuse, JSON.stringify(c.related), c.formula, c.question,
            c.parts?.length ? JSON.stringify(c.parts) : null, c.scenario || null, cid, course.id));
      }
      await runBatch(env, stmts);
      return json({ ok: true, updated: stmts.length });
    }
    if (sub === "/known" && method === "POST") {
      // Check lessons off as "already studied" (or undo). Counts as learned before today.
      const b = await readBody(req);
      const ids = Array.isArray(b.card_ids) ? b.card_ids.slice(0, 800).map(String) : [];
      await runBatch(env, ids.map((cid) => b.known
        ? env.DB.prepare(`INSERT INTO progress (card_id, user_id, course_id, box, due, learned_at)
             SELECT id, ?, ?, 2, ?, ? FROM cards WHERE id = ? AND course_id = ?
             ON CONFLICT(card_id) DO UPDATE SET learned_at = COALESCE(learned_at, excluded.learned_at), box = MAX(box, 2)`)
            .bind(user.id, course.id, addDays(day, 2), addDays(day, -1), cid, course.id)
        : env.DB.prepare("DELETE FROM progress WHERE card_id = ? AND course_id = ?").bind(cid, course.id)));
      return json({ ok: true });
    }
  }

  if (path === "/study" && method === "POST") {
    // Save one finished lesson, review round or practice exam.
    const b = await readBody(req);
    const course = await ownCourse(env, String(b.course_id || ""), user.id);
    if (!course) return err("That subject wasn't found.", 404);
    // Each save carries an id. If the same save arrives twice (bad signal, retry), count it once.
    const rid = str(b.round_id, 80);
    if (rid) {
      const seen = await env.DB.prepare("SELECT id FROM study_rounds WHERE id = ?").bind(user.id + ":" + rid).first();
      if (seen) return json({ user: publicUser(user, day), today: await today(env, user.id, day), duplicate: true });
      await env.DB.prepare("INSERT INTO study_rounds (id, user_id, day) VALUES (?, ?, ?)").bind(user.id + ":" + rid, user.id, day).run();
    }
    const results = Array.isArray(b.results) ? b.results.slice(0, 300) : [];
    const stmts = [];
    // Every answer is saved for the "Know it" score (hist + last_seen).
    //   learn / review: also moves the word's review schedule, like always.
    //   practice (Rapid fire, games, practice exams): a right answer only feeds the score;
    //   a wrong one sends the word back to review soon, like a missed review.
    // Weak words come back sooner than their normal review date (pullDue).
    const state = {};
    for (const r of results) {
      const cid = String(r.card_id || ""), ok = !!r.ok;
      if (!(cid in state)) state[cid] = await env.DB.prepare("SELECT box, due, learned_at, right_count, wrong_count, hist FROM progress WHERE card_id = ? AND course_id = ?").bind(cid, course.id).first();
      const prev = state[cid];
      if (r.mode === "practice" && !prev?.learned_at) continue; // not learned yet: nothing to score
      const hist = addHist(prev?.hist, ok);
      let box = prev?.box ?? 0, due = prev?.due || null;
      if (r.mode !== "practice" || !ok) ({ box, due } = nextReview(prev?.box, ok, r.mode === "learn" ? "learn" : "review", day, course.exam_date, (prev?.wrong_count || 0) > 0 || !ok));
      const next = { box, due, learned_at: prev?.learned_at || day, right_count: (prev?.right_count || 0) + (ok ? 1 : 0), wrong_count: (prev?.wrong_count || 0) + (ok ? 0 : 1), hist, last_seen: day };
      next.due = pullDue(next.due, mastery(next, day), day);
      state[cid] = next;
    }
    for (const [cid, p] of Object.entries(state)) {
      if (!p?.hist) continue; // only read, never answered
      stmts.push(env.DB.prepare(
        `INSERT INTO progress (card_id, user_id, course_id, box, due, learned_at, right_count, wrong_count, hist, last_seen)
         SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM cards WHERE id = ? AND course_id = ?
         ON CONFLICT(card_id) DO UPDATE SET box = excluded.box, due = excluded.due, learned_at = COALESCE(learned_at, excluded.learned_at),
           right_count = excluded.right_count, wrong_count = excluded.wrong_count, hist = excluded.hist, last_seen = excluded.last_seen`
      ).bind(user.id, course.id, p.box, p.due, p.learned_at, p.right_count, p.wrong_count, p.hist, p.last_seen, cid, course.id));
    }
    if (b.exam && Number.isFinite(+b.exam.total) && +b.exam.total > 0) {
      stmts.push(env.DB.prepare("INSERT INTO exams (id, user_id, course_id, day, score, total) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), user.id, course.id, day, Math.max(0, parseInt(b.exam.score, 10) || 0), Math.min(500, parseInt(b.exam.total, 10))));
    }
    const xp = Math.min(800, Math.max(0, parseInt(b.xp, 10) || 0));
    if (user.paused_since && b.counts !== false && b.streak !== false) { await endBreak(env, user, day); Object.assign(user, await getUser(env, user.id)); }
    // A round only counts toward the streak and daily goal if it was finished (or 80% done).
    const counts = b.counts !== false;
    // The streak only lights from a lesson (or a review when you have no lessons left); the app says which with b.streak.
    const lights = counts && b.streak !== false;
    let streak = user.streak || 0, freezes = user.freezes || 0, usedFreeze = 0, earnedFreeze = false;
    if (lights && user.last_study_day !== day) {
      const st = streakState(user, day);
      if (st.protectedBy) { usedFreeze = st.protectedBy; freezes -= usedFreeze; streak += 1; }
      else streak = st.streak ? streak + 1 : 1;
    }
    const isLesson = counts && b.kind === "lesson", isReview = counts && !isLesson;
    if (counts && b.drill) stmts.push(env.DB.prepare("UPDATE courses SET drill_day = ? WHERE id = ?").bind(day, course.id));
    stmts.push(env.DB.prepare(`INSERT INTO days (user_id, day, xp, rounds, lessons, reviews) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, day) DO UPDATE SET
        xp = xp + excluded.xp, rounds = rounds + excluded.rounds, lessons = lessons + excluded.lessons, reviews = reviews + excluded.reviews`)
      .bind(user.id, day, xp, counts ? 1 : 0, isLesson ? 1 : 0, isReview ? 1 : 0));
    const coins = lessonCoins(xp, b.kind);
    if (coins > 0) stmts.push(...(await shareCoins(env, user, coins, day))); // friends get a 5% bonus (you keep all of yours)
    if (lights) stmts.push(env.DB.prepare("UPDATE users SET xp = xp + ?, points = COALESCE(points, 0) + ?, streak = ?, freezes = ?, best_streak = MAX(best_streak, ?), last_study_day = ? WHERE id = ?").bind(xp, coins, streak, freezes, streak, day, user.id));
    else stmts.push(env.DB.prepare("UPDATE users SET xp = xp + ?, points = COALESCE(points, 0) + ? WHERE id = ?").bind(xp, coins, user.id));
    await runBatch(env, stmts);
    return json({ user: publicUser(await getUser(env, user.id), day), today: await today(env, user.id, day), used_freeze: usedFreeze, earned_freeze: earnedFreeze });
  }

  // ---------- break mode: all classes done, so the streak waits until a new class ----------
  if (path === "/break" && method === "POST") {
    const b = await readBody(req);
    if (b.on) await env.DB.prepare("UPDATE users SET paused_since = ? WHERE id = ?").bind(day, user.id).run();
    else await endBreak(env, user, day);
    return json({ user: publicUser(await getUser(env, user.id), day) });
  }
  // ---------- pet, shop, ranks ----------
  if (path === "/pet/claim" && method === "POST") {
    if (parsePet(user.pet)) return json({ user: publicUser(user, day) });
    const pet = newPet(day);
    await env.DB.prepare("UPDATE users SET pet = ?, points = COALESCE(points, 0) + ? WHERE id = ?").bind(JSON.stringify(pet), STARTER_POINTS, user.id).run();
    return json({ user: publicUser(await getUser(env, user.id), day) });
  }
  if (path === "/pet" && method === "POST") {
    const pet = parsePet(user.pet); if (!pet) return err("Claim your egg first.", 400);
    const b = await readBody(req);
    const r = petEdit(pet, b, user.xp);
    if (r.error) return err(r.error, 400);
    await env.DB.prepare("UPDATE users SET pet = ? WHERE id = ?").bind(JSON.stringify(pet), user.id).run();
    return json({ user: publicUser(await getUser(env, user.id), day) });
  }
  if (path === "/shop/buy" && method === "POST") {
    const b = await readBody(req), pet = parsePet(user.pet);
    const r = shopBuy(pet, { points: user.points || 0, freezes: user.freezes || 0, xp: user.xp }, String(b.item || ""), day);
    if (r.error) return err(r.error, 400);
    await env.DB.prepare("UPDATE users SET points = ?, freezes = ?, pet = ? WHERE id = ?").bind(r.points, r.freezes, pet ? JSON.stringify(pet) : user.pet, user.id).run();
    return json({ user: publicUser(await getUser(env, user.id), day) });
  }
  if (path === "/pet/grow" && method === "POST") {
    const pet = parsePet(user.pet); if (!pet) return json({ user: publicUser(user, day), grew: false });
    const before = stageOf(pet.days).id;
    if (pet.lastGrow === day) return json({ user: publicUser(user, day), grew: false, before, after: before });
    pet.days += 1; pet.lastGrow = day;
    await env.DB.prepare("UPDATE users SET pet = ? WHERE id = ?").bind(JSON.stringify(pet), user.id).run();
    return json({ user: publicUser(await getUser(env, user.id), day), grew: true, before, after: stageOf(pet.days).id });
  }
  // Moderator only: the list of accounts on the app. Usernames and join dates, nothing else.
  if (path === "/mod/users" && method === "GET") {
    if (!user.is_mod) return json({ error: "Not found." }, 404);
    const rows = (await env.DB.prepare("SELECT username, substr(created_at, 1, 10) AS joined FROM users ORDER BY created_at DESC LIMIT 2000").all()).results;
    return json({ total: rows.length, users: rows.map((r) => ({ username: r.username || null, joined: r.joined || null })) });
  }

  if (path === "/rank-count" && method === "GET") {
    const min = Math.max(0, parseInt(url.searchParams.get("min"), 10) || 0);
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE xp >= ?").bind(min).first()).n;
    return json({ n });
  }

  if (path === "/nudge" && method === "GET") return json(await nudgeFor(env, user, day));


  if (path === "/push/key" && method === "GET") return json({ key: env.VAPID_PUBLIC_KEY || null });
  if (path === "/push/subscribe" && method === "POST") {
    const b = await readBody(req);
    if (!b.endpoint || !/^https:\/\//.test(b.endpoint)) return err("That notification subscription isn't valid.");
    await env.DB.prepare("INSERT INTO push_subs (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id")
      .bind(String(b.endpoint).slice(0, 1000), user.id, str(b.keys?.p256dh, 200), str(b.keys?.auth, 100)).run();
    return json({ ok: true });
  }
  if (path === "/push/unsubscribe" && method === "POST") {
    const b = await readBody(req);
    await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?").bind(String(b.endpoint || ""), user.id).run();
    return json({ ok: true });
  }
  if (path === "/push/test" && method === "POST") {
    const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?").bind(user.id).all();
    if (!results.length) return json({ sent: 0, devices: 0, why: "This account has no phone signed up for reminders yet. Tap Turn on reminders first." });
    const msg = { ...(await nudgeFor(env, user, day)), title: "✅ Reminders are working" };
    let sent = 0, why = null;
    for (const s of results) {
      const r = await sendPush(env, s, msg);
      if (r.result === "ok") sent++;
      else if (r.result === "gone") await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(s.endpoint).run();
      else why = r.why;
    }
    return json({ sent, devices: results.length, why: sent ? null : why || "That phone's reminder sign-up expired. Turn reminders off and on again." });
  }

  if (path === "/account" && method === "DELETE") {
    await env.DB.batch(["progress", "cards", "questions", "exams", "courses", "days", "push_subs", "sessions", "flashcards"]
      .map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user.id))
      .concat(SOCIAL_TABLES_DELETE(user.id).map(([sql, ...v]) => env.DB.prepare(sql).bind(...v)))
      .concat(LIBRARY_TABLES_DELETE(user.id).map(([sql, ...v]) => env.DB.prepare(sql).bind(...v)))
      .concat(TALK_TABLES_DELETE(user.id).map(([sql, ...v]) => env.DB.prepare(sql).bind(...v)))
      .concat(env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id)));
    return json({ ok: true }, 200, { "set-cookie": cookieFor("", url, 0) });
  }

  // Flashcards: your spot (saved to the account so it follows you to any device) and the XP rules (fcEvent).
  const fm = path.match(/^\/fc\/([\w-]+)(\/custom|\/open|\/miss|\/lessons)?$/);
  if (fm) {
    const course = await ownCourse(env, fm[1], user.id);
    if (!course) return err("That subject wasn't found.", 404);
    const row = await env.DB.prepare("SELECT state, state_ts, rec, custom, open, open_state, open_rec, miss, lessons FROM flashcards WHERE user_id = ? AND course_id = ?").bind(user.id, course.id).first();
    let rec = null; try { rec = JSON.parse(row?.rec || "null"); } catch {}
    const xpToday = rec?.day === day ? rec.xp + (rec.bonus || 0) : 0;
    let orec = null; try { orec = JSON.parse(row?.open_rec || "null"); } catch {}
    const openToday = () => (orec?.day === day ? orec.xp : 0);
    if (method === "GET") return json({ state: row?.state ? JSON.parse(row.state) : null, ts: row?.state_ts || 0, xp_today: xpToday, cap: FC.CAP, custom: row?.custom ? JSON.parse(row.custom) : null, open: row?.open ? JSON.parse(row.open) : [], open_state: row?.open_state ? JSON.parse(row.open_state) : null, open_xp: openToday(), open_cap: OPENXP.CAP, miss: row?.miss ? JSON.parse(row.miss) : [], lessons: row?.lessons ? JSON.parse(row.lessons) : [] });
    if (fm[2] === "/lessons" && method === "POST") {
      const list = lessonsClean((await readBody(req)).lessons);
      await env.DB.prepare("INSERT INTO flashcards (user_id, course_id, lessons) VALUES (?, ?, ?) ON CONFLICT(user_id, course_id) DO UPDATE SET lessons = excluded.lessons").bind(user.id, course.id, JSON.stringify(list)).run();
      return json({ lessons: list });
    }
    if (fm[2] === "/miss" && method === "POST") { // ❌ practice-exam questions you got wrong
      const list = missClean((await readBody(req)).miss);
      await env.DB.prepare("INSERT INTO flashcards (user_id, course_id, miss) VALUES (?, ?, ?) ON CONFLICT(user_id, course_id) DO UPDATE SET miss = excluded.miss").bind(user.id, course.id, JSON.stringify(list)).run();
      return json({ miss: list });
    }
    if (fm[2] === "/open" && method === "POST") { // Open-ended questions for this class
      const ob = await readBody(req), list = openClean(ob.open);
      const os = ob.state && Array.isArray(ob.state.q) ? JSON.stringify({ q: ob.state.q.slice(0, 300).map((x) => String(x).slice(0, 50)), done: +ob.state.done || 0, total: +ob.state.total || 0 }) : null;
      await env.DB.prepare("INSERT INTO flashcards (user_id, course_id, open, open_state) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, course_id) DO UPDATE SET open = excluded.open, open_state = excluded.open_state")
        .bind(user.id, course.id, JSON.stringify(list), os).run();
      let delta = 0, note = null;
      if (ob.ev) {
        ({ rec: orec, delta, note } = openEvent(orec, day, ob.ev, Date.now()));
        const st = [env.DB.prepare("UPDATE flashcards SET open_rec = ? WHERE user_id = ? AND course_id = ?").bind(JSON.stringify(orec), user.id, course.id)];
        if (delta) {
          st.push(env.DB.prepare("INSERT INTO days (user_id, day, xp, rounds) VALUES (?, ?, ?, 0) ON CONFLICT(user_id, day) DO UPDATE SET xp = MAX(0, xp + excluded.xp)").bind(user.id, day, delta));
          st.push(env.DB.prepare("UPDATE users SET xp = MAX(0, xp + ?), points = MAX(0, COALESCE(points, 0) + ?) WHERE id = ?").bind(delta, delta, user.id));
        }
        await runBatch(env, st);
      }
      const u = delta ? await getUser(env, user.id) : null;
      return json({ open: list, delta, note, open_xp: openToday(), open_cap: OPENXP.CAP, ...(u ? { xp: u.xp, points: u.points || 0 } : {}) });
    }
    if (fm[2] === "/custom" && method === "POST") { // Manage cards: deleted / edited flashcards (never the words themselves)
      const cu = fcCustom((await readBody(req)).custom);
      await env.DB.prepare("INSERT INTO flashcards (user_id, course_id, custom) VALUES (?, ?, ?) ON CONFLICT(user_id, course_id) DO UPDATE SET custom = excluded.custom")
        .bind(user.id, course.id, JSON.stringify(cu)).run();
      return json({ custom: cu });
    }
    if (method !== "POST") return err("Not found.", 404);
    const b = await readBody(req);
    const st = b.state === null ? null : JSON.stringify(b.state ?? null);
    if (st && st.length > 20000) return err("Too big.", 400);
    const ts = Math.max(0, parseInt(b.ts, 10) || 0), newer = ts >= (row?.state_ts || 0);
    let delta = 0, note = null;
    if (b.ev) {
      const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM cards WHERE course_id = ?").bind(course.id).first()).n * 2;
      ({ rec, delta, note } = fcEvent(rec, day, b.ev, Date.now(), n));
    }
    const stmts = [env.DB.prepare(`INSERT INTO flashcards (user_id, course_id, state, state_ts, rec) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, course_id) DO UPDATE SET
        state = CASE WHEN ? THEN excluded.state ELSE state END, state_ts = MAX(state_ts, excluded.state_ts), rec = excluded.rec`)
      .bind(user.id, course.id, st, ts, rec ? JSON.stringify(rec) : row?.rec || null, newer ? 1 : 0)];
    if (delta) {
      stmts.push(env.DB.prepare("INSERT INTO days (user_id, day, xp, rounds) VALUES (?, ?, ?, 0) ON CONFLICT(user_id, day) DO UPDATE SET xp = MAX(0, xp + excluded.xp)").bind(user.id, day, delta));
      stmts.push(env.DB.prepare("UPDATE users SET xp = MAX(0, xp + ?), points = MAX(0, COALESCE(points, 0) + ?) WHERE id = ?").bind(delta, delta, user.id));
    }
    await runBatch(env, stmts);
    const u = await getUser(env, user.id);
    return json({ delta, note, xp_today: rec?.day === day ? rec.xp + (rec.bonus || 0) : xpToday, cap: FC.CAP, xp: u.xp, points: u.points || 0 });
  }

  const s = await social(path, method, req, env, user, day, { json, err, readBody, parsePet, petLook });
  if (s) return s;
  return err("Not found.", 404);
}

// Hourly: nudge everyone whose reminder hour it is and who hasn't studied today.
// The reminder text: streak, today's plan, exam countdown.
async function nudgeFor(env, user, day) {
  const courses = await courseSummaries(env, user.id, day);
  const pu = publicUser(user, day);
  const due = courses.reduce((a, c) => a + c.due, 0);
  const lessons = courses.reduce((a, c) => a + (c.plan.todayLeft || 0), 0);
  const soon = courses.filter((c) => c.exam_date && c.exam_date >= day).sort((a, b) => a.exam_date.localeCompare(b.exam_date))[0];
  let body = [lessons ? `${lessons} lesson${lessons > 1 ? "s" : ""} planned today.` : "", due ? `${due} words ready to review.` : ""].filter(Boolean).join(" ") || "Take a quick lap through your words.";
  // Once, the day after new notes were expected: ask if they came.
  const late = courses.find((c) => c.plan.more && day === addDays(c.plan.more.next, 1));
  if (late) body += ` New notes for ${late.name} yet? Add them so your plan stays right.`;
  if (soon) { const n = daysBetween(day, soon.exam_date); body += ` ${n === 0 ? "Your " + soon.name + " exam is today!" : n + " day" + (n === 1 ? "" : "s") + " until " + soon.name + "."}`; }
  return { title: pu.streak ? `🔥 Keep your ${pu.streak}-day streak going` : "📚 Time for today's study", body };
}

// Runs every ~15 minutes: up to 2 reminders a day.
// 1st at your chosen time, 2nd ("are you sure?") 6 hours later (less if that would pass midnight).
// If a check runs late (the timer skipped your hour), the reminder still goes out on the next check.
// Studied already? Only remind if a subject still has lessons planned for today, and never say the streak is ending.
export async function sendReminders(env) {
  const { results } = await env.DB.prepare(
    "SELECT DISTINCT u.id, u.tz, u.remind_hour, u.last_study_day, u.last_nudge_day, u.nudges_today FROM users u JOIN push_subs p ON p.user_id = u.id WHERE u.paused_since IS NULL").all();
  for (const u of results) {
    const now = localNow(u.tz || "America/New_York");
    const sentToday = u.last_nudge_day === now.day ? u.nudges_today || 0 : 0;
    const second = secondReminderHour(u.remind_hour);
    let which = 0;
    if (sentToday === 0 && now.hour >= u.remind_hour) which = second !== null && now.hour >= second ? 2 : 1;
    else if (sentToday === 1 && second !== null && now.hour >= second) which = 2;
    if (!which) continue;
    const studied = u.last_study_day === now.day;
    const full = await getUser(env, u.id);
    let msg;
    if (studied) {
      const left = (await courseSummaries(env, u.id, now.day)).filter((c) => c.plan.todayLeft > 0);
      if (!left.length) continue; // everything planned for today is done
      const n = left.reduce((a, c) => a + c.plan.todayLeft, 0);
      msg = { title: `📚 ${n} more lesson${n > 1 ? "s" : ""} today`,
        body: `${left.map((c) => c.name).join(" and ")} ${left.length > 1 ? "are" : "is"} still waiting. About ${n * 5} minutes and you're done for the day.` };
    } else {
      msg = await nudgeFor(env, full, now.day);
      if (which === 2) {
        const streak = publicUser(full, now.day).streak;
        msg.title = streak ? `⏰ Your ${streak}-day streak ends at midnight` : "⏰ Still time to study today";
        msg.body = "Are you sure you want to skip today? One lesson takes about 5 minutes. " + msg.body;
      }
    }
    await env.DB.prepare("UPDATE users SET last_nudge_day = ?, nudges_today = ? WHERE id = ?").bind(now.day, which, u.id).run();
    const subs = (await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?").bind(u.id).all()).results;
    for (const sub of subs) {
      const r = await sendPush(env, sub, msg);
      if (r.result === "gone") await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(sub.endpoint).run();
    }
  }
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(Date.now()).run();
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      if (req.method !== "GET") {
        const origin = req.headers.get("origin");
        if (origin && origin !== url.origin) return err("Request blocked.", 403);
      }
      try { await ensureDb(env); return await api(req, env, url); }
      catch (e) { console.error(e); return err("Something went wrong on our end. Try again in a moment.", 500); }
    }
    return env.ASSETS.fetch(req);
  },
  async scheduled(event, env, ctx) { ctx.waitUntil(ensureDb(env).then(() => sendReminders(env))); },
};

