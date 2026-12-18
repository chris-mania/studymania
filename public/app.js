/* Study Mania — app screens */
import { TALK_KINDS, cleanTalkData } from "./talk.mjs";
import { bunker } from "./bunker.mjs";
import { openClean, cleanCard, cleanQuestion, hardLevel, HARD_LEVELS, drillPick, addDays, daysBetween, niceDate, buildLessons, planFor, lessonsAndPlan, isTricky, pickThrowbacks, secondReminderHour, mergeMissed, mastery, needsRetest, needScore, parseBest, GAME_KINDS } from "./shared.mjs";
import { localApi, hasGuestData, guestExport, clearGuest } from "./local.mjs";
import { BOSSES, STAGES, bossSVG, projSVG } from "./boss.mjs";
import { THANKS, THANKS_GIFT, MSGS, msgText, msgNeedsPet, checkMessage, MSG_MAX, MSG_WORDS, DUEL, duelPoints } from "./social.mjs";
import { tintAuto, DYE_PRICE, DYE_HOLD, dyeState, HAIR_COLORS, ACTS, tintOf, tintParts, TINTABLE, TINT_COLORS, mouthAt, petSVG, emblemSVG, rankOf, allRanks, ITEMS, item, owns, inSeason, stageOf, nextStage, SPECIES_NAME, FREEZE_MAX, TIERS, TOP_XP } from "./pet.mjs";

// ---------- helpers ----------
const app = document.getElementById("app");
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pad = (n) => String(n).padStart(2, "0");
// Your study day ends at 4 AM, not midnight: a lesson at 12:30 AM still counts for the day before.
const DAY_STARTS_HOUR = 4;
const todayStr = () => { const d = new Date(Date.now() - DAY_STARTS_HOUR * 3600e3); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const daysUntil = (day) => daysBetween(todayStr(), day);
const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return "America/New_York"; } };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const COLORS = 8;
const colorVar = (i) => `var(--c${(i || 0) % COLORS})`;
// Which class you're studying, shown at the top of every lesson, review, cram round and exam.
const classTag = (c) => `<div class="classtag" style="--sc:${colorVar(c.color)}"><span class="dot"></span>${esc(c.name)}</div>`;
const plural = (n, w, ws) => `${n} ${n === 1 ? w : ws || w + "s"}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// Daily goal = the lessons your subjects' plans add up to today (e.g. 2 for one class + 1 for another = 3).
// Done when every subject has done its share. Extra lessons count as bonus.
// Once every lesson in every subject is learned, review rounds count instead (goal from Settings).
const plannedToday = () => ME.courses.reduce((a, c) => a + (c.plan?.perDay || 0), 0);
function goalInfo() {
  const t = ME.today, planned = plannedToday();
  if (planned > 0) {
    const did = ME.courses.reduce((a, c) => a + Math.min(c.plan?.todayDone || 0, c.plan?.perDay || 0), 0);
    const total = Math.max(t.lessons || 0, ME.courses.reduce((a, c) => a + (c.plan?.todayDone || 0), 0));
    return { goal: planned, did, bonus: Math.max(0, total - did), unit: "lesson", done: ME.courses.every((c) => !(c.plan?.todayLeft > 0)) };
  }
  const goal = ME.user.daily_goal, lessonsLeft = ME.courses.some((c) => c.next && !c.paused && !c.archived);
  const did = lessonsLeft ? t.lessons || 0 : t.rounds || 0;
  return { goal, did: Math.min(did, goal), bonus: Math.max(0, did - goal), unit: lessonsLeft ? "lesson" : "round", done: did >= goal };
}
// "Skip review for today": reviews come back tomorrow.
const skipKey = () => "sm-skiprev-" + todayStr();
const reviewSkipped = (cid) => store.get(skipKey(), []).includes(cid);
const skipReview = (cid) => store.set(skipKey(), [...new Set([...store.get(skipKey(), []), cid])]);
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// ---------- light / dark ----------
const prefersDark = () => matchMedia("(prefers-color-scheme: dark)").matches;
const themeNow = () => document.documentElement.dataset.theme || (prefersDark() ? "dark" : "light");
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]:not([media])') || Object.assign(document.head.appendChild(document.createElement("meta")), { name: "theme-color" });
  meta.content = themeNow() === "dark" ? "#14161c" : "#eef1f4";
}
function toggleTheme() { const next = themeNow() === "dark" ? "light" : "dark"; store.set("sm-theme", next); applyTheme(next); document.querySelectorAll(".theme-btn").forEach((b) => (b.innerHTML = themeIcon())); }
const themeIcon = () => (themeNow() === "dark" ? "☀️" : "🌙");
applyTheme(store.get("sm-theme", null));

function toast(msg, ms = 2800) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}

let GUEST = store.get("sm-guest", false);
const PUBLIC_PATHS = ["/signup", "/login", "/logout", "/config", "/forgot", "/reset", "/recover/questions", "/recover/reset", "/leaderboard", "/username-check", "/import"];

async function api(path, opts = {}) {
  const method = opts.method || "GET";
  if (GUEST && !PUBLIC_PATHS.includes(path.split("?")[0])) return localApi(path, method, opts.body, todayStr());
  const sep = path.includes("?") ? "&" : "?";
  let res;
  try {
    res = await fetch(`/api${path}${sep}day=${todayStr()}`, {
      method, headers: opts.body ? { "content-type": "application/json" } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: "same-origin",
    });
  } catch { throw Object.assign(new Error("No connection. Check your signal and try again."), { status: 0 }); }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw Object.assign(new Error(data.error || "Couldn't reach Study Mania. Try again."), { status: res.status });
  return data;
}
let CONFIG = null;
const config = async () => (CONFIG ||= await api("/config").catch(() => ({ email_reset: false, push: false })));

// ---------- feel-good effects ----------
let audioCtx = null;
function chime(kind) {
  if (!store.get("sm-sound", true)) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === "good" ? [660, 990] : kind === "win" ? [523, 659, 784, 1047] : [220, 180];
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime + i * 0.09;
      o.type = kind === "bad" ? "triangle" : "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(kind === "bad" ? 0.06 : 0.09, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + 0.3);
    });
  } catch {}
}
const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch {} };
function confetti(power = 1) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = $("fx"), ctx = cv.getContext("2d"), r = devicePixelRatio || 1;
  const W = (cv.width = innerWidth * r), H = (cv.height = innerHeight * r);
  const cs = getComputedStyle(document.documentElement);
  const cols = ["--accent", "--gold", "--flame", "--c1", "--c4"].map((v) => cs.getPropertyValue(v).trim());
  const parts = Array.from({ length: Math.round(120 * power) }, () => ({
    x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.42, vx: (Math.random() - 0.5) * 26 * r, vy: (-Math.random() * 26 - 10) * r,
    s: (6 + Math.random() * 8) * r, a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4, c: cols[(Math.random() * cols.length) | 0],
  }));
  let f = 0;
  (function tick() {
    ctx.clearRect(0, 0, W, H);
    for (const p of parts) {
      p.vy += 0.9 * r; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.a += p.va;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    if (++f < 150) requestAnimationFrame(tick); else ctx.clearRect(0, 0, W, H);
  })();
}
function countUp(el, to, ms = 900) {
  const s = performance.now();
  (function step(t) { const k = Math.min(1, (t - s) / ms); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); })(s);
}

// ---------- state ----------
let ME = null;
const courseCache = {};
// Words missed on the last practice exam (per class), kept on this device so a reload doesn't lose them.
const MISSES = { get: (id) => store.get("sm-exammiss-" + id, []), set: (id, v) => store.set("sm-exammiss-" + id, v), del: (id) => store.del("sm-exammiss-" + id) };

async function loadMe() { ME = await api("/me"); setTimeout(() => loadSocial(), 0); return ME; }
async function loadCourse(id) {
  const d = await api(`/courses/${id}`);
  // Same lessons the server plans with (bigger ones while catching up after a missed day).
  d.lessons = lessonsAndPlan(d.course, d.cards, d.progress, todayStr()).lessons;
  courseCache[id] = d;
  return d;
}
const isLearned = (d, k) => !!d.progress[k.id]?.learned_at;
// "Know it" score helpers (0-10, see shared.mjs).
const know = (d, k) => mastery(d.progress[k.id], todayStr());
const need = (d, k) => needScore(d.progress[k.id], todayStr());
// Every answer from Rapid fire, games and practice exams is saved for the score. One result per word per round:
// a miss (if you missed it), then a right answer (if you also got it right). Words not learned yet are skipped.
const practiceResults = (d, okIds, wrongIds) => {
  const ok = new Set(okIds), bad = new Set(wrongIds), out = [];
  for (const cid of new Set([...bad, ...ok])) {
    if (!isLearned(d, { id: cid })) continue;
    if (bad.has(cid)) out.push({ card_id: cid, ok: false, mode: "practice" });
    if (ok.has(cid)) out.push({ card_id: cid, ok: true, mode: "practice" });
  }
  return out;
};
// Each subject keeps its own list of words you got wrong. Saved to your account, merged on the server.
const missedList = (d) => mergeMissed(d.course.missed, [], []).filter((id) => d.cards.some((k) => k.id === id));
async function saveMissed(d, add, remove) {
  if (!add.length && !remove.length) return;
  try { const r = await api(`/courses/${d.course.id}/missed`, { method: "POST", body: { add, remove } }); d.course.missed = r.missed; }
  catch { d.course.missed = mergeMissed(d.course.missed, add, remove); }
}
const lessonDone = (d, l) => l.cards.every((k) => isLearned(d, k));
const examText = (c) => {
  if (!c.exam_date) return c.finish_by ? `Finish by ${niceDate(c.finish_by)}` : "";
  const n = daysUntil(c.exam_date);
  return n > 1 ? `Exam in ${n} days` : n === 1 ? "Exam tomorrow" : n === 0 ? "Exam today" : "Exam done";
};

// ---------- offline outbox (account mode) ----------
async function postStudy(body) {
  body.round_id ||= uid();
  try { return await api("/study", { method: "POST", body }); }
  catch (e) {
    if (GUEST || (e.status && e.status < 500)) throw e;
    const q = store.get("sm-outbox", []); q.push({ body, day: todayStr() }); store.set("sm-outbox", q);
    return null;
  }
}
async function flushOutbox() {
  if (GUEST) return;
  const q = store.get("sm-outbox", []);
  if (!q.length) return;
  const left = [];
  for (const it of q) {
    try { const r = await fetch(`/api/study?day=${it.day}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(it.body), credentials: "same-origin" }); if (r.status >= 500) throw 0; }
    catch { left.push(it); }
  }
  store.set("sm-outbox", left);
}

// ---------- router ----------
const routes = [];
const route = (re, fn, isPublic) => routes.push([re, fn, isPublic]);
let cleanupFns = [];
async function render() {
  const h = location.hash.slice(1) || "/";
  cleanupFns.forEach((f) => f()); cleanupFns = [];
  document.querySelectorAll(".sheet").forEach((s) => s.remove());
  window.scrollTo(0, 0);
  const r = routes.find(([re]) => re.test(h));
  if (!r) return go("/");
  if (!r[2] && !ME) {
    try { await loadMe(); }
    catch (e) { if (e.status === 401) { history.replaceState(null, "", "/"); return authView("signup"); } return offlineView(e); }
  }
  // The welcome page lives at plain studymania.app, no "#/welcome" in the address bar.
  if (h === "/welcome") history.replaceState(null, "", "/");
  r[1](...h.match(r[0]).slice(1));
}
const go = (h) => { if (location.hash === "#" + h) render(); else location.hash = h; };
window.addEventListener("hashchange", render);
// Can't reach the server: say what to do (home-screen app vs browser), keep progress worries away, and retry by itself.
let offTimer = null;
function offlineView(e) {
  clearInterval(offTimer);
  const homeApp = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches, offline = navigator.onLine === false;
  const steps = offline
    ? [`Check your Wi-Fi or data. Your phone looks offline.`, homeApp ? "Then close the app and open it again." : "Then refresh this page."]
    : homeApp
      ? ["Close the app all the way (swipe it up and away), then open it again.", "Didn't work? Keep doing it: close it all the way and reopen. It can take <b>3 to 5 tries</b> when the connection is weird.", "Still stuck? Open <b>studymania.app</b> in Safari (or your browser) and sign in there."]
      : ["Refresh this page.", "Didn't work? Keep refreshing, or close the tab and reopen it. It can take <b>3 to 5 tries</b> when the connection is weird.", "Still stuck? Open <b>studymania.app</b> in a new tab and sign in."];
  app.innerHTML = `<div class="cele offline"><div class="big-emoji">📡</div><h2>Can't reach Study Mania</h2>
    <p class="muted" style="margin:0">${offline ? "You're offline right now." : "We'll be back shortly."} Your progress and streak are saved.</p>
    <ol class="offsteps">${steps.map((t) => `<li>${t}</li>`).join("")}</ol>
    <button class="btn primary" id="retry">Try again</button><span class="muted small" id="retry-in"></span></div>`;
  $("retry").onclick = () => { clearInterval(offTimer); render(); };
  let n = 10; // try again by itself every 10 seconds
  offTimer = setInterval(() => {
    if (!$("retry-in")) return clearInterval(offTimer);
    if (--n <= 0) { clearInterval(offTimer); render(); return; }
    $("retry-in").textContent = `Trying again in ${n}s…`;
  }, 1000);
}
function sheet(html, { onClose, wide } = {}) {
  const el = document.createElement("div");
  el.className = "sheet"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  el.innerHTML = `<div class="sheet-in">${html}</div>`;
  el.addEventListener("click", (e) => { if (e.target === el) { el.remove(); onClose && onClose(); } });
  document.body.appendChild(el);
  return el;
}

// ---------- welcome / sign in / create account ----------
const SAVE_NOTE_ACCOUNT = `<div class="notice ok"><b>✓ An account saves everything.</b> Use it on your phone and computer, and your progress follows you. If you study in a private or incognito window, you'll just need to sign in each time.</div>`;

function authView(mode, { upgrade } = {}) {
  const draw = () => {
    app.innerHTML = `
    ${upgrade ? `<div class="topbar"><a class="iconbtn" href="#/settings" aria-label="Back">‹</a><span></span></div>` : `
    <div class="hero welcome">
      <span class="logo" role="img" aria-label="Study Mania"><img class="lg-light" src="/logo-light.png" alt=""><img class="lg-dark" src="/logo-dark.png" alt=""></span>
      <h1 class="w-punch"><span>Stop cramming for exams</span> <span class="w-blue">the night before.</span></h1>
      <p class="muted w-sub">Do a few tiny lessons a day from <b>your own class notes</b>, and walk into the exam ready.</p>
    </div>
    <div class="how card how-short">
      <div><i>1</i><p><b>Add your notes once</b> <span class="muted">· about 5 min</span></p></div>
      <div><i>2</i><p><b>Do 1 or 2 quick lessons a day</b></p></div>
      <div><i>3</i><p><b>Keep your streak, ace the exam</b></p></div>
    </div>`}
    <form class="stack" id="auth" style="margin-top:18px" novalidate>
      ${upgrade ? `<h1>Save your progress</h1><p class="muted">Create an account and everything you've done on this device moves into it.</p>` : `
      <div class="tabs" role="group" aria-label="Account">
        <button type="button" id="t-up" aria-pressed="${mode === "signup"}">Create account</button>
        <button type="button" id="t-in" aria-pressed="${mode === "login"}">Sign in</button>
      </div>
      <button type="button" class="guest-under" id="guest">or try without an account ›</button>`}
      ${mode === "signup" ? `
      <label class="field">Username<input id="f-user" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="studyking22" maxlength="20">
        <span class="small" id="f-user-msg" style="font-weight:400;color:var(--muted)">Shows on the leaderboard. You can sign in with it too.</span></label>
      <label class="field">First name <span class="muted small" style="font-weight:400">(optional)</span><input id="f-name" autocomplete="given-name" placeholder="Alex"></label>
      <label class="field">Email<input id="f-email" type="email" autocomplete="email" inputmode="email" required></label>` : `
      <label class="field">Username or email<input id="f-login" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>`}
      <label class="field">Password<input id="f-pass" type="password" autocomplete="${mode === "signup" ? "new-password" : "current-password"}" minlength="8" required>
        ${mode === "signup" ? `<span class="muted small" style="font-weight:400">At least 8 characters.</span>` : ""}</label>
      <p class="err" id="f-err" hidden></p>
      <button class="btn primary block" id="f-go">${mode === "signup" ? (upgrade ? "Create account" : "Create account · it's free") : "Sign in"}</button>
      ${upgrade ? "" : `<p class="muted small" style="margin:0;text-align:center">📲 Best on your phone. Add it to your home screen after. <a href="#" id="w-how" style="font-weight:700">How?</a></p>`}
      ${mode === "login" ? `<a class="btn ghost" href="#/forgot">Forgot password?</a>` : ""}
      ${SAVE_NOTE_ACCOUNT}
    </form>
    ${upgrade ? "" : `<section class="more-apps" aria-labelledby="more-apps-h">
      <h2 id="more-apps-h">More apps by CBM Studios</h2>
      <a class="app-link" href="https://fantasymania.org/" target="_blank" rel="noopener"><img src="/icons/app-fantasy.png" alt="" width="44" height="44"><span><b>Fantasy Mania</b><small>Free fantasy football ratings, projections and trade help.</small></span><i>Open</i></a>
      <a class="app-link" href="https://retrobaseball.pages.dev/" target="_blank" rel="noopener"><img src="/icons/app-retro.png" alt="" width="44" height="44"><span><b>Retro Baseball</b><small>Play a retro baseball game.</small></span><i>Open</i></a>
    </section>`}`;
    if (!upgrade) {
      $("t-up").onclick = () => { mode = "signup"; draw(); };
      $("t-in").onclick = () => { mode = "login"; draw(); };
      $("guest").onclick = guestSheet;
      if ($("w-how")) $("w-how").onclick = (e) => { e.preventDefault(); homeScreenSheet(); };
    }
    $("auth").onsubmit = async (e) => {
      e.preventDefault();
      const btn = $("f-go"), er = $("f-err");
      btn.disabled = true; er.hidden = true;
      const wasGuest = GUEST, hadData = hasGuestData();
      try {
        GUEST = false; // talk to the server for this
        await api(mode === "signup" ? "/signup" : "/login", { method: "POST", body: mode === "signup"
          ? { email: $("f-email").value, username: $("f-user").value, password: $("f-pass").value, name: $("f-name").value, tz: tz() }
          : { login: $("f-login").value, password: $("f-pass").value, tz: tz() } });
        store.set("sm-guest", false);
        if (hadData && (upgrade || mode === "signup")) await importGuest();
        await loadMe();
        if (hadData && mode === "login") return offerImport();
        if (mode === "signup") return securitySheet(true, () => go("/"));
        go("/");
      } catch (x) { GUEST = wasGuest; er.textContent = x.message; er.hidden = false; btn.disabled = false; }
    };
    if ($("f-user")) wireUsernameCheck($("f-user"), $("f-user-msg"));
  };
  draw();
}

// Live "is this username free?" check while typing.
function wireUsernameCheck(input, msg, current) {
  let t;
  input.addEventListener("input", () => {
    clearTimeout(t);
    const v = input.value.trim().replace(/^@/, "").toLowerCase();
    if (!v || v === current) { msg.textContent = current ? "That's your username now." : "Shows on the leaderboard. You can sign in with it too."; msg.style.color = "var(--muted)"; return; }
    t = setTimeout(async () => {
      try {
        const r = await api(`/username-check?u=${encodeURIComponent(v)}`);
        msg.textContent = r.ok ? `✓ @${v} is free` : r.reason; msg.style.color = r.ok ? "var(--good)" : "var(--bad)";
      } catch {}
    }, 350);
  });
}

// Accounts made before usernames existed pick one the first time they open the app.
function usernameSheet(done) {
  const el = sheet(`<h2>Pick a username</h2><p class="muted">It shows on the leaderboard, and you can sign in with it instead of your email.</p>
    <label class="field">Username<input id="u-new" autocapitalize="none" spellcheck="false" maxlength="20" placeholder="studyking22"><span class="small" id="u-msg" style="font-weight:400;color:var(--muted)">3-20 letters, numbers, _ or .</span></label>
    <button class="btn primary block" id="u-save">Save username</button>`);
  wireUsernameCheck(el.querySelector("#u-new"), el.querySelector("#u-msg"));
  el.onclick = null; // can't skip by tapping outside
  el.querySelector("#u-save").onclick = async () => {
    try { const r = await api("/me", { method: "PATCH", body: { username: el.querySelector("#u-new").value } }); ME.user = { ...ME.user, ...r.user }; el.remove(); toast(`You're @${ME.user.username}.`); done && done(); }
    catch (e) { const m = el.querySelector("#u-msg"); m.textContent = e.message; m.style.color = "var(--bad)"; }
  };
}
route(/^\/welcome$/, () => authView("signup"), true);
route(/^\/join$/, () => authView("signup", { upgrade: true }), true);

function guestSheet() {
  const el = sheet(`<h2>Use it without an account</h2>
    <div class="scroll">
      <div class="notice warn"><b>Your progress saves only on this device, in this browser.</b> It won't show up on your other phone or computer.</div>
      <div class="notice"><b>🕶️ Don't use a private or incognito window.</b> Everything gets erased the moment you close it.</div>
      <div class="notice"><b>📲 Adding it to your home screen? Do that first.</b> Then always open Study Mania from the home screen icon. ${isIOS ? "On iPhone, the home screen app and Safari keep separate data, so anything you do in Safari won't be there." : "Stick to one place so your progress stays together."}</div>
      <div class="notice"><b>🧹 Clearing your browser history or site data deletes it.</b> Your phone can also clear it if storage gets full or you don't open it for weeks.</div>
      <div class="notice"><b>🔔 No daily reminders</b> without an account.</div>
      <div class="notice ok">You can create an account any time and keep everything you've done.</div>
    </div>
    <label class="checkrow"><input type="checkbox" id="g-ok"> I get it. This device only.</label>
    <button class="btn primary block" id="g-go" disabled>Start without an account</button>`);
  el.querySelector("#g-ok").onchange = (e) => (el.querySelector("#g-go").disabled = !e.target.checked);
  el.querySelector("#g-go").onclick = async () => {
    GUEST = true; store.set("sm-guest", true);
    try { await navigator.storage?.persist?.(); } catch {}
    el.remove(); await loadMe(); go("/");
  };
}

async function importGuest() {
  const g = guestExport();
  const days = Object.entries(g.days || {}).map(([day, v]) => ({ day, ...v }));
  await api("/import", { method: "POST", body: { courses: g.courses, days, user: g.user } });
  clearGuest();
  toast("Your progress moved into your account.");
}
function offerImport() {
  const n = guestExport().courses.length;
  const el = sheet(`<h2>Bring your subjects over?</h2><p class="muted">This device has ${plural(n, "subject")} you made without an account. Add them to this account so they sync everywhere?</p>
    <button class="btn primary block" id="i-yes">Add them to my account</button><button class="btn block" id="i-no">Leave them on this device</button>`);
  el.querySelector("#i-yes").onclick = async () => { try { await importGuest(); await loadMe(); } catch (e) { toast(e.message); } el.remove(); go("/"); };
  el.querySelector("#i-no").onclick = () => { el.remove(); go("/"); };
}

// ---------- security questions ----------
const SEC_QUESTIONS = [
  "What was the name of your first pet?",
  "What is your mom's maiden name?",
  "What city were you born in?",
  "What was the name of your elementary school?",
  "What was your childhood best friend's first name?",
  "What street did you grow up on?",
  "What was the make and model of your first car?",
  "What is the middle name of your oldest sibling?",
  "What was the first concert you went to?",
  "What was your favorite teacher's last name?",
  "What was the name of your first stuffed animal?",
  "What was your first job?",
];
function securitySheet(afterSignup, done) {
  const opts = (sel) => SEC_QUESTIONS.map((q) => `<option ${q === sel ? "selected" : ""}>${esc(q)}</option>`).join("");
  const el = sheet(`<h2>${afterSignup ? "Set up password recovery" : "Security questions"}</h2>
    <p class="muted">If you ever forget your password, answering these lets you reset it. Pick answers your friends wouldn't know. Capital letters and spaces don't matter.</p>
    <div class="scroll">
      <label class="field">Question 1<select id="q1">${opts(SEC_QUESTIONS[0])}</select></label>
      <label class="field">Answer<input id="a1" autocomplete="off"></label>
      <label class="field">Question 2<select id="q2">${opts(SEC_QUESTIONS[5])}</select></label>
      <label class="field">Answer<input id="a2" autocomplete="off"></label>
      <p class="err" id="s-err" hidden></p>
    </div>
    <button class="btn primary block" id="s-save">Save</button>
    ${afterSignup ? `<button class="btn ghost" id="s-skip">Skip for now</button>` : ""}`, { onClose: done });
  const q = (s) => el.querySelector(s);
  q("#s-save").onclick = async () => {
    try {
      await api("/me/security", { method: "POST", body: { q1: q("#q1").value, a1: q("#a1").value, q2: q("#q2").value, a2: q("#a2").value } });
      ME.user.has_security = true; el.remove(); toast("Recovery questions saved."); done && done();
    } catch (e) { q("#s-err").textContent = e.message; q("#s-err").hidden = false; }
  };
  if (q("#s-skip")) q("#s-skip").onclick = () => { el.remove(); done && done(); };
}

// ---------- forgot password ----------
route(/^\/forgot$/, async () => {
  const cfg = await config();
  let email = "", qs = null;
  const draw = (msg) => {
    app.innerHTML = `<div class="topbar"><a class="iconbtn" href="#/welcome" aria-label="Back">‹</a><span></span></div>
    <div class="stack">
      <h1>Forgot your password?</h1>
      ${!qs ? `
        <label class="field">Your username or email<input id="r-email" autocapitalize="none" spellcheck="false" autocomplete="username" value="${esc(email)}"></label>
        <p class="err" id="r-err" ${msg ? "" : "hidden"}>${esc(msg || "")}</p>
        ${cfg.email_reset ? `<button class="btn primary block" id="r-mail">Email me a reset link</button>` : ""}
        <button class="btn ${cfg.email_reset ? "" : "primary"} block" id="r-qs">Answer my security questions</button>
        <p class="muted small">${cfg.email_reset ? "The link works for 30 minutes. Check your spam folder too." : ""}</p>` : `
        <p class="muted">Answer your security questions, then pick a new password.</p>
        <label class="field">${esc(qs[0])}<input id="r-a1" autocomplete="off"></label>
        <label class="field">${esc(qs[1])}<input id="r-a2" autocomplete="off"></label>
        <label class="field">New password<input id="r-pass" type="password" autocomplete="new-password" minlength="8"><span class="muted small" style="font-weight:400">At least 8 characters.</span></label>
        <p class="err" id="r-err" ${msg ? "" : "hidden"}>${esc(msg || "")}</p>
        <button class="btn primary block" id="r-save">Reset password</button>`}
    </div>`;
    const fail = (e) => { draw(e.message); };
    if (!qs) {
      if ($("r-mail")) $("r-mail").onclick = async () => {
        email = $("r-email").value.trim();
        try { await api("/forgot", { method: "POST", body: { login: email } }); app.querySelector(".stack").innerHTML = `<h1>Check your email</h1><p class="muted">If that account exists, a reset link is on its way to its email. It works for 30 minutes.</p><a class="btn block" href="#/welcome">Back to sign in</a>`; }
        catch (e) { fail(e); }
      };
      $("r-qs").onclick = async () => {
        email = $("r-email").value.trim();
        try { qs = (await api("/recover/questions", { method: "POST", body: { login: email } })).questions; draw(); }
        catch (e) { fail(e); }
      };
    } else {
      $("r-save").onclick = async () => {
        try {
          GUEST = false; store.set("sm-guest", false);
          await api("/recover/reset", { method: "POST", body: { login: email, answers: [$("r-a1").value, $("r-a2").value], password: $("r-pass").value } });
          await loadMe(); toast("Password reset. You're signed in."); go("/");
        } catch (e) { const a1 = $("r-a1").value, a2 = $("r-a2").value; draw(e.message); $("r-a1").value = a1; $("r-a2").value = a2; }
      };
    }
  };
  draw();
}, true);

route(/^\/reset\/([a-f0-9]+)$/, (token) => {
  app.innerHTML = `<div class="stack" style="padding-top:30px"><h1>Pick a new password</h1>
    <label class="field">New password<input id="n-pass" type="password" autocomplete="new-password" minlength="8"><span class="muted small" style="font-weight:400">At least 8 characters.</span></label>
    <p class="err" id="n-err" hidden></p><button class="btn primary block" id="n-go">Save new password</button></div>`;
  $("n-go").onclick = async () => {
    try { GUEST = false; store.set("sm-guest", false); await api("/reset", { method: "POST", body: { token, password: $("n-pass").value } }); await loadMe(); toast("Password changed. You're signed in."); go("/"); }
    catch (e) { $("n-err").textContent = e.message; $("n-err").hidden = false; }
  };
}, true);

// ---------- top bar + guest banner ----------
const LOGO = `<span class="logo" role="img" aria-label="Study Mania"><img class="lg-light" src="/logo-light.png" alt=""><img class="lg-dark" src="/logo-dark.png" alt=""></span>`;
function topbar(back, { stats = true } = {}) {
  const u = ME.user, lit = u.last_study_day === todayStr();
  return `<div class="topbar">
    ${back ? `<a class="iconbtn" href="#${back}" aria-label="Back">‹</a>` : LOGO}
    <div class="stats">
      ${stats ? `<span class="stat flame ${lit ? "" : "off"}" title="Day streak">🔥 ${u.streak}</span><span class="stat xp" title="Total XP">⚡ ${u.xp}</span>` : ""}
      <button class="iconbtn theme-btn" aria-label="Switch light or dark mode" title="Light / dark">${themeIcon()}</button>
      <a class="iconbtn shopbtn" href="#/shop" aria-label="Shop">🛍️</a>
      <a class="iconbtn" href="#/settings" aria-label="Settings">⚙︎</a>
    </div></div>`;
}
document.addEventListener("click", (e) => { if (e.target.closest(".theme-btn")) toggleTheme(); });
const guestBanner = () => GUEST ? `<div class="banner"><span>👤 No account: saved on this device only.</span><a href="#/join">Save it</a></div>` : "";

// ---------- setup: home screen + reminders ----------
const isMobile = isIOS || /android/i.test(navigator.userAgent);
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e; });
const homeDone = () => standalone || store.get("sm-homescreen-done", false);
const pushDone = () => !GUEST && store.get("sm-push-on", false) && "Notification" in window && Notification.permission === "granted";
function setupCard() {
  if (store.get("sm-setup-hidden", false) || (homeDone() && (pushDone() || GUEST))) return "";
  const step = (done, num, title, text, btn) => `<div class="setup-step ${done ? "done" : ""}"><span class="sn">${done ? "✓" : num}</span><div class="grow stack" style="gap:6px"><b>${title}</b>${done ? "" : `<span class="muted small">${text}</span><div>${btn}</div>`}</div></div>`;
  const lockedPush = isIOS && !standalone;
  return `<section class="card stack setup">
    <div class="spread"><h3>Finish setting up</h3><button class="btn ghost small" id="setup-hide" style="padding:4px 6px">Hide</button></div>
    ${step(homeDone(), 1, "Add it to your home screen", isMobile ? "Opens like a real app, full screen, one tap away." : "On your phone, go to <b style='color:var(--fg);display:inline'>studymania.app</b> and add it to your home screen.", `<button class="btn sm primary" id="setup-home">Show me how</button>`)}
    ${GUEST ? step(false, 2, "Turn on daily reminders", "Reminders need an account, so make one first. It's free.", `<a class="btn sm" href="#/join">Make account</a>`)
      : step(pushDone(), 2, "Turn on daily reminders", lockedPush ? "On iPhone this works once you open Study Mania from your home screen." : "<strong style='color:var(--fg)'>The most important setting.</strong> One nudge a day keeps your streak alive and keeps you from cramming.", lockedPush ? `<span class="pill">After step 1</span>` : `<button class="btn sm primary" id="setup-push">Turn on</button>`)}
  </section>`;
}
// Step-by-step "add to home screen" for each kind of phone. Opens on the right tab automatically.
const isSamsung = /SamsungBrowser/i.test(navigator.userAgent);
const isAndroid = /android/i.test(navigator.userAgent);
const isIOSChrome = isIOS && /CriOS/i.test(navigator.userAgent);
function homeScreenSheet() {
  let tab = isIOS ? "iphone" : isSamsung ? "samsung" : isAndroid ? "android" : "iphone";
  const guides = {
    iphone: `<ol class="howto">
        <li>Open <b>studymania.app</b> in a normal (not Private) <b>Safari</b> tab${isIOSChrome ? " (you're in Chrome right now, which works too: tap the <span class='kbd'>⬆︎</span> share icon at the top right)" : ""}.</li>
        <li>Tap the <b>Share</b> button <span class="kbd">⬆︎</span> (a square with an arrow, at the bottom). On newer iPhones, tap <span class="kbd">⋯</span> first, then <b>Share</b>.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b> <span class="kbd">⊞</span>. If you see <b>Open as Web App</b>, leave it switched <b>on</b>.</li>
        <li>Tap <b>Add</b> at the top right.</li>
        <li>Open <b>Study Mania</b> from your home screen and sign in once there. That's where reminders work.</li></ol>`,
    samsung: `<ol class="howto">
        <li>Open <b>studymania.app</b> in a normal (not Secret) <b>Samsung Internet</b> tab.</li>
        <li>Tap the <b>menu</b> button <span class="kbd">≡</span> at the bottom right.</li>
        <li>Tap <b>Add page to</b>, then <b>Home screen</b>. (Some versions show an <b>Install</b> <span class="kbd">⤓</span> icon in the address bar instead. Tap that.)</li>
        <li>Tap <b>Add</b>, then open <b>Study Mania</b> from your home screen.</li></ol>
        <div class="notice small">Using <b style="display:inline">Chrome</b> on your Samsung? Use the "Android / Chrome" tab.</div>`,
    android: `<ol class="howto">
        <li>Open <b>studymania.app</b> in a normal (not Incognito) <b>Chrome</b> tab.</li>
        <li>Tap <span class="kbd">⋮</span> at the top right.</li>
        <li>Tap <b>Install app</b> (or <b>Add to Home screen</b>), then <b>Install</b>.</li>
        <li>Open <b>Study Mania</b> from your home screen or app drawer.</li></ol>`,
  };
  let el;
  const draw = () => {
    const html = `<h2>Add Study Mania to your home screen</h2>
      <div class="notice warn small">🔒 <b style="display:inline">Use a normal tab, not Private or Incognito.</b> In a private tab your sign-in isn't saved, so you'd have to log in again every time.</div>
      ${!isMobile ? `<div class="notice small">You're on a computer. Do this on your <b style="display:inline">phone</b>: open <b style="display:inline">studymania.app</b> there. <button class="btn sm" id="hs-copy" style="margin-left:6px">Copy link</button></div>` : ""}
      ${installPrompt ? `<button class="btn primary block" id="hs-install">Install now (1 tap)</button>` : ""}
      <div class="tabs" role="group" aria-label="Phone type">${[["iphone", "iPhone"], ["samsung", "Samsung"], ["android", "Android / Chrome"]].map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="${tab === k}">${l}</button>`).join("")}</div>
      <div class="scroll">${guides[tab]}</div>
      <button class="btn block" id="hs-done">I did it</button>`;
    if (!el) el = sheet(html); else el.querySelector(".sheet-in").innerHTML = html;
    el.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; draw(); }));
    if (el.querySelector("#hs-install")) el.querySelector("#hs-install").onclick = async () => { installPrompt.prompt(); const r = await installPrompt.userChoice; installPrompt = null; if (r.outcome === "accepted") { store.set("sm-homescreen-done", true); el.remove(); render(); } };
    if (el.querySelector("#hs-copy")) el.querySelector("#hs-copy").onclick = async (e) => { try { await navigator.clipboard.writeText("https://studymania.app"); e.target.textContent = "Copied ✓"; } catch { e.target.textContent = "studymania.app"; } };
    el.querySelector("#hs-done").onclick = () => { store.set("sm-homescreen-done", true); el.remove(); render(); };
  };
  draw();
}
function wireSetup() {
  if ($("setup-hide")) $("setup-hide").onclick = () => { store.set("sm-setup-hidden", true); render(); toast("You can turn reminders on anytime in Settings."); };
  if ($("setup-home")) $("setup-home").onclick = homeScreenSheet;
  if ($("setup-push")) $("setup-push").onclick = enablePush;
}

// ---------- home ----------
const reviewMins = (due) => Math.max(2, Math.round(Math.min(12, due) * 0.3));
// The class you're working on today. "Next" keeps you in it until its lessons for today are done.
const curClass = () => { const c = store.get("sm-cur", null); return c && c.day === todayStr() ? c.id : null; };
const setCurClass = (id) => store.set("sm-cur", { id, day: todayStr() });
function upNext() {
  const cur = curClass();
  const cs = ME.courses.filter((c) => c.total && !c.archived).sort((a, b) => (a.exam_date || a.finish_by || "9999").localeCompare(b.exam_date || b.finish_by || "9999"))
    .sort((a, b) => (b.id === cur && b.plan.todayLeft > 0) - (a.id === cur && a.plan.todayLeft > 0));
  const f = (fn) => cs.find(fn);
  let c;
  if ((c = f((x) => x.plan.todayLeft > 0 && x.next))) return { c, k: "next", title: `Lesson ${c.next.n} · ${c.next.topic}`, sub: `${plural(c.next.words, "new word")}${c.learned ? " + 3 throwbacks" : ""} · about ${c.next.words + 1} min` };
  if ((c = f((x) => x.plan.todayLeft > 0 && x.plan.drill?.words))) return { c, k: "drill", title: "🧠 Tricky words lesson", sub: `${plural(c.plan.drill.words, "tricky word")}: card, then a quick check · about 3 min` };
  // Exam today or tomorrow and today's lessons are done: cram.
  if ((c = f((x) => x.exam_date && daysUntil(x.exam_date) >= 0 && daysUntil(x.exam_date) <= 1)))
    return { c, k: "cram", title: daysUntil(c.exam_date) ? "Exam tomorrow: cram time" : "Exam today: last cram", sub: `Rapid fire through every word, weakest first${c.missed ? ` · ${c.missed} missed words saved` : ""}` };
  if ((c = f((x) => x.due > 0 && !reviewSkipped(x.id))) || (c = f((x) => x.next && !x.paused))) {
    if (c.next && !c.paused && (c.plan.todayLeft > 0 || !c.due || reviewSkipped(c.id))) return { c, k: "next", title: `Lesson ${c.next.n} · ${c.next.topic}`, sub: `${plural(c.next.words, "new word")}${c.learned ? " + 3 throwbacks" : ""} · about ${c.next.words + 1} min` };
    return { c, k: "review", title: "Review", sub: `${plural(Math.min(12, c.due), "word")} from earlier lessons · about ${reviewMins(c.due)} min` };
  }
  if ((c = cs[0])) return c.plan.phase === "review" ? { c, k: "exam", title: "Practice exam", sub: "Final sweep: see what still needs work" } : { c, k: "quiz", title: "Practice quiz", sub: "10 quick questions on what you've learned" };
  return null;
}
const nextHref = (n) => (n.k === "exam" ? `/exam/${n.c.id}` : n.k === "drill" ? `/s/${n.c.id}/drill` : n.k === "cram" ? `/cram/${n.c.id}/rapid` : `/s/${n.c.id}/${n.k}`);
function startBest() { const n = upNext(); go(n ? nextHref(n) : "/add"); }

route(/^\/$/, () => {
  flushOutbox(); setTimeout(autoSharedUpdates, 400);
  const { user, courses, today } = ME;
  if (!GUEST && !user.username) setTimeout(() => usernameSheet(() => render()), 50);
  const G = goalInfo(), goal = G.goal, did = G.did, frac = Math.min(1, did / goal), C = 2 * Math.PI * 46;
  const lit = user.last_study_day === todayStr();
  const days = Array.from({ length: 7 }, (_, i) => addDays(todayStr(), i - 6));
  const hit = new Set(today.recent.filter((r) => r.rounds > 0).map((r) => r.day));
  const nx = upNext();
  const items = courses.filter((c) => c.total && c.id !== nx?.c.id).map((c) => ({ c, lessons: c.plan.todayLeft, due: reviewSkipped(c.id) ? 0 : c.due, review: c.plan.phase === "review" })).filter((x) => x.lessons || x.due || x.review || (G.done && x.c.next && !x.c.paused));
  const gap = user.last_study_day ? daysBetween(user.last_study_day, todayStr()) : 0;
  const back = user.freeze_needed ? `<div class="notice">❄️ <b style="display:inline">You missed ${plural(user.freeze_needed, "day")}.</b> A streak freeze will save your ${user.streak}-day streak as soon as you finish a lesson today.</div>`
    : gap === 2 && user.streak && courses.some((c) => c.plan.perDay) ? `<div class="notice">📅 <b style="display:inline">You missed yesterday. No stress.</b> Same number of lessons a day: your next few lessons just have a few extra words until you're caught up. Finish today's to keep going.</div>`
    : !user.streak && gap >= 2 && user.best_streak ? `<div class="notice">👋 <b style="display:inline">Welcome back.</b> Your streak reset, but your progress didn't. The lessons you missed are spread over your remaining days. One lesson today gets you rolling again.</div>` : "";

  const dueAll = courses.reduce((a, c) => a + (c.due || 0), 0), missedAll = courses.reduce((a, c) => a + (c.missed || 0), 0);
  const soon = courses.filter((c) => c.exam_date && daysUntil(c.exam_date) >= 0).sort((a, b) => a.exam_date.localeCompare(b.exam_date))[0];
  app.innerHTML = `${topbar(null, { stats: false })}${guestBanner()}
  <div class="stack">
    <a class="lbtop" id="lbprev" href="#/leaderboard" aria-label="This week's leaderboard">
      <div class="lb-rank"><span class="lb-trophy">🏆</span><div><b id="lb-me" class="small">This week</b><span>loading…</span></div></div>
      <div class="lb-faces" id="lb-faces"></div>
      <div class="lb-side"><b id="lb-xp"></b><span id="lb-reset">${(() => { const n = (8 - new Date(todayStr() + "T12:00").getDay()) % 7 || 7; return `resets in ${plural(n, "day")}`; })()}</span></div>
    </a>
    <div id="soc-home" class="stack" style="gap:10px"></div>
    <section class="card hero2">
      <div class="h2-top">
        <div class="streak-ring mini ${frac >= 1 ? "done" : ""}" role="img" aria-label="${user.streak}-day streak. ${did} of ${goal} ${G.unit}s today.">
          <svg viewBox="0 0 104 104"><circle class="track" cx="52" cy="52" r="46" fill="none" stroke-width="10"/>
            <circle class="fill" cx="52" cy="52" r="46" fill="none" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}"/></svg>
          <div class="hflame ${lit ? "lit" : ""}">🔥</div>
        </div>
        <div class="grow hero-text">
          <div class="h2-streak">${user.streak}-day streak</div>
          <p class="h2-goal ${G.done ? "done" : ""}">${user.paused_since ? "🏖️ On break · your streak is saved" : !courses.length ? "Add a class when you're ready to start" : G.done ? `✓ Done for today · ${did} of ${plural(goal, G.unit)}` : `${did} of ${plural(goal, G.unit)} today`}${G.bonus ? ` <span class="pill acc">+${G.bonus} bonus</span>` : ""}</p>
          ${!lit && !user.paused_since && plannedToday() > 0 ? `<p class="small" style="margin:0;color:var(--flame);font-weight:700">🔥 Do a lesson to keep your streak</p>`
            : !lit && !user.paused_since && user.streak && allPaused() ? `<p class="small" style="margin:0;color:var(--flame);font-weight:700">🔥 Study anything to keep your streak</p>` : ""}
        <div class="h2-pills"><a class="pill rankpill" href="#/ranks" aria-label="Your rank: ${esc(rankOf(user.xp).name)}">${emblemSVG(rankOf(user.xp), 22)}<span>${esc(rankOf(user.xp).name)}</span></a><span class="pill xp-pill">⚡ ${fmt(user.xp)}</span>${user.freezes ? `<span class="pill" title="Streak freezes: each one covers a missed day">❄️ ${user.freezes}</span>` : ""}</div>
        </div>
      </div>
      ${courses.filter((c) => c.plan.perDay).length > 1 ? `<div class="classchips">${courses.filter((c) => c.plan.perDay).sort((a, b) => (a.id === curClass() ? -1 : b.id === curClass() ? 1 : 0)).map((c) => `<a class="cchip ${c.plan.todayLeft ? "" : "done"}" href="#/s/${c.id}/${c.plan.drill ? "drill" : "next"}" style="--sc:${colorVar(c.color)}"><span class="dot"></span><span class="cc-name">${esc(c.name)}</span><b>${c.plan.todayLeft ? `${c.plan.todayLeft} left` : "✓"}</b></a>`).join("")}</div>` : ""}
      <div class="week">${days.map((d) => `<div class="dayc ${hit.has(d) ? "hit" : ""} ${d === todayStr() ? "now" : ""}"><i>${hit.has(d) ? "🔥" : ""}</i>${"SMTWTFS"[new Date(d + "T12:00").getDay()]}</div>`).join("")}</div>
      ${petSpot(G)}
    </section>
    ${eggCard()}
    ${user.paused_since ? `<section class="card breakcard"><b>🏖️ You're on break</b><span class="muted small">Your ${plural(user.streak || 0, "day")} streak is paused, no freezes needed. It starts again when you add a new class or study.</span><button class="btn sm" id="brk-off">End break</button></section>`
      : allClassesDone() ? `<section class="card breakcard"><b>🏖️ All your classes are done</b><span class="muted small">Between semesters? Pause your streak for free until you add a new class. No freezes used.</span><button class="btn sm primary" id="brk-on">Pause my streak</button></section>`
      : allLessonsDone() ? `<section class="card breakcard"><b>🎉 Every lesson is learned</b><span class="muted small">${courses.some((c) => c.plan.drill) ? "Until your exam, your daily lesson is a short tricky-word lesson that keeps your streak going. Rather take a break? " : ""}Pause your streak for free. It waits for you, no freezes used, and starts again when you study.</span><button class="btn sm" id="brk-on">Pause my streak</button></section>` : ""}
    ${back}
    ${!user.paused_since && allPaused() ? `<div class="notice">⏸️ <b style="display:inline">All your classes are paused.</b> No daily lessons until you resume one. To keep your streak, do any review, flashcards, game or practice exam each day.</div>` : ""}
    ${courses.filter((c) => c.plan.more?.overdue).map((c) => `<div class="notice">📥 <b style="display:inline">New notes or slides for ${esc(c.name)} yet?</b> Add them so your plan stays right. <a href="#/add/${c.id}" style="font-weight:700">Add them</a> · <a href="#/c/${c.id}">That's everything</a></div>`).join("")}
    ${courses.reduce((a, c) => a + (c.plan.todayLeft || 0), 0) > 6 ? `<div class="notice warn"><b>Heads up: your subjects add up to ${courses.reduce((a, c) => a + (c.plan.todayLeft || 0), 0)} lessons today.</b> Exams close together? Start one earlier or add review days in its plan.</div>` : ""}
    ${setupCard()}
    ${G.done && nx && courses.length ? `<section class="card donecard">
        <h3>You're done for today</h3>
        <p class="muted">${courses.length > 1 ? "Every class is covered." : "Today's lessons are covered."} ${nx.k === "next" ? `Next up: ${esc(nx.c.name)}, Lesson ${nx.c.next?.n ?? ""}.` : ""}</p>
        <div class="done2"><a class="btn donego ${nx.k === "review" ? "rev" : ""}" href="#${nextHref(nx)}">${nx.k === "review" ? "🔁 Review" : nx.k === "cram" ? "Cram" : "⏩ Get ahead"}<small>${esc(nx.c.name)}</small></a><a class="btn sgbtn" href="#/study">⚡ Study &amp; Games<small>Flashcards · exams · hard words · games</small></a></div>
        ${nx.k === "next" ? `<p class="muted small">Lessons you do now come off your plan, so tomorrow gets lighter.</p>` : ""}
      </section>`
      : nx ? `<a class="upnext ${nx.k === "review" ? "is-review" : ""}" href="#${nextHref(nx)}" style="--sc:${nx.k === "review" ? "var(--rev)" : colorVar(nx.c.color)}">
        <span class="kicker">${nx.k === "review" ? "🔁 Review" : (nx.k === "next" || nx.k === "drill") && nx.c.plan.todayLeft > 0 ? "📅 Daily lesson" : "Up next"} · ${esc(nx.c.name)}</span>
        ${(nx.k === "next" || nx.k === "drill") && nx.c.plan.todayLeft > 0 && G.goal ? `<span class="un-daily">${user.paused_since ? "Optional · doing it ends your break" : `${Math.min(G.goal, G.did + 1)} of ${G.goal} today · keeps your streak`}</span>` : ""}
        <span class="un-title">${esc(nx.title)}</span>
        <span class="un-sub">${esc(nx.sub)}</span>
        <span class="btn primary block un-btn">${nx.k === "review" ? "Start review" : did ? "Keep going" : "Start"}</span>
      </a>${nx.k === "review" ? `<button class="btn ghost small" id="skip-rev" style="margin-top:-6px">Skip review for today. Go to a lesson instead</button>` : ""}` : !courses.length ? `<a class="upnext" href="#/add"><span class="kicker">Whenever you're ready</span><span class="un-title">Add your first class</span><span class="un-sub">Takes about 5 minutes, then it's saved forever. No rush, look around first.</span><span class="btn block un-btn">Add a class</span></a>${(ME.talks || []).length ? "" : `<a class="talkswitch" href="#/talk/new">🎤 Practicing a presentation instead? <b>Start here</b></a>`}` : ""}
    ${courses.some((c) => c.total) && !(G.done && nx) ? `<a class="cramcard" href="#/study">
      <span class="cc-icon" aria-hidden="true">⚡</span>
      <div class="grow"><b>Study &amp; Games</b><span>Flashcards · exams · hard words · games</span></div>
      <span class="cc-go">Start</span>
    </a>` : ""}
    ${courses.length || (ME.talks || []).length ? `<h3 style="margin:2px 0 -4px">Your classes</h3><div class="cgrid">${courses.map((c) => {
      const pct = c.total ? Math.round((c.learned / c.total) * 100) : 0, n = c.exam_date ? daysUntil(c.exam_date) : null;
      const due = reviewSkipped(c.id) ? 0 : c.due || 0, left = c.plan.todayLeft || 0, doneToday = c.plan.perDay && !left && c.plan.todayDone;
      return `<a class="ctile ${c.archived ? "finished" : ""}" href="#/c/${c.id}" style="--sc:${colorVar(c.color)}">
        <b class="ct-name">${esc(c.name)}</b>
        ${c.archived ? `<span class="ct-exam">Finished ✓</span>` : c.paused ? `<span class="ct-exam">⏸️ Paused</span>` : examText(c) ? `<span class="ct-exam ${n !== null && n <= 7 ? "warn" : ""}">${examText(c)}</span>` : ""}
        <div class="bar" role="img" aria-label="${pct}% learned"><i style="width:0" data-w="${pct}"></i></div>
        <span class="ct-meta">${c.learned}/${c.total}${left ? ` · <b>${plural(left, "lesson")}</b>` : doneToday ? ` · <b class="ok">✓ done</b>` : ""}${due ? ` · 🔁 ${due}` : ""}</span>
      </a>`;
    }).join("")}${(ME.talks || []).map(talkTile).join("")}<a class="ctile add" href="#/add"><span class="ct-plus">+</span>Add a class<small class="ct-sub">or a presentation to practice</small></a></div>` : ""}
  </div>`;
  requestAnimationFrame(() => setTimeout(() => {
    const f = app.querySelector(".streak-ring .fill"); if (f) f.style.strokeDashoffset = C * (1 - frac);
    app.querySelectorAll(".bar i[data-w]").forEach((i) => (i.style.width = i.dataset.w + "%"));
  }, 60));
  wireSetup(); wireEgg();
  if ($("brk-on")) $("brk-on").onclick = async () => { try { const r = await api("/break", { method: "POST", body: { on: true } }); ME.user = { ...ME.user, ...r.user }; } catch (e) { return toast(e.message); } toast("Streak paused. Enjoy the break! 🏖️"); render(); };
  if ($("brk-off")) $("brk-off").onclick = async () => { try { const r = await api("/break", { method: "POST", body: { on: false } }); ME.user = { ...ME.user, ...r.user }; } catch (e) { return toast(e.message); } toast("Welcome back! Study today to keep your streak going."); render(); };
  // First time seeing ranks: show the rank your XP already earned.
  if (store.get("sm-rank-seen", null) === null) { if ((user.xp || 0) > 0) queueOverlay(() => sleepMs(500).then(() => rankOverlay(rankOf(user.xp), { first: true }))); else store.set("sm-rank-seen", 0); }
  if ($("skip-rev")) $("skip-rev").onclick = () => { skipReview(nx.c.id); toast("Review skipped for today. Those words come back tomorrow."); render(); };
  loadLeaderPreview(); homeSocial();
});

async function loadLeaderPreview() {
  const box = $("lbprev"); if (!box) return;
  try {
    const r = await api("/leaderboard?board=week");
    if (!$("lbprev")) return;
    const top = r.top.slice(0, 3), alone = r.top.length <= 1;
    const ranked = !GUEST && !r.hidden && r.me?.rank;
    $("lb-me").textContent = ranked ? `#${r.me.rank}` : "This week";
    $("lb-me").classList.toggle("small", !ranked);
    $("lb-me").nextElementSibling.textContent = ranked ? "this week" : GUEST ? "make an account to rank" : r.hidden ? "you're hidden" : "earn XP to rank";
    $("lb-xp").textContent = `${r.me?.score ?? 0} XP`;
    $("lb-faces").innerHTML = GUEST ? `<span class="lb-invite">Make an account to compete</span>`
      : alone ? `<span class="lb-invite">Invite friends to compete ›</span>`
      : top.map((p, i) => `<span class="lb-face ${p.me ? "me" : ""} ${p.pet ? "haspet" : ""}" style="--sc:${colorVar(i + 2)}" title="@${esc(p.username)} · ${p.score} XP">${p.pet ? petSVG(p.pet, { size: 34, anim: false }) : esc((p.username || "?")[0].toUpperCase())}<i>${i + 1}</i></span>`).join("");
  } catch { /* offline: keep the placeholder */ }
}

// Every class is finished (no lessons left and no exam coming): you can pause your streak for a break.
// Every lesson in every class is learned (exams may still be coming): you can pause your streak too.
// Every active class is paused: there's no daily lesson, but the streak still needs some study each day.
const allPaused = () => { const a = ME.courses.filter((c) => !c.archived && c.total); return a.length > 0 && a.every((c) => c.paused); };
// ⭐ tag shown at the top of any question about an important word or a teacher's question (in every mixed session).
const IMPTAG = '<span class="imptag">⭐ Important</span>';
const allLessonsDone = () => ME.courses.length > 0 && ME.courses.some((c) => c.total) && ME.courses.every((c) => c.archived || (!c.next && !c.plan.more));
const allClassesDone = () => ME.courses.length > 0 && ME.courses.every((c) => c.archived || (!c.next && !(c.exam_date && daysUntil(c.exam_date) >= 0)));
// ---------- the Maniac pet, the shop, ranks ----------
const myPet = () => (typeof ME !== "undefined" && ME?.user?.pet) || null;
const petMode = () => store.get("sm-pet-mode", "on"); // on = in lessons too · end = only on the finish screen · off
async function petPost(path, body = {}) { const r = await api(path, { method: "POST", body }); if (r.user) ME.user = { ...ME.user, ...r.user }; return r; }
const fmt = (n) => Number(n || 0).toLocaleString();
const SAMPLE_PET = { species: "fuzz", skin: "#7fd6bb", eye: "#8a5a2b", hair: "spiky", color: "pink", days: 60, owned: [], wear: {}, name: "" };
const petName = (p) => (p?.name ? esc(p.name) : "Your Maniac");
const stageLine = (p) => { const s = stageOf(p.days), n = nextStage(p.days); return `${s.name} · ${plural(p.days, "study day")}${n ? ` · ${n.name} at ${n.min}` : ""}`; };
const shortName = (n) => (n.length <= 12 ? n : n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").toUpperCase().slice(0, 4));
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// Big moments (new rank, growing up, hatching) play one at a time, on top of whatever screen is showing.
let ovQ = Promise.resolve();
const queueOverlay = (fn) => (ovQ = ovQ.then(fn).catch(() => {}));
function overlay(html, cls = "") {
  const el = document.createElement("div");
  el.className = "ov " + cls; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
  el.innerHTML = `<div class="ov-in">${html}</div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("show")));
  return el;
}
const waitClose = (el) => new Promise((res) => {
  const b = el.querySelector(".ov-ok"); b.focus({ preventScroll: true });
  b.onclick = () => { el.classList.remove("show"); setTimeout(() => el.remove(), 260); res(); };
});

async function rankOverlay(r, { first = false, newTier = false } = {}) {
  const p = myPet(), jk = `j-${r.tier}`, showJacket = newTier && p && stageOf(p.days).id !== "egg";
  let count = null;
  if (!GUEST) try { count = (await api(`/rank-count?min=${r.tier >= 12 ? TOP_XP : TIERS[r.tier][2]}`)).n; } catch {}
  const el = overlay(`<div class="rk-stage"><div class="rk-rays"></div><div class="rk-em">${emblemSVG(r, 156)}</div></div>
    <div class="kicker">${first ? "Your rank" : "New rank!"}</div><h1 class="ov-h">${esc(r.name)}</h1>
    <p class="muted">${count ? `${fmt(count)} ${count === 1 ? "person has" : "people have"} reached ${esc(r.tierName)}${r.tier < 12 ? " or higher" : ""}. ` : ""}${first ? "Your rank comes from all the XP you've ever earned, and it never goes down." : ""}</p>
    ${r.next ? `<p class="small muted">${fmt(r.next - (ME.user.xp || 0))} XP to the next rank.</p>` : ""}
    ${showJacket ? `<div class="jk-reveal"><div>${petSVG({ ...p, wear: { ...p.wear, top: jk } }, { size: 96, mood: "happy" })}</div><div style="text-align:left"><b>🎁 Secret unlocked: ${esc(item(jk).name)}</b><span class="muted small" style="display:block">Wear it from the locker room.</span><button class="btn sm" id="jk-wear" style="margin-top:6px">Wear it now</button></div></div>` : ""}
    <button class="btn primary block ov-ok">${first ? "Let's go" : "Nice"}</button>`, "rank");
  if (showJacket) el.querySelector("#jk-wear").onclick = async (e) => { try { await petPost("/pet", { wear: { top: jk } }); e.target.textContent = "Wearing it ✓"; e.target.disabled = true; } catch (er) { toast(er.message); } };
  store.set("sm-rank-seen", r.idx);
  await sleepMs(500); chime("win"); confetti(first ? 0.9 : 1.5); buzz([20, 60, 20]);
  await waitClose(el);
}

async function evolveOverlay(before, after) {
  const p = myPet(); if (!p) return;
  const hatch = before === "egg", next = nextStage(p.days);
  const el = overlay(`<div class="evo-stage"><div class="evo-glow"></div>
      <div class="evo-old">${petSVG(p, { stage: before, size: 176 })}</div>
      <div class="evo-new">${petSVG(p, { stage: after, mood: "happy", size: 176 })}</div></div>
    <div class="kicker evo-k">${hatch ? "Your egg is hatching!" : "Something's happening…"}</div>
    <h1 class="ov-h evo-h">&nbsp;</h1><p class="muted evo-p">&nbsp;</p>
    <button class="btn primary block ov-ok" style="visibility:hidden">${hatch ? "Hi there!" : "Awesome"}</button>
    <p class="small muted evo-skip">Tap to skip</p>`, "evo");
  let skip = false; const skipNow = () => (skip = true); el.addEventListener("click", skipNow);
  const wait = async (ms) => { for (let t = 0; t < ms && !skip; t += 50) await sleepMs(50); };
  const st = el.querySelector(".evo-stage");
  await wait(500); st.classList.add("shake"); buzz(15);
  await wait(1400); st.classList.add("flash"); buzz([10, 80, 10, 80, 10]);
  await wait(1300);
  el.removeEventListener("click", skipNow);
  st.classList.add("done"); el.querySelector(".evo-skip").remove();
  confetti(1.6); chime("win"); buzz([30, 80, 30]);
  el.querySelector(".evo-k").textContent = hatch ? "It hatched!" : "It grew up!";
  el.querySelector(".evo-h").textContent = hatch ? `It's a ${SPECIES_NAME[p.species]}!` : `${p.name || "Your Maniac"} is now a ${stageOf(p.days).name}!`;
  el.querySelector(".evo-p").textContent = hatch ? "It grows a little every day you study: lessons, reviews, cram, exams or games." : next ? `Next: ${next.name} after ${plural(next.min, "study day")}.` : "The wisest Maniac there is. The wizard hat is unlocked.";
  el.querySelector(".ov-ok").style.visibility = "visible";
  await waitClose(el);
  if (hatch && !p.name) nameSheet();
}

// A study day while it's still an egg: it wobbles, then a new crack appears.
async function crackOverlay(days) {
  const p = myPet(); if (!p) return;
  const left = Math.max(1, 3 - days);
  const el = overlay(`<div class="evo-stage crack"><div class="evo-old">${petSVG(p, { days: days - 1, size: 170 })}</div><div class="evo-new">${petSVG(p, { days, size: 170 })}</div></div>
    <div class="kicker">Crack!</div><h1 class="ov-h">${p.name ? esc(p.name) + "'s egg" : "Your egg"} is cracking</h1>
    <p class="muted">${left === 1 ? "Study anything tomorrow and it hatches!" : `${plural(left, "more study day")} until it hatches.`}</p>
    <button class="btn primary block ov-ok">Can't wait</button>`, "crackov");
  const st = el.querySelector(".evo-stage");
  await sleepMs(350); st.classList.add("shake"); buzz([15, 60, 15]);
  await sleepMs(1100); st.classList.add("crackdone"); chime("good"); buzz(30);
  await waitClose(el);
}
function nameSheet(after) {
  const p = myPet(); if (!p) return;
  const el = sheet(`<h2>Name your Maniac</h2><div class="center">${petSVG(p, { size: 110 })}</div>
    <label class="field">Name<input id="pn" maxlength="20" value="${esc(p.name || "")}" placeholder="Give it a name" autocomplete="off"></label>
    <button class="btn primary block" id="pn-go">Save name</button>`);
  const inp = el.querySelector("#pn"); setTimeout(() => inp.focus(), 150);
  const save = async () => {
    const name = inp.value.trim(); if (!name) return toast("Give it a name first.");
    try { await petPost("/pet", { name }); } catch (e) { return toast(e.message); }
    el.remove(); toast(`Say hi to ${name}!`); after ? after() : render();
  };
  el.querySelector("#pn-go").onclick = save;
  inp.onkeydown = (e) => { if (e.key === "Enter") save(); };
}
async function claimEgg() {
  try { await petPost("/pet/claim"); } catch (e) { return toast(e.message); }
  confetti(1); chime("win");
  toast("Your egg is yours! +1,000 points to spend in the shop.", 3500);
  nameSheet(() => go("/locker"));
}
// Called when today's lessons are all done: one day of growing.
async function petGrowDay() {
  if (!myPet()) return;
  let r; try { r = await petPost("/pet/grow"); } catch { return; }
  if (!r.grew) return;
  const p = myPet();
  if (r.before !== r.after) queueOverlay(() => sleepMs(900).then(() => evolveOverlay(r.before, r.after)));
  else if (r.after === "egg") queueOverlay(() => sleepMs(900).then(() => crackOverlay(p.days)));
  else { const n = nextStage(p.days); toast(`🌱 ${p.name || "Your Maniac"} grew a day${n ? `: ${plural(n.min - p.days, "more day")} until ${n.name}` : ""}.`, 3500); }
}

// The pet in the corner during questions: a tiny idle wiggle, a hop when you're right, a "yikes" when you're wrong.
// It never covers the question and never makes you wait.
// On a question it stands on top of the first answer (the question gets room so it's never covered);
// on other screens it sits small in the top bar.
const petSize = (s) => (!s ? 44 : s.classList.contains("oncard") ? (s.classList.contains("young") ? 90 : 78) : s.classList.contains("onq") ? (s.classList.contains("young") ? 132 : 104) : 44);
// Each new question gets a different little idle move, so the Maniac feels alive (works for every look).
// Calm, slow moves so the Maniac feels alive without pulling your eyes off the question.
const IDLES = ["float", "sway", "admire", "eat", "toy", "dance", "look", "sip", "bubble", "read", "music", "hearts", "yawn", "wave", "stars", "balloon", "butterfly",
  "nap", "flower", "icecream", "chick", "paint", "soap", "cocoa", "wink", "teddy", "pinwheel"];
const IN_SVG = new Set(ACTS);
let idleLast = "";
function pickIdle() { const opts = IDLES.filter((x) => x !== idleLast); idleLast = opts[Math.floor(Math.random() * opts.length)]; return idleLast; }
const DUCK = `<svg viewBox="0 0 30 26" aria-hidden="true"><ellipse cx="15" cy="18" rx="12" ry="7" fill="#f2c94c"/><circle cx="20" cy="9" r="6" fill="#f2c94c"/><path d="M25 9 L30 10 L25 12 Z" fill="#ff8a1f"/><circle cx="21" cy="8" r="1.2" fill="#14161c"/></svg>`;
function petFill(s, p, mood) {
  const idle = s.dataset.idle || "float", big = s.classList.contains("onq") || s.classList.contains("oncard");
  if (idle === "admire" && mood === "idle") mood = "happy"; // big happy eyes, just admiring you
  const sz = petSize(s), young = ["baby", "kid"].includes(stageOf(p.days).id);
  const prop = !big || mood !== (idle === "admire" ? "happy" : "idle") ? ""
    : idle === "toy" ? (young ? `<i class="pprop duck" style="width:${Math.round(sz * 0.2)}px">${DUCK}</i>` : `<i class="pprop yoyo"></i>`)
    : idle === "think" ? `<i class="pprop think"><b></b><b></b><b></b></i>` : "";
  const act = big && mood === "idle" && IN_SVG.has(idle) ? idle : "", arm = big && mood === "idle" ? s.dataset.arm || "" : "";
  s.innerHTML = `<i class="pmove idle-${idle}">${petSVG(p, { size: sz, mood, act, arm })}</i>${prop}`;
}
new MutationObserver(() => {
  const p = myPet();
  if (!p || petMode() !== "on" || app.querySelector(".sesspet")) return;
  const opts = app.querySelector(".sess .qbody .prompt + .opts") && app.querySelector(".sess .qbody .prompt");
  const card = !opts && app.querySelector(".sess .qbody > .termhead");
  const top = app.querySelector(".sesstop");
  const host = opts || card || top; if (!host) return;
  const st = stageOf(p.days).id, young = ["egg", "baby", "kid"].includes(st);
  const s = document.createElement("span");
  s.className = "sesspet" + (opts ? " onq" : card ? " oncard" : "") + ((opts || card) && young ? " young" : ""); s.setAttribute("aria-hidden", "true");
  s.dataset.idle = st === "egg" ? "float" : card ? "think" : opts ? pickIdle() : "float"; // reading a new word: thinking along with you
  const cam = opts && st !== "egg" ? cameoPick(opts) : null; // a friend's Maniac drops by (about once a lesson)
  if (cam) { s.dataset.idle = cam.duo.mine; if (cam.duo.arm) s.dataset.arm = cam.duo.arm[1]; }
  const live = REACT && Date.now() < REACT.until; // a reaction still playing when the screen redraws
  petFill(s, p, live ? REACT.mood : "idle");
  s.classList.toggle("big", !!(live && REACT.big));
  if (opts) { opts.classList.add("haspet", young ? "pet-sm" : "pet-lg"); opts.prepend(s); if (cam) friendCameo(opts, s, young, cam); }
  else if (card) { card.classList.add("haspet", young ? "pet-sm" : "pet-lg"); card.prepend(s); }
  else top.appendChild(s);
}).observe(app, { childList: true, subtree: true });
let reactT = 0, REACT = null, celIdx = 0;
function petReact(kind) { // good | bad | streak
  const p = myPet(); if (!p || petMode() !== "on") return;
  const ms = kind === "streak" ? 1800 : 1300;
  REACT = { mood: kind === "bad" ? "yikes" : "happy", big: false, until: Date.now() + ms };
  const s = app.querySelector(".sesspet");
  if (s) {
    petFill(s, p, REACT.mood); s.classList.toggle("big", REACT.big);
    const CELS = ["cel-hop", "cel-squish", "cel-wiggle", "cel-confetti"];
    s.classList.remove("egg-hop", "egg-no", "cel-shake", ...CELS); void s.offsetWidth;
    if (stageOf(p.days).id === "egg") s.classList.add(kind === "bad" ? "egg-no" : "egg-hop"); // an egg can't make faces
    else if (kind === "bad") s.classList.add("cel-shake");
    else {
      // Right answers rotate through calm celebrations that stay on the ground: hop, squish, wiggle, confetti.
      // Each one also pops a few hearts or sparkles; a 5-in-a-row streak gets confetti.
      const c = kind === "streak" ? "cel-confetti" : CELS[celIdx++ % CELS.length]; s.classList.add(c);
      if (c !== "cel-confetti") { const fx = document.createElement("i"), sym = ["♥", "✦", "♪"][celIdx % 3]; fx.className = "pfx"; fx.innerHTML = [-16, 0, 16].map((x, i) => `<b style="--x:${x}px;--d:${i * 0.12}s;--c:${["#ff5c9a", "#f2c94c", "#8d5bd6"][(celIdx + i) % 3]}">${sym}</b>`).join(""); s.appendChild(fx); setTimeout(() => fx.remove(), 1500); }
      if (c === "cel-confetti") { const cf = document.createElement("i"); cf.className = "pconf"; cf.innerHTML = Array.from({ length: 12 }, (_, i) => `<b style="--a:${i * 30}deg;--c:${["#f2c94c", "#4b98f7", "#8bd795", "#ff9f5a", "#e58bd8"][i % 5]}"></b>`).join(""); s.appendChild(cf); setTimeout(() => cf.remove(), 1200); }
    }
  }
  clearTimeout(reactT);
  reactT = setTimeout(() => { REACT = null; const t = app.querySelector(".sesspet"); if (t && myPet()) { petFill(t, myPet(), "idle"); t.classList.remove("big", "cel-hop", "cel-squish", "cel-wiggle", "cel-confetti", "cel-shake"); } }, ms);
}
// Game XP: a quarter of your score, at most 50 a game and 150 a day from games.
function gameXp(score) {
  const k = "sm-gamexp-" + todayStr(), used = store.get(k, 0), x = Math.max(0, Math.min(50, Math.round(score / 4), 150 - used));
  store.set(k, used + x); return x;
}

// Home: the pet hanging out (asleep until you study), holding a sign with your exams.
function petSpot(G) {
  const p = myPet(); if (!p) return "";
  const exams = ME.courses.filter((c) => c.exam_date && daysUntil(c.exam_date) >= 0).sort((a, b) => a.exam_date.localeCompare(b.exam_date)).slice(0, 3);
  const sign = exams.length ? `<div class="psign" aria-label="Upcoming exams"><div class="ps-board">${exams.map((c) => { const n = daysUntil(c.exam_date); return `<div><span>${esc(shortName(c.name))}</span><b class="${n <= 2 ? "hot" : ""}">${n === 0 ? "today!" : n === 1 ? "tmrw" : n + "d"}</b></div>`; }).join("")}</div><i class="ps-post"></i></div>` : "";
  const st = stageOf(p.days), awake = G.done || st.id === "egg";
  return `<a class="petspot" href="#/locker" aria-label="${petName(p)}. Open the locker room">
    <div class="ps-pet">${petSVG(p, { size: 120, mood: awake ? "idle" : "sleep" })}</div>
    <div class="ps-info"><b>${petName(p)}</b><span>${st.id === "egg" ? `Egg · hatches in ${plural(Math.max(1, 3 - p.days), "day")}` : stageLine(p)}</span>
      <span class="ps-mood">${G.done ? "Happy you studied ✓" : st.id === "egg" ? "Study today to help it hatch" : "Napping until you study 💤"}</span></div>
    ${sign}</a>`;
}
function eggCard() {
  if (myPet() || store.get("sm-egg-hidden", false)) return "";
  return `<section class="card eggcard"><div class="ec-egg">${petSVG({ ...SAMPLE_PET, days: 0 }, { stage: "egg", size: 76 })}</div>
    <div class="grow stack" style="gap:6px"><b>Claim your free Maniac egg</b><span class="muted small">A little study buddy. It hatches and grows every day you study anything. Comes with 1,000 points for the shop.</span>
    <div class="row" style="gap:8px"><button class="btn primary sm" id="egg-claim">Claim it</button><button class="btn ghost sm" id="egg-hide">Not now</button></div></div></section>`;
}
function wireEgg() {
  if ($("egg-claim")) $("egg-claim").onclick = claimEgg;
  if ($("egg-hide")) $("egg-hide").onclick = () => { store.set("sm-egg-hidden", true); toast("You can claim it anytime from the shop."); render(); };
}

// ---------- ranks ----------
route(/^\/ranks$/, () => {
  const xp = ME.user.xp || 0, me = rankOf(xp), list = allRanks();
  const pct = me.next ? Math.round(((xp - me.min) / (me.next - me.min)) * 100) : 100;
  app.innerHTML = `${topbar("/")}<div class="stack">
    <section class="card rankhero"><div class="rh-em">${emblemSVG(me, 112)}</div>
      <div class="grow"><div class="kicker">Your rank</div><h1 style="margin:2px 0 6px">${esc(me.name)}</h1>
      <div class="bar" role="img" aria-label="${pct}% to the next rank"><i style="width:${pct}%;background:${me.color}"></i></div>
      <p class="muted small" style="margin-top:6px">${me.next ? `${fmt(me.next - xp)} XP to ${esc(rankOf(me.next).name)}` : "The top rank. Legend."} · ${fmt(xp)} XP total</p></div></section>
    <p class="muted small">Ranks come from all the XP you've ever earned, and never go down. Reaching Gold, Emerald, Diamond, Ruby and Champion also unlocks a shiny jacket for your Maniac.</p>
    <div class="ranklist">${list.map((r) => `<div class="rrow ${r.idx === me.idx ? "me" : r.idx < me.idx ? "past" : "future"}">${emblemSVG(r, 40, { anim: r.idx === me.idx })}<b class="grow">${esc(r.name)}</b><span class="muted small">${fmt(r.min)} XP</span>${r.idx === me.idx ? `<span class="pill acc">You</span>` : r.idx < me.idx ? `<span class="ok">✓</span>` : ""}</div>`).join("")}</div>
  </div>`;
});

// ---------- shop ----------
const SHOP_SECTIONS = [["top", "Tops"], ["hat", "Hats"], ["glasses", "Glasses"], ["hair", "Hairstyles"]];
function itemState(it) {
  const p = myPet(), xp = ME.user.xp || 0;
  if (it.slot === "freeze") return (ME.user.freezes || 0) >= FREEZE_MAX ? "full" : "buy";
  if (it.rank != null) return rankOf(xp).tier >= it.rank ? (p?.wear?.top === it.id ? "wearing" : "owned") : "rank";
  if (it.elder) return p && stageOf(p.days).id === "elder" ? (p.wear?.hat === it.id ? "wearing" : "owned") : "elder";
  if (!p) return "buy";
  if (owns(p, xp, it.id)) return (p.wear?.[it.slot] === it.id || p[it.slot] === it.id) ? "wearing" : "owned";
  return "buy";
}
// Until your egg hatches, items are shown on a plain grey stand-in, so the shop doesn't spoil what's inside.
const MANNEQUIN = { species: "fuzz", skin: "#8b929f", eye: "#555b66", hair: "none", color: "white", days: 60, owned: [], wear: {}, name: "" };
function previewPet(it, size = 84, anim = false) {
  const mine = myPet(), base = !mine ? SAMPLE_PET : stageOf(mine.days).id === "egg" ? MANNEQUIN : mine, p = { ...base, wear: { ...(base.wear || {}) } };
  if (it.slot === "hair") p.hair = it.id; else if (it.slot !== "freeze") p.wear[it.slot] = it.id;
  if (it.slot === "hat" || it.slot === "glasses") {} // keep the rest of the outfit so you see how it goes together
  return petSVG(p, { size, adult: stageOf(base.days).id !== "elder", stage: stageOf(base.days).id === "elder" ? "elder" : "adult", anim, faceless: base === MANNEQUIN });
}
function stateTag(it, st) {
  if (st === "wearing") return `<span class="itag on">Wearing</span>`;
  if (st === "owned") return `<span class="itag">${it.free ? "Free ✂️" : "Owned"}</span>`;
  if (st === "rank") return `<span class="itag lock">🔒 ${esc(TIERS[it.rank][0])} rank</span>`;
  if (st === "elder") return `<span class="itag lock">🔒 Wise elder</span>`;
  if (st === "full") return `<span class="itag">Full (${FREEZE_MAX})</span>`;
  return `<span class="itag price ${(ME.user.points || 0) < it.price ? "short" : ""}">🪙 ${fmt(it.price)}</span>`;
}
function itemSheet(it, redraw) {
  const st = itemState(it), p = myPet(), pts = ME.user.points || 0;
  const big = it.slot === "freeze" ? `<div class="bigicon">❄️</div>` : previewPet(it, 150, true);
  const el = sheet(`<div class="center">${big}</div><h2 style="text-align:center;margin:4px 0 0">${esc(it.name)}</h2>
    <p class="muted small" style="text-align:center">${it.slot === "freeze" ? `Saves your streak if you miss a day. You have ${ME.user.freezes || 0} of ${FREEZE_MAX}.` : it.rank != null ? `Free once you reach ${esc(TIERS[it.rank][0])} rank.` : it.elder ? "Unlocks when your Maniac becomes a wise elder (180 study days)." : it.season ? "Holiday item: only in the shop for the holiday. Keep it forever." : !p ? "Claim your egg first to dress it up." : ""}</p>
    <div class="stack" style="gap:8px">${
      st === "buy" ? (!p && it.slot !== "freeze" ? `<button class="btn primary block" id="is-claim">Claim your free egg</button>`
        : `<button class="btn primary block" id="is-buy" ${pts < it.price ? "disabled" : ""}>Buy for 🪙 ${fmt(it.price)}</button>${pts < it.price ? `<p class="small muted" style="text-align:center">You have 🪙 ${fmt(pts)}. ${fmt(it.price - pts)} more to go: points come from every lesson, review and game.</p>` : ""}`)
      : st === "owned" ? `<button class="btn primary block" id="is-wear">${it.id === "bald" ? "✂️ Shave it off · Free" : "Put it on"}</button>${it.id === "bald" ? `<p class="small muted" style="text-align:center;margin:0">Changed your mind? Pick any hairstyle you own in the locker room to grow it back.</p>` : ""}`
      : st === "wearing" && ["top", "glasses", "hat"].includes(it.slot) ? `<button class="btn block" id="is-off">Take it off</button>` : ""}
      <button class="btn ghost block" id="is-close">Close</button></div>`);
  el.querySelector("#is-close").onclick = () => el.remove();
  const after = () => { el.remove(); redraw(); };
  if (el.querySelector("#is-claim")) el.querySelector("#is-claim").onclick = () => { el.remove(); claimEgg(); };
  if (el.querySelector("#is-buy")) el.querySelector("#is-buy").onclick = async (e) => {
    e.target.disabled = true;
    try { await petPost("/shop/buy", { item: it.id }); } catch (er) { e.target.disabled = false; return toast(er.message); }
    chime("win"); confetti(0.7); buzz([15, 40, 15]);
    if (it.slot !== "freeze") { try { await petPost("/pet", it.slot === "hair" ? { hair: it.id } : { wear: { [it.slot]: it.id } }); } catch {} toast(`${esc(it.name)} is yours, and you're wearing it.`); }
    else toast("Streak freeze added. ❄️");
    after();
  };
  if (el.querySelector("#is-wear")) el.querySelector("#is-wear").onclick = async () => { try { await petPost("/pet", it.slot === "hair" ? { hair: it.id } : { wear: { [it.slot]: it.id } }); } catch (er) { return toast(er.message); } after(); };
  if (el.querySelector("#is-off")) el.querySelector("#is-off").onclick = async () => { try { await petPost("/pet", { wear: { [it.slot]: null } }); } catch (er) { return toast(er.message); } after(); };
}
route(/^\/shop$/, () => {
  const draw = () => {
    const p = myPet(), T = todayStr();
    const visible = ITEMS.filter((it) => inSeason(it, T));
    const holiday = visible.filter((it) => it.season), jackets = visible.filter((it) => it.rank != null);
    const tile = (it) => { const st = itemState(it); return `<button type="button" class="itile ${st}" data-it="${it.id}">${TINTABLE[it.id] ? `<span class="paintbadge" title="You pick its colors">🎨</span>` : ""}${it.slot === "freeze" ? `<div class="bigicon sm">❄️</div>` : previewPet(it, 76)}<b>${esc(it.name)}</b>${TINTABLE[it.id] ? `<span class="muted small">Pick your colors</span>` : ""}${stateTag(it, st)}</button>`; };
    const section = (title, list, note = "") => list.length ? `<h3 class="shop-h">${title}</h3>${note ? `<p class="muted small" style="margin:-4px 0 6px">${note}</p>` : ""}<div class="igrid">${list.map(tile).join("")}</div>` : "";
    app.innerHTML = `${topbar("/")}<div class="stack">
      <div class="spread"><h1 style="margin:0">Shop</h1><span class="pill pts">🪙 ${fmt(ME.user.points || 0)}</span></div>
      ${p && stageOf(p.days).id === "egg" ? `<p class="muted small">Your egg hasn't hatched yet, so items are shown on a stand-in. Anything you buy will be waiting when it hatches.</p>` : ""}
      ${p ? `<a class="lockerlink" href="#/locker"><div>${petSVG(p, { size: 64 })}</div><div class="grow"><b>${petName(p)}'s locker room</b><span class="muted small">Change outfits, hairstyle and name</span></div><span class="go-arrow">›</span></a>`
        : `<section class="card eggcard"><div class="ec-egg">${petSVG({ ...SAMPLE_PET, days: 0 }, { stage: "egg", size: 70 })}</div><div class="grow stack" style="gap:6px"><b>Claim your free Maniac egg first</b><span class="muted small">Comes with 🪙 1,000 points to spend here.</span><div><button class="btn primary sm" id="egg-claim">Claim it</button></div></div></section>`}
      <p class="muted small">Points come from every lesson, review, practice exam and game (same as the XP you earn). Spending points never lowers your rank.</p>
      ${section("❄️ Streak freeze", visible.filter((it) => it.slot === "freeze"), `Saves your streak if you miss a day. Hold up to ${FREEZE_MAX}.`)}
      ${section(holiday.some((it) => ["turkey", "pilgrim"].includes(it.id)) ? "🦃 Thanksgiving" : "🎄 Christmas", holiday, "Only in the shop for the holiday. Yours to keep forever.")}
      ${(() => {
        // Rank jackets stay a mystery: only the ones you've earned show, plus one "???" for the next.
        const hatched = p && stageOf(p.days).id !== "egg", tierNow = rankOf(ME.user.xp || 0).tier;
        const got = hatched ? jackets.filter((it) => it.rank <= tierNow) : [], next = jackets.find((it) => it.rank > tierNow);
        const mystery = `<div class="itile mystery"><div class="bigicon sm">❓</div><b>${!p ? "Claim your egg" : !hatched ? "Hatch your egg" : `Reach ${esc(next ? (next.rank >= 12 ? "Study Maniac" : TIERS[next.rank][0]) : "")}`}</b><span class="itag lock">🔒 Mystery jacket</span></div>`;
        return `<h3 class="shop-h">✨ Rank jackets</h3><p class="muted small" style="margin:-4px 0 6px">A secret shiny jacket for every rank. Each one only shows up once you reach it.</p><div class="igrid">${got.map(tile).join("")}${next || !hatched ? mystery : ""}</div>`;
      })()}
      ${SHOP_SECTIONS.map(([slot, title]) => slot === "hair" && p && stageOf(p.days).id === "egg"
        ? `<h3 class="shop-h">${title}</h3><p class="muted small" style="margin:-4px 0 6px">🥚 Hairstyles show up once your egg hatches. No peeking at what's inside!</p>`
        : section(title, visible.filter((it) => it.slot === slot && it.rank == null && !it.season))).join("")}
    </div>`;
    app.querySelectorAll("[data-it]").forEach((b) => (b.onclick = () => itemSheet(item(b.dataset.it), draw)));
    if ($("egg-claim")) $("egg-claim").onclick = claimEgg;
  };
  draw();
});

// ---------- locker room ----------
route(/^\/locker$/, () => {
  let tab = "top";
  const draw = () => {
    const p = myPet();
    if (!p) { app.innerHTML = `${topbar("/shop")}<div class="stack">${eggCard() || `<section class="card eggcard"><div class="grow stack" style="gap:8px"><b>No Maniac yet</b><button class="btn primary" id="egg-claim">Claim your free egg</button></div></section>`}</div>`; wireEgg(); if ($("egg-claim")) $("egg-claim").onclick = claimEgg; return; }
    const st = stageOf(p.days), nx = nextStage(p.days), xp = ME.user.xp || 0, egg = st.id === "egg";
    const prog = nx ? Math.round(((p.days - st.min) / (nx.min - st.min)) * 100) : 100;
    const owned = ITEMS.filter((it) => it.slot === tab && owns(p, xp, it.id));
    const cur = tab === "hair" ? p.hair : p.wear?.[tab];
    app.innerHTML = `${topbar("/")}<div class="stack">
      <section class="card locker">
        <div class="lk-stage"><div class="lk-floor"></div>${petSVG(p, { size: 180 })}</div>
        <div class="lk-name"><h1>${petName(p)}</h1><button class="iconbtn" id="lk-rename" aria-label="Rename">✎</button></div>
        <p class="muted small" style="margin:0">${egg ? `Egg · hatches after ${plural(3, "study day")} (${p.days} so far)` : `${SPECIES_NAME[p.species]} · ${stageLine(p)}`}</p>
        ${nx ? `<div class="bar" role="img" aria-label="${prog}% to ${nx.name}" style="margin-top:8px"><i style="width:${prog}%"></i></div><p class="muted small" style="margin:4px 0 0">Grows on days you study. ${plural(nx.min - p.days, "more day")} to ${nx.name}.</p>` : ""}
      </section>
      ${egg ? `<p class="muted">Clothes and hair unlock once it hatches. You can still shop now; it'll wear them when it's out.</p>` : `
      <div class="tabs lk-tabs" role="group" aria-label="What to change">${[["top", "Tops"], ["hat", "Hats"], ["glasses", "Glasses"], ["hair", "Hair"]].map(([k, l]) => `<button type="button" data-tab="${k}" aria-pressed="${tab === k}">${l}</button>`).join("")}</div>
      <div class="igrid">
        ${["top", "glasses", "hat"].includes(tab) ? `<button type="button" class="itile ${!cur ? "wearing" : ""}" data-wear=""><div class="bigicon sm">🚫</div><b>None</b>${!cur ? `<span class="itag on">Wearing</span>` : ""}</button>` : ""}
        ${owned.map((it) => `<button type="button" class="itile ${cur === it.id ? "wearing" : ""}" data-wear="${it.id}">${previewPet(it, 76)}<b>${esc(it.name)}</b>${cur === it.id ? `<span class="itag on">Wearing</span>` : ""}</button>`).join("")}
      </div>
      ${owned.length ? "" : `<p class="muted small">Nothing here yet.</p>`}
      ${tab === "top" && cur && TINTABLE[cur] ? (() => { const t = tintOf(p, cur);
        return `<div class="card stack tintcard" style="gap:10px"><b>🎨 Colors · ${esc(ITEMS.find((x) => x.id === cur)?.name || "")}</b>${tintParts(cur).map((part) => `<div class="stack" style="gap:6px"><span class="muted small">${esc(TINTABLE[cur][part][0])}</span>
          <div class="swatches" role="group" aria-label="${esc(TINTABLE[cur][part][0])} color">${tintAuto(cur, part) ? `<button type="button" class="sw auto" data-tint="${part}" data-c="" aria-label="Auto (matches the main color)" aria-pressed="${t[part] === null}">Auto</button>` : ""}${TINT_COLORS.map((c) => `<button type="button" class="sw" data-tint="${part}" data-c="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${t[part] === c}"></button>`).join("")}</div></div>`).join("")}</div>`; })() : ""}
      ${tab === "hair" && st.id !== "elder" && p.hair !== "bald" ? (() => { const ds = dyeState(p), name = (id) => HAIR_COLORS.find((h) => h[0] === id)?.[1] || id;
        const status = !ds ? `Natural ${name(p.color)}. Dye it any color for 🪙 ${DYE_PRICE}.` : ds.fade > 0 ? `${name(ds.c)} is fading back to ${name(p.color)}. Fully back in ${plural(ds.goneIn, "day")}. Re-dye for 🪙 ${DYE_PRICE}.` : `Dyed ${name(ds.c)}. Starts fading back to ${name(p.color)} in ${plural(ds.fadeIn, "day")}.`;
        return `<div class="card stack tintcard" style="gap:10px"><b>🎨 Hair dye · 🪙 ${DYE_PRICE}</b><span class="muted small">${status}</span>
          <div class="swatches" role="group" aria-label="Hair dye color">${HAIR_COLORS.map(([id, nm, hex]) => `<button type="button" class="sw ${id === p.color ? "natural" : ""}" data-dye="${id}" style="--c:${hex}" aria-label="${nm}${id === p.color ? " (natural, free)" : ""}" aria-pressed="${(ds ? ds.c : p.color) === id}"></button>`).join("")}</div>
          <span class="muted small">Lasts ${DYE_HOLD} days, then slowly fades back over the next ${DYE_HOLD}. The ring marks your natural color (free).</span></div>`; })() : ""}`}
      <a class="btn block" href="#/shop">🛍️ Get more in the shop · 🪙 ${fmt(ME.user.points || 0)}</a>
      <div class="card stack" style="gap:8px"><b>Maniac during lessons</b>
        <div class="seg" role="group" aria-label="Maniac during lessons">${[["on", "In the corner"], ["end", "Only at the end"], ["off", "Off"]].map(([v, l]) => `<button type="button" data-pm="${v}" aria-pressed="${petMode() === v}">${l}</button>`).join("")}</div>
        <span class="muted small">"In the corner" shows it small next to the progress bar. It reacts to your answers but never covers the question.</span></div>
    </div>`;
    $("lk-rename").onclick = () => nameSheet(draw);
    app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; draw(); }));
    app.querySelectorAll("[data-pm]").forEach((b) => (b.onclick = () => { store.set("sm-pet-mode", b.dataset.pm); draw(); }));
    app.querySelectorAll("[data-tint]").forEach((b) => (b.onclick = async () => {
      const cur = myPet().wear.top, t = { ...tintOf(myPet(), cur), [b.dataset.tint]: b.dataset.c || null };
      try { await petPost("/pet", { tint: { id: cur, ...t } }); } catch (e) { return toast(e.message); }
      buzz(6); draw();
    }));
    app.querySelectorAll("[data-dye]").forEach((b) => (b.onclick = () => {
      const p = myPet(), c = b.dataset.dye, nm = HAIR_COLORS.find((h) => h[0] === c)[1], natural = c === p.color, ds = dyeState(p);
      if (natural && !ds) return;
      const el = sheet(`<div class="stack" style="gap:12px;align-items:center;text-align:center"><div>${petSVG({ ...p, dye: natural ? null : { c, day: todayStr() } }, { size: 130 })}</div>
        <h2 style="margin:0">${natural ? `Back to natural ${esc(nm)}?` : `Dye ${petName(p)}'s hair ${esc(nm)}?`}</h2>
        <p class="muted small" style="margin:0">${natural ? "Free. Washes the dye out right away." : `🪙 ${DYE_PRICE}. Stays ${DYE_HOLD} days, then slowly fades back. You have 🪙 ${fmt(ME.user.points || 0)}.`}</p>
        <button class="btn primary block" id="dy-go">${natural ? "Wash it out" : `Dye it · 🪙 ${DYE_PRICE}`}</button><button class="btn ghost block" id="dy-no">Cancel</button></div>`);
      el.querySelector("#dy-no").onclick = () => el.remove();
      el.querySelector("#dy-go").onclick = async () => {
        try { await petPost("/shop/buy", { item: "dye:" + c }); } catch (e) { el.remove(); return toast(e.message); }
        el.remove(); buzz([10, 40, 10]); toast(natural ? "Back to natural ✨" : `Fresh ${nm} hair ✨`); draw();
      };
    }));
    app.querySelectorAll("[data-wear]").forEach((b) => (b.onclick = async () => {
      const id = b.dataset.wear || null;
      try { await petPost("/pet", tab === "hair" ? { hair: id } : { wear: { [tab]: id } }); } catch (e) { return toast(e.message); }
      buzz(8); draw();
    }));
  };
  draw();
});

// ---------- moderator: who's on the app (only the moderator's account gets this button) ----------
async function modUsers() {
  const el = sheet(`<h2>🛡️ Everyone on Study Mania</h2><p class="muted small">Only you can see this. Usernames and join dates only.</p><div id="mod-list" class="stack" style="gap:6px"><p class="muted">Loading…</p></div><button class="btn ghost block" id="mod-close">Close</button>`);
  el.querySelector("#mod-close").onclick = () => el.remove();
  const box = el.querySelector("#mod-list");
  try {
    const r = await api("/mod/users");
    const noName = r.users.filter((u) => !u.username).length;
    box.innerHTML = `<p style="margin:0"><b>${r.total === 1 ? "1 account" : fmt(r.total) + " accounts"}</b>${noName ? ` <span class="muted small">(${noName} haven't picked a username yet)</span>` : ""}</p>
      <div class="modlist">${r.users.filter((u) => u.username).map((u) => `<div class="modrow"><b>@${esc(u.username)}</b><span class="muted small">${u.joined ? "joined " + esc(u.joined) : ""}</span></div>`).join("")}</div>`;
  } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}

// ===================== Friends: requests, messages, gifts, duels, coin bonus =====================
// Nothing happens between two people until the other one accepts. Messages are presets only (no typing).
let SOC = null, socP = null;
const SOC_X = "sm-soc-x"; // banners closed with ×: hidden until the app is opened again
const socHidden = () => { try { return new Set(JSON.parse(sessionStorage.getItem(SOC_X) || "[]")); } catch { return new Set(); } };
const socHide = (k) => { try { const s = socHidden(); s.add(k); sessionStorage.setItem(SOC_X, JSON.stringify([...s])); } catch {} };
function loadSocial() {
  if (GUEST || !ME?.user) return Promise.resolve(null);
  return (socP ||= api("/social").then((r) => { SOC = r; drawBanners(); return r; }).catch(() => SOC).finally(() => { socP = null; }));
}
const inPlay = () => /^#\/(s|exam|game|duel|cram|study|talk)\//.test(location.hash) || location.hash === "#/add";
// A duel you sent that your friend hasn't played yet (read-only: never changes the duel itself).
const sentDuel = (fid) => (SOC?.duels?.waiting || []).find((d) => d.other?.id === fid);
const timeLeft = (ms) => { const h = Math.max(0, Math.round((ms - Date.now()) / 36e5)); return h >= 24 ? `${plural(Math.ceil(h / 24), "day")} left` : `${plural(Math.max(1, h), "hour")} left`; };
const petOrWave = (pet, size) => (pet ? petSVG(pet, { size, anim: false }) : `<span style="font-size:${Math.round(size * 0.6)}px">👋</span>`);
function confirmSheet(title, body, yes, { danger } = {}) {
  return new Promise((res) => {
    const el = sheet(`<h2>${title}</h2><p class="muted">${body}</p><button class="btn ${danger ? "danger" : "primary"} block" id="cf-y">${yes}</button><button class="btn ghost block" id="cf-n">Cancel</button>`, { onClose: () => res(false) });
    el.querySelector("#cf-y").onclick = () => { el.remove(); res(true); };
    el.querySelector("#cf-n").onclick = () => { el.remove(); res(false); };
  });
}
async function respondFriend(u, accept) {
  const ok = accept
    ? await confirmSheet(`Add @${esc(u.username)} as a friend?`, "You'll be able to send each other messages, gifts and duels. When one of you studies, the other gets a 5% coin bonus.", "Yes, add friend")
    : await confirmSheet(`Decline @${esc(u.username)}?`, "They won't be told. They can send another request later.", "Decline", { danger: true });
  if (!ok) return;
  try { await api("/friends/respond", { method: "POST", body: { id: u.id, accept } }); toast(accept ? `🤝 You and @${u.username} are friends!` : "Declined."); if (accept) { chime("good"); buzz([10, 40, 10]); } }
  catch (e) { toast(e.message); }
  await loadSocial(); if (location.hash === "#/friends" || location.hash === "#/" || location.hash === "") render();
}
async function declineDuel(d) {
  if (!(await confirmSheet(`Decline @${esc(d.other.username)}'s duel?`, "You can always send them one back later.", "Decline", { danger: true }))) return;
  try { await api("/duel/decline", { method: "POST", body: { id: d.id } }); } catch (e) { toast(e.message); }
  await loadSocial();
}
// When a duel you're in finishes, a big pop-up shows the result once: win/lose, both scores, your record together.
const duelShown = new Set();
function duelPopup() {
  if (!SOC || GUEST || inPlay() || document.querySelector(".duelpop")) return;
  const res = SOC.duels.results.find((d) => d.status === "done" && !duelShown.has(d.id)); if (!res) return;
  duelShown.add(res.id);
  const f = SOC.friends.find((x) => x.id === res.other.id), rec = f?.record, win = res.result === "win", tie = res.result === "tie";
  const coins = win ? DUEL.WIN : tie ? DUEL.TIE : DUEL.LOSE, me = myPet()?.species ? myPet() : null;
  const el = document.createElement("div"); el.className = `duelpop ${res.result}`; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Duel result");
  el.innerHTML = `<div class="dp-card"><span class="dp-kick">⚔️ Duel with @${esc(res.other.username)}</span>
    <h2>${win ? "You won! 🏆" : tie ? "It's a tie! 🤝" : `@${esc(res.other.username)} won this one`}</h2>
    <div class="dp-pets"><div class="${win || tie ? "dp-win" : "dp-lose"}">${petOrWave(me, 90)}<b>${fmt(res.my_score)}</b><span>you</span></div><span class="dp-vs">VS</span><div class="them ${!win || tie ? "dp-win" : "dp-lose"}">${petOrWave(res.other.pet, 90)}<b>${fmt(res.their_score)}</b><span>@${esc(res.other.username)}</span></div></div>
    <p class="muted" style="margin:0">${res.my_right ?? "?"}/${DUEL.N} right · +🪙 ${coins}${!win && !tie ? " for playing" : ""}</p>
    ${rec ? `<span class="dp-rec">Your record: <b>you ${rec.w} – ${rec.l} @${esc(res.other.username)}</b>${rec.t ? ` · ${plural(rec.t, "tie")}` : ""}</span>` : ""}
    <div class="row" style="gap:8px;justify-content:center"><a class="btn" href="#/duel/new/${res.other.id}" id="dp-re">⚔️ Rematch</a><button class="btn primary" id="dp-ok">${win ? "Let's go!" : "OK"}</button></div></div>`;
  document.body.appendChild(el);
  if (win) { confetti(1); chime("win"); } else chime("good");
  const close = () => { el.remove(); api("/duel/seen", { method: "POST", body: { id: res.id } }).catch(() => {}); SOC.duels.results = SOC.duels.results.filter((x) => x.id !== res.id); if ($("soc-home")) homeSocial(false); };
  el.querySelector("#dp-ok").onclick = close; el.querySelector("#dp-re").onclick = close;
}
// Friend requests and duels wait at the top of the screen until you answer (× hides one until you open the app again).
function drawBanners() {
  setTimeout(duelPopup, 0);
  let box = $("sbanners");
  if (!box) { box = document.createElement("div"); box.id = "sbanners"; document.body.appendChild(box); }
  if (!SOC || GUEST || inPlay()) { box.innerHTML = ""; return; }
  const hid = socHidden();
  const items = [
    ...SOC.incoming.map((u) => ({ k: "f" + u.id, pet: u.pet, html: `<b>@${esc(u.username)}</b> wants to be your friend`, yes: "Accept", no: "Decline", act: (y) => respondFriend(u, y) })),
    ...SOC.duels.incoming.map((d) => ({ k: "d" + d.id, pet: d.other.pet, html: `⚔️ <b>@${esc(d.other.username)}</b> sent you a duel <span class="muted">· ${timeLeft(d.expires)}</span>`, yes: "Play", no: "Decline", act: (y) => (y ? go(`/duel/play/${d.id}`) : declineDuel(d)) })),
  ].filter((b) => !hid.has(b.k)).slice(0, 3);
  box.innerHTML = items.map((b, i) => `<div class="sban" role="alert"><span class="sban-pet">${petOrWave(b.pet, 40)}</span>
    <div class="sban-txt">${b.html}</div><button class="sban-x" data-x="${i}" aria-label="Hide for now">×</button>
    <div class="sban-act">${i === 0 && !SOC.has_push ? `<a class="small" href="#/settings">🔔 Get notified</a>` : "<span></span>"}<button class="btn sm ghost" data-n="${i}">${b.no}</button><button class="btn sm primary" data-y="${i}">${b.yes}</button></div></div>`).join("");
  box.querySelectorAll("[data-y]").forEach((b) => (b.onclick = () => items[+b.dataset.y].act(true)));
  box.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => items[+b.dataset.n].act(false)));
  box.querySelectorAll("[data-x]").forEach((b) => (b.onclick = () => { socHide(items[+b.dataset.x].k); drawBanners(); }));
}
window.addEventListener("hashchange", () => setTimeout(drawBanners, 0));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") loadSocial(); });
setInterval(() => { if (document.visibilityState === "visible" && !inPlay()) loadSocial(); }, 90000);

// Home: messages and gifts arrive with the friend's Maniac and a speech bubble; duel results; today's friend coins.
async function homeSocial(fetchNew = true) {
  const box = $("soc-home"); if (!box || GUEST) return;
  const r = fetchNew ? await loadSocial() : SOC; if (!r || !$("soc-home")) return;
  const m = r.messages[0], res = r.duels.results[0];
  const fr = `<a class="frow" href="#/friends"><span>👥 Friends${r.friends.length ? ` · ${r.friends.length}` : ""}</span>${r.coins_today ? `<span class="pill gold">🪙 +${fmt(r.coins_today)} from friends today</span>` : r.friends.length ? "" : `<span class="muted small">Add friends to duel and send gifts</span>`}${r.incoming.length ? `<span class="pill acc">${r.incoming.length} new</span>` : ""}<span aria-hidden="true">›</span></a>`;
  let card = "";
  if (m) {
    const it = m.kind === "gift" ? item(m.item) : null;
    const isThanks = m.kind === "msg" && [msgText(THANKS), msgText(THANKS_GIFT)].includes(m.text); // no thanking a thank-you
    card = `<section class="card mailcard"><button class="mail-x" id="mail-x" aria-label="Close without replying">×</button><div class="mail-pet">${petOrWave(m.from.pet, 96)}</div>
      <div class="bubble">${it ? `🎁 I got you the <b>${esc(it.name)}</b>! It's in your locker.` : esc(m.text)}<span class="muted small">@${esc(m.from.username)}${r.messages.length > 1 ? ` · ${r.messages.length - 1} more` : ""}</span></div>
      <div class="row" style="gap:8px">${it ? `<a class="btn sm" href="#/locker" id="mail-wear">Wear it</a>` : ""}<button class="btn sm" id="mail-reply">💌 Reply</button><button class="btn sm primary" id="mail-ok">${isThanks ? "💛 Yay" : "💛 Aww, thanks"}</button></div></section>`;
  } else if (res) {
    const t = res.status === "expired" ? `⏳ Your duel with <b>@${esc(res.other.username)}</b> ran out of time.` : res.status === "declined" ? `@${esc(res.other.username)} passed on your duel this time.`
      : `⚔️ ${res.result === "win" ? "You beat" : res.result === "tie" ? "You tied with" : "You lost to"} <b>@${esc(res.other.username)}</b> · ${fmt(res.my_score)} to ${fmt(res.their_score)} · +${res.result === "win" ? 100 : res.result === "tie" ? 60 : 25} 🪙`;
    card = `<section class="card duelres ${res.result || ""}"><span class="mail-pet sm">${petOrWave(res.other.pet, 56)}</span><div class="grow">${t}</div><div class="row" style="gap:6px">${res.other.id && res.status !== "declined" ? `<a class="btn sm" href="#/duel/new/${res.other.id}">Rematch</a>` : ""}<button class="btn sm primary" id="res-ok">OK</button></div></section>`;
  }
  const pend = r.duels.waiting.map((d) => `<a class="duelpend" href="#/friends">⚔️ Duel pending · waiting for <b>@${esc(d.other.username)}</b> to play <span>· ${timeLeft(d.expires)}</span></a>`).join("");
  box.innerHTML = pend + card + fr;
  // Instant: the card goes away (or the next message shows) right on tap; the server catches up in the background.
  const seen = () => { SOC.messages = SOC.messages.filter((x) => x.id !== m.id); api("/social/seen", { method: "POST", body: { ids: [m.id] } }).catch(() => {}); homeSocial(false); };
  if ($("mail-x")) $("mail-x").onclick = seen;
  if ($("mail-ok")) $("mail-ok").onclick = () => {
    const thanks = m.kind === "gift" ? THANKS_GIFT : THANKS, isThanks = [msgText(THANKS), msgText(THANKS_GIFT)].includes(m.text);
    seen(); buzz(10);
    if (isThanks || !r.friends.some((x) => x.id === m.from.id)) return;
    api("/friends/message", { method: "POST", body: { to: m.from.id, msg: thanks } }).then(() => toast(`💛 Sent @${m.from.username} a thank-you`)).catch(() => {});
  };
  if ($("mail-wear")) $("mail-wear").onclick = () => api("/social/seen", { method: "POST", body: { ids: [m.id] } }).catch(() => {});
  if ($("mail-reply")) $("mail-reply").onclick = () => { const f = r.friends.find((x) => x.id === m.from.id); seen(); if (f) msgSheet(f); };
  if ($("res-ok")) $("res-ok").onclick = () => { api("/duel/seen", { method: "POST", body: { id: res.id } }).catch(() => {}); SOC.duels.results = SOC.duels.results.filter((x) => x.id !== res.id); homeSocial(false); };
}

route(/^\/friends$/, async () => {
  if (GUEST) { app.innerHTML = `${topbar("/")}<div class="stack"><h1>Friends</h1><div class="card stack"><p>Friends need an account, so you can find each other. It's free.</p><a class="btn primary" href="#/join">Make an account</a></div></div>`; return; }
  app.innerHTML = `${topbar("/")}<div class="stack"><h1>Friends</h1><p class="muted">Loading…</p></div>`;
  const r = await loadSocial(); if (location.hash !== "#/friends") return;
  if (!r) { app.innerHTML = `${topbar("/")}<div class="stack"><h1>Friends</h1><p class="err">Couldn't load friends. Check your signal.</p></div>`; return; }
  const rec = (f) => (f.record.w + f.record.l + f.record.t ? `⚔️ You ${f.record.w}–${f.record.l}${f.record.t ? ` · ${plural(f.record.t, "tie")}` : ""}` : "⚔️ No duels yet");
  const has = r.friends.length > 0, big = r.friends.length <= 2;
  const rank = (f) => (!f.pet ? 2 : stageOf(f.pet.days).id === "egg" ? 1 : 0); // Maniacs first, then eggs, then no Maniac yet
  const order = r.friends.map((f, i) => [f, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || (b[0].pet?.days || 0) - (a[0].pet?.days || 0));
  // Each friend gets a little stage: their Maniac front and center (or their egg, or a hello if they haven't claimed one).
  const look = (f, size) => {
    if (!f.pet) return { art: `<span class="fc-none">${esc((f.username || "?")[0].toUpperCase())}</span>`, sub: "No Maniac yet" };
    const st = stageOf(f.pet.days);
    if (st.id === "egg") return { art: petSVG(f.pet, { size }), sub: `🥚 Egg · hatches in ${plural(Math.max(1, 3 - (f.pet.days || 0)), "study day")}` };
    return { art: petSVG(f.pet, { size }), sub: `${f.pet_name ? `${esc(f.pet_name)} · ` : ""}${st.name}` };
  };
  const card = (f, i) => {
    const l = look(f, big ? 150 : 96);
    return `<section class="fcard ${big ? "big" : ""}"><button type="button" class="fc-stage" data-f="${i}" aria-label="@${esc(f.username)}">
        <span class="fc-art">${l.art}</span><span class="fc-floor" aria-hidden="true"></span><span class="fc-more" aria-hidden="true">⋯</span>${f.coins_today ? `<span class="fc-coin">🪙 +${f.coins_today} today</span>` : ""}</button>
      <div class="fc-info"><b class="fc-name">@${esc(f.username)}</b><span class="muted small">${l.sub}</span><span class="fc-rec">${rec(f)}</span>${sentDuel(f.id) ? `<span class="fc-pend">⏳ Duel sent · @${esc(f.username)} hasn't played yet · ${timeLeft(sentDuel(f.id).expires)}</span>` : ""}</div>
      <div class="fc-acts">${sentDuel(f.id) ? `<span class="btn sm primary is-off" aria-disabled="true">⏳ Duel sent</span>` : `<a class="btn primary sm" href="#/duel/new/${f.id}">⚔️ Duel</a>`}<button class="btn sm" data-fm="${i}" aria-label="Message">💌${big ? " Message" : ""}</button><button class="btn sm" data-fg="${i}" aria-label="Send a fit">🎁${big ? " Gift" : ""}</button></div></section>`;
  };
  const codeCard = has
    ? `<section class="card stack fsmall"><b>Add more friends</b><div class="fs-code"><span class="muted small">Your code</span><b>${esc(r.code || "…")}</b><button class="btn sm ghost" id="fc-copy">Copy</button><button class="btn sm" id="fc-share">Share</button></div>
        <div class="row" style="gap:8px"><input id="fa-in" placeholder="Friend code or @username" autocomplete="off" autocapitalize="off" style="flex:1;min-width:0"><button class="btn primary" id="fa-go">Add</button></div></section>`
    : `<section class="card stack fcode"><span class="muted small">Your friend code</span><b class="code">${esc(r.code || "…")}</b>
      <div class="row" style="gap:8px"><button class="btn sm" id="fc-share">Share code</button><button class="btn sm ghost" id="fc-copy">Copy</button></div>
      <span class="muted small">Friends can also find you on the leaderboard as <b>@${esc(ME.user.username || "")}</b>.</span></section>
    <section class="card stack" style="gap:8px"><b>Add a friend</b><div class="row" style="gap:8px"><input id="fa-in" placeholder="Friend code or @username" autocomplete="off" autocapitalize="off" style="flex:1;min-width:0"><button class="btn primary" id="fa-go">Add</button></div>
      <span class="muted small">They get a request to accept first. Nothing is shared until they say yes.</span></section>`;
  const how = `<b>How friends work</b><span class="muted small">🪙 When a friend earns coins, you get a 5% bonus (they still keep all of theirs), and the same for them when you study.<br>💌 Send cute messages · 🎁 gift outfits · ⚔️ duel on your hardest words.<br>👀 Sometimes a friend's Maniac drops by during your lessons.</span>`;
  app.innerHTML = `${topbar("/")}<div class="stack"><h1>Friends${has ? ` <span class="muted" style="font-size:.6em">· ${r.friends.length}</span>` : ""}</h1>
    ${r.incoming.length ? `<h2 class="sec">Requests</h2>${r.incoming.map((u, i) => `<div class="lbrow big"><span class="lb-pet">${petOrWave(u.pet, 40)}</span><div class="grow"><b>@${esc(u.username)}</b><span class="muted small">wants to be friends</span></div><button class="btn sm primary" data-acc="${i}">Accept</button><button class="btn sm ghost" data-dec="${i}">Decline</button></div>`).join("")}` : ""}
    ${has ? `<div class="fgrid ${big ? "big" : ""}">${order.map(([f, i]) => card(f, i)).join("")}</div>` : ""}
    ${r.outgoing.length ? `<p class="muted small">Waiting for: ${r.outgoing.map((u) => "@" + esc(u.username)).join(", ")}</p>` : ""}
    ${codeCard}
    ${!r.has_push ? `<a class="notice" href="#/settings">🔔 <b style="display:inline">Turn on notifications</b> so you know when a friend sends a duel, a gift or a message.</a>` : ""}
    ${!has ? `<div class="card"><p class="muted" style="margin:0">No friends yet. Share your code, or tap someone on the <a href="#/leaderboard">leaderboard</a>.</p></div><div class="card stack" style="gap:6px">${how}</div>`
      : `<details class="card fhow"><summary>How friends work</summary><div class="stack" style="gap:6px;margin-top:8px">${how.replace("<b>How friends work</b>", "")}</div></details>`}
  </div>`;
  const shareTxt = `Add me on Study Mania! My friend code is ${r.code}. https://studymania.app`;
  $("fc-copy").onclick = () => { navigator.clipboard?.writeText(r.code).then(() => toast("Code copied")).catch(() => toast(r.code)); };
  $("fc-share").onclick = () => { if (navigator.share) navigator.share({ text: shareTxt }).catch(() => {}); else navigator.clipboard?.writeText(shareTxt).then(() => toast("Copied. Paste it to a friend!")).catch(() => toast(shareTxt)); };
  const add = async () => {
    const v = $("fa-in").value.trim(); if (!v) return;
    const asCode = !v.startsWith("@") && /^[A-Za-z0-9]{6}$/.test(v);
    try {
      let res;
      try { res = await api("/friends/request", { method: "POST", body: asCode ? { code: v } : { username: v } }); }
      catch (e) { if (asCode && e.status === 404) res = await api("/friends/request", { method: "POST", body: { username: v } }); else throw e; }
      toast(res.friends ? `🤝 You and @${res.username} are friends!` : `Request sent to @${res.username}. They'll get it at the top of their screen.`, 4000);
      await loadSocial(); render();
    } catch (e) { toast(e.message, 4000); }
  };
  $("fa-go").onclick = add; $("fa-in").onkeydown = (e) => { if (e.key === "Enter") add(); };
  app.querySelectorAll("[data-acc]").forEach((b) => (b.onclick = () => respondFriend(r.incoming[+b.dataset.acc], true)));
  app.querySelectorAll("[data-dec]").forEach((b) => (b.onclick = () => respondFriend(r.incoming[+b.dataset.dec], false)));
  app.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => friendSheet(r.friends[+b.dataset.f])));
  app.querySelectorAll("[data-fm]").forEach((b) => (b.onclick = () => msgSheet(r.friends[+b.dataset.fm])));
  app.querySelectorAll("[data-fg]").forEach((b) => (b.onclick = () => giftSheet(r.friends[+b.dataset.fg])));
});

function friendSheet(f) {
  const r = f.record, any = r.w + r.l + r.t;
  const el = sheet(`<div class="stack" style="align-items:center;text-align:center;gap:8px"><div>${petOrWave(f.pet, 120)}</div><h2 style="margin:0">@${esc(f.username)}</h2>
    <p class="muted small" style="margin:0">${any ? `Duel record: <b>you ${r.w} – ${r.l} @${esc(f.username)}</b>${r.t ? ` · ${plural(r.t, "tie")}` : ""}` : "No duels yet. Be the first!"}</p></div>
    <div class="stack" style="gap:8px;margin-top:12px">${sentDuel(f.id) ? `<div class="notice small" style="text-align:center">⏳ Duel sent. Waiting for @${esc(f.username)} to play · ${timeLeft(sentDuel(f.id).expires)}</div>` : `<a class="btn primary block" href="#/duel/new/${f.id}">⚔️ Send a duel</a>`}<button class="btn block" id="fs-msg">💌 Send a message</button><button class="btn block" id="fs-gift">🎁 Send a fit</button>
    <button class="btn ghost block" id="fs-rm" style="color:var(--bad)">Remove friend</button></div>`);
  el.querySelector("#fs-msg").onclick = () => { el.remove(); msgSheet(f); };
  el.querySelector("#fs-gift").onclick = () => { el.remove(); giftSheet(f); };
  el.querySelector("#fs-rm").onclick = async () => {
    el.remove();
    if (!(await confirmSheet(`Remove @${esc(f.username)}?`, "You'll stop sharing coin bonuses, messages and duels. They won't be told.", "Remove", { danger: true }))) return;
    try { await api("/friends/remove", { method: "POST", body: { id: f.id } }); toast("Removed."); } catch (e) { toast(e.message); }
    await loadSocial(); render();
  };
}
function msgSheet(f) {
  const petName = f.pet_name || null; // only friends see each other's Maniac names
  const list = MSGS.map((t, i) => [i, t]).filter(([i]) => petName || !msgNeedsPet(i));
  const el = sheet(`<h2>💌 Message @${esc(f.username)}</h2><p class="muted small">Your Maniac brings it to their Home screen.</p>
    <div class="ownmsg"><input id="om-in" maxlength="${MSG_MAX}" placeholder="Write your own (up to ${MSG_WORDS} words)" autocomplete="off"><button class="btn sm primary" id="om-go" disabled>Send</button></div>
    <span class="muted small" id="om-hint">Keep it kind. Bad words get blocked.</span><span class="muted small" style="margin-top:4px">Or pick one:</span><div class="msglist">${list.map(([i]) => `<button type="button" class="msgopt" data-m="${i}">${esc(msgText(i, petName))}</button>`).join("")}</div><button class="btn ghost block" id="ms-x">Cancel</button>`, { wide: true });
  el.querySelector("#ms-x").onclick = () => el.remove();
  const inp = el.querySelector("#om-in"), go = el.querySelector("#om-go"), hint = el.querySelector("#om-hint");
  inp.oninput = () => {
    const v = inp.value.trim(), words = v ? v.split(/\s+/).length : 0, bad = v.length >= 2 ? checkMessage(v) : null;
    go.disabled = !v || v.length < 2 || !!bad;
    hint.textContent = bad || (v ? `${words}/${MSG_WORDS} words · ${v.length}/${MSG_MAX}` : "Keep it kind. Bad words get blocked.");
    hint.classList.toggle("err", !!bad);
  };
  const sendOwn = async () => {
    if (go.disabled) return; go.disabled = true;
    try { await api("/friends/message", { method: "POST", body: { to: f.id, text: inp.value.trim() } }); el.remove(); toast(`💌 Sent to @${f.username}!`); buzz(10); }
    catch (e) { go.disabled = false; hint.textContent = e.message; hint.classList.add("err"); }
  };
  go.onclick = sendOwn; inp.onkeydown = (e) => { if (e.key === "Enter") sendOwn(); };
  el.querySelectorAll("[data-m]").forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try { await api("/friends/message", { method: "POST", body: { to: f.id, msg: +b.dataset.m } }); el.remove(); toast(`💌 Sent to @${f.username}!`); buzz(10); }
    catch (e) { b.disabled = false; toast(e.message); }
  }));
}
function giftSheet(f) {
  const T = todayStr(), has = new Set([...(f.has || []), f.pet?.hair, ...Object.values(f.pet?.wear || {})].filter(Boolean)); // never offer what they already have
  const ORDER = { top: 0, hat: 1, glasses: 2, hair: 3 };
  const list = ITEMS.filter((it) => it.price > 0 && it.slot !== "freeze" && inSeason(it, T) && !has.has(it.id)).sort((a, b) => (!!b.season - !!a.season) || ORDER[a.slot] - ORDER[b.slot]);
  const onFriend = (it) => {
    if (!f.pet?.species) return previewPet(it, 70);
    const p = { ...f.pet, wear: { ...(f.pet.wear || {}) } };
    if (it.slot === "hair") p.hair = it.id; else p.wear[it.slot] = it.id;
    return petSVG(p, { size: 70, anim: false });
  };
  const el = sheet(`<h2>🎁 Send @${esc(f.username)} a fit</h2><p class="muted small">Same price as the shop. It goes straight into their locker. You have 🪙 ${fmt(ME.user.points || 0)}.</p>
    <div class="igrid">${list.map((it, i) => `<button type="button" class="itile" data-g="${i}">${onFriend(it)}<b>${esc(it.name)}</b><span class="itag">🪙 ${fmt(it.price)}</span></button>`).join("") || `<p class="muted">They already have everything in the shop! 😮</p>`}</div>
    <button class="btn ghost block" id="gs-x">Cancel</button>`, { wide: true });
  el.querySelector("#gs-x").onclick = () => el.remove();
  el.querySelectorAll("[data-g]").forEach((b) => (b.onclick = async () => {
    const it = list[+b.dataset.g];
    // Double-check with the latest info, in case they got it since this list opened.
    const fresh = (await loadSocial())?.friends.find((x) => x.id === f.id);
    if (fresh?.has?.includes(it.id)) { b.remove(); return toast(`@${f.username} already has the ${it.name}. Pick something else!`); }
    if ((ME.user.points || 0) < it.price) return toast(`You need 🪙 ${fmt(it.price - (ME.user.points || 0))} more for that one.`);
    if (!(await confirmSheet(`Send the ${esc(it.name)}?`, `🪙 ${fmt(it.price)} from your coins. @${esc(f.username)} gets it right away.`, "Send gift 🎁"))) return;
    try { await api("/friends/gift", { method: "POST", body: { to: f.id, item: it.id } }); el.remove(); await loadMe(); toast(`🎁 Sent! @${f.username} will see it on their Home screen.`, 4000); chime("good"); await loadSocial(); }
    catch (e) { toast(e.message); }
  }));
}
// Tapping someone on the leaderboard
async function lbPerson(username, pet) {
  if (GUEST) return toast("Make an account to add friends.");
  if (username === ME?.user?.username) return;
  const r = await loadSocial(); if (!r) return;
  const f = r.friends.find((x) => x.username === username); if (f) return friendSheet(f);
  const inc = r.incoming.find((x) => x.username === username); if (inc) return respondFriend(inc, true);
  if (r.outgoing.some((x) => x.username === username)) return toast(`Request sent. Waiting for @${username} to say yes.`);
  const el = sheet(`<div class="stack" style="align-items:center;text-align:center;gap:8px"><div>${petOrWave(pet, 110)}</div><h2 style="margin:0">@${esc(username)}</h2></div>
    <button class="btn primary block" id="lp-add" style="margin-top:12px">👋 Add friend</button><button class="btn ghost block" id="lp-x">Close</button>`);
  el.querySelector("#lp-x").onclick = () => el.remove();
  el.querySelector("#lp-add").onclick = async () => {
    el.remove();
    if (!(await confirmSheet(`Send @${esc(username)} a friend request?`, "It pops up at the top of their screen. You'll be friends once they accept.", "Send request"))) return;
    try { const res = await api("/friends/request", { method: "POST", body: { username } }); toast(res.friends ? `🤝 You and @${username} are friends!` : `Request sent to @${username}.`); await loadSocial(); }
    catch (e) { toast(e.message, 4000); }
  };
}

// ---------- duels: your own 10 hardest words, 8 seconds each, faster = more points ----------
route(/^\/duel\/(new|play)\/([\w-]+)$/, async (mode, ref) => {
  if (GUEST) return go("/friends");
  app.innerHTML = `${topbar("/friends", { stats: false })}<div class="stack"><p class="muted">Loading…</p></div>`;
  const r = await loadSocial();
  const duel = mode === "play" ? r?.duels.incoming.find((d) => d.id === ref) : null;
  const friend = mode === "new" ? r?.friends.find((f) => f.id === ref) : duel?.other;
  if (!friend || (mode === "play" && !duel)) { toast(mode === "play" ? "That duel isn't open anymore." : "You can only duel friends."); return go("/friends"); }
  const here = location.hash;
  if (mode === "new" && sentDuel(friend.id)) {
    app.innerHTML = `${topbar("/friends", { stats: false })}<div class="stack"><div class="card stack" style="text-align:center;gap:8px"><b>⏳ Your duel is on its way</b><span class="muted">You already sent @${esc(friend.username)} a duel. Waiting for them to play · ${timeLeft(sentDuel(friend.id).expires)}. You can send a new one once it's done.</span><a class="btn primary" href="#/friends">Back to friends</a></div></div>`;
    return;
  }
  const usable = ME.courses.filter((c) => !c.archived && (c.learned || 0) >= 4);
  const head = `<div class="duelhead"><div class="dside">${petOrWave(myPet()?.species ? myPet() : null, 84)}<b>You</b></div><span class="vs">VS</span><div class="dside them">${petOrWave(friend.pet, 84)}<b>@${esc(friend.username)}</b></div></div>`;
  if (!usable.length) {
    app.innerHTML = `${topbar("/friends", { stats: false })}<div class="stack">${head}<div class="card"><p style="margin:0">Duels use words you've learned. Finish a lesson or two (at least 4 words in a class), then come back!</p></div></div>`;
    return;
  }
  const pickClass = () => new Promise((res) => {
    if (usable.length === 1) return res(usable[0]);
    app.innerHTML = `${topbar("/friends", { stats: false })}<div class="stack">${head}<h2 class="sec">Pick a class to duel with</h2><p class="muted small" style="margin-top:-6px">You each get your own hardest words, from your own class.</p>
      ${usable.map((c, i) => `<button type="button" class="lbrow big" data-c="${i}"><div class="grow"><b>${esc(c.name)}</b><span class="muted small">${plural(c.learned, "word")} learned</span></div><span>›</span></button>`).join("")}</div>`;
    app.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => res(usable[+b.dataset.c])));
  });
  const c = await pickClass(); if (location.hash !== here) return;
  let d; try { d = await loadCourse(c.id); } catch (e) { toast(e.message); return go("/friends"); }
  const pool = d.cards.filter((k) => !isPair(k) && isLearned(d, k) && (k.simple || k.definition));
  const qs = pool.slice().sort((a, b) => (know(d, a) ?? 0) - (know(d, b) ?? 0) || Math.random() - 0.5).slice(0, DUEL.N);
  const meaning = (k) => maskTerm(k.simple || k.definition, k);
  app.innerHTML = `${topbar("/friends", { stats: false })}<div class="stack">${head}
    <section class="card stack" style="gap:6px;text-align:center"><b style="font-size:18px">${mode === "play" ? `@${esc(friend.username)} challenged you!` : `Challenge @${esc(friend.username)}`}</b>
    <span class="muted">Your ${plural(qs.length, "hardest word")} from ${esc(c.name)} · ${DUEL.SECS} seconds each.<br>Right = 100 points, plus up to 50 more for speed.${mode === "play" ? "<br>Their score stays hidden until you finish." : `<br>They'll have ${DUEL.DAYS} days to beat you.`}</span>
    <span class="muted small">Winner gets 🪙 ${DUEL.WIN} · the other gets 🪙 ${DUEL.LOSE} for playing.</span></section>
    <button class="btn primary block big" id="du-go">⚔️ Start</button></div>`;
  await new Promise((res) => ($("du-go").onclick = res)); if (location.hash !== here) return;
  for (const n of [3, 2, 1]) { app.innerHTML = `<div class="cele"><div class="duelcount">${n}</div></div>`; chime("good"); await sleepMs(650); if (location.hash !== here) return; }
  let score = 0, right = 0;
  for (let i = 0; i < qs.length; i++) {
    const k = qs[i];
    const others = shuffle(d.cards.filter((x) => x.id !== k.id && !isPair(x) && (x.simple || x.definition))).map(meaning).filter((t, j, a) => t !== meaning(k) && a.indexOf(t) === j).slice(0, 3);
    const opts = shuffle([meaning(k), ...others]);
    app.innerHTML = `<div class="sess duel"><div class="ghud"><span class="kicker">⚔️ vs @${esc(friend.username)}</span><div class="hud"><b>${i + 1}/${qs.length}</b> · <b id="du-sc">${fmt(score)}</b> pts</div></div>
      <div class="dbar"><i id="du-t"></i></div><div class="qbody"><div class="prompt"><h2 class="term">${esc(k.term)}</h2><p class="muted small">What does it mean?</p></div>
      <div class="opts">${opts.map((o, j) => `<button type="button" class="opt" data-o="${j}">${esc(o)}</button>`).join("")}</div></div></div>`;
    const t0 = performance.now(), bar = $("du-t");
    const picked = await new Promise((res) => {
      let done = false; const fin = (v) => { if (!done) { done = true; cancelAnimationFrame(raf); res(v); } };
      let raf = 0; const tick = () => { if (location.hash !== here) return fin(null); const left = DUEL.SECS * 1000 - (performance.now() - t0); bar.style.width = Math.max(0, left / (DUEL.SECS * 10)) + "%"; if (left <= 0) return fin(-1); raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
      app.querySelectorAll("[data-o]").forEach((b) => (b.onclick = () => fin(+b.dataset.o)));
    });
    if (location.hash !== here) return;
    const ok = picked >= 0 && opts[picked] === meaning(k), pts = duelPoints(ok, DUEL.SECS * 1000 - (performance.now() - t0));
    score += pts; if (ok) right++;
    app.querySelectorAll("[data-o]").forEach((b) => { const o = opts[+b.dataset.o]; if (o === meaning(k)) b.classList.add("right"); else if (+b.dataset.o === picked) b.classList.add("wrong"); b.disabled = true; });
    $("du-sc").textContent = fmt(score); chime(ok ? "good" : "bad"); buzz(ok ? 8 : [20, 40, 20]);
    if (ok) { const p = document.createElement("div"); p.className = "duelpts"; p.textContent = "+" + pts; app.querySelector(".prompt").appendChild(p); }
    await sleepMs(ok ? 600 : 1100); if (location.hash !== here) return;
  }
  app.innerHTML = `<div class="cele"><div class="big-emoji">⚔️</div><h2>Saving…</h2></div>`;
  try {
    if (mode === "new") {
      await api("/duel/send", { method: "POST", body: { to: friend.id, score, right } });
      app.innerHTML = `<div class="cele">${head}<h2>Duel sent!</h2><p class="muted">You scored <b>${fmt(score)}</b> (${right}/${qs.length} right). @${esc(friend.username)} has ${DUEL.DAYS} days to beat it. You'll get a heads-up when they play.</p><a class="btn primary" href="#/">Done</a></div>`;
      confetti(0.4);
    } else {
      const res = await api("/duel/play", { method: "POST", body: { id: duel.id, score, right } });
      await loadMe().catch(() => {}); await loadSocial();
      const t = res.result === "win" ? "You win! 🏆" : res.result === "tie" ? "It's a tie! 🤝" : `@${esc(friend.username)} wins this one`;
      app.innerHTML = `<div class="cele duelend ${res.result}">${head}<h2>${t}</h2><div class="duelscore"><span><b>${fmt(res.my_score)}</b>you</span><span><b>${fmt(res.their_score)}</b>@${esc(friend.username)}</span></div>
        <p class="muted">+🪙 ${res.coins} coins${res.result === "loss" ? " for playing. Rematch?" : ""}</p><div class="row" style="gap:8px;justify-content:center"><a class="btn" href="#/duel/new/${friend.id}">⚔️ Rematch</a><a class="btn primary" href="#/">Done</a></div></div>`;
      if (res.result === "win") { confetti(1); chime("win"); }
    }
  } catch (e) { app.innerHTML = `<div class="cele"><h2>Couldn't save the duel</h2><p class="muted">${esc(e.message)}</p><a class="btn primary" href="#/friends">Back</a></div>`; }
});

// ---------- a friend's Maniac drops by during a lesson (about once a lesson, taking turns between friends) ----------
// 15 drop-ins, taken in order so you see them all. Each uses only the Maniac's own activities (drawn to fit
// every body and age) plus whole-body moves, so they work for any pair of Maniacs.
// move: how both Maniacs move together · enter: how the friend arrives · act/mine: what each one does.
const DUOS = [
  // move: how they come together · arm: arms for friend (R reaches toward you) / you (L reaches toward them) · fx: what pops where they meet
  { k: "hi5", say: "high five! ✋", act: "hearts", mine: "hearts", arm: ["hi5R", "hi5L"], move: "hi5", fx: "clap", enter: "slide" },
  { k: "hug", say: "bestie hug 💛", act: "hearts", mine: "hearts", arm: ["hugR", "hugL"], move: "hug", fx: "hearts", enter: "hop" },
  { k: "dance", say: "dance break! ♪", act: "music", mine: "music", move: "dance", fx: "notes", enter: "hop" },
  { k: "snack", say: "want a bite? 🍗", act: "eat", mine: "admire", move: "give", enter: "slide" },
  { k: "cheer", say: "jump high five!", act: "stars", mine: "stars", arm: ["hi5R", "hi5L"], move: "hop5", fx: "clap", enter: "drop" },
  { k: "cozy", say: "study date ☕", act: "cocoa", mine: "cocoa", move: "nuzzle", fx: "heart", enter: "peek" },
  { k: "bubbles", say: "pop pop! 🫧", act: "soap", mine: "bubble", move: "close", enter: "peek" },
  { k: "nap", say: "5 more minutes… 💤", act: "nap", mine: "yawn", move: "rest", enter: "slide" },
  { k: "flowers", say: "for you! 🌸", act: "flower", mine: "hearts", move: "give", fx: "hearts", enter: "hop" },
  { k: "icecream", say: "ice cream break! 🍦", act: "icecream", mine: "icecream", move: "close", enter: "slide" },
  { k: "read", say: "what's this word? 📖", act: "read", mine: "read", move: "close", enter: "peek" },
  { k: "art", say: "look what I made! 🎨", act: "paint", mine: "stars", move: "give", enter: "slide" },
  { k: "balloon", say: "balloon buddies 🎈", act: "balloon", mine: "balloon", move: "close", enter: "drop" },
  { k: "teddy", say: "group hug! 🧸", act: "teddy", mine: "teddy", arm: ["hugR", "hugL"], move: "hug", fx: "hearts", enter: "peek" },
  { k: "pinwheel", say: "whoosh! 🌀", act: "pinwheel", mine: "pinwheel", move: "close", enter: "drop" },
];
const CAMEO = { hash: "", n: 0, at: 0, done: false };
function cameoPick(host) {
  if (CAMEO.hash !== location.hash) { // new lesson: pick a random question (2nd–5th, never past the end) for the visit
    Object.assign(CAMEO, { hash: location.hash, n: 0, at: 2 + Math.floor(Math.random() * 4), done: false });
  }
  if (!host || !/^#\/s\//.test(location.hash)) return null;
  const every = store.get("sm-cameo-every", false); // testing only: a drop-in on every question
  if (CAMEO.done && !every) return null;
  CAMEO.n++;
  const fr = (SOC?.friends || []).filter((f) => f.pet?.species && stageOf(f.pet.days).id !== "egg");
  if (!fr.length || (CAMEO.n < CAMEO.at && !every)) return null;
  CAMEO.done = true;
  const i = store.get("sm-cameo-i", 0), j = store.get("sm-duo-i", 0);
  store.set("sm-cameo-i", i + 1); store.set("sm-duo-i", j + 1); // friends take turns; the 15 drop-ins go in order
  return { f: fr[i % fr.length], duo: DUOS[j % DUOS.length] };
}
const DUO_CLS = DUOS.flatMap((d) => ["duo-" + d.k, "m-" + d.move]).concat("duo-me");
function friendCameo(host, mine, young, c) {
  const sz = Math.round(petSize(mine) * 0.8), d = c.duo;
  host.classList.add("duo");
  host.querySelectorAll(".friendpet, .duofx").forEach((x) => x.remove());
  const fs = document.createElement("span");
  fs.className = `friendpet${young ? " young" : ""} duo-${d.k} m-${d.move} e-${d.enter}`; fs.setAttribute("aria-hidden", "true");
  fs.style.width = fs.style.height = sz + "px";
  fs.innerHTML = `<i class="pmove">${petSVG(c.f.pet, { size: sz, mood: "idle", act: d.act, arm: d.arm?.[0] })}</i><b class="duo-say">${esc(d.say)}</b><em class="duo-name">@${esc(c.f.username)}</em>`;
  host.prepend(fs); mine.classList.remove(...DUO_CLS); mine.classList.add("duo-me", "duo-" + d.k, "m-" + d.move);
  // How far each one walks so they really touch: measured from where the two bodies actually are (layout, not animation).
  const mw = mine.offsetWidth, fRight = fs.offsetLeft + sz * 0.82, mLeft = mine.offsetLeft + mw * 0.18, gap = mLeft - fRight;
  const reach = d.arm && d.arm[0].startsWith("hi5") ? (sz + mw) * 0.04 : d.arm ? (sz + mw) * 0.09 : 0; // how far a raised paw sticks out past the body
  const want = { hug: gap / 2 + 4, hi5: (gap - 2 * reach) / 2 + 5, hop5: (gap - 2 * reach) / 2 + 5, nuzzle: gap / 2 + 2, rest: gap / 2 + 4, give: gap / 2 - 6, close: gap / 2 - 8, dance: gap / 2 - 10 }[d.move] ?? 0;
  let mx = Math.max(0, Math.round(want)) + "px";
  if (d.arm && d.arm[0].startsWith("hi5")) setTimeout(() => {
    // Both are standing still now (friend has arrived, they haven't walked yet): measure the real paws on screen
    // and walk exactly far enough that they touch. The bump in the animation then smacks them together.
    const pf = fs.querySelector(".parm circle"), pm = mine.querySelector(".parm circle");
    if (!pf || !pm || !fs.isConnected) return;
    const a = pf.getBoundingClientRect(), b2 = pm.getBoundingClientRect();
    const apart = (b2.left + b2.width / 2) - (a.left + a.width / 2) - (a.width + b2.width) / 2 * 0.85;
    const v = Math.max(0, Math.round(apart / 2)) + "px";
    fs.style.setProperty("--mx", v); mine.style.setProperty("--mx", v);
  }, 820);
  fs.style.setProperty("--mx", mx); mine.style.setProperty("--mx", d.move === "give" ? "0px" : mx); // a giver walks all the way over
  if (d.move === "give") fs.style.setProperty("--mx", Math.max(0, Math.round(gap - 14)) + "px");
  if (d.fx) { // the pop where they meet: 💥 for high fives, hearts for hugs, notes for dancing
    const fx = document.createElement("i"); fx.className = `duofx fx-${d.fx} m-${d.move}`; fx.setAttribute("aria-hidden", "true");
    fx.style.left = Math.round((fRight + mLeft) / 2) + "px"; fx.style.top = Math.round(mine.offsetTop + mine.offsetHeight * 0.3) + "px";
    fx.innerHTML = { clap: "<b>💥</b><b>✨</b>", hearts: "<b>💗</b><b>💕</b><b>💗</b>", heart: "<b>💛</b>", notes: "<b>♪</b><b>♫</b><b>♪</b>" }[d.fx];
    host.appendChild(fx); setTimeout(() => fx.remove(), 6500);
  }
  setTimeout(() => {
    fs.classList.add("leave"); mine.classList.remove(...DUO_CLS); mine.style.removeProperty("--mx");
    if (mine.dataset.arm) { delete mine.dataset.arm; const p = myPet(); if (p && mine.isConnected) petFill(mine, p, "idle"); }
    setTimeout(() => fs.remove(), 800);
  }, 6500);
}

// ---------- leaderboard ----------
route(/^\/leaderboard$/, async () => {
  let board = "week";
  const draw = async () => {
    app.innerHTML = `${topbar("/")}<div class="stack"><div class="row" style="justify-content:space-between;align-items:center"><h1>Leaderboard</h1><a class="btn sm" href="#/friends">👥 Friends</a></div>
      <p class="muted small" style="margin-top:-8px">Tap someone to add them as a friend.</p>
      <div class="tabs" role="group" aria-label="Board"><button id="lb-week" aria-pressed="${board === "week"}">This week's XP</button><button id="lb-streak" aria-pressed="${board === "streak"}">Longest streak</button></div>
      <div id="lb-body" class="stack" style="gap:8px"><p class="muted">Loading…</p></div></div>`;
    $("lb-week").onclick = () => { board = "week"; draw(); };
    $("lb-streak").onclick = () => { board = "streak"; draw(); };
    try {
      const r = await api(`/leaderboard?board=${board}`);
      const unit = board === "week" ? "XP" : "days";
      if (!$("lb-body")) return; // left the page while it loaded
      $("lb-body").innerHTML = (r.top.length ? r.top.map((p, i) => `<div class="lbrow big ${p.me ? "me" : "tap"}" data-lbi="${i}" ${p.me ? "" : `role="button" tabindex="0" aria-label="@${esc(p.username)}"`}><span class="medal">${["🥇", "🥈", "🥉"][p.rank - 1] || `<span class="rk">${p.rank}</span>`}</span><span class="lb-pet">${p.pet ? petSVG(p.pet, { size: 40, anim: false }) : ""}</span><div class="grow lb-who"><b>@${esc(p.username)}${p.me ? " (you)" : ""}</b><span class="lb-rank">${emblemSVG(rankOf(p.xp), 18, { anim: false })}${esc(rankOf(p.xp).name)}</span></div><span class="lbscore">${fmt(p.score)} ${unit}</span></div>`).join("")
        : `<div class="card"><p class="muted">Nobody's on this board yet. Be the first.</p></div>`) +
        `<p class="muted small" style="margin-top:6px">${GUEST ? `<a href="#/join">Make an account</a> to join the leaderboard.` : r.hidden ? "You're hidden. Turn it back on in Settings." : r.me?.rank ? `You're #${r.me.rank} with ${r.me.score} ${unit}.` : board === "week" ? "Earn XP this week to get ranked." : "Start a streak to get ranked."} ${board === "week" ? "Resets every Monday." : ""} ${r.players === 1 ? "1 person" : r.players + " people"} on Study Mania.</p>` +
        (ME?.user?.is_mod && !GUEST ? `<button class="btn ghost block" id="lb-mod">🛡️ See everyone on the app</button>` : "");
      if ($("lb-mod")) $("lb-mod").onclick = modUsers;
      app.querySelectorAll("[data-lbi]").forEach((el) => { const p = r.top[+el.dataset.lbi]; if (!p.me) el.onclick = () => lbPerson(p.username, p.pet); });
    } catch (e) { if ($("lb-body")) $("lb-body").innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
  draw();
});

// ---------- plan form (used when adding a subject and on the subject page) ----------
function planState(c) {
  const more = !!c.as_you_go && !c.notes_done;
  return {
    mode: c.exam_date ? "exam" : c.finish_by ? "days" : c.mode || "exam",
    exam_date: c.exam_date || addDays(todayStr(), 28),
    review_days: c.review_days ?? 3,
    finish_days: c.finish_by ? Math.max(1, daysBetween(todayStr(), c.finish_by) + 1) : 10,
    notes: c.notes || (more ? "more" : "all"),
    count: c.more_share && !c.more_total ? "unsure" : "count",
    have: c.more_have ?? "", total: c.more_total ?? "",
    share: c.more_share ?? 0.75, every: c.more_every || "week",
  };
}
function planToFields(s) {
  const more = s.notes === "more", counted = more && s.count === "count";
  return {
    exam_date: s.mode === "exam" ? s.exam_date : null,
    review_days: s.review_days,
    finish_by: s.mode === "days" ? addDays(todayStr(), Math.max(1, s.finish_days) - 1) : null,
    as_you_go: more ? 1 : 0, notes_done: more ? 0 : 1,
    more_have: counted ? +s.have : null, more_total: counted ? +s.total : null,
    more_share: more && !counted ? +s.share : null, more_every: more ? s.every : null,
  };
}
// Returns a message if something in the form doesn't add up, otherwise null.
function planProblem(s) {
  if (s.notes !== "more" || s.count !== "count") return null;
  const h = +s.have, t = +s.total;
  if (!h || !t) return 'Fill in how many you have and how many there are, or tap "Not sure".';
  if (h >= t) return 'If you have all of them, pick "Yes, all of them" instead.';
  return null;
}
function planFormHTML(s) {
  const seg = (name, vals, cur, fmt = (v) => v) => `<div class="seg wrap" role="group">${vals.map((v) => `<button type="button" data-${name}="${v}" aria-pressed="${String(cur) === String(v)}">${fmt(v)}</button>`).join("")}</div>`;
  const label = (t, sub) => `<span style="font-weight:700;font-size:15px">${t}</span>${sub ? `<span class="muted small" style="display:block;font-weight:400;margin-top:2px">${sub}</span>` : ""}`;
  return `<div class="planform stack">
    <div class="field">${label("When do you need to know it?")}
      ${seg("mode", ["exam", "days", "none"], s.mode, (v) => ({ exam: "Exam date", days: "Finish in…", none: "No deadline" }[v]))}</div>
    ${s.mode === "exam" ? `
      <label class="field">Exam date<input type="date" id="p-exam" value="${esc(s.exam_date)}" min="${todayStr()}"></label>
      <div class="field">${label("Review days before the exam", "No new lessons these days, just reviews and practice exams.")}
        ${seg("rev", [0, 1, 2, 3, 5, 7], s.review_days)}</div>` : ""}
    ${s.mode === "days" ? `
      <div class="field">${label("Finish all lessons in")}
        ${seg("fin", [5, 10, 15, 30], s.finish_days, (v) => v + " days")}
        <div class="row"><span class="muted small">or</span><input type="number" id="p-fin" min="1" max="365" value="${esc(s.finish_days)}" style="max-width:110px"><span class="muted small">days</span></div></div>` : ""}
    ${s.mode === "none" ? `<p class="muted small">Go lesson by lesson at your own pace. We'll show when you'll finish at 1 a day, and you can always do more.</p>` : ""}

    <div class="field">${label("Do you have all your notes or slides for this?")}
      ${seg("notes", ["all", "more"], s.notes, (v) => (v === "all" ? "✅ Yes, all of them" : "⏳ Not yet, more are coming"))}</div>
    ${s.notes === "more" ? `<div class="morebox stack">
      <div class="field">${label("How much do you have so far?")}
        ${s.count === "count" ? `<div class="row" style="flex-wrap:wrap;gap:8px"><span>I have</span><input type="number" id="p-have" min="0" max="99" inputmode="numeric" value="${esc(s.have)}" placeholder="4" style="max-width:76px"><span>of</span><input type="number" id="p-total" min="1" max="99" inputmode="numeric" value="${esc(s.total)}" placeholder="5" style="max-width:76px"><span>lectures or chapters</span></div>
          <button type="button" class="btn ghost small" data-count="unsure" style="align-self:flex-start;padding:4px 0">Not sure how many?</button>`
        : `${seg("share", [0.5, 0.75, 0.9], s.share, (v) => ({ 0.5: "About half", 0.75: "Most of it", 0.9: "Almost all" }[v]))}
          <button type="button" class="btn ghost small" data-count="count" style="align-self:flex-start;padding:4px 0">I know the numbers</button>`}</div>
      <div class="field">${label("When do you usually get new notes or slides?")}
        ${seg("every", ["class", "week", "unsure"], s.every, (v) => ({ class: "After every class", week: "Once a week", unsure: "Not sure" }[v]))}</div>
      <p class="small" id="p-err" style="color:var(--bad)" ${planProblem(s) ? "" : "hidden"}>${esc(planProblem(s) || "")}</p>
      <div class="notice small">No problem. Add what you have now. We'll guess how much is coming and spread it all out so there's no pile-up at the end. When you get the rest, tap <b style="display:inline">+ Add notes or slides</b> on this subject and your plan updates.</div>
    </div>` : ""}
    <p class="muted small">💡 Only add notes or slides for <b style="display:inline">this</b> exam. Tip: make one subject per exam (like "Consumer Behavior · Exam 2").</p>
  </div>`;
}
function wirePlanForm(root, s, redraw) {
  const on = (attr, fn) => root.querySelectorAll(`[data-${attr}]`).forEach((b) => (b.onclick = () => { fn(b.dataset[attr]); redraw(); }));
  on("mode", (v) => (s.mode = v));
  on("rev", (v) => (s.review_days = +v));
  on("fin", (v) => (s.finish_days = +v));
  on("notes", (v) => (s.notes = v));
  on("count", (v) => (s.count = v));
  on("share", (v) => (s.share = +v));
  on("every", (v) => (s.every = v));
  const ex = root.querySelector("#p-exam"); if (ex) ex.onchange = () => (s.exam_date = ex.value);
  const fin = root.querySelector("#p-fin"); if (fin) fin.onchange = () => { s.finish_days = Math.max(1, Math.min(365, +fin.value || 10)); redraw(); };
  const num = (id, key) => { const el = root.querySelector(id); if (el) el.oninput = () => { s[key] = el.value; const e = root.querySelector("#p-err"), m = planProblem(s); if (e) { e.textContent = m || ""; e.hidden = !m; } }; };
  num("#p-have", "have"); num("#p-total", "total");
}

// ---------- add a subject ----------
// Reads what the AI sent back. Handles several blocks pasted together (after NEXT),
// and a reply that got cut off mid-card: every complete card is kept.
function parseReply(text) {
  let t = String(text || "").replace(/[\u00a0\u2007\u202f]/g, " ").replace(/[\u200b-\u200d\u2060\ufeff]/g, "").trim(); // hidden phone/Word characters
  if (!t) throw new Error("Paste the AI's reply first.");
  // Python-style 'single quotes' around keys and text: swap only the quotes that frame them.
  if (!/"cards"\s*:/.test(t) && /'cards'\s*:/.test(t)) t = t.replace(/(?<=[{\[,:]\s*)'|'(?=\s*[:,}\]])/g, '"');
  // Some apps copy the code "escaped" (\" everywhere). Undo that.
  if (!/"cards"\s*:/.test(t) && /\\"cards\\"\s*:/.test(t)) t = t.replace(/\\"/g, '"').replace(/\\n/g, "\n");
  // Curly quotes inside text (like “PIE PP”) are fine JSON, so leave them. Only if an AI used curly quotes AS the JSON quotes
  // (no straight "subject" anywhere) do we swap them.
  if (!/"(subject|cards)"/.test(t)) t = t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  // Each block starts with {"subject": ... or a ``` fence. Read each one on its own.
  const cuts = [0];
  for (const m of t.matchAll(/```|\{\s*"subject"\s*:/g)) if (m.index > 0) cuts.push(m.index);
  cuts.push(t.length);
  const segs = [];
  for (let i = 0; i < cuts.length - 1; i++) segs.push(t.slice(cuts[i], cuts[i + 1]).replace(/```(?:json)?/gi, ""));

  // Walk the items of a JSON array by hand, starting right after "[". Stops cleanly at a cut-off item.
  const readArray = (seg, from) => {
    const items = []; let i = from, cut = false;
    while (i < seg.length) {
      const ch = seg[i];
      if (ch === "]") return { items, cut };
      if (ch !== "{") { i++; continue; }
      let depth = 0, inStr = false, esc = false, j = i;
      for (; j < seg.length; j++) {
        const c = seg[j];
        if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}" && --depth === 0) break;
      }
      if (j >= seg.length) { cut = true; break; }
      items.push(seg.slice(i, j + 1)); i = j + 1;
    }
    return { items, cut: true };
  };
  const tryParse = (str) => { try { return JSON.parse(str.replace(/,\s*([}\]])/g, "$1")); } catch { return null; } };
  // Fallbacks for small AI slip-ups: a curly quote used as a JSON quote, or a raw line break inside text.
  // Escape stray " inside text: a quote only ends the text if , : } ] or the end comes right after it.
  const fixQuotes = (str) => {
    let out = "", inStr = false;
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      if (!inStr) { if (c === '"') inStr = true; out += c; continue; }
      if (c === "\\") { out += c + (str[i + 1] || ""); i++; continue; }
      if (c === "\n" || c === "\r") { out += " "; continue; }
      if (c === '"') { const nx = str.slice(i + 1).match(/^\s*(.)/); if (!nx || ",:}]".includes(nx[1])) { inStr = false; out += c; } else out += '\\"'; continue; }
      out += c;
    }
    return out;
  };
  const curlyAsJson = (str) => str.replace(/(?<=(?:^|[{\[,:])\s*)[“”]|[“”](?=\s*[:,}\]])/g, '"');
  const noComments = (str) => str.replace(/^\s*\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const singleQuoted = (str) => (str.includes('"') ? str : str.replace(/'/g, '"'));
  const parse = (str) => tryParse(str) ?? tryParse(curlyAsJson(str)) ?? tryParse(noComments(str)) ?? tryParse(singleQuoted(str))
    ?? tryParse(fixQuotes(curlyAsJson(noComments(str))));

  let subject = "", cards = [], questions = [], cut = false, broken = 0; const badTerms = [];
  const meta = { parts: new Set(), partsTotal: 0, cardsTotal: 0, type: "", total: 0, sections: [], unreadable: [] };
  const num = (seg, key) => +((seg.match(new RegExp(`"${key}"\\s*:\\s*(\\d+)`)) || [])[1] || 0);
  for (const seg of segs) {
    subject ||= (seg.match(/"subject"\s*:\s*"([^"]*)"/) || [])[1] || "";
    if (num(seg, "part")) meta.parts.add(num(seg, "part"));
    meta.partsTotal = Math.max(meta.partsTotal, num(seg, "parts_total"));
    meta.cardsTotal = Math.max(meta.cardsTotal, num(seg, "cards_total"));
    const sm = seg.match(/"source"\s*:\s*\{/);
    if (sm) {
      const src = parse(readArray("[" + seg.slice(sm.index + sm[0].length - 1), 1).items[0] || "") || {};
      meta.type ||= String(src.type || "").toLowerCase();
      meta.total = Math.max(meta.total, +src.total || 0);
      if (Array.isArray(src.sections) && src.sections.length > meta.sections.length) meta.sections = src.sections.map(String);
      if (Array.isArray(src.unreadable)) meta.unreadable.push(...src.unreadable.map(String));
    }
    for (const [key, list] of [["cards", cards], ["questions", questions]]) {
      const m = seg.match(new RegExp(`"${key}"\\s*:\\s*\\[`));
      if (!m) continue;
      const r = readArray(seg, m.index + m[0].length);
      if (key === "cards") cut = r.cut; // only the LAST pasted block decides; a continuation pasted after fixes it
      for (const item of r.items) {
        const o = parse(item);
        if (o) list.push(o);
        else { broken++; if (key === "cards") badTerms.push(((item.match(/"term"\s*:\s*"([^"]{1,80})/) || [])[1] || "").trim()); }
      }
    }
  }
  cards = cards.filter((c) => c && c.term && (c.simple || c.answer || c.definition));
  // The same reply pasted twice: keep one copy of each card and question.
  const seen = new Set(), seenQ = new Set(); let repeats = 0;
  cards = cards.filter((c) => { const k = String(c.term).toLowerCase().trim(); if (seen.has(k)) { repeats++; return false; } seen.add(k); return true; });
  questions = questions.filter((q) => { const k = String(q && q.question || "").toLowerCase().trim(); if (!k || seenQ.has(k)) return false; seenQ.add(k); return true; });
  if (!cards.length && /You are making study cards for Study Mania/.test(t)) throw new Error("That's the prompt, not the reply. Paste the prompt into the AI with your notes or slides, then copy what the AI sends back and paste that here.");
  if (!cards.length && broken) throw new Error('The AI\'s reply has a typo we couldn\'t fix. Ask the AI: "Send that JSON again, valid JSON only." Then paste it.');
  if (!cards.length && !/[{[]/.test(t)) throw new Error("The AI answered in words, not code" + (t.length < 300 ? `: "${t.slice(0, 200)}"` : ".") + " If it couldn't open your file, paste your notes as text instead, or try another AI. Then paste its reply here.");
  if (!cards.length) throw new Error(cut ? 'The reply got cut off before the first card finished. Ask the AI: "Send that again, complete." Then paste it.' : "No cards found in that reply. Copy the whole code block the AI made, including the { } brackets.");
  const lastN = Math.max(cards.length, ...cards.map((c) => +c.n || 0));
  if (meta.cardsTotal && cards.length >= meta.cardsTotal) cut = false;
  return { subject, cards, questions, cut, broken, badTerms: badTerms.filter(Boolean), repeats, meta, lastN, lastTerm: cards[cards.length - 1].term };
}

route(/^\/add(?:\/([\w-]+))?(\/cram)?$/, (addTo, cramFlag) => {
  const existing = addTo ? ME.courses.find((c) => c.id === addTo) : null;
  const cram = !!(cramFlag && existing); // "Add last-minute notes" from Study & Cram: short-on-time prompt, then straight into the New words drill
  const testKey = "sm-test-" + (addTo || "new");
  const S = { step: existing ? 2 : 1, name: "", color: ME.courses.length % COLORS, parsed: null, raw: "", skip: new Set(), showWords: false, plan: planState({}), addN: 1, last: false, test: store.get(testKey, "mc") };
  const TESTS = [["mc", "Multiple choice"], ["def", "Definitions"], ["concept", "Concepts & scenarios"], ["math", "Math & formulas"], ["", "Not sure / mixed"]];
  const draw = () => {
    const stepBar = `<div class="steps">${[1, 2, 3].map((i) => `<i class="${i <= S.step ? "on" : ""}"></i>`).join("")}</div>`;
    let body = "";
    if (S.step === 1) body = `
      <a class="talkswitch" href="#/talk/new">🎤 Practicing a presentation instead? <b>Switch</b></a>
      <h1>New subject</h1>
      ${GUEST ? "" : S.shared ? `<div class="notice ok">📚 Using the shared set <b style="display:inline">${esc(S.shared.title || "")}</b>${S.shared.by ? ` by @${esc(S.shared.by)}` : ""}. Set your exam date below, then tap Next. <button type="button" class="linkbtn" id="a-unlib">Don't use it</button></div>`
        : `<button type="button" class="libcta" id="a-lib"><span>📚 <b>Someone may have shared this class already</b><small>Search shared sets by school or professor. Copy one in a tap: no AI, no prompt.</small></span><span class="opgo">›</span></button>`}
      <label class="field">What class or exam is it?<input id="a-name" value="${esc(S.name)}" placeholder="e.g. Supply Chain Midterm" maxlength="80"></label>
      ${planFormHTML(S.plan)}
      <div class="field" style="font-weight:700;font-size:15px">Color<div class="swatches">${Array.from({ length: COLORS }, (_, i) => `<button type="button" class="sw" aria-label="Color ${i + 1}" aria-pressed="${S.color === i}" data-c="${i}" style="background:${colorVar(i)}"></button>`).join("")}</div></div>
      <button class="btn primary block" id="a-next">Next</button>
      <button class="btn ghost" id="a-sample">Or try a sample subject first</button>`;
    if (S.step === 2) body = `
      ${cram ? classTag(existing) : ""}
      <div class="addhead">
        <h1>${cram ? "Add last-minute notes" : existing ? `Add notes to ${esc(existing.name)}` : "3 easy steps, then you're set"}</h1>
        ${cram ? "" : `<div class="addchips"><span>5 min total</span><span>${existing ? "Adds to this class" : "Once per class"}</span><span class="good">Saved forever</span></div>`}
      </div>
      ${cram ? `<p class="muted">Exam soon? This version tells the AI to keep only what's likely on the test and combine small terms. Then you cram the new words right away: card first, then a quick quiz.</p>` : ""}
      <div class="field"><span style="font-weight:700;font-size:15px">What's the test like?</span>
        <div class="seg wrap">${TESTS.map(([v, t]) => `<button type="button" data-test="${v}" aria-pressed="${S.test === v}">${t}</button>`).join("")}</div>
        <span class="muted small">The AI focuses on what that kind of test asks.</span></div>
      <ol class="steps3">
        <li><i>1</i><div><div class="s3h"><b>Copy our instructions</b><span>5 sec</span></div>
          <span class="muted small">We already wrote what the AI needs to make your lessons.</span>
          <button class="btn primary block" id="a-copy">Copy</button></div></li>
        <li><i>2</i><div><div class="s3h"><b>Paste it into any AI</b><span>2 min</span></div>
          <span class="muted small">Paste, then add your notes or attach your slides (PDF or PowerPoint), and hit send.</span>
          <div class="ais four">
            <a class="btn sm" href="https://chatgpt.com/" target="_blank" rel="noopener">ChatGPT</a>
            <a class="btn sm" href="https://claude.ai/new" target="_blank" rel="noopener">Claude</a>
            <a class="btn sm" href="https://gemini.google.com/app" target="_blank" rel="noopener">Gemini</a>
            <a class="btn sm" href="https://grok.com/" target="_blank" rel="noopener">Grok</a>
          </div></div></li>
        <li><i>3</i><div><div class="s3h"><b>Paste the reply back here</b><span>1 min</span></div>
          <span class="muted small">We turn it into lessons, quizzes and practice exams. Done.</span>
          <button class="btn block" id="a-next">I have the reply →</button></div></li>
      </ol>
      <p class="muted small">Slides won't upload? Save them as a PDF first (in PowerPoint: File → Save As → PDF). AI split its reply into parts? Say NEXT, then paste all the parts together. Only have some chapters? Add the rest anytime.</p>
      ${existing ? "" : `<button class="btn ghost" id="a-back">Back</button>`}`;
    if (S.step === 3) body = `
      <h1>Paste the AI's reply</h1>
      <label class="field">Reply<textarea id="a-paste" placeholder="Paste everything the AI sent back, including the { } brackets. Got several parts? Paste them all here."></textarea></label>
      <p class="err" id="a-err" hidden></p>
      ${S.parsed ? `<div class="card stack">${S.shared ? `<p class="small" style="margin:0">📚 From <b>“${esc(S.shared.title)}”</b> by @${esc(S.shared.by)}${S.shared.open.length ? ` · ✍️ ${plural(S.shared.open.length, "open-ended question")}` : ""}</p>` : ""}<div class="spread"><h3>${plural(S.parsed.cards.length, "card")} · ${plural(S.parsed.questions.length, "exam question")}</h3><span class="pill ok">Looks good</span></div>
        <p class="muted small">${[...new Set(S.parsed.cards.map((c) => c.topic || "General"))].map(esc).join(" · ")}</p>
        ${S.parsed.fromShared ? "" : (() => { const C = coverageCheck(S.parsed); return `
          ${C.ok.map((t) => `<p class="small" style="color:var(--good);font-weight:700">✅ ${esc(t)}</p>`).join("")}
          ${C.warns.map((w, i) => `<div class="notice warn small">⚠️ ${w.text}${w.copy ? `<div class="copyline"><span id="cv-${i}">${esc(w.copy)}</span><button type="button" class="btn sm" data-copy="cv-${i}">Copy</button></div>Paste the AI's answer at the end of the box above, then tap <b style="display:inline">Check reply</b> again.` : ""}</div>`).join("")}
          <details class="small"><summary style="cursor:pointer;font-weight:700">Want to be sure nothing was skipped?</summary>
            <p class="muted" style="margin:8px 0 0">Send the AI this. Anything new it finds gets added, and repeats are skipped automatically.</p>
            <div class="copyline"><span id="cv-check">${esc(C.check)}</span><button type="button" class="btn sm" data-copy="cv-check">Copy</button></div></details>
          ${C.warns.length ? `<p class="muted small">You can also save now and add the rest later with <b style="display:inline">+ Add notes or slides</b>.</p>` : ""}`; })()}
        ${(() => { const n = S.parsed.cards.length, keep = n - S.skip.size; return `<div class="wpick">
          <div class="spread"><b>Skip any words? <span class="muted" style="font-weight:400">(optional)</span></b><button type="button" class="btn sm" id="a-wtoggle">${S.showWords ? "Hide" : `Review ${n} words`}</button></div>
          <p class="muted small" style="margin:4px 0 0">Especially from slides, a few can be too easy or not something you'll be tested on. Uncheck them, or just keep them all. You can always delete words later with ✎ Edit on a lesson.</p>
          ${S.showWords ? `<div class="spread small" style="margin-top:10px"><span><b>${keep}</b> of ${n} words kept</span><span><button type="button" class="linkbtn" id="a-wall">Check all</button></span></div>
            <div class="wlist">${[...new Set(S.parsed.cards.map((c) => c.topic || "General"))].map((t) => `<div class="wtopic">${esc(t)}</div>${S.parsed.cards.map((c, i) => ((c.topic || "General") === t ? `<label class="wrow"><input type="checkbox" data-wi="${i}" ${S.skip.has(i) ? "" : "checked"}><span><b>${esc(c.term)}</b><span class="muted small">${esc(c.simple || c.answer || "")}</span></span></label>` : "")).join("")}`).join("")}</div>` : ""}
        </div>`; })()}</div>
        ${existing && existing.as_you_go && !existing.notes_done ? `<div class="card stack">
          ${existing.more_total ? `<div class="field"><span style="font-weight:700;font-size:15px">How many lectures or chapters is this?</span>
            <div class="seg wrap">${[1, 2, 3, 4].map((n) => `<button type="button" data-addn="${n}" aria-pressed="${S.addN === n}">${n}</button>`).join("")}</div>
            <span class="muted small">You'll have ${Math.min(existing.more_total, (existing.more_have || 0) + S.addN)} of ${existing.more_total}.</span></div>` : ""}
          <label class="checkrow"><input type="checkbox" id="a-last" ${S.last ? "checked" : ""}> This is the last of it. I have everything now.</label></div>` : ""}
        <button class="btn primary block" id="a-save" ${S.skip.size >= S.parsed.cards.length ? "disabled" : ""}>${cram ? "Add and start cramming" : existing ? "Add to " + esc(existing.name) : "Create subject"}${S.skip.size ? ` (${plural(S.parsed.cards.length - S.skip.size, "word")})` : ""}</button>` : `<button class="btn primary block" id="a-check">Check reply</button>`}
      <button class="btn ghost" id="a-back">Back</button>`;
    app.innerHTML = `${topbar(existing ? "/c/" + existing.id : "/")}<div class="stack">${stepBar}${body}</div>`;
    if (S.step === 1) {
      const keepName = () => (S.name = $("a-name").value);
      wirePlanForm(app, S.plan, () => { keepName(); const y = scrollY; draw(); scrollTo(0, y); });
      app.querySelectorAll(".sw").forEach((b) => (b.onclick = () => { keepName(); S.color = +b.dataset.c; draw(); }));
      $("a-next").onclick = () => { keepName(); S.name = S.name.trim(); if (!S.name) { $("a-name").focus(); return toast("Give it a name first."); } const pr = planProblem(S.plan); if (pr) return toast(pr); S.step = S.shared && S.parsed ? 3 : 2; draw(); };
      if ($("a-lib")) $("a-lib").onclick = () => { keepName(); librarySheet(S.name, (r) => { S.parsed = setParsed(r.data); S.shared = { id: r.set.id, open: r.data.open || [], by: r.set.owner, title: r.set.title }; S.skip = new Set(); if (!S.name.trim()) S.name = r.set.title || r.data.subject || ""; draw(); }); };
      if ($("a-unlib")) $("a-unlib").onclick = () => { keepName(); S.parsed = null; S.shared = null; draw(); };
      $("a-sample").onclick = async () => {
        try {
          const s = await (await fetch("/sample.json")).json();
          const r = await api("/courses", { method: "POST", body: { name: s.subject, color: S.color, exam_date: addDays(todayStr(), 14), review_days: 3, cards: s.cards, questions: s.questions } });
          await loadMe(); go(`/c/${r.id}`);
        } catch (e) { toast(e.message); }
      };
    }
    if (S.step === 2) {
      $("a-copy").onclick = async () => {
        const text = window.buildPrompt({ test: S.test, cram });
        try { await navigator.clipboard.writeText(text); toast("Copied. Now paste it into your AI."); $("a-copy").textContent = "Copied ✓"; }
        catch { promptSheet(text); }
      };
      app.querySelectorAll("[data-test]").forEach((b) => (b.onclick = () => { S.test = b.dataset.test; store.set(testKey, S.test); draw(); }));
      $("a-next").onclick = () => { S.step = 3; draw(); };
      if ($("a-back")) $("a-back").onclick = () => { S.step = 1; draw(); };
    }
    if (S.step === 3) {
      const ta = $("a-paste"); ta.value = S.raw;
      ta.oninput = () => { S.raw = ta.value; if (S.parsed) { S.parsed = null; draw(); $("a-paste").focus(); } };
      $("a-back").onclick = () => { if (S.shared) { S.step = 1; return draw(); } S.step = 2; S.parsed = null; draw(); };
      if ($("a-check")) $("a-check").onclick = () => {
        try { S.raw = ta.value; S.parsed = parseReply(ta.value); S.skip = new Set(); S.showWords = false; draw(); }
        catch (e) { $("a-err").textContent = e.message; $("a-err").hidden = false; }
      };
      app.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => { try { await navigator.clipboard.writeText($(b.dataset.copy).textContent); b.textContent = "Copied ✓"; } catch { const r = document.createRange(); r.selectNodeContents($(b.dataset.copy)); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = "Selected"; } }));
            app.querySelectorAll("[data-addn]").forEach((b) => (b.onclick = () => { S.addN = +b.dataset.addn; const raw = $("a-paste").value; draw(); $("a-paste").value = raw; }));
      if ($("a-last")) $("a-last").onchange = (e) => (S.last = e.target.checked);
      // Optional word check: unchecked words are left out of the class (nothing else changes).
      const redraw = () => { const y = scrollY, raw = $("a-paste").value; draw(); $("a-paste").value = raw; scrollTo(0, y); };
      if ($("a-wtoggle")) $("a-wtoggle").onclick = () => { S.showWords = !S.showWords; redraw(); };
      if ($("a-wall")) $("a-wall").onclick = () => { S.skip = new Set(); redraw(); };
      app.querySelectorAll("[data-wi]").forEach((c) => (c.onchange = () => { const i = +c.dataset.wi; c.checked ? S.skip.delete(i) : S.skip.add(i); redraw(); }));
      if ($("a-save")) $("a-save").onclick = async () => {
        $("a-save").disabled = true;
        const picked = S.parsed.cards.filter((_, i) => !S.skip.has(i));
        try {
          let id;
          if (existing) {
            const r = await api(`/courses/${existing.id}/cards`, { method: "POST", body: { cards: picked, questions: S.parsed.questions } }); id = existing.id;
            if (existing.as_you_go && !existing.notes_done) {
              const have = existing.more_total ? Math.min(existing.more_total, (existing.more_have || 0) + S.addN) : null;
              const done = S.last || (have && have >= existing.more_total);
              const share = existing.more_total ? null : Math.min(0.95, (existing.more_share || 0.75) + (1 - (existing.more_share || 0.75)) / 2);
              await api(`/courses/${id}`, { method: "PATCH", body: { more_have: have, notes_done: done ? 1 : 0, ...(share ? { more_share: share } : {}) } });
            }
            toast(r.skipped ? `Added ${plural(r.added, "new word")}. ${r.skipped} ${r.skipped === 1 ? "was" : "were"} already here, so we skipped ${r.skipped === 1 ? "it" : "them"}.` : `Added ${plural(r.added, "new word")}.`, 4500);
          }
          else { const r = await api("/courses", { method: "POST", body: { name: S.name || S.parsed.subject || "My subject", color: S.color, ...planToFields(S.plan), cards: picked, questions: S.parsed.questions } }); id = r.id;
            if (S.shared) { // copied from a shared set: its open-ended questions too, and remember the version (for updates)
              if (S.shared.open.length) await api(`/fc/${id}/open`, { method: "POST", body: { open: S.shared.open } }).catch(() => {});
              await api(`/shared/${S.shared.id}/link`, { method: "POST", body: { course_id: id } }).catch(() => {});
            } }
          await loadMe();
          if (cram) { delete courseCache[id]; return go(`/cram/${id}/new`); }
          go(`/c/${id}`);
        } catch (e) { toast(e.message); $("a-save").disabled = false; }
      };
    }
  };
  draw();
});

// Compares what the AI says it read (slides, pages or headings) with the cards it sent,
// so skipped material shows up with the exact words to ask for it.
function coverageCheck(P) {
  const m = P.meta, warns = [], next = P.lastN + 1, ok = [];
  const fmt = (a) => a.map(([x, y]) => (x === y ? `${x}` : `${x}–${y}`)).join(", ");
  if (P.broken) {
    const names = P.badTerms || [];
    warns.push({ text: `<b>${P.broken} card${P.broken > 1 ? "s" : ""} had a typo</b> and couldn't be read. The rest are fine.`,
      copy: names.length ? `Send these cards again as one JSON code block, same format, valid JSON only: ${names.join(", ")}.` : "Some cards had a JSON typo. Send the whole JSON again, valid JSON only." });
  }
  if (P.repeats) ok.push(`Skipped ${P.repeats} repeat card${P.repeats > 1 ? "s" : ""} (pasted twice)`);
  if (P.cut) warns.push({ text: `<b>The reply got cut off</b>, but all ${P.cards.length} finished cards are saved.`, copy: `Continue right after card ${P.lastN} ("${P.lastTerm}"), same JSON format.` });
  if (m.partsTotal > 1 && m.parts.size < m.partsTotal) {
    const missing = Array.from({ length: m.partsTotal }, (_, i) => i + 1).filter((x) => !m.parts.has(x));
    const have = [...m.parts].sort();
    warns.push({ text: `<b>You have part${have.length > 1 ? "s" : ""} ${have.join(" & ") || 1} of ${m.partsTotal}.</b> Say NEXT to the AI and paste ${missing.length === 1 ? "the last part" : "the other parts"} in the box too.`, copy: "NEXT" });
  }
  // One clear next step at a time: a cut-off reply or a missing part comes first,
  // since getting the rest usually fills any gaps too.
  const busy = warns.length > 0;
  const isNum = m.type === "slides" || m.type === "pages";
  if (busy) { /* skip gap checks until the rest is in */ }
  else if (isNum && m.total > 0) {
    const word = m.type === "pages" ? "Page" : "Slide";
    const covered = new Set();
    for (const c of P.cards) for (const r of String(c.from || "").matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)) { const a = +r[1], b = +(r[2] || r[1]); for (let k = a; k <= Math.min(b, a + 50); k++) covered.add(k); }
    const unread = new Set(m.unreadable.flatMap((u) => (String(u).match(/\d+/g) || []).map(Number)));
    // Runs of slides with no cards. Short gaps (agendas, title slides) are normal; flag long ones and the end.
    const runs = []; let st = null;
    for (let k = 1; k <= m.total + 1; k++) {
      const empty = k <= m.total && !covered.has(k) && !unread.has(k);
      if (empty && st === null) st = k; else if (!empty && st !== null) { runs.push([st, k - 1]); st = null; }
    }
    const big = runs.filter(([a, b]) => b - a + 1 >= Math.max(5, Math.round(m.total * 0.15)) || (b === m.total && b - a + 1 >= Math.max(3, Math.round(m.total * 0.08))));
    if (big.length) warns.push({ text: `<b>No cards from ${word.toLowerCase()}s ${fmt(big)}</b> (of ${m.total}). The AI may have stopped early or skipped them.`, copy: `Make cards for ${word.toLowerCase()}s ${fmt(big)} only, same JSON format. Start numbering at ${next}.` });
    else if (covered.size) ok.push(`Covers ${word.toLowerCase()}s 1–${m.total}`);
  } else if (m.sections.length) {
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const froms = P.cards.map((c) => norm(c.from) + " | " + norm(c.topic));
    const miss = m.sections.filter((sec) => { const n = norm(sec); return n && !froms.some((f) => f.includes(n) || n.includes(f.split(" | ")[0] || "@@")); });
    if (miss.length) warns.push({ text: `<b>No cards from ${miss.length === 1 ? "this section" : "these sections"}:</b> ${miss.map(esc).join(", ")}. The AI may have skipped ${miss.length === 1 ? "it" : "them"}.`, copy: `Make cards for only these parts of my notes, same JSON format: ${miss.join("; ")}. Start numbering at ${next}.` });
    else ok.push(`Covers all ${m.sections.length} sections of your notes`);
  }
  if (m.unreadable.length) warns.push({ text: `<b>The AI couldn't read:</b> ${m.unreadable.map(esc).join(", ")}. If those have important stuff, paste their text in instead.` });
  if (!warns.length && m.cardsTotal > P.cards.length) warns.push({ text: `<b>The AI planned ${m.cardsTotal} cards but sent ${P.cards.length}.</b>`, copy: `You planned ${m.cardsTotal} cards but sent ${P.cards.length}. Send the missing ones, same JSON format, starting at ${next}.` });
  return { ok, warns, check: `Check your work: go back through ALL of my notes and make cards for anything important you skipped. Same JSON format, only the new cards, numbering from ${next}. If you skipped nothing, reply with {"cards": []}.` };
}

function promptSheet(text = window.STUDY_PROMPT) {
  const el = sheet(`<h2>Copy this prompt</h2><p class="muted">Press and hold to select it all, then copy.</p>
    <textarea readonly style="flex:1;min-height:260px">${esc(text)}</textarea><button class="btn primary block">Done</button>`);
  el.querySelector("button").onclick = () => el.remove();
  el.querySelector("textarea").select();
}

// ---------- subject page ----------
route(/^\/c\/([\w-]+)$/, async (id) => {
  store.del("sm-lessonback-" + id); // lessons started from the class page end the normal way
  let d;
  try { d = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  const c = d.course;
  const draw = () => {
    const T = todayStr(), lp = lessonsAndPlan(c, d.cards, d.progress, T),
      p = c.paused && !c.archived ? { ...lp.plan, perDay: 0, todayLeft: 0, todayDone: 0, label: "Paused · no daily lessons until you resume" } : lp.plan;
    d.lessons = lp.lessons;
    const left = d.lessons.filter((l) => !lessonDone(d, l)), nextL = left[0];
    const learned = d.cards.filter((k) => isLearned(d, k)).length;
    const strong = d.cards.filter((k) => (d.progress[k.id]?.box || 0) >= 2).length;
    const due = d.cards.filter((k) => isLearned(d, k) && d.progress[k.id].due <= T).length;
    const batches = [...new Set(d.cards.map((k) => k.added_day))].length;
    const missed = missedList(d).length;
    app.innerHTML = `${topbar("/")}${guestBanner()}
    <div class="stack" style="--sc:${colorVar(c.color)}">
      <div class="stack" style="gap:8px"><h1>${esc(c.name)}</h1><div class="pillrow">${examText(c) ? `<span class="pill">${examText(c)}</span>` : ""}${GUEST ? "" : `<a class="pill sharepill ${d.shared ? "on" : ""}" href="#/share/${c.id}">${d.shared ? `🌐 Shared${d.shared.copies ? ` · ${plural(d.shared.copies, "copy", "copies")}` : ""}` : "🔒 Private · Share"}</a>`}</div></div>
      ${(() => { const sm = ME.courses.find((x) => x.id === c.id); if (!sm?.shared_from) return "";
        return `${sm.shared_update && !sm.shared_auto ? `<div class="notice">📚 <b style="display:inline">@${esc(sm.shared_update.by)} updated the shared set this class came from.</b> Get the new stuff (new words, ⭐ important words, exam questions). Your progress stays. <button class="btn sm primary" id="c-shupd" style="margin-top:8px">Get updates</button></div>` : ""}
          <label class="xtoggle shauto"><input type="checkbox" id="c-shauto" ${sm.shared_auto ? "checked" : ""}><span><b>📚 Auto-get updates${sm.shared_by ? ` from @${esc(sm.shared_by)}` : ""}</b><small>${sm.shared_auto ? "New words, ⭐ marks and exam questions they add show up here on their own. Your progress stays." : "Off: you'll see a button when there's an update, and nothing changes until you tap it."}</small></span></label>`; })()}
      ${p.more ? `<div class="card stack morecard ${p.more.overdue ? "due" : ""}">
        <div><div class="kicker">${p.more.overdue ? "📥 Got your new notes or slides yet?" : "⏳ More notes or slides coming"}</div>
          <p style="margin-top:4px">${p.more.total ? `You have <b>${p.more.have} of ${p.more.total}</b> lectures or chapters.` : "You have some of your notes so far."} ${p.more.overdue ? "They were expected around " + niceDate(p.more.next) + "." : "Next ones expected around <b>" + niceDate(p.more.next) + "</b>."}</p>
          <p class="muted small">Your plan already saves room for about ${plural(p.more.future, "lesson")} still coming.</p></div>
        <div class="row"><a class="btn primary grow" href="#/add/${c.id}">+ Add notes or slides</a><button class="btn grow" id="c-alldone">That's everything</button></div>
      </div>` : ""}
      <div class="card stack">
        <div class="spread"><div class="grow"><div class="kicker">Your plan</div><p style="margin-top:2px"><b>${esc(p.label)}</b></p>
          ${p.todayLeft ? `<p class="muted small">Today: ${plural(p.todayLeft, "lesson")} left${p.todayDone ? ` (${p.todayDone} done ✓)` : ""}</p>` : p.todayDone ? `<p class="small" style="color:var(--good)">Today's lessons done ✓ Extra lessons put you ahead.</p>` : ""}</div>
          <button class="btn sm" id="c-plan">Change</button></div>
        <div class="bar"><i class="strong" style="width:${(strong / d.cards.length) * 100 || 0}%;z-index:1"></i><i style="width:${(learned / d.cards.length) * 100 || 0}%"></i></div>
        <div class="spread small"><span><b>${learned}</b> <span class="muted">of ${d.cards.length} learned</span></span><span><b>${strong}</b> <span class="muted">locked in</span></span></div>
        ${nextL && !c.paused ? `<button class="btn primary block" id="c-next">${p.todayLeft ? "Start" : "Get ahead with"} lesson ${nextL.n}</button>` : ""}
        ${c.archived ? "" : c.paused ? `<div class="pauserow on"><span class="small">⏸️ <b>Daily lessons paused.</b> <span class="muted">${learned < d.cards.length ? `${plural(d.cards.length - learned, "word")} left${c.exam_date && daysUntil(c.exam_date) >= 0 ? ` · exam in ${plural(daysUntil(c.exam_date), "day")}` : ""}. When you resume, they're spread over the days left.` : "Flashcards, games and review still work."}</span></span><button class="btn sm primary" id="c-pause" data-on="0">▶️ Resume</button></div>`
          : `<div class="pauserow"><span class="muted small">Want to focus on another class?</span><button class="btn sm" id="c-pause" data-on="1">⏸️ Pause daily lessons</button></div>`}
        ${d.exams.length ? `<p class="muted small">Practice exams: ${d.exams.slice(0, 4).map((e) => `<b style="color:var(--fg)">${Math.round((e.score / e.total) * 100)}%</b> ${niceDate(e.day).replace(/^\w+, /, "")}`).join(" · ")}</p>` : ""}
      </div>
      ${(() => { const sm = ME.courses.find((x) => x.id === c.id); return sm ? `<div class="stack" style="gap:8px"><div class="kicker" style="color:var(--rev)">Study &amp; Games</div>${studyGrid(sm, c.exam_date ? daysUntil(c.exam_date) : null)}</div>` : ""; })()}
      <a class="fixbtn" href="#/fix/${c.id}"><span>🔧 <b>Fix wrong info</b><small>Check your words against your real notes</small></span><span aria-hidden="true">›</span></a>
      <h3>Lessons</h3>
      <p class="muted small" style="margin-top:-6px"><b>✓</b> marks a lesson you already know. <b>✎ Edit</b> opens a lesson's words so you can remove any you don't need (nothing is deleted until you choose). Your plan re-adjusts either way.</p>
      ${d.lessons.map((l, i) => {
        const newBatch = batches > 1 && (i === 0 || d.lessons[i - 1].batch !== l.batch);
        return `${newBatch ? `<div class="spread" style="margin-top:4px"><div class="kicker" style="color:var(--muted)">Added ${niceDate(l.batch)}</div><button class="btn ghost small danger delbatch" data-b="${esc(l.batch)}">Delete all from this day</button></div>` : ""}
        <div class="lesson ${lessonDone(d, l) ? "done" : ""} ${l === nextL ? "next" : ""}">
          <span class="num">${lessonDone(d, l) ? "✓" : l.n}</span>
          <button class="go" data-n="${l.n}"><b>${esc(l.topic)}${l.part ? ` <span class="muted" style="display:inline;font-weight:400">part ${l.part}</span>` : ""}</b><span>${l.cards.map((k) => esc(k.term)).join(" · ")}</span>${lessonDone(d, l) ? `<small class="redo">↺ Tap to do it again</small>` : ""}</button>
          <button class="chk" role="checkbox" aria-checked="${lessonDone(d, l)}" aria-label="Mark lesson ${l.n} as already studied" data-n="${l.n}">✓</button>
          <button class="editlesson dellesson" aria-label="Edit lesson ${l.n}: see its words and remove any" data-n="${l.n}">✎ Edit</button>
        </div>`;
      }).join("")}
      <div class="card stack" style="margin-top:8px">
        <a class="btn primary block" href="#/add/${c.id}">+ Add more notes or slides</a>
        <p class="muted small">Got new notes or slides? Add them here. They join this subject and your plan updates.</p>
        <button class="btn ghost" id="c-mark">Mark lessons I already know</button>
      </div>
      <div class="card stack" id="c-done">
        ${c.archived ? `<h3>✓ Finished class</h3><p class="muted small">No daily lessons or reviews. Your words are still here for cram, games and practice exams.</p>
          <button class="btn primary block" id="c-unfinish">Start lessons again</button>`
        : `<h3>Done with this class?</h3><p class="muted small">${c.exam_date && daysUntil(c.exam_date) < 0 ? "Your exam has passed. " : ""}Pick what happens next.</p>
          <button class="btn block" id="c-finish">Keep it, no more lessons<span class="btn-sub">Words stay for cram and practice. Nothing daily.</span></button>
          <button class="btn block" id="c-newexam">Another exam coming<span class="btn-sub">Set the new date, then add the new notes</span></button>`}
        <button class="btn ghost danger" id="c-del">Delete this class for good</button>
      </div>
    </div>`;
    if ($("c-next")) $("c-next").onclick = () => go(`/s/${id}/lesson/${nextL.n}`);
    const setFinished = async (on) => { try { await api(`/courses/${id}/finish`, { method: "POST", body: { on } }); await loadMe(); } catch (e) { return toast(e.message); } toast(on ? "Class finished. Its words stay for cram and practice. ✓" : "Lessons are back on."); go(on ? "/" : `/c/${id}`); };
    if ($("c-finish")) $("c-finish").onclick = () => setFinished(true);
    setTimeout(autoSharedUpdates, 400);
    if ($("c-shauto")) $("c-shauto").onchange = async (e) => {
      const on = e.target.checked;
      try { await api(`/courses/${id}/shared-auto`, { method: "POST", body: { on } }); await loadMe(); } catch (er) { e.target.checked = !on; return toast(er.message); }
      toast(on ? "Updates will come in on their own." : "Auto-updates off. You'll get a button instead."); render();
    };
    if ($("c-shupd")) $("c-shupd").onclick = async () => {
      const b = $("c-shupd"); b.disabled = true; b.textContent = "Updating…";
      try { const r = await getSharedUpdate(ME.courses.find((x) => x.id === id)); toast(r.added || r.questions ? `Updated: ${[r.added && plural(r.added, "new word"), r.questions && plural(r.questions, "new question")].filter(Boolean).join(", ")}.` : "Updated. ⭐ marks are up to date."); } catch (e) { b.disabled = false; b.textContent = "Get updates"; return toast(e.message); }
      render();
    };
    if ($("c-pause")) $("c-pause").onclick = async () => {
      const on = $("c-pause").dataset.on === "1";
      if (on && !(await confirmSheet(`Pause ${c.name}?`, `No daily lessons or tricky-word lessons from this class until you resume. Flashcards, games, review and practice exams still work. Pausing doesn't save your streak: you still need to study something each day.`, "⏸️ Pause daily lessons"))) return;
      try { await api(`/courses/${id}/pause`, { method: "POST", body: { on } }); await loadMe(); } catch (e) { return toast(e.message); }
      toast(on ? "Paused. Resume anytime." : "Daily lessons are back on.");
      render();
    };
    if ($("c-unfinish")) $("c-unfinish").onclick = () => setFinished(false);
    if ($("c-newexam")) $("c-newexam").onclick = async () => { if (c.archived) await setFinished(false); $("c-plan").click(); toast("Set the new exam date, then add your new notes."); };
    $("c-plan").onclick = () => planSheet(c, draw);
    if ($("c-alldone")) $("c-alldone").onclick = async () => {
      try { await api(`/courses/${id}`, { method: "PATCH", body: { notes_done: 1 } }); c.notes_done = 1; await loadMe(); toast("Got it. Your plan now uses just what you have."); draw(); } catch (e) { toast(e.message); }
    };
    $("c-mark").onclick = () => markSheet(d, draw);
    // Delete a lesson (or a whole upload) added by accident.
    // Delete words added by accident: tick single words, or delete the whole lesson / upload at once.
    const delWords = (cards, what, allLabel = "Delete all of it") => {
      const el = sheet(`<h2>${what}</h2>
        <p class="muted small">Tick any words you don't want, then tap Remove. The rest of the lesson stays. Removed words (and your progress on them) can't be brought back.</p>
        <div class="delpick">${cards.map((k) => `<label class="delrow"><input type="checkbox" value="${esc(k.id)}"><span><b>${esc(k.term)}</b>${k.simple ? `<span class="muted small">${esc(k.simple)}</span>` : ""}</span>${isLearned(d, k) ? `<span class="pill">learned</span>` : ""}</label>`).join("")}</div>
        <button class="btn danger block" id="dl-some" disabled>Remove selected words</button>
        <button class="btn ghost block" id="dl-no">Done</button>
        <div class="delall"><span class="muted small">Added this by accident?</span><button class="btn ghost small danger" id="dl-all">${allLabel}</button></div>`);
      const boxes = [...el.querySelectorAll(".delpick input")];
      const some = el.querySelector("#dl-some");
      boxes.forEach((x) => (x.onchange = () => { const n = boxes.filter((y) => y.checked).length; some.disabled = !n; some.textContent = n ? `Remove ${plural(n, "word")}` : "Remove selected words"; }));
      const run = async (ids) => {
        el.remove();
        try {
          await api(`/courses/${id}/delete-cards`, { method: "POST", body: { ids } });
          delete courseCache[id]; await loadMe(true).catch(() => {});
          toast(`Deleted ${plural(ids.length, "word")}`);
          render();
        } catch (e) { toast(e.message); }
      };
      el.querySelector("#dl-no").onclick = () => el.remove();
      some.onclick = () => run(boxes.filter((y) => y.checked).map((y) => y.value));
      el.querySelector("#dl-all").onclick = () => {
        const btn = el.querySelector("#dl-all");
        if (btn.dataset.sure) return run(cards.map((k) => k.id));
        btn.dataset.sure = "1"; btn.textContent = `Tap again: ${allLabel.toLowerCase()} (${plural(cards.length, "word")})`;
      };
    };
    app.querySelectorAll(".dellesson").forEach((b) => (b.onclick = () => { const l = d.lessons.find((x) => x.n === +b.dataset.n); delWords(l.cards, `Lesson ${l.n} · ${esc(l.topic)}`, "Delete whole lesson"); }));
    app.querySelectorAll(".delbatch").forEach((b) => (b.onclick = () => delWords(d.cards.filter((k) => k.added_day === b.dataset.b), `Added ${niceDate(b.dataset.b)}`, "Delete everything from this day")));
    app.querySelectorAll(".lesson .go").forEach((b) => (b.onclick = () => go(`/s/${id}/lesson/${b.dataset.n}`)));
    app.querySelectorAll(".chk:not(.dellesson)").forEach((b) => (b.onclick = async () => {
      const l = d.lessons[b.dataset.n - 1];
      try { await setKnown(d, l.cards, !lessonDone(d, l)); } catch (e) { toast(e.message); }
      draw();
    }));
    let armed = false;
    $("c-del").onclick = async () => {
      if (!armed) { armed = true; $("c-del").textContent = "Tap again to delete for good"; setTimeout(() => { armed = false; if ($("c-del")) $("c-del").textContent = "Delete this class for good"; }, 3000); return; }
      await api(`/courses/${id}`, { method: "DELETE" }); await loadMe(); go("/");
    };
  };
  draw();
});

function planSheet(c, after) {
  const s = planState(c);
  let el;
  const drawSheet = () => {
    const top = el?.querySelector(".scroll")?.scrollTop || 0;
    const html = `<h2>Your plan</h2><div class="scroll">${planFormHTML(s)}</div><button class="btn primary block" id="pl-save">Save plan</button>`;
    if (!el) el = sheet(html); else el.querySelector(".sheet-in").innerHTML = html;
    el.querySelector(".scroll").scrollTop = top;
    wirePlanForm(el, s, drawSheet);
    el.querySelector("#pl-save").onclick = async () => {
      const pr = planProblem(s); if (pr) return toast(pr);
      const f = planToFields(s);
      try { await api(`/courses/${c.id}`, { method: "PATCH", body: f }); Object.assign(c, f); await loadMe(); toast("Plan saved."); } catch (e) { toast(e.message); }
      el.remove(); after();
    };
  };
  drawSheet();
}

async function setKnown(d, cards, known) {
  const ids = cards.map((k) => k.id);
  await api(`/courses/${d.course.id}/known`, { method: "POST", body: { card_ids: ids, known } });
  const y = addDays(todayStr(), -1);
  ids.forEach((cid) => { if (known) d.progress[cid] = d.progress[cid]?.learned_at ? d.progress[cid] : { box: 2, due: addDays(todayStr(), 2), learned_at: y }; else delete d.progress[cid]; });
  loadMe().catch(() => {});
}

function markSheet(d, after, first) {
  const sel = new Set(d.lessons.filter((l) => lessonDone(d, l)).map((l) => l.n)), was = new Set(sel);
  let el;
  const draw = () => {
    const top = el?.querySelector(".scroll")?.scrollTop || 0;
    const html = `<h2>${first ? "Have you started studying this?" : "What have you already studied?"}</h2>
      <p class="muted">Tap each lesson you already know. It gets checked off, and its words still come back in reviews.</p>
      <div class="scroll">${d.lessons.map((l) => `<button class="pick" role="checkbox" aria-checked="${sel.has(l.n)}" data-n="${l.n}"><span class="bx">✓</span><span class="grow"><b>${l.n}. ${esc(l.topic)}${l.part ? ` (part ${l.part})` : ""}</b><small>${l.cards.map((k) => esc(k.term)).join(" · ")}</small></span></button>`).join("")}</div>
      <div class="row"><button class="btn grow" id="m-all">${sel.size === d.lessons.length ? "Clear all" : "Select all"}</button><button class="btn primary grow" id="m-save">${first && !sel.size ? "I'm new to this" : "Save"}</button></div>`;
    if (!el) el = sheet(html); else el.querySelector(".sheet-in").innerHTML = html;
    el.querySelector(".scroll").scrollTop = top;
    el.querySelectorAll(".pick").forEach((b) => (b.onclick = () => { const n = +b.dataset.n; sel.has(n) ? sel.delete(n) : sel.add(n); draw(); }));
    el.querySelector("#m-all").onclick = () => { if (sel.size === d.lessons.length) sel.clear(); else d.lessons.forEach((l) => sel.add(l.n)); draw(); };
    el.querySelector("#m-save").onclick = async () => {
      el.querySelector("#m-save").disabled = true;
      const on = d.lessons.filter((l) => sel.has(l.n) && !was.has(l.n)).flatMap((l) => l.cards);
      const off = d.lessons.filter((l) => !sel.has(l.n) && was.has(l.n)).flatMap((l) => l.cards);
      try { if (on.length) await setKnown(d, on, true); if (off.length) await setKnown(d, off, false); } catch (e) { toast(e.message); }
      el.remove(); after();
    };
  };
  draw();
}

// ---------- questions ----------
// "See the card": read the whole word again after a miss (Study & Cram and reviews).
function cardSheet(k, d) {
  const el = sheet(`<div class="scroll">${cardView(k)}</div><button class="btn primary block" id="cs-ok" style="flex:none">Got it</button>`);
  el.querySelector("#cs-ok").onclick = () => el.remove();
}
function cardView(k) {
  const pair = k.parts?.length >= 2;
  return `<div class="qbody">
    <div class="termhead">${k.important ? IMPTAG : ""}<div class="term">${esc(k.term)}</div>${k.full ? `<div class="full">${esc(k.full)}</div>` : ""}${pair ? `<div class="full">${k.parts.length} look-alike terms, learned together</div>` : ""}</div>
    ${pair ? `<div class="pair">${k.parts.map((p) => `<div class="pair-part"><b>${esc(p.term)}</b><p>${esc(p.simple)}</p>${p.example ? `<p class="small muted">${esc(p.example)}</p>` : ""}</div>`).join("")}</div>`
      : `<p class="simple">${esc(k.simple)}</p>`}
    ${k.definition ? `<div class="info"><div class="lbl">Textbook definition</div>${esc(k.definition)}</div>` : ""}
    ${k.formula ? `<div class="formula">${esc(k.formula)}</div>` : ""}
    ${k.example && !pair ? `<div class="info ex"><div class="lbl">Real-world example</div>${esc(k.example)}</div>` : ""}
    ${k.hook ? `<div class="info hook"><div class="lbl">Remember it</div>${esc(k.hook)}</div>` : ""}
    ${k.confuse ? `<div class="info vs"><div class="lbl">Don't mix up</div>${esc(k.confuse)}</div>` : ""}
    ${k.related?.length ? `<div><div class="kicker" style="color:var(--muted);margin-bottom:8px">Goes with</div><div class="chips">${k.related.map((r) => `<span>${esc(r)}</span>`).join("")}</div></div>` : ""}
  </div>`;
}
// Only words you've already been taught can show up as answer choices.
// d.seen = ids of cards learned before + the cards in the lesson you're doing now.
const seenCards = (d) => d.cards.filter((x) => !d.seen || d.seen.has(x.id));
function siblings(d, k, n, field) {
  const pool = seenCards(d).filter((x) => x.id !== k.id && !x.question);
  const same = shuffle(pool.filter((x) => x.topic === k.topic)), rest = shuffle(pool.filter((x) => x.topic !== k.topic));
  const out = [], seen = new Set([String(k[field] || "").toLowerCase()]);
  for (const x of same.concat(rest)) { const v = x[field]; if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); out.push(v); } if (out.length >= n) break; }
  return out;
}
// A trap that is the name of a word you haven't learned yet gets swapped for one you have.
function safeTraps(d, k) {
  const norm = (t) => String(t || "").trim().toLowerCase();
  const unseenNames = new Set(d.cards.filter((x) => d.seen && !d.seen.has(x.id)).flatMap((x) => [x.term, ...(x.parts || []).map((p) => p.term)]).map(norm));
  const ownNames = new Set([k.term, ...(k.parts || []).map((p) => p.term)].map(norm));
  let traps = (k.traps || []).filter(Boolean).filter((t) => !unseenNames.has(norm(t)) || ownNames.has(norm(t))).slice(0, 3);
  const answerIsName = d.cards.some((x) => norm(x.term) === norm(k.answer) || (x.parts || []).some((p) => norm(p.term) === norm(k.answer)));
  if (traps.length < 3) traps = traps.concat(siblings(d, k, 3 - traps.length, answerIsName ? "term" : "answer").filter((t) => norm(t) !== norm(k.answer) && !traps.includes(t)));
  return traps;
}
// Older AI cards often made the right answer the longest one, so you could guess by length.
// If the right answer is clearly longer than the wrong ones, swap the shortest wrong ones for other
// learned words' meanings that are about as long (always keeping at least one made-for-this-word trap).
function evenLengths(d, k, traps) {
  const words = (t) => String(t || "").trim().split(/\s+/).filter(Boolean).length;
  const a = words(k.answer);
  if (a < 6 || !traps.length || a <= Math.max(...traps.map(words)) * 1.25) return traps;
  const norm = (t) => String(t || "").trim().toLowerCase();
  const taken = new Set([k.answer, ...traps].map(norm));
  const pool = siblings(d, k, 12, "answer").filter((t) => !taken.has(norm(t)) && Math.abs(words(t) - a) <= Math.max(2, a * 0.3))
    .sort((x, y) => Math.abs(words(x) - a) - Math.abs(words(y) - a));
  const out = [...traps].sort((x, y) => words(y) - words(x)); // longest crafted trap first: it stays
  for (let i = out.length - 1; i >= 1 && pool.length; i--) {
    if (words(out[i]) * 1.25 < a) out[i] = pool.shift();
  }
  return out;
}
function meaningQ(d, k) {
  const traps = safeTraps(d, k);
  const isName = (t) => d.cards.some((x) => x.term && x.term.toLowerCase() === String(t).toLowerCase());
  const opts = isName(k.answer) ? traps : evenLengths(d, k, traps);
  return { k, topic: k.topic, html: k.question ? esc(k.question) : `What does <b>${esc(k.term)}</b> mean?${k.full ? `<span class="sub">${esc(k.full)}</span>` : ""}`, opts: shuffle([k.answer, ...opts]), ans: k.answer };
}
// "Sally does ___. What is this an example of?" Uses the card's fresh scenario (or its example), with the word's name hidden.
const hasExample = (k) => !isPair(k) && !!(k.scenario || k.example) && !k.formula;
function exampleQ(d, k) {
  const others = siblings(d, k, 3, "term");
  if (others.length < 1 || !hasExample(k)) return termQ(d, k);
  const names = [k.term, k.full].filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const text = String(k.scenario || k.example).replace(new RegExp(`\\b(${names.join("|")})\\b`, "gi"), "____");
  return { k, topic: k.topic, html: `What is this an example of?<span class="sub">${esc(text)}</span>`, opts: shuffle([k.term, ...others]), ans: k.term };
}
function termQ(d, k) {
  if (k.question) return meaningQ(d, k);
  const others = siblings(d, k, 3, "term");
  if (others.length < 1) return meaningQ(d, k); // not enough learned words yet for a "which term" question
  return { k, topic: k.topic, html: `Which term fits?<span class="sub">${esc(k.answer)}</span>`, opts: shuffle([k.term, ...others]), ans: k.term };
}
function tfQ(d, k) {
  if (k.question) return meaningQ(d, k);
  const truth = Math.random() < 0.5 || !(k.traps || []).length;
  const stmt = truth ? k.answer : k.traps[(Math.random() * k.traps.length) | 0];
  return { k, topic: k.topic, html: `True or false?<span class="sub"><b>${esc(k.term)}</b>: ${esc(stmt)}</span>`, opts: ["True", "False"], ans: truth ? "True" : "False", why: `${k.term}: ${k.simple}`, stmt: truth ? null : stmt };
}
// A false true/false statement: say what the right answer would have been (shown even when you got it right).
function falseFix(d, q) {
  if (!q?.stmt || !q.k) return "";
  const w = whatPicked(d, q.stmt, q.k.answer);
  return `<p class="small picknote fix">It's false. <b>${esc(q.k.term)}</b> actually means: ${esc(q.k.answer || q.k.simple)}${w && w.term !== q.k.term ? ` That statement describes <b>${esc(w.term)}</b>.` : ""}</p>`;
}
// ---- Cards with 2-3 look-alike terms ("A vs. B vs. C") ----
// Each time, a different term is tested, and the clue is a tricky situation, an example or a meaning.
const isPair = (k) => (k.parts || []).filter((p) => p.term && (p.scenario || p.example || p.simple)).length >= 2;
const PAIR_TURN = {};
const maskNames = (text, k) => (k.parts || []).reduce((t, p) => t.replace(new RegExp(p.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "____"), String(text || ""));
function pairClue(k, p, fresh, want) {
  // Fresh situations first (harder: you haven't seen them), then examples, then meanings.
  const pool = [p.scenario && ["situation", p.scenario], p.example && ["example", p.example], p.simple && ["meaning", p.simple]].filter(Boolean);
  const pick = (want && pool.find((x) => x[0] === want)) || (fresh ? pool[0] : pool[(Math.random() * pool.length) | 0]);
  return { kind: pick[0], text: maskNames(pick[1], k) };
}
function pairQ(d, k, want, force) {
  const parts = k.parts.filter((p) => p.term && (p.scenario || p.example || p.simple));
  // `force` picks which term to test (drills test every term of an "A vs B" card); otherwise rotate.
  const i = force != null ? force % parts.length : (PAIR_TURN[k.id] = ((PAIR_TURN[k.id] ?? (Math.random() * parts.length) | 0) + 1) % parts.length);
  const p = parts[i], c = pairClue(k, p, false, want);
  const names = parts.map((x) => x.term);
  // A 4th choice from the same topic you've already learned, so it's not a pure 50/50.
  const extra = names.length < 4 ? siblings(d, k, 4 - names.length, "term").filter((t) => !names.some((n) => n.toLowerCase() === t.toLowerCase())) : [];
  const ask = c.kind === "meaning" ? "Which one means this?" : "Which one is this?";
  return { k, topic: k.topic, html: `${ask}<span class="sub">${esc(c.text)}</span>`, opts: shuffle([...names, ...extra.slice(0, 1)]), ans: p.term,
    why: `${p.term}: ${p.simple}` };
}
// Match every term to its situation at once.
function matchQ(d, k) {
  const parts = shuffle(k.parts.filter((p) => p.term && (p.scenario || p.example || p.simple)));
  return { k, match: true, topic: k.topic, rows: parts.map((p) => ({ clue: pairClue(k, p, true).text, ans: p.term })), names: shuffle(parts.map((p) => p.term)) };
}
const aiQ = (q) => ({ qid: q.id, batch: q.batch || null, topic: q.topic, html: esc(q.q), opts: shuffle([...q.choices]), ans: q.choices[q.answer], why: q.why, imp: q.important ? 1 : 0 });
const COUNTS_AT = 0.8; // a quit round counts toward the streak once it's 80% done

// ---------- lessons + reviews ----------
route(/^\/s\/([\w-]+)\/(next|review|quiz|lesson|misses|drill|custom)(?:\/(\d+|all))?$/, async (id, kind, num) => {
  CAMEO.hash = ""; // every lesson gets its own friend visit, even two lessons in a row in the same class
  let d;
  try { d = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  const T = todayStr();
  const byId = Object.fromEntries(d.cards.map((k) => [k.id, k]));
  d.seen = new Set(d.cards.filter((k) => isLearned(d, k)).map((k) => k.id));
  const lessonOf = {}; d.lessons.forEach((l) => l.cards.forEach((k) => (lessonOf[k.id] = l.n)));
  let steps = [], lesson = null;
  const LESSONISH = kind === "misses" || kind === "drill" || kind === "custom"; // card first, then a check, then a recap
  const mode = kind === "lesson" || kind === "next" ? "learn" : "review";
  if (kind === "next") lesson = d.lessons.find((l) => !lessonDone(d, l));
  if (kind === "lesson") lesson = d.lessons[+num - 1];
  if (mode === "learn") {
    if (!lesson) { toast("All lessons are learned. Here's a review."); return go(`/s/${id}/review`); }
    lesson.cards.forEach((k) => d.seen.add(k.id));
    lesson.cards.forEach((k) => steps.push({ t: "teach", k }, { t: "check", k }));
    shuffle([...lesson.cards]).forEach((k) => steps.push({ t: "recap", k }));
    // Throwbacks: older words sprinkled in, missed and overdue ones first.
    pickThrowbacks(d.cards, d.progress, new Set(lesson.cards.map((k) => k.id)), T, 3 + Math.min(2, Math.floor(d.cards.filter((k) => (know(d, k) ?? 10) < 6.5).length / 6))).forEach((k, j) => steps.push({ t: j % 2 ? "recap" : "check", k, tb: true }));
  } else {
    let pool;
    if (kind === "misses") pool = d.cards.filter((k) => MISSES.get(id).includes(k.id));
    else if (kind === "custom") { const cl = CUSTOM.get(id); pool = cl ? cl.ids.map((x) => d.cards.find((k) => k.id === x)).filter(Boolean) : []; if (!pool.length) { toast("Pick some words first."); return go(`/lessons/${id}`); } }
    else if (kind === "drill") pool = drillPick(d.cards, d.progress, T);
    else {
      pool = d.cards.filter((k) => isLearned(d, k));
      // Review: words that are due, plus words it's time to see again by their "Know it" score
      // (weaker = sooner), weakest first. Due words always come before the extra ones.
      if (kind === "review") {
        const due = pool.filter((k) => d.progress[k.id].due <= T), extra = pool.filter((k) => !due.includes(k) && needsRetest(d.progress[k.id], T));
        const byNeed = (a, b) => need(d, a) - need(d, b);
        pool = [...due.sort(byNeed), ...extra.sort(byNeed)];
      } else pool = shuffle(pool).sort((a, b) => need(d, a) - need(d, b));
      // Review from Study & Cram goes over EVERY due word at once; the quick review before a lesson stays at 12.
      pool = pool.slice(0, kind === "review" ? (num === "all" ? Infinity : 12) : 10);
    }
    if (!pool.length) { toast(kind === "review" ? "Nothing due yet. Nice." : kind === "drill" ? "No tricky words to fix right now. Nice." : "Learn a lesson first."); return go(`/c/${id}`); }
    if (LESSONISH) {
      // Exam misses work like a daily lesson: each word's card then a quick check, then a mixed recap.
      // Get one wrong and its card comes back with the question asked a different way.
      pool.forEach((k) => { d.seen.add(k.id); steps.push({ t: "teach", k, again: kind !== "custom" }, { t: "check", k }); });
      shuffle([...pool]).forEach((k) => steps.push({ t: "recap", k }));
    } else shuffle(pool).forEach((k, i) => steps.push({ t: i % 2 ? "recap" : "check", k }));
  }

  // Round state. Lessons are saved on this device so you can pick up where you left off.
  setCurClass(id);
  const KEY = mode === "learn" ? `sm-sess-${id}-${lesson.n}` : null;
  let S = { i: 0, results: {}, tbResults: {}, missed: [], xp: 0, xpSent: 0, sent: [], counted: false, combo: 0, best: 0, right: 0, asked: 0 };
  const persist = () => KEY && store.set(KEY, { ...S, day: T, steps: steps.map((st) => ({ t: st.t, id: st.k.id, again: !!st.again, retry: !!st.retry, tb: !!st.tb, def: !!st.def })) });
  const saved = KEY && store.get(KEY, null);
  const usable = saved && saved.steps?.every((st) => byId[st.id]) && daysBetween(saved.day, T) <= 7 && saved.i > 0 && saved.i < saved.steps.length;

  // Results not yet sent to the server (so quitting then finishing never double-counts).
  function pending() {
    const out = [];
    for (const [cid, ok] of Object.entries(S.results)) if (!S.sent.includes(cid)) out.push({ card_id: cid, ok, mode });
    for (const [cid, ok] of Object.entries(S.tbResults)) if (!S.sent.includes("tb:" + cid)) out.push({ card_id: cid, ok, mode: "review", tb: true });
    return out;
  }
  const markSent = (list) => list.forEach((r) => S.sent.push(r.tb ? "tb:" + r.card_id : r.card_id));

  function frame(inner, label) {
    const pct = Math.round((S.i / steps.length) * 100);
    app.innerHTML = `<div class="sess ${mode === "review" && kind === "review" ? "is-review" : ""}">
      <div class="sesstop"><button class="iconbtn" id="x" aria-label="Save and quit">✕</button>
        <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <span class="combo">${S.combo >= 3 ? `🔥${S.combo}` : ""}</span></div>
      ${classTag(d.course)}${label ? `<div class="kicker">${label}</div>` : ""}${inner}</div>`;
    window.scrollTo(0, 0); // every new question starts at the top, progress bar in view
    $("x").onclick = quit;
  }
  // Leaving the app mid-lesson (texting, switching apps): save your spot and send what you answered right away.
  const sessHash = location.hash;
  const onHide = () => {
    if (location.hash !== sessHash) return document.removeEventListener("visibilitychange", onHide);
    if (document.visibilityState !== "hidden" || S.i === 0) return;
    persist();
    const list = pending(), xp = S.xp - S.xpSent;
    if (!list.length && !xp) return;
    markSent(list); S.xpSent = S.xp; persist();
    const body = { course_id: id, kind: mode === "learn" ? "lesson" : "review", results: list.map(({ tb, ...r }) => r), xp, counts: false, round_id: uid() };
    if (GUEST) return postStudy(body).catch(() => {});
    const q = store.get("sm-outbox", []); q.push({ body, day: T }); store.set("sm-outbox", q); // kept on the phone first, sent next
    flushOutbox();
  };
  document.addEventListener("visibilitychange", onHide);
  // Review before a lesson: "warmed up?" jumps to the lesson, keeping what you answered.
  const warmN = kind === "review" ? store.get(`sm-warmup-${id}-${todayStr()}`, null) : null;
  const warmBtn = () => (warmN ? `<button class="btn ghost small warmskip" id="warm-go">Feeling warmed up? Skip to Lesson ${warmN} →</button>` : "");
  const warmHash = location.hash;
  if (warmN) document.addEventListener("click", async function warm(e) {
    if (location.hash !== warmHash) return document.removeEventListener("click", warm); // left this review
    if (!e.target.closest || !e.target.closest("#warm-go")) return;
    document.removeEventListener("click", warm);
    if (S.i > 0) { const list = pending(), xp = S.xp - S.xpSent; if (list.length || xp) { try { await postStudy({ course_id: id, kind: "review", results: list.map(({ tb, ...r }) => r), xp, counts: false }); markSent(list); S.xpSent = S.xp; } catch {} } saveMissed(d, S.missed, []); }
    store.del(`sm-warmup-${id}-${todayStr()}`); store.set(`sm-straight-${id}-${todayStr()}`, true); if (KEY) store.del(KEY);
    await loadMe().catch(() => {});
    go(`/s/${id}/next`);
  });
  async function quit() {
    if (S.i === 0) return go(`/c/${id}`);
    const list = pending(), frac = S.i / steps.length, counts = frac >= COUNTS_AT && !S.counted;
    const xp = S.xp - S.xpSent;
    if (kind === "review" && frac >= COUNTS_AT) store.set(`sm-straight-${id}-${todayStr()}`, true);
    if (list.length || xp || counts) {
      try { await postStudy({ course_id: id, kind: mode === "learn" || kind === "drill" ? "lesson" : "review", drill: kind === "drill" && counts, results: list.map(({ tb, ...r }) => r), xp, counts }); markSent(list); S.xpSent = S.xp; if (counts) S.counted = true; } catch (e) { toast(e.message); }
    }
    persist();
    saveMissed(d, S.missed, []); // anything you missed so far goes on your missed words, even if you stop early
    await loadMe().catch(() => {});
    toast(counts ? "Saved. That counts for today's streak ✓" : mode === "learn" ? "Saved. Pick up where you left off anytime." : "Saved what you answered.");
    go(`/c/${id}`);
  }
  function next() {
    persist();
    if (S.i >= steps.length) return finish();
    const st = steps[S.i];
    if (st.t === "teach") {
      frame(`${cardView(st.k)}<div class="footbtn"><button class="btn primary block" id="n">${st.again ? "Got it, test me" : "Test me"}</button></div>`,
        st.again ? "One more look" : `New word · ${esc(lesson ? lesson.topic : CUSTOM.get(id)?.name || st.k.topic || "Lesson")}`);
      $("n").onclick = () => { S.i++; next(); };
      return;
    }
    // Multi-term cards: match all of them right after learning, then one at a time (a different one each time).
    // A retry after a miss asks it a different way (definition vs. situation).
    const q = isPair(st.k)
      ? (st.t === "check" && !st.retry ? matchQ(d, st.k) : pairQ(d, st.k, st.def ? "meaning" : undefined))
      : st.def ? (st.t === "check" ? termQ(d, st.k) : meaningQ(d, st.k))
      : st.t === "check" ? meaningQ(d, st.k)
      : hasExample(st.k) && (st.k.scenario || Math.random() < 0.5) ? exampleQ(d, st.k) : termQ(d, st.k);
    const label = (st.tb ? `Throwback · from Lesson ${lessonOf[st.k.id]}` : mode === "learn" ? (st.t === "check" ? "Quick check" : "Recap") : kind === "review" ? `🔁 Review · from Lesson ${lessonOf[st.k.id]}` : kind === "misses" ? (st.t === "check" ? "Quick check · exam miss" : "Recap · exam misses") : kind === "custom" ? (st.t === "check" ? `Quick check · ${CUSTOM.get(id)?.name || "your lesson"}` : `Recap · ${CUSTOM.get(id)?.name || "your lesson"}`) : kind === "drill" ? (st.t === "check" ? "🧠 Quick check · tricky word" : "🧠 Recap · tricky words") : "Practice") + (st.k?.important ? " " + IMPTAG : "");
    if (q.match) return showMatch(q, st, label);
    frame(`<div class="qbody"><p class="prompt">${q.html}</p>
      <div class="opts">${q.opts.map((o, j) => `<button class="opt" data-j="${j}"><span class="k">${"ABCD"[j]}</span><span>${esc(o)}</span></button>`).join("")}</div>
      <button class="btn ghost idk" id="idk">I don't know</button>${warmBtn()}</div><div id="fb"></div>`, label);
    let done = false;
    app.querySelectorAll(".opt").forEach((b) => (b.onclick = () => { if (!done) { done = true; answer(q, st, b); } }));
    $("idk").onclick = () => { if (!done) { done = true; answer(q, st, null); } };
  }
  function showMatch(q, st, label) {
    const pick = q.rows.map(() => null);
    frame(`<div class="qbody"><p class="prompt">Match each one to its term</p>
      <div class="match">${q.rows.map((r, i) => `<div class="mrow" data-i="${i}"><p>${esc(r.clue)}</p>
        <div class="mchips">${q.names.map((n, j) => `<button class="mchip" data-i="${i}" data-j="${j}">${esc(n)}</button>`).join("")}</div></div>`).join("")}</div>
      <button class="btn primary block" id="mcheck" disabled>Check</button>
      <button class="btn ghost idk" id="idk">I don't know</button>${warmBtn()}</div><div id="fb"></div>`, label);
    let done = false;
    const paint = () => {
      app.querySelectorAll(".mchip").forEach((b) => b.classList.toggle("sel", pick[+b.dataset.i] === +b.dataset.j));
      $("mcheck").disabled = pick.some((x) => x === null);
    };
    app.querySelectorAll(".mchip").forEach((b) => (b.onclick = () => {
      if (done) return;
      const i = +b.dataset.i, j = +b.dataset.j;
      pick.forEach((x, r) => { if (x === j && r !== i) pick[r] = null; }); // each term goes with one situation
      pick[i] = j; paint();
    }));
    const grade = (idk) => {
      if (done) return; done = true;
      let all = !idk;
      app.querySelectorAll(".mrow").forEach((row) => {
        const i = +row.dataset.i, right = q.rows[i].ans, ok = !idk && q.names[pick[i]] === right;
        if (!ok) all = false;
        row.classList.add(ok ? "right" : "wrong");
        row.querySelectorAll(".mchip").forEach((b) => { b.disabled = true; if (q.names[+b.dataset.j] === right) b.classList.add("right"); else if (+b.dataset.j === pick[i]) b.classList.add("wrong"); });
      });
      $("mcheck").disabled = true;
      answer(q, st, null, { ok: all, idk });
    };
    $("mcheck").onclick = () => grade(false);
    $("idk").onclick = () => grade(true);
  }
  function answer(q, st, btn, forced) {
    S.asked++;
    const idk = forced ? forced.idk : !btn; // "I don't know" counts as wrong, so the word gets re-taught and comes back
    const ok = forced ? forced.ok : !idk && q.opts[btn.dataset.j] === q.ans, k = st.k;
    const first = !st.retry && !(k.id in (st.tb ? S.tbResults : S.results));
    app.querySelectorAll(".opt").forEach((x) => { if (q.opts[x.dataset.j] === q.ans) x.classList.add("right"); else if (x !== btn) x.classList.add("dim"); x.disabled = true; });
    if (!ok && btn) btn.classList.add("wrong");
    if ($("idk")) $("idk").disabled = true;
    if (ok) { S.combo++; S.best = Math.max(S.best, S.combo); S.right++; S.xp += first ? 10 : 5; chime("good"); buzz(15); petReact(S.combo % 5 === 0 ? "streak" : "good"); }
    else { S.combo = 0; if (!idk) { chime("bad"); buzz([30, 40, 30]); } petReact("bad"); if (!S.missed.includes(k.id)) S.missed.push(k.id); }
    if (st.tb) { if (!(k.id in S.tbResults)) S.tbResults[k.id] = ok; }
    else if ((mode === "learn" || LESSONISH) && st.t === "recap" && !(k.id in S.results)) S.results[k.id] = ok && !S.missed.includes(k.id);
    else if (mode === "review" && !LESSONISH && !(k.id in S.results)) S.results[k.id] = ok;
    if (!ok) {
      // Comes back asked a different way: a definition question after a situation one, and the other way around.
      if ((mode === "learn" || LESSONISH) && !st.tb) steps.splice(Math.min(S.i + 3, steps.length), 0, { t: "teach", k, again: true }, { t: st.t, k, retry: true, def: !st.def });
      else steps.push({ t: st.t === "check" ? "recap" : "check", k, retry: true, tb: st.tb, def: !st.def });
    }
    const praise = S.combo >= 5 ? `${S.combo} in a row!` : ["Nice!", "Correct!", "You got it!", "Yes!"][(Math.random() * 4) | 0];
    $("fb").innerHTML = `<div class="feedback ${ok ? "ok" : "no"}"><h3>${ok ? praise : idk ? "No problem. Here it is" : "Not quite"}</h3>
      ${falseFix(d, q)}${ok ? (k.hook ? `<p class="small">${esc(k.hook)}</p>` : "") : `${btn ? pickedNote(d, q.opts[btn.dataset.j], q.ans) : ""}${isPair(k) ? k.parts.map((p) => `<p class="small"><b>${esc(p.term)}</b>: ${esc(p.simple)}</p>`).join("") : `<p><b>${esc(k.term)}</b>: ${esc(k.simple)}</p>`}${k.confuse ? `<p class="small">${esc(k.confuse)}</p>` : ""}<p class="small muted">It'll come back in a moment.</p>`}
      ${!ok && mode !== "learn" ? `<button class="btn ghost block" id="seecard">📖 See the card</button>` : ""}
      <button class="btn ${ok ? "good" : "bad"} block" id="cont">Continue</button></div>`;
    if ($("seecard")) $("seecard").onclick = () => cardSheet(k, d);
    // The panel is pinned to the bottom of the screen, so nothing scrolls. Leave room under the answers for it.
    const c = $("cont"), fb = app.querySelector(".feedback"); c.focus({ preventScroll: true });
    app.querySelector(".sess").style.paddingBottom = fb.offsetHeight + 16 + "px";
    c.onclick = () => { S.i++; next(); };
  }
  async function finish() {
    S.xp += (mode === "learn" ? 20 : 0) + (S.asked && S.right === S.asked ? 10 : 0);
    // +50 for the lesson that finishes today's goal.
    const g = goalInfo();
    if (mode === "learn" && !g.done && ME.courses.every((x) => !(x.plan?.todayLeft > 0) || (x.id === id && x.plan.todayLeft === 1))) S.xp += 50;
    const accuracy = S.asked ? Math.round((S.right / S.asked) * 100) : 100;
    let list = pending().filter((r) => (kind !== "misses" && kind !== "custom") || isLearned(d, { id: r.card_id }));
    if (mode === "learn") lesson.cards.forEach((k) => { if (!(k.id in S.results) && !S.sent.includes(k.id)) list.push({ card_id: k.id, ok: false, mode }); });
    if (kind === "misses") MISSES.del(id);
    // Just reviewed this class: don't ask "Review first?" again before today's lessons.
    if (kind === "review") { store.del(`sm-warmup-${id}-${todayStr()}`); store.set(`sm-straight-${id}-${todayStr()}`, true); }
    if (KEY) store.del(KEY);
    const tbCount = Object.keys(S.tbResults).length;
    const r = await saveRound({ course_id: id, kind: mode === "learn" || kind === "drill" ? "lesson" : "review", drill: kind === "drill", results: list.map(({ tb, ...x }) => x), xp: S.xp - S.xpSent, counts: !S.counted });
    saveMissed(d, S.missed, []);
    let nav = null;
    if (kind === "custom") {
      const cl = CUSTOM.get(id) || {}, nx = (cl.rest || [])[0], imp = cl.back === "important";
      nav = { back: imp ? `/important/${id}` : `/lessons/${id}`, backLabel: imp ? "⭐ Back to Important" : "📖 Back to lessons",
        next: nx ? { label: `Next: ${nx.name}`, run: () => startCustom(id, nx.ids, nx.name, { back: cl.back, rest: cl.rest.slice(1) }) } : null };
    } else if (kind === "lesson" && Date.now() - (store.get("sm-lessonback-" + id, 0) || 0) < 6 * 3600e3) {
      store.del("sm-lessonback-" + id);
      const nl = d.lessons[+num];
      nav = { back: `/lessons/${id}`, backLabel: "📖 Back to lessons", next: nl ? { label: `Next: Lesson ${nl.n} · ${nl.topic}`, run: () => { store.set("sm-lessonback-" + id, Date.now()); go(`/s/${id}/lesson/${nl.n}`); } } : null };
    }
    celebrate(r, { nav,
      xp: S.xp, accuracy, best: S.best, after: mode,
      text: kind === "drill" ? (() => { const n = new Set(steps.map((x) => x.k.id)).size, cc = ME.courses.find((x) => x.id === id), left = cc?.plan.drill?.left ?? 0;
        return `You worked on ${plural(n, "tricky word")}. ${S.right} of ${S.asked} right. ${left ? `${plural(left, "tricky word")} left to fix. Once you really know one, it's off the list.` : "No tricky words left to fix. 🎉"}`; })() : kind === "misses" ? `You re-learned ${plural(new Set(steps.map((x) => x.k.id)).size, "word")} from your practice exam. ${S.right} of ${S.asked} right.` : kind === "custom" ? `${esc(CUSTOM.get(id)?.name || "Your lesson")}: ${plural(new Set(steps.map((x) => x.k.id)).size, "word")}. ${S.right} of ${S.asked} right.` : mode === "learn" ? `You learned ${plural(lesson.cards.length, "new word")} in ${esc(lesson.topic)}${tbCount ? ` and refreshed ${plural(tbCount, "older one")}` : ""}.` : `${S.right} of ${S.asked} right.`,
      title: mode === "learn" || LESSONISH ? "Lesson complete!" : "Round complete!",
    });
  }

  // Words due for review? Offer a quick review before the new lesson (once a day per subject if you say no).
  const dueNow = d.cards.filter((k) => isLearned(d, k) && d.progress[k.id].due <= T).length;
  const straightKey = `sm-straight-${id}-${T}`;
  if (!usable && mode === "learn" && dueNow >= 3 && !store.get(straightKey, false) && !reviewSkipped(id)) {
    const el = sheet(`<div class="revask"><span class="revbadge">🔁 Review</span>
      <h2>Review first?</h2>
      <p class="muted">${plural(dueNow, "word")} from earlier lessons ${dueNow > 1 ? "are" : "is"} due. A quick review (about ${reviewMins(dueNow)} min) locks them in before you add new ones.</p>
      <button class="btn rev block" id="ra-rev">🔁 Review ${plural(Math.min(12, dueNow), "word")} first</button>
      <button class="btn block" id="ra-go">Go straight to Lesson ${lesson.n}</button></div>`);
    el.querySelector("#ra-rev").onclick = () => { el.remove(); store.set(`sm-warmup-${id}-${T}`, lesson.n); go(`/s/${id}/review`); };
    el.querySelector("#ra-go").onclick = () => { el.remove(); store.set(straightKey, true); next(); };
    return;
  }
  if (usable) {
    const el = sheet(`<h2>Pick up where you left off?</h2><p class="muted">You got ${Math.round((saved.i / saved.steps.length) * 100)}% through Lesson ${lesson.n}: ${esc(lesson.topic)}.</p>
      <button class="btn primary block" id="rs-go">Continue</button><button class="btn block" id="rs-new">Start over</button>`);
    el.querySelector("#rs-go").onclick = () => {
      el.remove();
      const { steps: ss, day, ...rest } = saved;
      S = { ...S, ...rest };
      steps = ss.map((st) => ({ t: st.t, k: byId[st.id], again: st.again, retry: st.retry, tb: st.tb, def: st.def }));
      next();
    };
    el.querySelector("#rs-new").onclick = () => { el.remove(); store.del(KEY); next(); };
  } else next();
});

// The 🔥 streak only lights from a lesson. When you have no lessons planned (all classes in review or finished),
// reviews, cram and practice exams light it instead. Games never do.
const reviewKeepsStreak = () => plannedToday() === 0;
async function saveRound(body) {
  if (body.streak === undefined) body.streak = body.kind === "lesson" || reviewKeepsStreak();
  const T = todayStr(), g0 = goalInfo(), before = { goalDone: g0.done, lit: ME.user.last_study_day === T }, xp0 = ME.user.xp || 0;
  let saved = null;
  try { saved = await postStudy(body); } catch (e) { toast(e.message); }
  if (saved) { ME.user = { ...ME.user, ...saved.user }; ME.today = saved.today; }
  else if (!GUEST) {
    ME.user.xp += body.xp;
    if (body.counts !== false && body.streak !== false) {
      ME.today.rounds++; if (body.kind === "lesson") ME.today.lessons = (ME.today.lessons || 0) + 1; else ME.today.reviews = (ME.today.reviews || 0) + 1;
      if (!before.lit) { ME.user.streak = (ME.user.streak || 0) + 1; ME.user.last_study_day = T; }
    }
    toast("Saved on this phone. It'll sync when you're back online.");
  }
  try { await loadMe(); } catch {}
  // Your Maniac grows on any day you study: a lesson, review, cram, practice exam or a game all count (once a day).
  if ((saved || GUEST) && (body.xp > 0 || body.counts !== false)) petGrowDay();
  const r0 = rankOf(xp0), r1 = rankOf(ME.user.xp);
  if (r1.idx > r0.idx) queueOverlay(() => sleepMs(1400).then(() => rankOverlay(r1, { newTier: r1.tier > r0.tier })));
  return { ...before, used_freeze: saved?.used_freeze || 0, earned_freeze: !!saved?.earned_freeze };
}
function celebrate(before, { xp, accuracy, best, text, title, after, nav }) {
  const G = goalInfo(), goalHit = !before.goalDone && G.done, streakUp = !before.lit && ME.user.last_study_day === todayStr();
  const emoji = goalHit ? "🏆" : streakUp ? "🔥" : accuracy === 100 ? "🎯" : "⭐";
  const head = goalHit ? "Daily goal complete!" : streakUp ? `${ME.user.streak}-day streak!` : title;
  const extra = before.used_freeze ? `<div class="notice">❄️ A streak freeze covered the day you missed. Your streak is safe.</div>` : before.earned_freeze ? `<div class="notice ok">❄️ <b style="display:inline">You earned a streak freeze!</b> It'll save your streak if you ever miss a day.</div>` : "";
  const due = ME.courses.reduce((a, c) => a + (reviewSkipped(c.id) ? 0 : c.due), 0), reviewed = (ME.today.reviews || 0) > 0;
  // Lessons left today come first: the big button takes you to the next one (often another class).
  // Only once today's goal is done do we offer a review of the class you just studied, as a bonus.
  const curC = ME.courses.find((c) => c.id === curClass());
  const revC = after === "learn" && G.done && curC && curC.due > 0 && !reviewSkipped(curC.id) ? curC : null;
  const nn = upNext();
  app.innerHTML = `<div class="sess"><div class="cele fin">
    ${myPet() && petMode() !== "off" ? `<div class="cele-pet">${petSVG(myPet(), { size: 96, mood: "happy" })}</div>` : `<div class="big-emoji">${emoji}</div>`}<h1>${head}</h1>
    <p class="muted">${text} ${best >= 3 ? `Best run: ${best} in a row.` : ""}</p>
    <div class="tiles"><div class="tile xp"><b id="xpn">0</b><span>XP</span></div><div class="tile fl"><b>${ME.user.streak}</b><span>Streak</span></div><div class="tile acc"><b>${accuracy}%</b><span>Correct</span></div></div>
    ${xp > 0 ? `<p class="coinsline">🪙 +${after === "learn" ? Math.round(xp / 2) : xp} coins for the shop</p>` : ""}
    ${extra}
    <div class="todaybox">
      <div class="${G.done ? "ok" : ""}"><span>${G.done ? "✅" : "⬜"}</span><b>Daily goal</b><span class="grow"></span>${Math.min(G.did, G.goal)} of ${plural(G.goal, G.unit)}${G.bonus ? ` <span class="pill acc">+${G.bonus} bonus</span>` : ""}</div>
      <div class="${reviewed || !due ? "ok" : ""}"><span>${reviewed ? "✅" : due ? "⬜" : "✅"}</span><b>Reviews</b><span class="grow"></span>${reviewed ? "Done today" : due ? `${due} words waiting` : "Nothing due"}</div>
    </div>
    <p class="muted small">${G.done ? "Today's goal is done. Anything more is a bonus that puts you ahead." : `${plural(G.goal - G.did, "more " + G.unit)} to hit today's goal.`}</p>
  </div>${nav ? `<div class="footbtn stack">
    ${nav.next ? `<button class="btn primary block big" id="nav-next">▶ ${esc(nav.next.label)}</button>` : ""}
    <a class="btn ${nav.next ? "" : "primary"} block" href="#${nav.back}">${nav.backLabel}</a><a class="btn ghost block" href="#/">Done for now</a></div></div>` : `<div class="footbtn stack">
    ${revC ? `<button class="btn rev block big" id="go-rev">🔁 Review ${plural(Math.min(12, revC.due), "word")} now<span>${esc(revC.name)} · about ${reviewMins(revC.due)} min</span></button>` : ""}
    <button class="btn ${revC ? "" : "primary"} block" id="more">${G.done ? "Do a bonus round" : `Next ${G.unit} (${G.goal - G.did} to go)`}${nn && !G.done ? `<span class="btn-sub">${esc(nn.c.name)}${nn.k === "next" && nn.c.next ? ` · Lesson ${nn.c.next.n}` : ""}</span>` : ""}</button><a class="btn ghost block" href="#/">Done for now</a></div></div>`}`;
  countUp($("xpn"), xp); chime("win"); buzz([20, 60, 20, 60, 40]); confetti(goalHit || streakUp ? 1.6 : 0.8);
  if (nav) { if (nav.next) $("nav-next").onclick = nav.next.run; return; }
  $("more").onclick = () => startBest();
  if (revC) $("go-rev").onclick = () => go(`/s/${revC.id}/review`);
}

// Mix of words for Rapid fire and games: about 60% from your weak words (missed, tricky, shaky, due),
// 40% from everything else, so you keep seeing ALL your words, not just the hard ones.
// Words shown recently in games / Rapid fire (per class), so the next round moves on to OTHER words
// instead of repeating the same ones. Once you've been through most of the class, it starts over.
const shownKey = (d) => "sm-shown-" + d.course.id;
function markShown(d, ks) {
  const ids = ks.filter(Boolean).map((k) => k.id), cap = Math.max(20, Math.round(d.cards.length * 0.7));
  store.set(shownKey(d), [...store.get(shownKey(d), []).filter((x) => !ids.includes(x)), ...ids].slice(-cap));
}
function mixPick(d, n, list = d.cards) {
  const T = todayStr(), missed = new Set(missedList(d));
  // Weak = missed, "Know it" score 6 or lower, or time to see it again. The rest go oldest-seen first, so every word comes up.
  const weak = (k) => { const p = d.progress[k.id]; return missed.has(k.id) || (p?.learned_at && ((know(d, k) ?? 0) <= 6 || needsRetest(p, T) || (p.due && p.due <= T))); };
  const seen = (k) => d.progress[k.id]?.last_seen || d.progress[k.id]?.learned_at || "";
  // Recently shown words go to the back (the more recent, the further back), plus some randomness.
  const shown = store.get(shownKey(d), []), rec = Object.fromEntries(shown.map((x, i) => [x, (i + 1) / shown.length]));
  const jitter = (arr, f) => arr.map((k) => [f(k) + (rec[k.id] ? 8 + rec[k.id] * 8 : 0) + Math.random() * 3, k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const w = jitter(list.filter(weak), (k) => need(d, k) / 3);
  const r = jitter(list.filter((k) => !weak(k)), (k) => { const s = seen(k); return s ? -daysBetween(s, T) / 2 : -5; }), out = [];
  while (out.length < n && (w.length || r.length)) out.push((w.length && (Math.random() < 0.6 || !r.length) ? w : r).shift());
  return out;
}
// "Random": any word, shuffled. Words you just saw go to the back so it keeps moving through the WHOLE set
// instead of repeating the same ones (once you've seen most of them, it starts over).
function randomPick(d, n, list) {
  const shown = store.get(shownKey(d), []), at = Object.fromEntries(shown.map((x, i) => [x, i + 1]));
  const fresh = shuffle(list.filter((k) => !at[k.id])), old = list.filter((k) => at[k.id]).sort((a, b) => at[a.id] - at[b.id]);
  return fresh.concat(old).slice(0, n);
}
// Games: "hard" = your hardest words first (missed, then lowest score, then not learned yet);
// "mix" = every word using the normal mix (mostly weak words, rotating through all the others).
const gameWordsKey = (id) => "sm-gwords-" + id;
function gamePick(d, n, list) {
  if (store.get(gameWordsKey(d.course.id), "mix") !== "hard") { const r = randomPick(d, n, list); markShown(d, r); return r; }
  const missed = new Set(missedList(d)), shown = store.get(shownKey(d), []), recent = new Set(shown.slice(-6));
  const rank = (k) => (missed.has(parentId(k)) ? -10 : 0) + (isLearned(d, k) ? need(d, k) : 25) + (recent.has(k.id) ? 2 : 0) + Math.random() * 1.2;
  return list.map((k) => [rank(k), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, n);
}
// When you pick a wrong answer: what YOUR pick actually means, so you can see the difference.
// Works when the pick is a word (shows its meaning) or a meaning (shows which word it belongs to).
const normTxt = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function whatPicked(d, picked, right) {
  const t = normTxt(picked); if (!t || t === "true" || t === "false" || normTxt(right) === t) return null;
  for (const k of d.cards) for (const c of isPair(k) ? k.parts.map((p) => ({ ...p, card: k })) : [{ ...k, card: k }]) {
    const names = [c.term, c.full, c.full && `${c.term} (${c.full})`, c.full && `${c.full} (${c.term})`].filter(Boolean).map(normTxt);
    if (names.includes(t)) return { term: c.term, simple: c.simple, isWord: true };
    if ([c.simple, c.answer, c.simple && maskTerm(c.simple, c.card), c.answer && maskTerm(c.answer, c.card)].filter(Boolean).map(normTxt).includes(t)) return { term: c.term, simple: c.simple, isWord: false };
  }
  return null;
}
function pickedNote(d, picked, right) {
  const w = whatPicked(d, picked, right); if (!w) return "";
  return `<p class="small picknote">✗ ${w.isWord ? `You picked <b>${esc(w.term)}</b>. That means: ${esc(w.simple)}` : `The answer you picked is the meaning of <b>${esc(w.term)}</b>.`}</p>`;
}
const maskTerm = (text, k) => {
  const names = [k.term, k.full].filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return String(text || "").replace(new RegExp(`\\b(${names.join("|")})\\b`, "gi"), "____");
};

// ---------- Missed words: see the list first, read any card, remove any, then drill ----------
// ---------- 🔥 Hard words: everything you've gotten wrong, hardest first, with levels (was Missed + Tricky) ----------
const HARD_ICON = { vhard: "🔴", hard: "🟠", getting: "🟡", gotit: "🟢" };
function hardList(d) {
  const T = todayStr(), ms = new Set(missedList(d)), order = { vhard: 0, hard: 1, getting: 2, gotit: 3 };
  return d.cards.map((k) => { const pr = d.progress[k.id], lv = hardLevel(pr, ms.has(k.id), T); return lv ? { k, lv, m: mastery(pr, T), wrong: pr?.wrong_count || 0, missed: ms.has(k.id) } : null; })
    .filter(Boolean).sort((a, b) => order[a.lv] - order[b.lv] || (a.m ?? -1) - (b.m ?? -1) || b.wrong - a.wrong);
}
route(/^\/missed\/([\w-]+)$/, (id) => { history.replaceState(null, "", "#/hard/" + id); render(); });
route(/^\/hard\/([\w-]+)$/, async (id) => {
  let d;
  try { d = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  setCurClass(id);
  let filt = store.get("sm-hard-filt", "all");
  const draw = () => {
    const all = hardList(d), cnt = (lv) => all.filter((x) => x.lv === lv).length;
    if (filt !== "all" && !cnt(filt)) filt = "all";
    const list = filt === "all" ? all.filter((x) => x.lv !== "gotit") : all.filter((x) => x.lv === filt);
    const chip = (lv, label) => `<button type="button" class="ochip ${filt === lv ? "on" : ""}" data-f="${lv}">${label}</button>`;
    app.innerHTML = `${topbar(location.hash.includes("from=c") ? "/c/" + id : "/study/" + id)}<div class="stack">
      <div>${classTag(d.course)}<div class="kicker" style="color:var(--bad)">🔥 Hard words</div><h1 style="margin-top:4px">Your hardest words</h1>
        <p class="muted small" style="margin:2px 0 0">${all.length ? "Every word you've gotten wrong, hardest first. Levels update as you practice." : "Nothing here yet. Words you get wrong show up here with how hard they are for you."}</p></div>
      ${all.length ? `<div class="ochips hardchips">${chip("all", `All <b>${all.length - cnt("gotit")}</b>`)}${["vhard", "hard", "getting", "gotit"].filter(cnt).map((lv) => chip(lv, `${HARD_ICON[lv]} ${HARD_LEVELS[lv]} <b>${cnt(lv)}</b>`)).join("")}</div>
        ${list.length ? `<button class="btn primary block" id="h-drill">🎯 Drill ${list.length === 1 ? "this word" : `these ${Math.min(30, list.length)}`}${list.length > 30 ? " hardest" : ""}</button>` : ""}
        <div class="stack" style="gap:8px">${list.map((x) => `<div class="gmiss pick hardrow">
          <button type="button" class="gword" data-card="${x.k.id}"><span class="hlv ${x.lv}">${HARD_ICON[x.lv]} ${HARD_LEVELS[x.lv]}${x.k.important ? " · ⭐" : ""}</span><b>${esc(x.k.term)}</b><span>${esc(x.k.simple)}</span>
            <span class="hmeta">${x.wrong ? `Wrong ${x.wrong}×` : "Missed on a test"}${x.m != null ? ` · Know it ${x.m}/10` : ""}</span></button>
          ${x.missed ? `<button type="button" class="mrm" data-rm="${x.k.id}" aria-label="I know ${esc(x.k.term)} now">I know it</button>` : ""}</div>`).join("")}</div>`
      : `<a class="btn block" href="#/study/${id}">Back to Study &amp; Games</a>`}
    </div>`;
    app.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => { filt = b.dataset.f; store.set("sm-hard-filt", filt); draw(); }));
    app.querySelectorAll("[data-card]").forEach((b) => (b.onclick = () => cardSheet(d.cards.find((k) => k.id === b.dataset.card), d)));
    const dr = app.querySelector("#h-drill");
    if (dr) dr.onclick = () => { store.set("sm-hard-pick-" + id, list.slice(0, 30).map((x) => x.k.id)); go(`/cram/${id}/hard`); };
    app.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => {
      const cid = b.dataset.rm, k = d.cards.find((x) => x.id === cid);
      await saveMissed(d, [], [cid]); draw();
      toast(`${k ? k.term : "Word"}: off your missed list. It stays here until you know it well.`);
    }));
  };
  draw();
});

// The Study & Games buttons. Same grid on the Study & Games screen and on each class page.
function studyGrid(c, n) {
  const id = c.id;
  const opt = (href, cls, icon, title, sub, badge) => `<a class="needopt ${cls}" href="#${href}"><span class="no-icon" aria-hidden="true">${icon}</span><div class="grow"><b>${title}</b><span>${sub}</span></div>${badge ? `<span class="no-badge">${badge}</span>` : `<span class="go-arrow">›</span>`}</a>`;
  // one grid, no gaps: Review + Lessons always end as a pair; if the rest is an odd number, the study guide goes full width
  const r = (c.due || 0) + (c.retest || 0);
  const list = [
    opt(`/cram/${id}/rapid`, "o-cram" + (n !== null && n <= 7 ? " hot" : ""), "⚡", n !== null && n >= 0 && n <= 7 ? `Exam ${n ? `in ${plural(n, "day")}` : "today"}? Cram` : "Cram", "Rapid fire on your weak words, plus the rest"),
    opt(`/cards/${id}`, "o-cards", "🃏", "Flashcards", store.get(fcKey(id), null) ? "Pick up where you left off" : "Flip, then got it or still learning"),
    opt(`/games/${id}`, "o-speed", "🎮", "Games", "Fun games to help you remember your words"),
    opt(`/exam/${id}`, "o-exam", "📝", "Practice exam", "Like the real test, with a score"),
    opt(`/open/${id}`, "o-open", "✍️", "Open-ended", "Answer exam questions in your own words"),
    opt(`/more/${id}`, "o-more", "➕", "More practice", "More questions or words, the way you want"),
    c.important ? opt(`/important/${id}`, "o-imp", "⭐", "Important", "What your teacher said matters", c.important) : "",
    c.hard ? opt(`/hard/${id}`, "o-miss", "🔥", "Hard words", "Hardest first, with levels", c.hard) : "",
    opt(`/add/${id}/cram`, "o-add", "📥", "Add last-minute notes", "Forgot some notes? Add them and cram"),
  ].filter(Boolean);
  list.push(opt(`/guide/${id}`, "o-guide" + (list.length % 2 === 0 ? " wide" : ""), "🖨️", "Study guide", "Print it, or save a PDF or Word file"));
  list.push(opt(r ? `/s/${id}/review/all` : `/cram/${id}/rapid`, "o-rev", "🔁", "Review", r ? `${plural(r, "word")} due, weakest first` : "Nothing due now. Opens rapid fire", r || ""));
  list.push(opt(`/lessons/${id}`, "o-lessons", "📖", "Lessons", "Pick words and do a quick lesson, anytime"));
  return `<div class="needgrid nofill">${list.join("")}    </div>`;
}
// ---------- 📖 Lessons anytime: make a quick lesson from words you pick, your saved ones, or redo a class lesson ----------
// Same as a daily lesson (see the card, quick check, recap). Your own lessons don't change your daily plan.
const CUSTOM = { get: (id) => store.get("sm-customlesson-" + id, null), set: (id, v) => store.set("sm-customlesson-" + id, v) };
const startCustom = (id, ids, name, extra = {}) => { CUSTOM.set(id, { ids, name, back: "lessons", rest: [], ...extra }); go(`/s/${id}/custom`); };
const impChunksOf = (cards) => { const imp = cards.filter((k) => k.important), out = []; for (let i = 0; i < imp.length; i += 8) out.push(imp.slice(i, i + 8)); return out; };
route(/^\/lessons\/([\w-]+)$/, async (id) => {
  setCurClass(id);
  let d, saved = []; const here = location.hash;
  try { d = await loadCourse(id); saved = (await api(`/fc/${id}`)).lessons || []; } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here) return;
  const byId = new Map(d.cards.map((k) => [k.id, k])), sel = [], MAX = 15;
  const hard = hardList(d).filter((h) => h.lv === "vhard" || h.lv === "hard").map((h) => h.k);
  let tab = store.get("sm-lessons-tab2", "class"), q = "", impOnly = store.get("sm-lessons-imp-" + id, false) && d.cards.some((k) => k.important);
  store.del("sm-lessons-imp-" + id); if (impOnly) tab = "make";
  const saveLessons = async () => { try { saved = (await api(`/fc/${id}/lessons`, { method: "POST", body: { lessons: saved } })).lessons; } catch (e) { toast(e.message); } };
  const pickSet = (list) => { sel.length = 0; list.slice(0, MAX).forEach((k) => sel.push(k.id)); draw(); };
  const draw = () => {
    if (location.hash !== here) return;
    const shown = d.cards.filter((k) => (!impOnly || k.important) && (!q || `${k.term} ${k.topic || ""}`.toLowerCase().includes(q.toLowerCase())));
    const tabs = [["class", "📚 Class lessons"], ["saved", `📝 Saved${saved.length ? ` (${saved.length})` : ""}`], ["make", "✏️ Make one"]];
    const row = (attrs, icon, title, sub, extra = "") => `<div class="plrow"><button type="button" class="plgo" ${attrs}><span class="no-icon">${icon}</span><span class="grow"><b>${title}</b><small>${sub}</small></span><span class="go-arrow">›</span></button>${extra}</div>`;
    let body = "";
    if (tab === "make") body = `
      <div class="lstep"><b>1. Pick the words</b> <span class="muted small">(up to ${MAX})</span></div>
      ${impOnly ? `<div class="notice">⭐ Showing only your important words. <button type="button" class="linkbtn" id="pl-allw">Show all words</button></div>` : ""}
      <div class="ochips">
        ${d.cards.some((k) => k.important) ? `<button type="button" class="ochip" data-qp="imp">⭐ My important words</button>` : ""}
        ${hard.length ? `<button type="button" class="ochip" data-qp="hard">🔥 My hard words</button>` : ""}
        <button type="button" class="ochip" data-qp="rand">🎲 8 random</button>
        ${sel.length ? `<button type="button" class="ochip" data-qp="clear">✕ Clear</button>` : ""}</div>
      <input id="pl-q" type="search" placeholder="🔍 Search your words" value="${esc(q)}">
      <div class="lchips">${[...new Set(shown.map((k) => k.topic || "General"))].map((t) => `<div class="wtopic">${esc(t)}</div><div class="lchipwrap">${shown.filter((k) => (k.topic || "General") === t).map((k) => `<button type="button" class="lchip ${sel.includes(k.id) ? "on" : ""}" data-pw="${esc(k.id)}">${sel.includes(k.id) ? "✓ " : ""}${esc(k.term)}${k.important ? " ⭐" : ""}</button>`).join("")}</div>`).join("") || `<p class="muted small">No words match.</p>`}</div>
      <div class="lsticky"><div class="grow"><b>${sel.length ? plural(sel.length, "word") : "No words yet"}</b><small>${sel.length ? sel.slice(0, 4).map((x) => esc(byId.get(x)?.term || "")).join(", ") + (sel.length > 4 ? "…" : "") : "Tap words above"}</small></div>
        <button class="btn" id="pl-save" ${sel.length ? "" : "disabled"}>💾 Save</button><button class="btn primary" id="pl-start" ${sel.length ? "" : "disabled"}>Start ▶</button></div>`;
    if (tab === "saved") body = saved.length ? saved.map((l, i) => { const ws = l.ids.map((x) => byId.get(x)).filter(Boolean);
        return ws.length ? row(`data-sv="${i}"`, "📝", esc(l.name), `${plural(ws.length, "word")}: ${ws.map((k) => esc(k.term)).join(", ")}`, `<button type="button" class="xbmenu" data-svx="${i}" aria-label="Delete ${esc(l.name)}">🗑️</button>`) : ""; }).join("")
      : `<div class="card"><p style="margin:0">No saved lessons yet. Go to <b>✏️ Make one</b> (the last tab), pick some words, and tap <b>💾 Save</b> to keep it here.</p></div>`;
    if (tab === "class") body = `<p class="muted small" style="margin:0">Redo any lesson from this class. ✅ = already done.</p>` + d.lessons.map((l) => row(`data-cl="${l.n}"`, lessonDone(d, l) ? "✅" : l.n, `Lesson ${l.n} · ${esc(l.topic)}${l.part ? ` part ${l.part}` : ""}`, l.cards.map((k) => esc(k.term)).join(", "))).join("");
    app.innerHTML = `${topbar(`/study/${id}`)}<div class="stack ${tab === "make" ? "lpad" : ""}">
      <div>${classTag(d.course)}<h1 style="margin-top:6px">📖 Lessons</h1><p class="muted small" style="margin:2px 0 0">A lesson anytime: see each card, quick check, recap.</p></div>
      <div class="seg ltabs">${tabs.map(([v, t]) => `<button type="button" data-tab="${v}" aria-pressed="${tab === v}">${t}</button>`).join("")}</div>
      ${body}</div>`;
    const on = (s, f) => { const el = app.querySelector(s); if (el) el.onclick = f; };
    app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; store.set("sm-lessons-tab2", tab); draw(); }));
    app.querySelectorAll("[data-qp]").forEach((b) => (b.onclick = () => { const v = b.dataset.qp; if (v === "clear") { sel.length = 0; return draw(); } pickSet(v === "imp" ? d.cards.filter((k) => k.important) : v === "hard" ? hard : shuffle([...d.cards]).slice(0, 8)); }));
    const qi = app.querySelector("#pl-q"); if (qi) qi.oninput = () => { q = qi.value; const pos = qi.selectionStart, y = scrollY; draw(); scrollTo(0, y); const n = app.querySelector("#pl-q"); n.focus(); n.setSelectionRange(pos, pos); };
    app.querySelectorAll("[data-pw]").forEach((b) => (b.onclick = () => { const x = b.dataset.pw, i = sel.indexOf(x); if (i >= 0) sel.splice(i, 1); else if (sel.length >= MAX) return toast(`Max ${MAX} words in one lesson.`); else sel.push(x); const y = scrollY; draw(); scrollTo(0, y); }));
    on("#pl-allw", () => { impOnly = false; draw(); });
    on("#pl-start", () => startCustom(id, [...sel], impOnly ? "Important words" : "Your lesson"));
    on("#pl-save", async () => {
      const name = (prompt("Name this lesson:", `My lesson ${saved.length + 1}`) || "").trim(); if (!name) return;
      saved = [...saved, { name, ids: [...sel] }]; sel.length = 0; await saveLessons(); tab = "saved"; store.set("sm-lessons-tab2", tab); toast("Saved."); draw();
    });
    app.querySelectorAll("[data-sv]").forEach((b) => (b.onclick = () => { const i = +b.dataset.sv, l = saved[i]; startCustom(id, l.ids.filter((x) => byId.has(x)), l.name, { rest: saved.slice(i + 1).map((x) => ({ name: x.name, ids: x.ids.filter((y) => byId.has(y)) })).filter((x) => x.ids.length) }); }));
    app.querySelectorAll("[data-svx]").forEach((b) => (b.onclick = async () => { const l = saved[+b.dataset.svx]; if (!confirm(`Delete "${l.name}"?`)) return; saved = saved.filter((x) => x !== l); await saveLessons(); draw(); }));
    app.querySelectorAll("[data-cl]").forEach((b) => (b.onclick = () => { store.set("sm-lessonback-" + id, Date.now()); go(`/s/${id}/lesson/${b.dataset.cl}`); }));
  };
  draw();
});
// ---------- ➕ More practice questions (or words) ----------
// Simple on purpose: the prompt is ready, you copy it into the AI chat that has your notes, say what you want there
// (as specific as you like), and paste the reply back. Each add is its own named batch for the practice exam.
function morePrompt(raw, what) {
  const hard = new Set(hardList(raw).filter((h) => h.lv === "vhard" || h.lv === "hard").map((h) => h.k.id));
  const line = (k) => `- ${k.topic ? `[${k.topic}] ` : ""}${k.term}${isPair(k) ? ` (covers: ${k.parts.map((p) => p.term).join(", ")})` : ""}${k.simple || k.definition ? `: ${k.simple || k.definition}` : ""}`;
  const grp = (title, list) => (list.length ? `${title}\n${list.map(line).join("\n")}\n` : "");
  const hardW = raw.cards.filter((k) => hard.has(k.id)), impW = raw.cards.filter((k) => k.important && !hard.has(k.id)), rest = raw.cards.filter((k) => !hard.has(k.id) && !k.important);
  const words = grp("🔥 HARD WORDS (ones I keep missing):", hardW) + grp("⭐ IMPORTANT WORDS (my teacher said these matter):", impW) + grp(hardW.length || impW.length ? "OTHER WORDS:" : "", rest);
  const teacherQs = raw.questions.filter((q) => q.important).slice(0, 40), otherQs = raw.questions.filter((q) => !q.important).slice(-60);
  const qLine = (q) => `- ${String(q.q).slice(0, 160)}${q.important && Array.isArray(q.choices) ? ` (choices: ${q.choices.join(" / ").slice(0, 160)})` : ""}`;
  const topics = [...new Set(raw.cards.map((k) => k.topic).filter(Boolean))];
  const sp = window.STUDY_PROMPT || "", a = sp.indexOf("CARD FIELDS"), b = sp.indexOf("EXAM QUESTIONS");
  const fields = a > 0 && b > a ? sp.slice(a, b).trim() : "";
  const Q = what === "questions";
  return `I study "${raw.course.name}" with an app called Study Mania and I want MORE ${Q ? "practice exam questions" : "words to study"}.

WHAT I WANT: I may say exactly what I want right below this prompt or in my next message (how many, harder, only certain words, a certain style). Follow that EXACTLY, it matters most. If I didn't say, make ${Q ? "20 questions" : "15 new words"}.

Use my notes, slides or study guide if they're in this chat or attached. My words and short meanings are below too.

MY WORDS${hardW.length || impW.length ? " (grouped, so I can ask for only one group)" : ""}:
${words}${teacherQs.length ? `\n⭐ MY TEACHER'S QUESTIONS (real exam style, copy this style, don't repeat them):\n${teacherQs.map(qLine).join("\n")}\n` : ""}${Q && otherQs.length ? `\nQUESTIONS I ALREADY HAVE (don't repeat these):\n${otherQs.map(qLine).join("\n")}\n` : ""}
${Q ? `HOW TO WRITE THE QUESTIONS
- Like a real professor's exam: a short real-life situation or example and "which term is this?", what would happen if..., applying an idea, comparing two close ideas.
- THE ANSWER CHOICES MUST GO TOGETHER: all 4 from the same topic, things a student could actually mix up (usually 4 related terms from my list). Never random unrelated words. It should be hard to pick if you only half-know it.
- All 4 choices about the same length. The right one is NOT the longest. Vary where the right answer is.
- Exactly one correct answer. Double-check it.
- "why": one sentence on why the right answer fits and why the closest wrong one doesn't.
- "topic": one of my topics when it fits: ${topics.join(", ") || "(none yet)"}.
- Make exactly as many as I asked for. Don't stop early.` : `HOW TO WRITE NEW WORDS
- Only terms NOT already in my list (not even reworded). Real terms from this class likely to be on the exam.
- Fill every card field:

${fields}`}

HOW TO REPLY (an app reads it, so the format must be exact)
- ONE code block that starts with \`\`\`json and ends with \`\`\`. Nothing before or after it.
- Valid JSON: straight double quotes, no trailing commas, no line breaks inside text. Inside text use ' instead of ".
\`\`\`json
${Q ? `{"questions":[{"topic":"","question":"","choices":["","","",""],"answer":"exact text of the right choice","why":""}]}` : `{"cards":[{"topic":"","term":"","full":"","definition":"","simple":"","example":"","scenario":"","hook":"","answer":"","traps":["","",""],"confuse":"","related":[],"formula":"","question":"","parts":[]}]}`}
\`\`\``;
}
const batchNames = (qs) => [...new Set(qs.map((q) => q.batch).filter(Boolean))];
route(/^\/more\/([\w-]+)(?:\?.*)?$/, async (id) => {
  setCurClass(id);
  let raw; try { raw = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  const here = location.hash, fromExam = /[?&]from=exam/.test(here);
  let what = /[?&]what=words/.test(here) ? "words" : "questions", batch = "";
  const hardN = hardList(raw).filter((h) => h.lv === "vhard" || h.lv === "hard").length, impN = raw.cards.filter((k) => k.important).length, teachN = raw.questions.filter((q) => q.important).length;
  const topics = [...new Set(raw.cards.map((k) => k.topic).filter(Boolean))];
  const autoName = () => { const used = new Set(batchNames(raw.questions)); let i = used.size + 1, n = `Batch ${i}`; while (used.has(n)) n = `Batch ${++i}`; return n; };
  const say = [
    what === "questions" ? "Make 30 questions" : "Give me 20 new words",
    ...(hardN ? ["Only use my 🔥 hard words"] : []),
    ...(impN ? ["Only use my ⭐ important words"] : []),
    ...(teachN ? ["Make them like my teacher's ⭐ questions"] : []),
    ...(what === "questions" ? ["Only give examples or situations as the questions, and make the answer choices my words", "Make them harder"] : []),
    ...(topics.length > 1 ? [`Only the ${topics[0]} topic`] : []),
  ];
  const draw = () => {
    if (location.hash !== here) return;
    const Q = what === "questions";
    app.innerHTML = `${topbar(fromExam ? `/exam/${id}` : `/study/${id}`)}<div class="stack">
      <div>${classTag(raw.course)}<h1 style="margin-top:6px">${Q ? "Add more questions" : "Add more words"}</h1></div>
      <div class="card stack mstep"><div class="mnum">1</div>
        <b>Copy this prompt</b><span class="muted small">It's ready. It already has all your words${hardN || impN ? ", labeled 🔥 hard and ⭐ important," : ""} and tells the AI how to write good ${Q ? "exam questions" : "cards"}.</span>
        <button class="btn primary block" id="m-copy">📋 Copy prompt</button></div>
      <div class="card stack mstep"><div class="mnum">2</div>
        <b>Paste it into your AI</b>
        <div class="mbig">💬 Paste it into the <b>same AI chat your notes are in</b> (ChatGPT, Claude or Gemini). No chat with your notes? Start a new one and attach them.</div>
        <span class="small"><b>Then say exactly what you want, as specific as you like.</b> For example:</span>
        <ul class="msay">${say.map((t) => `<li>"${esc(t)}"</li>`).join("")}</ul></div>
      <div class="card stack mstep"><div class="mnum">3</div>
        <b>Paste the AI's whole reply here</b>
        <textarea id="m-paste" rows="5" placeholder='It starts with {"${Q ? "questions" : "cards"}":'></textarea>
        ${Q ? `<label class="field" style="font-size:14px">Name these questions <span class="muted small">(you'll pick them by name on the practice exam)</span><input id="m-batch" value="${esc(batch || autoName())}" maxlength="40"></label>` : ""}
        <button class="btn primary block" id="m-add">Add them</button></div>
      <button class="linkbtn" id="m-switch" style="align-self:center">${Q ? "Want more words to study instead?" : "Want more exam questions instead?"}</button>
    </div>`;
    const bn = app.querySelector("#m-batch"); if (bn) bn.oninput = () => (batch = bn.value);
    app.querySelector("#m-switch").onclick = () => { what = Q ? "words" : "questions"; draw(); };
    app.querySelector("#m-copy").onclick = async () => { const p = morePrompt(raw, what); try { await navigator.clipboard.writeText(p); toast("Copied! Now paste it into your AI."); } catch { promptSheet(p); } };
    app.querySelector("#m-add").onclick = async (e) => {
      let j; try { j = looseJSON(app.querySelector("#m-paste").value); } catch { return toast("That doesn't look like the AI's reply. Copy the whole reply and paste it here."); }
      const name = (batch || autoName()).trim().slice(0, 40) || autoName();
      if (name.toLowerCase() === "original") return toast("Pick a different name. \"Original\" is your first set of questions.");
      const have = new Set(raw.cards.map((k) => k.term.toLowerCase().trim()));
      const cards = (Array.isArray(j.cards) ? j.cards : []).map(cleanCard).filter((c) => c && !have.has(c.term.toLowerCase().trim()));
      const questions = (Array.isArray(j.questions) ? j.questions : []).map((q) => cleanQuestion({ ...q, batch: name })).filter(Boolean);
      if (!cards.length && !questions.length) return toast("Nothing new found in that reply. Copy the AI's whole reply and paste it here.");
      e.target.disabled = true;
      try { await api(`/courses/${id}/cards`, { method: "POST", body: { cards, questions } }); delete courseCache[id]; await loadMe(); }
      catch (er) { e.target.disabled = false; return toast(er.message); }
      toast(`Added ${[questions.length && plural(questions.length, "question") + ` as "${name}"`, cards.length && plural(cards.length, "new word")].filter(Boolean).join(" and ")}.`);
      if (questions.length) { store.set("sm-exam-batches-" + id, [name]); store.set("sm-exam-only-" + id, "mix"); }
      go(questions.length ? `/exam/${id}` : `/c/${id}`);
    };
  };
  draw();
});
// ---------- Study & Cram: pick the class, then what you need ----------
route(/^\/study$/, () => {
  const cs = ME.courses.filter((c) => c.total).sort((a, b) => (a.exam_date || "9999").localeCompare(b.exam_date || "9999"));
  if (!cs.length) return go("/add");
  if (cs.length === 1) { history.replaceState(null, "", "#/study/" + cs[0].id); return render(); }
  app.innerHTML = `${topbar("/")}<div class="stack">
    <div><div class="kicker" style="color:var(--rev)">Study &amp; Games · 1 of 2</div><h1 style="margin-top:4px">Which class?</h1><p class="muted">Each class keeps its own words and missed list.</p></div>
    ${cs.map((c) => { const n = c.exam_date ? daysUntil(c.exam_date) : null; return `<a class="pickclass" href="#/study/${c.id}" style="--sc:${colorVar(c.color)}">
      <div class="spread"><b><span class="dot"></span>${esc(c.name)}</b>${examText(c) ? `<span class="pill ${n !== null && n <= 7 ? "warn" : ""}">${examText(c)}</span>` : `<span class="pill">No exam set</span>`}</div>
      <div class="pc-stats"><div><b>${c.total}</b><span>words</span></div><div><b style="color:var(--rev)">${c.due || 0}</b><span>due</span></div><div><b style="color:var(--bad)">${c.missed || 0}</b><span>missed</span></div></div>
    </a>`; }).join("")}
    <p class="muted small" style="text-align:center">The class with the closest exam is first.</p>
  </div>`;
});
route(/^\/study\/([\w-]+)$/, (id) => {
  const c = ME.courses.find((x) => x.id === id);
  if (!c) return go("/study");
  const multi = ME.courses.filter((x) => x.total).length > 1, n = c.exam_date ? daysUntil(c.exam_date) : null;
  const best = store.get("sm-speed-" + id, 0);
  const opt = (href, cls, icon, title, sub, badge) => `<a class="needopt ${cls}" href="#${href}"><span class="no-icon" aria-hidden="true">${icon}</span><div class="grow"><b>${title}</b><span>${sub}</span></div>${badge ? `<span class="no-badge">${badge}</span>` : `<span class="go-arrow">›</span>`}</a>`;
  app.innerHTML = `${topbar(multi ? "/study" : "/")}<div class="stack">
    <div>${classTag(c)}<div class="kicker" style="color:var(--rev)">Study &amp; Games${multi ? " · 2 of 2" : ""}</div><h1 style="margin-top:4px">What do you need?</h1></div>
    ${c.total - c.learned > 0 && ((n !== null && n >= 0 && n <= 2) || c.plan.phase === "review") ? opt(`/cram/${id}/new`, "o-new hot", "🆕", "New words", "Words you haven't learned yet, newest first. Card first, then a quick quiz", c.total - c.learned) : ""}
    ${studyGrid(c, n)}
  </div>`;
});

// ---------- Flashcards: flip, then "Got it" or "Still learning" ----------
// All the words in one go (no rounds). "Still learning" sends the card back about 25% of the way down
// what's left, and it doesn't count as done until you hit "Got it". New random order every time you start;
// leave halfway and you can pick up where you were or restart in a new random order.
const fcKey = (id) => `sm-fc-${id}`, fcOrderKey = (id) => `sm-fc-order-${id}`, fcSideKey = (id) => `sm-fc-side-${id}`;
// Each flashcard's faces. "cu" = this person's flashcard-only changes ({hidden: [keys], edits: {key: {term, def, ex}}});
// they never touch the lesson words themselves.
const fcDeck = (d, cu, withHidden) => {
  const out = [], hid = new Set(cu?.hidden || []), ed = cu?.edits || {};
  for (const k of d.cards) {
    if (isPair(k)) {
      const ps = k.parts.filter((p) => p.term && (p.simple || p.example));
      ps.forEach((p, i) => { const o = ps.filter((x) => x !== p); out.push({ key: `${k.id}:${i}`, k, p, tag: (k.important ? "⭐ Important · " : "") + k.term, term: p.term, def: p.simple || "", easy: "", ex: p.example || "",
        vs: o.length ? `<b>Not ${esc(o.map((x) => x.term).join(" or "))}</b>${o[0].simple ? ` · ${esc(o[0].term)}: ${esc(o[0].simple)}` : ""}` : "" }); });
    } else {
      const book = k.definition || (k.answer && k.answer !== k.simple ? k.answer : "") || k.simple || "";
      out.push({ key: k.id, k, tag: (k.important ? "⭐ Important · " : "") + (k.topic || ""), term: k.term, def: book, easy: book !== k.simple ? k.simple || "" : "", ex: k.example || "", vs: k.confuse ? `<b>Don't mix up:</b> ${esc(k.confuse)}` : "" });
    }
  }
  for (const a of [...(cu?.added || [])].reverse()) out.unshift({ key: a.key, k: { id: a.key }, tag: "Your card", term: a.term, def: a.def, easy: "", ex: a.ex || "", vs: "", mine: true });
  for (const c of out) { const e = ed[c.key]; if (e) { c.edited = true; if (e.term) c.term = e.term; if (e.def != null) { c.def = e.def; c.easy = ""; } if (e.ex != null) c.ex = e.ex; } c.hidden = hid.has(c.key); }
  return withHidden ? out : out.filter((c) => !c.hidden);
};
// ---------- Fix my study set: check the words against your real notes (keep / fix / remove / new) ----------
// Nothing changes until you approve it. Fixed words keep their id, so progress and reviews stay; new words
// start unlearned and go into your lessons; removed words go away with their progress.
function fixPrompt(raw) {
  const ids = {}, lines = raw.cards.map((k, i) => {
    const w = "w" + (i + 1); ids[w] = k.id;
    const parts = isPair(k) ? ` [parts: ${k.parts.map((p) => `${p.term} = ${p.simple || ""}`).join(" | ")}]` : "";
    return `${w} | ${k.topic || ""} | ${k.term} | ${(k.definition || k.simple || "").slice(0, 260)}${parts}`;
  });
  const sp = window.STUDY_PROMPT || "", a = sp.indexOf("CARD FIELDS"), b = sp.indexOf("EXAM QUESTIONS");
  const fields = a > 0 && b > a ? sp.slice(a, b).trim() : "";
  const text = `You are checking a student's study set for Study Mania, a study app. Some words in it came from another source (a study set made by someone else, old notes, a website, a friend's notes, etc.) and MIGHT be wrong. Compare every word against MY REAL NOTES (pasted or attached below this prompt: my class notes, slides or study guide).

THE MOST IMPORTANT RULE: DON'T CHANGE GOOD WORDS. I have already studied many of these, and every word you change or remove I have to deal with again.
- Mark a word "keep" unless it is actually WRONG. Different wording is NOT wrong. A shorter or longer definition is NOT wrong. Style is NOT wrong.
- If my notes simply don't mention a word, KEEP it (my notes might not cover everything), unless it clearly isn't part of this subject.
- Only "fix" a word if its meaning, example or details contradict my notes, or are factually wrong. Keep the same "term" unless the term itself is misspelled or wrong.
- Only "remove" a word if it is wrong in a way that can't be fixed, or clearly doesn't belong in this class (a different subject, made up, or a duplicate of another word).
- Only add "new" words for things in my notes that could be on the exam and aren't in the list yet (not even under another name). If I attached SLIDES, only add what I could be tested on: key terms, concepts, formulas, processes, look-alike ideas. Skip title slides, agendas, intros, stories and filler. Don't add a word that is already in the list.
- If no notes are pasted or attached, reply only: "Please paste or attach your notes." Don't guess.

MY CURRENT WORDS (id | topic | term | current definition):
${lines.join("\n")}

WHAT TO SEND BACK
1. "fix": one entry for each word you fix. Use its id ("w12"), a short "why" (what was wrong, max 15 words), and the FULL corrected card with every card field below, so the quiz answers match the corrected meaning. Keep its "topic" the same.
2. "remove": one entry for each word to remove: its "id" and a short "why".
3. "cards": the NEW words only, as full cards with every card field below. Use one of my existing topic names when it fits, otherwise a short new topic in the order of my notes.
4. Words you keep: don't send them at all.
5. If nothing needs changing, send empty lists.

${fields}

HOW TO REPLY (an app reads your reply automatically, so the format must be exact)
- Put the whole reply in ONE code block that starts with \`\`\`json and ends with \`\`\`. Nothing before or after it.
- Valid JSON only: straight double quotes, no trailing commas, no comments, no line breaks inside text. Inside text use ' instead of ".
- Exact shape:
\`\`\`json
{"fix":[{"id":"w12","why":"Definition said X but notes say Y","topic":"","term":"","full":"","definition":"","simple":"","example":"","scenario":"","hook":"","answer":"","traps":["","",""],"confuse":"","related":[],"formula":"","question":"","parts":[]}],
"remove":[{"id":"w5","why":"Not part of this class"}],
"cards":[{"topic":"","term":"","full":"","definition":"","simple":"","example":"","scenario":"","hook":"","answer":"","traps":["","",""],"confuse":"","related":[],"formula":"","question":"","parts":[]}]}
\`\`\`

MY REAL NOTES:
`;
  return { text, ids };
}
// Reads the AI's reply, forgiving the usual copy junk (same clean-up as open-ended questions).
function fixParse(txt, ids, raw) {
  const ent = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&#39;": "'", "&apos;": "'" };
  const clean = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&[a-z]+;/gi, (m) => ent[m.toLowerCase()] ?? m).replace(/ /g, " ").replace(/\\[ \t]*\r?\n/g, "\n").replace(/\\([\[\]_*#>~`|{}+.!-])/g, "$1").replace(/,\s*([}\]])/g, "$1");
  const quotes = (t) => t.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");
  const cut = (t) => { const a = t.indexOf("{"), b = t.lastIndexOf("}"); return a < 0 || b < a ? "" : t.slice(a, b + 1); };
  const s = String(txt || "");
  if (/please paste or attach your notes/i.test(s) && !cut(s)) throw new Error("The AI didn't get your notes. Attach or paste them under the prompt and send again.");
  let j = null;
  for (const t of [clean(s), s, quotes(clean(s))]) { try { j = JSON.parse(cut(t)); break; } catch {} }
  if (!j) throw new Error("The AI's reply got cut off or has a typo. Tap the Copy button on its code box and paste again, or ask it to \"send the full JSON again\".");
  const byId = new Map(raw.cards.map((k) => [k.id, k])), seen = new Set();
  const fix = [], remove = [];
  for (const f of Array.isArray(j.fix) ? j.fix : []) {
    const cid = ids[String(f?.id || "").trim()], old = byId.get(cid);
    if (!old || seen.has(cid)) continue;
    const c = cleanCard({ ...f, topic: old.topic });
    if (!c) continue;
    // A "fix" that doesn't really change anything is just a keep.
    const same = c.term === old.term && (c.definition || c.simple).trim() === (old.definition || old.simple || "").trim() && (!c.example || c.example === (old.example || ""));
    if (same) continue;
    seen.add(cid); fix.push({ id: cid, old, card: c, why: String(f.why || "").slice(0, 160) });
  }
  for (const r of Array.isArray(j.remove) ? j.remove : []) {
    const cid = ids[String(r?.id || "").trim()], old = byId.get(cid);
    if (!old || seen.has(cid)) continue;
    seen.add(cid); remove.push({ id: cid, old, why: String(r.why || "").slice(0, 160) });
  }
  const have = new Set(raw.cards.map((k) => k.term.toLowerCase().trim()));
  const added = (Array.isArray(j.cards) ? j.cards : []).map((c) => cleanCard(c)).filter((c) => c && !have.has(c.term.toLowerCase().trim()) && have.add(c.term.toLowerCase().trim()));
  return { fix, remove, added, keep: raw.cards.length - fix.length - remove.length };
}
route(/^\/fix\/([\w-]+)$/, async (id) => {
  setCurClass(id);
  let raw;
  try { raw = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  const here = location.hash, P = fixPrompt(raw);
  let R = null, pasted = "";
  const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
  const draw = () => {
    if (location.hash !== here) return;
    if (!R) {
      app.innerHTML = `${topbar(`/c/${id}`)}<div class="stack">
        <div>${classTag(raw.course)}<div class="kicker" style="color:var(--rev)">Fix my study set</div><h1 style="margin-top:4px">Check your words against your real notes</h1>
        <p class="muted">For when some of your words came from somewhere other than your own class (someone else's study set, old notes, a website, a friend) and might be wrong. Your AI compares all ${plural(raw.cards.length, "word")} to your notes. <b>Good words aren't touched</b>, so you don't relearn anything. You approve every change before it happens.</p></div>
        <div class="card stack"><b>1. Copy the prompt</b>
          <p class="muted small">It already has all your current words in it.</p>
          <button class="btn primary block" id="fx-copy">📋 Copy prompt</button></div>
        <div class="card stack"><b>2. Paste it into ChatGPT, Claude or Gemini, and attach your real notes</b>
          <ul class="fxlist small">
            <li><b>Best:</b> your professor's slides, your own class notes, or the official study guide for this exam.</li>
            <li>Attach the files (PDF, PowerPoint, photos) or paste the text right under the prompt.</li>
            <li>Slides are fine: the AI only adds things you could be tested on, not every line.</li>
            <li>Don't attach the set you're checking (where your current words came from). That's what's being checked.</li>
          </ul></div>
        <div class="card stack"><b>3. Paste the AI's whole reply here</b>
          <p class="muted small">Tip: tap the <b>Copy</b> button on the AI's code box, then paste.</p>
          <textarea id="fx-paste" rows="5" placeholder='Paste the reply (it starts with {"fix":'>${esc(pasted)}</textarea>
          <button class="btn primary block" id="fx-check">Review changes</button></div>
      </div>`;
      on("#fx-copy", async () => { try { await navigator.clipboard.writeText(P.text); toast("Prompt copied. Paste it into your AI and attach your notes."); } catch { promptSheet(P.text); } });
      const ta = app.querySelector("#fx-paste"); ta.oninput = () => (pasted = ta.value);
      on("#fx-check", () => { try { R = fixParse(pasted, P.ids, raw); } catch (e) { return toast(e.message); } R.fix.forEach((f) => (f.on = true)); R.remove.forEach((f) => (f.on = true)); R.added.forEach((f) => (f.on = true)); draw(); scrollTo(0, 0); });
      return;
    }
    const nothing = !R.fix.length && !R.remove.length && !R.added.length;
    const box = (kind, i, on) => `<input type="checkbox" class="fxck" data-k="${kind}" data-i="${i}" ${on ? "checked" : ""} aria-label="Include this change">`;
    const n = { fix: R.fix.filter((x) => x.on).length, remove: R.remove.filter((x) => x.on).length, added: R.added.filter((x) => x.on).length };
    app.innerHTML = `${topbar(`/c/${id}`)}<div class="stack">
      <div>${classTag(raw.course)}<div class="kicker" style="color:var(--rev)">Fix my study set</div><h1 style="margin-top:4px">${nothing ? "Everything checks out" : "Review the changes"}</h1>
      <p class="muted">${nothing ? "Your AI didn't find anything wrong. Nothing was changed." : "Uncheck anything you don't want. Nothing changes until you tap Apply."}</p></div>
      <div class="fxsum"><span>✅ ${R.keep} kept</span><span>✏️ ${R.fix.length} fixed</span><span>🗑️ ${R.remove.length} removed</span><span>➕ ${R.added.length} new</span></div>
      <p class="muted small">✅ Kept words aren't touched: same progress, nothing to relearn.</p>
      ${R.fix.length ? `<h3>✏️ Fix (${R.fix.length})</h3><p class="muted small" style="margin-top:-6px">You keep your progress on these. Only the wording changes.</p>
        ${R.fix.map((f, i) => `<label class="fxrow">${box("fix", i, f.on)}<div class="grow"><b>${esc(f.card.term)}</b>${f.card.term !== f.old.term ? ` <span class="muted small">(was ${esc(f.old.term)})</span>` : ""}
          ${f.why ? `<div class="fxwhy">${esc(f.why)}</div>` : ""}
          <div class="fxold"><span class="lbl">Before</span>${esc(f.old.definition || f.old.simple || "")}</div>
          <div class="fxnew"><span class="lbl">After</span>${esc(f.card.definition || f.card.simple)}</div></div></label>`).join("")}` : ""}
      ${R.remove.length ? `<h3>🗑️ Remove (${R.remove.length})</h3><p class="muted small" style="margin-top:-6px">Your progress on these goes away with them. Uncheck any you want to keep.</p>
        ${R.remove.map((f, i) => `<label class="fxrow">${box("remove", i, f.on)}<div class="grow"><b>${esc(f.old.term)}</b>${f.why ? `<div class="fxwhy">${esc(f.why)}</div>` : ""}<div class="muted small">${esc(f.old.simple || "")}</div></div></label>`).join("")}` : ""}
      ${R.added.length ? `<h3>➕ New (${R.added.length})</h3><p class="muted small" style="margin-top:-6px">These start as new words and go into your upcoming lessons.</p>
        ${R.added.map((c, i) => `<label class="fxrow">${box("added", i, c.on)}<div class="grow"><b>${esc(c.term)}</b> <span class="muted small">· ${esc(c.topic)}</span><div class="muted small">${esc(c.simple)}</div></div></label>`).join("")}` : ""}
      <div class="footbtn stack">${nothing ? `<a class="btn primary block" href="#/c/${id}">Done</a>` : `<button class="btn primary block" id="fx-apply" ${n.fix + n.remove + n.added ? "" : "disabled"}>Apply ${plural(n.fix + n.remove + n.added, "change")}</button>`}
        <button class="btn ghost block" id="fx-back">Back</button></div>
    </div>`;
    app.querySelectorAll(".fxck").forEach((c) => (c.onchange = () => { R[c.dataset.k][+c.dataset.i].on = c.checked; const y = scrollY; draw(); scrollTo(0, y); }));
    on("#fx-back", () => { R = null; draw(); });
    on("#fx-apply", async () => {
      const btn = app.querySelector("#fx-apply"); btn.disabled = true; btn.textContent = "Saving…";
      const fx = R.fix.filter((x) => x.on), rm = R.remove.filter((x) => x.on), ad = R.added.filter((x) => x.on);
      try {
        if (fx.length) await api(`/courses/${id}/update-cards`, { method: "POST", body: { cards: fx.map((f) => ({ ...f.card, id: f.id })) } });
        if (rm.length) await api(`/courses/${id}/delete-cards`, { method: "POST", body: { ids: rm.map((f) => f.id) } });
        if (ad.length) await api(`/courses/${id}/cards`, { method: "POST", body: { cards: ad, questions: [] } });
      } catch (e) { btn.disabled = false; btn.textContent = "Try again"; return toast(e.message || "Couldn't save. Check your connection and try again."); }
      delete courseCache[id]; await loadMe(true).catch(() => {});
      toast([fx.length && `${fx.length} fixed`, rm.length && `${rm.length} removed`, ad.length && `${ad.length} added`].filter(Boolean).join(" · ") + ". Your plan is updated.");
      go(`/c/${id}`);
    });
  };
  draw();
});
// ---------- Study guide: print / PDF / Word, built on the phone (public/guide.mjs) ----------
function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (matchMedia("(pointer:coarse)").matches && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: name }).catch(() => {});
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
route(/^\/guide\/([\w-]+)(\/view)?$/, async (id, view) => {
  setCurClass(id);
  let raw, G;
  try { [raw, G] = await Promise.all([loadCourse(id), import("/guide.mjs")]); } catch (e) { toast(e.message || "Couldn't open the study guide."); return go(`/study/${id}`); }
  const here = location.hash, course = { name: raw.course.name, exam_date: raw.course.exam_date };
  const O = { layout: "guide", simple: true, book: true, ex: false, order: "topic", ...store.get("sm-guide-opts", {}) };
  const off = new Set(store.get(`sm-guide-off-${id}`, []));
  const pick = () => new Set(raw.cards.filter((k) => !off.has(k.id)).map((k) => k.id));
  const opts = () => ({ ...O, pick: pick() });
  const B = () => G.blocks(course, raw.cards, opts());
  const save = () => { store.set("sm-guide-opts", O); store.set(`sm-guide-off-${id}`, [...off]); };
  const fname = (ext) => `${(raw.course.name || "Study").replace(/[\\/:*?"<>|]+/g, "").slice(0, 60)} ${O.layout === "page" ? "cheat sheet" : "study guide"}.${ext}`;

  if (view) {
    const b = B(), fit = O.layout === "page" ? G.fitOnePage(b) : null;
    app.innerHTML = `${topbar(`/guide/${id}`)}<div class="gview">${G.html(b, O, fit)}</div>`;
    return;
  }
  let showWords = false;
  const draw = () => {
    if (location.hash !== here) return;
    const b = B(), n = raw.cards.length, kept = n - [...off].filter((x) => raw.cards.some((k) => k.id === x)).length;
    const fit = O.layout === "page" && kept ? G.fitOnePage(b) : null;
    const chip = (key, val, label) => `<button type="button" class="ochip ${O[key] === val ? "on" : ""}" data-o="${key}" data-v="${val}">${label}</button>`;
    const tick = (key, label) => `<label class="gtick"><input type="checkbox" data-t="${key}" ${O[key] ? "checked" : ""}> ${label}</label>`;
    const note = !fit ? "" : !fit.fits ? `<div class="otip">⚠️ Too many words to fit on one page, even with tiny text, so it goes onto 2+ pages. Easier to read: the <b>Study guide</b> layout, or uncheck some words.</div>`
      : fit.s < 8 ? `<div class="otip">⚠️ That's a lot of words for one page, so we used ${fit.cols} columns and small ${String(fit.s).replace(/\.0+$/, "")} pt text. If it's hard to read, try the <b>Study guide</b> layout (a few pages) or uncheck some words.</div>`
      : `<div class="otip ok">✅ Fits on one page (${fit.cols > 1 ? fit.cols + " columns, " : ""}${String(fit.s).replace(/\.0+$/, "")} pt text).</div>`;
    app.innerHTML = `${topbar(`/study/${id}`)}<div class="stack">
      <div>${classTag(raw.course)}<div class="kicker" style="color:var(--rev)">Study guide</div><h1 style="margin-top:4px">Make a study guide</h1>
      <p class="muted small" style="margin:2px 0 0">White page, black text. View it, save a PDF, or get a Word file.</p></div>
      <div class="card gopts">
        <div><span class="lbl">Layout</span><div class="ochips">${chip("layout", "guide", "📄 Study guide")}${chip("layout", "page", "🗒️ Fit on one page")}</div></div>
        <div><span class="lbl">Next to each word</span><div class="gticks">${tick("simple", "Simple")}${tick("book", "Textbook")}${tick("ex", "Example")}</div></div>
        <div><span class="lbl">Order</span><div class="ochips">${chip("order", "topic", "By topic")}${chip("order", "az", "A–Z")}</div></div>
        <div><div class="spread"><span class="lbl">Words</span><button type="button" class="linkbtn" id="g-words">${showWords ? "Done" : "Choose words"}</button></div>
          <div class="small"><b>${kept}</b> of ${plural(n, "word")}${kept === n ? " (all of them)" : ""}</div>
          ${raw.cards.some((k) => k.important) ? `<div class="ochips" style="margin-top:6px"><button type="button" class="ochip ${kept === n ? "on" : ""}" id="g-allw">All words</button><button type="button" class="ochip ${raw.cards.every((k) => !!k.important === !off.has(k.id)) ? "on" : ""}" id="g-imp">⭐ Important words only</button></div>` : ""}
          ${showWords ? `<div class="spread small" style="margin-top:8px"><button type="button" class="linkbtn" id="g-all">Check all</button><button type="button" class="linkbtn" id="g-none">Uncheck all</button></div>
            <div class="wlist">${[...new Set(raw.cards.map((k) => k.topic || "General"))].map((t) => `<div class="wtopic">${esc(t)}</div>${raw.cards.map((k) => ((k.topic || "General") === t ? `<label class="wrow"><input type="checkbox" data-w="${esc(k.id)}" ${off.has(k.id) ? "" : "checked"}><span><b>${esc(k.term)}</b><span class="muted small">${esc(k.simple || "")}</span></span></label>` : "")).join("")}`).join("")}</div>` : ""}
        </div>
      </div>
      ${note}
      <a class="opcta" href="#/onepager/${id}"><span>✨ <b>Want a real one-pager?</b> <small>Only the most important stuff, not every word squeezed in.</small></span><span class="opgo">›</span></a>
      <div class="gbtns">
        <a class="btn" href="#/guide/${id}/view">👀 View</a>
        <button class="btn primary" id="g-pdf" ${kept ? "" : "disabled"}>⬇️ PDF</button>
        <button class="btn" id="g-doc" ${kept ? "" : "disabled"}>⬇️ Word</button>
      </div>
      <p class="muted small" style="margin:0">Edit in <b>Google Docs</b>: save the Word file, upload it to Google Drive, open it with Google Docs.</p>
      <div><span class="lbl">Preview</span><div class="gprev">${kept ? G.html(b, O, fit) : `<p class="muted">Pick at least one word.</p>`}</div></div>
    </div>`;
    const re = () => { save(); const y = scrollY; draw(); scrollTo(0, y); };
    app.querySelectorAll("[data-o]").forEach((x) => (x.onclick = () => { O[x.dataset.o] = x.dataset.v; re(); }));
    app.querySelectorAll("[data-t]").forEach((x) => (x.onchange = () => {
      O[x.dataset.t] = x.checked;
      if (!O.simple && !O.book) { O[x.dataset.t === "simple" ? "book" : "simple"] = true; toast("Keep at least one definition."); }
      re();
    }));
    app.querySelectorAll("[data-w]").forEach((x) => (x.onchange = () => { x.checked ? off.delete(x.dataset.w) : off.add(x.dataset.w); re(); }));
    const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
    on("#g-words", () => { showWords = !showWords; re(); });
    on("#g-all", () => { off.clear(); re(); });
    on("#g-none", () => { raw.cards.forEach((k) => off.add(k.id)); re(); });
    on("#g-allw", () => { off.clear(); re(); });
    on("#g-imp", () => { off.clear(); raw.cards.forEach((k) => { if (!k.important) off.add(k.id); }); re(); });
    const make = (btnSel, fn, ext, label) => on(btnSel, async () => {
      const btn = app.querySelector(btnSel); btn.disabled = true; btn.textContent = "Making it…";
      try { saveFile(await fn(), fname(ext)); } catch (e) { toast(e.message || "Couldn't make the file. Try again."); }
      btn.disabled = false; btn.textContent = label;
    });
    make("#g-pdf", () => G.pdf(B(), O), "pdf", "⬇️ PDF");
    make("#g-doc", async () => G.docx(B(), O), "docx", "⬇️ Word");
  };
  draw();
});
// ---------- One-pager: a real 1-page summary (quick from your words, or written by your AI) ----------
function onePagerPrompt(raw, extra = {}) {
  const prog = raw.progress || {}, wc = (k) => prog[k.id]?.wrong_count || 0;
  const words = raw.cards.map((k) => {
    const parts = Array.isArray(k.parts) && k.parts.length ? ` [${k.parts.map((p) => `${p.term} = ${p.simple || ""}`).join(" | ")}]` : "";
    return `- ${k.topic || "General"} | ${k.term} | ${(k.definition || k.simple || k.answer || "").slice(0, 220)}${k.formula ? ` | FORMULA: ${k.formula}` : ""}${parts}`;
  }).join("\n");
  // Everything the app knows this student struggled with: wrong answers, open-ended questions they missed.
  const weak = new Set(raw.cards.filter((k) => wc(k) > 0).sort((a, b) => wc(b) - wc(a)).map((k) => k.term));
  for (const o of extra.open || []) if (o.rate === "missed" || o.rate === "partly") for (const w of o.words || []) weak.add(w);
  const weakList = [...weak].slice(0, 25);
  return `You are making a ONE-PAGER for a college student's exam in "${raw.course.name}". A one-pager is a single printed page that sums up the most important things to know. It is NOT every word squeezed in: pick, condense, group and organize.

MY STUDY WORDS (topic | term | definition). This is ALL of the material:
${words}

${weakList.length ? `WHAT I'VE STRUGGLED WITH (got wrong in practice or missed on questions). These MUST be on the page, explained in the clearest short way:
${weakList.join(", ")}
` : `I haven't practiced yet, so there's no list of my weak words.`}
YOUR JOB
1. Go through EVERY word above. Don't skip a topic. Group related words into one point when you can (for example "Fixed vs variable vs direct cost: ...") so more of the material fits.
2. Find what is easy to confuse, yourself: look-alike or similar-sounding terms, opposites (high vs low, broad vs narrow), words that differ by one detail, steps in a sequence, lists of types, and numbers or formulas. ${weakList.length ? "Do this even beyond my struggle list: the words I struggled with come first, then anything else a student would likely mix up." : "Since I haven't practiced yet, use your own judgment on what students usually find tricky in this material."}
3. Use general course knowledge only to make the summary clearer (a better way to say it, a memory trick). Don't add new material the words above don't cover.

WHAT TO PUT ON THE PAGE (in this order)
1. If there are formulas: "Must-know formulas", each formula plus a few words on when to use it.
2. "Don't mix these up": the most confusable groups, as short side-by-side differences ("A = ..., B = ...").
3. ${weakList.length ? '"My weak spots": the words I struggled with, in the clearest short way (skip any already covered above).' : '"Likely tricky": the ideas students most often get wrong here.'}
4. Then one section per main topic, in the order above, with the key ideas as short points. Merge small topics. Leave out only what is truly obvious.
5. Add a short memory trick to a point only when it really helps.

SIZE RULES (it MUST fit on one printed page)
- 350 to 500 words total. Count them.
- 4 to 10 sections. Each point is ONE short line: at most 18 words. No paragraphs, no long examples.
- Use my terms exactly as written above.

HOW TO REPLY (an app reads your reply automatically, so the format must be exact)
- Put the whole reply in ONE code block that starts with \`\`\`json and ends with \`\`\`. Nothing before or after it.
- Valid JSON only: straight double quotes, no trailing commas, no comments, no line breaks inside text. Inside text use ' instead of ".
- "term" is the bold part before the colon. Leave it "" for a point that isn't about one term.
- Exact shape:
\`\`\`json
{"title":"One-Pager","sections":[{"heading":"Must-know formulas","points":[{"term":"EOQ","text":"sqrt(2DS/H). How much to order each time."}]},{"heading":"Don't mix these up","points":[{"term":"ROP vs EOQ","text":"ROP = WHEN to order; EOQ = HOW MUCH."}]}]}
\`\`\``;
}
function looseJSON(txt) {
  const ent = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&#39;": "'", "&apos;": "'" };
  const clean = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&[a-z]+;/gi, (m) => ent[m.toLowerCase()] ?? m).replace(/ /g, " ").replace(/\\[ \t]*\r?\n/g, "\n").replace(/\\([\[\]_*#>~`|{}+.!-])/g, "$1").replace(/,\s*([}\]])/g, "$1");
  const quotes = (t) => t.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'");
  const cut = (t) => { const a = t.indexOf("{"), b = t.lastIndexOf("}"); return a < 0 || b < a ? "" : t.slice(a, b + 1); };
  const s = String(txt || "");
  if (!cut(s)) throw new Error("That doesn't look like the AI's answer. Copy its whole reply and paste it here.");
  for (const t of [clean(s), s, quotes(clean(s))]) { try { return JSON.parse(cut(t)); } catch {} }
  throw new Error("The AI's reply got cut off or has a typo. Tap the Copy button on its code box and paste again, or ask it to \"send the full JSON again\".");
}
route(/^\/onepager\/([\w-]+)(\/view)?$/, async (id, view) => {
  setCurClass(id);
  let raw, G;
  try { [raw, G] = await Promise.all([loadCourse(id), import("/guide.mjs")]); } catch (e) { toast(e.message || "Couldn't open this."); return go(`/guide/${id}`); }
  const here = location.hash, course = { name: raw.course.name, exam_date: raw.course.exam_date };
  const KEY = `sm-onepager-ai-${id}`;
  let mode = store.get(`sm-onepager-mode-${id}`, null), pasted = "", impOnly = store.get(`sm-onepager-imp-${id}`, false) && raw.cards.some((k) => k.important);
  const src = () => (impOnly ? { ...raw, cards: raw.cards.filter((k) => k.important) } : raw);
  const result = () => {
    if (mode === "ai") { const j = store.get(KEY, null); return j ? { ...G.aiOnePager(course, j), dropped: 0 } : null; }
    if (mode === "quick") return G.quickOnePager(course, src().cards, raw.progress || {});
    return null;
  };
  const fname = (ext) => `${(raw.course.name || "Study").replace(/[\\/:*?"<>|]+/g, "").slice(0, 60)} one-pager.${ext}`;
  if (view) {
    const R = result(); if (!R) return go(`/onepager/${id}`);
    app.innerHTML = `${topbar(`/onepager/${id}`)}<div class="gview">${G.html(R.B, { layout: "page" }, R.fit)}</div>`;
    return;
  }
  const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
  const draw = () => {
    if (location.hash !== here) return;
    const R = result(), hasAI = !!store.get(KEY, null);
    const fitNote = !R ? "" : !R.fit.fits ? `<div class="otip">⚠️ This is more than one page can hold, so it spills onto a second page.${mode === "ai" ? " Ask your AI to make it shorter (\"cut it to 350 words\") and paste it again." : ""}</div>`
      : `<div class="otip ok">✅ Fits on one page (${R.fit.cols > 1 ? R.fit.cols + " columns, " : ""}${String(R.fit.s).replace(/\.0+$/, "")} pt text).${R.dropped ? ` To keep it readable, ${plural(R.dropped, "word")} you already know well ${R.dropped === 1 ? "was" : "were"} left out.` : ""}</div>`;
    app.innerHTML = `${topbar(`/guide/${id}`)}<div class="stack">
      <div>${classTag(raw.course)}<div class="kicker" style="color:var(--rev)">One-pager</div><h1 style="margin-top:4px">Make a one-pager</h1>
      <p class="muted opintro">One page with only the most important stuff: formulas, look-alikes and your weak spots. Great for a last look before the exam.</p></div>
      ${raw.cards.some((k) => k.important) ? `<div><span class="lbl">Which words?</span><div class="ochips"><button type="button" class="ochip ${impOnly ? "" : "on"}" data-imp="0">All words</button><button type="button" class="ochip ${impOnly ? "on" : ""}" data-imp="1">⭐ Important words only (${raw.cards.filter((k) => k.important).length})</button></div></div>` : ""}
      <button class="opchoice ${mode === "quick" ? "on" : ""}" id="op-quick"><span class="no-icon" aria-hidden="true">⚡</span><span class="grow"><b>Quick one-pager</b><span>Instant, no extra work. Made from your words.</span></span></button>
      <button class="opchoice ${mode === "ai" ? "on" : ""}" id="op-ai"><span class="no-icon" aria-hidden="true">✨</span><span class="grow"><b>AI one-pager</b><span>Best quality, written by your AI. A little extra: copy a prompt into ChatGPT and paste the reply back.</span></span></button>
      ${mode === "ai" ? `<div class="card stack">
        ${hasAI ? `<p class="small" style="margin:0">✅ You have an AI one-pager for this class. Want a fresh one? Do the steps again.</p>` : ""}
        <b>1. Copy the prompt</b><p class="muted small" style="margin-top:-6px">It already has all your words, formulas and the words you miss most.</p>
        <button class="btn ${hasAI ? "" : "primary"} block" id="op-copy">📋 Copy prompt</button>
        <b>2. Paste it into ChatGPT, Claude or Gemini and send</b>
        <b>3. Paste the AI's whole reply here</b><p class="muted small" style="margin-top:-6px">Tip: tap the <b>Copy</b> button on the AI's code box, then paste.</p>
        <textarea id="op-paste" rows="4" placeholder='Paste the reply (it starts with {"title":'>${esc(pasted)}</textarea>
        <button class="btn ${hasAI ? "" : "primary"} block" id="op-make">Make my one-pager</button></div>` : ""}
      ${R ? `${fitNote}
        <div class="gbtns">
          <a class="btn" href="#/onepager/${id}/view">👀 View</a>
          <button class="btn primary" id="op-pdf">⬇️ PDF</button>
          <button class="btn" id="op-doc">⬇️ Word</button>
        </div>
        <p class="muted small" style="margin:0">Edit in <b>Google Docs</b>: save the Word file, upload it to Google Drive, open it with Google Docs.</p>
        <div><span class="lbl">Preview</span><div class="gprev">${G.html(R.B, { layout: "page" }, R.fit)}</div></div>` : ""}
    </div>`;
    on("#op-quick", () => { mode = "quick"; store.set(`sm-onepager-mode-${id}`, mode); draw(); });
    app.querySelectorAll("[data-imp]").forEach((b) => (b.onclick = () => { impOnly = b.dataset.imp === "1"; store.set(`sm-onepager-imp-${id}`, impOnly); if (mode === "ai" && store.get(KEY, null)) toast("Copy the prompt again and paste the new reply to update your AI one-pager."); draw(); }));
    on("#op-ai", () => { mode = "ai"; store.set(`sm-onepager-mode-${id}`, mode); draw(); });
    on("#op-copy", async () => { let extra = {}; try { extra = await api(`/fc/${id}`); } catch {} const t = onePagerPrompt(src(), extra); try { await navigator.clipboard.writeText(t); toast("Prompt copied. Paste it into your AI."); } catch { promptSheet(t); } });
    const ta = app.querySelector("#op-paste"); if (ta) ta.oninput = () => (pasted = ta.value);
    on("#op-make", () => {
      let j; try { j = looseJSON(pasted); } catch (e) { return toast(e.message); }
      if (!Array.isArray(j.sections) || !j.sections.length) return toast("No sections found in that reply. Copy the AI's whole reply and paste again.");
      store.set(KEY, j); pasted = ""; toast("One-pager ready."); draw();
      app.querySelector(".gbtns")?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    const make = (sel, fn, ext, label) => on(sel, async () => {
      const btn = app.querySelector(sel); btn.disabled = true; btn.textContent = "Making it…";
      try { const R2 = result(); saveFile(await fn(R2), fname(ext)); } catch (e) { toast(e.message || "Couldn't make the file. Try again."); }
      btn.disabled = false; btn.textContent = label;
    });
    make("#op-pdf", (R2) => G.pdf(R2.B, { layout: "page", fit: R2.fit }), "pdf", "⬇️ PDF");
    make("#op-doc", async (R2) => G.docx(R2.B, { layout: "page", fit: R2.fit }), "docx", "⬇️ Word");
  };
  draw();
});
// ---------- ⭐ Important: what the teacher said matters (review session words + practice questions) ----------
// One copy-paste prompt: words already in the set just get a ⭐ (same word, same progress, nothing to relearn),
// missing ones are added as new important words, and every practice question becomes a ⭐ multiple-choice question.
function importantPrompt(raw) {
  const ids = {}, lines = raw.cards.map((k, i) => {
    const w = "w" + (i + 1); ids[w] = k.id;
    const parts = isPair(k) ? ` [also covers: ${k.parts.map((p) => p.term).join(", ")}]` : "";
    return `${w} | ${k.topic || ""} | ${k.term}${k.full ? ` (${k.full})` : ""} | ${(k.simple || k.definition || "").slice(0, 160)}${parts}`;
  });
  const topics = [...new Set(raw.cards.map((k) => k.topic).filter(Boolean))];
  const sp = window.STUDY_PROMPT || "", a = sp.indexOf("CARD FIELDS"), b = sp.indexOf("EXAM QUESTIONS"), c2 = sp.indexOf("HOW TO SEND IT");
  const fields = a > 0 && b > a ? sp.slice(a, b).trim() : "";
  const qrules = b > 0 && c2 > b ? sp.slice(b, c2).replace(/^EXAM QUESTIONS\s*/, "").trim() : "";
  const text = `My teacher just told us what's IMPORTANT for the exam in "${raw.course.name}" (a review session, a list of key terms and/or practice questions). It's pasted or attached below this prompt. I study with an app called Study Mania that already has my study set. Your job: mark what's important in my set, add only what's missing, and turn the practice questions into multiple choice.

MY CURRENT WORDS (id | topic | term | meaning):
${lines.join("\n")}

STEP 1. IMPORTANT WORDS THAT ARE ALREADY IN MY SET (the most important rule)
- For every term, concept or idea my teacher called important: if it's already in my list above, even with different wording, an abbreviation, a plural, or as part of an "also covers" group, put its id in "important". DO NOT add it again as a new card. Duplicates are the one thing to avoid.
- When in doubt whether it's the same thing as a word in my list, treat it as the same and use the existing id.

STEP 2. IMPORTANT WORDS THAT ARE MISSING
- Only for important terms that truly aren't in my list: add a full card in "cards" (every card field below).
- Use one of my topic names when it fits: ${topics.join(", ") || "(none yet)"}. Otherwise a short new topic.

STEP 3. PRACTICE QUESTIONS
- Turn EVERY practice question my teacher gave into a multiple-choice question in "questions". Don't skip any.
- Keep the teacher's wording for the question as much as possible.
- If the teacher gave the answer, that's the right choice. If not, work it out carefully from my words and normal course knowledge.
- If a question was open-ended or short-answer, write the correct answer as one choice plus 3 believable wrong ones.
- For calculations, the choices are numbers (with units) and the wrong ones are the results of common mistakes.
- "topic" must be one of my topic names when it fits.
${qrules ? `- Quality rules for the choices: ${qrules.replace(/^For each topic, write 2-3 questions[^.]*\.\s*/, "")}` : ""}

IF NOTHING IS PASTED OR ATTACHED: reply only "Please paste or attach what your teacher gave you." Don't guess.

${fields}

HOW TO REPLY (an app reads your reply automatically, so the format must be exact)
- Put the whole reply in ONE code block that starts with \`\`\`json and ends with \`\`\`. Nothing before or after it.
- Valid JSON only: straight double quotes, no trailing commas, no comments, no line breaks inside text. Inside text use ' instead of ".
- Exact shape:
\`\`\`json
{"important":[{"id":"w12","why":"On the review sheet"}],
"cards":[{"topic":"","term":"","full":"","definition":"","simple":"","example":"","scenario":"","hook":"","answer":"","traps":["","",""],"confuse":"","related":[],"formula":"","question":"","parts":[]}],
"questions":[{"topic":"","question":"","choices":["","","",""],"answer":"exact text of the right choice","why":""}]}
\`\`\`

WHAT MY TEACHER GAVE US:
`;
  return { text, ids };
}
function importantParse(txt, ids, raw) {
  if (/please paste or attach what your teacher gave/i.test(txt) && txt.indexOf("{") < 0) throw new Error("The AI didn't get your teacher's stuff. Attach or paste it under the prompt and send again.");
  const j = looseJSON(txt);
  const byId = new Map(raw.cards.map((k) => [k.id, k])), byTerm = new Map(raw.cards.map((k) => [k.term.toLowerCase().trim(), k]));
  const mark = new Map();
  for (const m of Array.isArray(j.important) ? j.important : []) {
    const id = ids[String(m?.id ?? m).trim()], k = byId.get(id);
    if (k && !mark.has(id)) mark.set(id, { k, why: String(m?.why || "").slice(0, 140) });
  }
  const added = [];
  for (const raw2 of Array.isArray(j.cards) ? j.cards : []) {
    const c = cleanCard(raw2); if (!c) continue;
    const same = byTerm.get(c.term.toLowerCase().trim()); // the AI re-sent a word I already have: just mark it
    if (same) { if (!mark.has(same.id)) mark.set(same.id, { k: same, why: "" }); continue; }
    if (added.some((x) => x.term.toLowerCase() === c.term.toLowerCase())) continue;
    added.push(c);
  }
  const qs = (Array.isArray(j.questions) ? j.questions : []).map(cleanQuestion).filter(Boolean);
  return { mark: [...mark.values()], added, qs };
}
route(/^\/important\/([\w-]+)(\/add)?$/, async (id, adding) => {
  setCurClass(id);
  let raw;
  try { raw = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  const here = location.hash, impWords = raw.cards.filter((k) => k.important), impQs = raw.questions.filter((q) => q.important);
  const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
  const head = (h, sub) => `${topbar(adding ? `/important/${id}` : `/study/${id}`)}<div>${classTag(raw.course)}<div class="kicker" style="color:var(--gold)">⭐ Important</div><h1 style="margin-top:4px">${h}</h1>${sub ? `<p class="muted small" style="margin:2px 0 0">${sub}</p>` : ""}</div>`;
  const has = impWords.length || impQs.length;

  if (!adding && has) {
    let showList = false;
    const draw = () => {
      if (location.hash !== here) return;
      const words = raw.cards.filter((k) => k.important);
      app.innerHTML = `<div class="stack">${head("Important for the exam", "What your teacher said matters. It also shows with a ⭐ tag everywhere you study.")}
        <div class="impsum"><span>⭐ <b>${words.length}</b> important ${words.length === 1 ? "word" : "words"}</span><span>📝 <b>${impQs.length}</b> practice ${impQs.length === 1 ? "question" : "questions"}</span></div>
        <div class="impgo">
          ${impQs.length || words.length ? `<button class="impbtn" data-go="exam"><i>📝</i><b>Practice questions</b><span>Your teacher's questions + important words</span></button>` : ""}
          ${words.length >= 2 ? `<button class="impbtn" data-go="cards"><i>🃏</i><b>Flashcards</b><span>Important words only</span></button>
          <button class="impbtn" data-go="games"><i>🎮</i><b>Games</b><span>Important words only</span></button>` : ""}
          ${words.length ? `<button class="impbtn" data-go="lessons"><i>📖</i><b>Lessons</b><span>Learn them like a daily lesson</span></button>` : ""}
          <a class="impbtn" href="#/important/${id}/add"><i>➕</i><b>Add more</b><span>From another review or handout</span></a>
        </div>
        ${words.length ? `<div><div class="spread"><span class="lbl">Important words</span><button class="linkbtn" id="i-list">${showList ? "Hide" : `See all ${words.length}`}</button></div>
          ${showList ? `<div class="wlist">${words.map((k) => `<div class="wrow"><span><b>⭐ ${esc(k.term)}</b><span class="muted small">${esc(k.simple || "")}</span></span><button class="linkbtn" data-un="${esc(k.id)}" aria-label="Remove the star from ${esc(k.term)}">Unstar</button></div>`).join("")}</div>` : ""}</div>` : ""}
      </div>`;
      app.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => {
        const g = b.dataset.go;
        if (g === "exam") { store.set("sm-exam-only-" + id, "important"); return go(`/exam/${id}`); }
        if (g === "lessons") {
          const ch = impChunksOf(raw.cards);
          const el = sheet(`<h2 style="margin-top:0">📖 Important word lessons</h2><p class="muted small" style="margin-top:0">${plural(words.length, "important word")}${ch.length > 1 ? ", 8 per lesson" : ""}.</p>
            <div class="stack" style="gap:8px">${ch.map((c2, i) => `<div class="plrow"><button type="button" class="plgo" data-il="${i}"><span class="no-icon">⭐</span><span class="grow"><b>${ch.length > 1 ? `Lesson ${i + 1}` : "All my important words"}</b><small>${c2.map((k) => esc(k.term)).join(", ")}</small></span><span class="go-arrow">›</span></button></div>`).join("")}
            <div class="plrow"><button type="button" class="plgo" id="il-make"><span class="no-icon">✏️</span><span class="grow"><b>Make your own</b><small>Pick which important words go in it</small></span><span class="go-arrow">›</span></button></div></div>`);
          el.querySelector("#il-make").onclick = () => { el.remove(); store.set("sm-lessons-imp-" + id, true); go(`/lessons/${id}`); };
          const nm = (i) => (ch.length > 1 ? `Important words ${i + 1}` : "Important words");
          el.querySelectorAll("[data-il]").forEach((x) => (x.onclick = () => { el.remove(); const i = +x.dataset.il; startCustom(id, ch[i].map((k) => k.id), nm(i), { back: "important", rest: ch.slice(i + 1).map((c2, j) => ({ name: nm(i + 1 + j), ids: c2.map((k) => k.id) })) }); }));
          return;
        }
        store.set(gameSrcKey(id), "important"); go(g === "cards" ? `/cards/${id}` : `/games/${id}`);
      }));
      on("#i-list", () => { showList = !showList; draw(); });
      app.querySelectorAll("[data-un]").forEach((b) => (b.onclick = async () => {
        const k = raw.cards.find((x) => x.id === b.dataset.un);
        try { await api(`/courses/${id}/important`, { method: "POST", body: { ids: [k.id], on: false } }); } catch (e) { return toast(e.message); }
        k.important = 0; delete courseCache[id]; toast(`Removed the ⭐ from ${k.term}.`); draw();
      }));
    };
    return draw();
  }

  // Add flow: copy prompt -> paste reply -> review -> apply.
  const P = importantPrompt(raw);
  let R = null, pasted = "";
  const draw = () => {
    if (location.hash !== here) return;
    if (!R) {
      app.innerHTML = `<div class="stack">${head(has ? "Add more important stuff" : "What's important for the exam?", "Did your teacher give a review session, a list of key terms or practice questions? Add them here. Words you already have just get a ⭐, so nothing is duplicated and you don't relearn anything.")}
        <div class="card stack"><b>1. Copy the prompt</b><p class="muted small" style="margin-top:-6px">It already has all your current words in it.</p>
          <button class="btn primary block" id="i-copy">📋 Copy prompt</button></div>
        <div class="card stack"><b>2. Paste it into ChatGPT, Claude or Gemini, and add what your teacher gave you</b>
          <ul class="fxlist small"><li>The review sheet, the list of important terms, practice questions (with answers if you have them).</li>
            <li>Attach files or photos, or paste the text right under the prompt.</li></ul></div>
        <div class="card stack"><b>3. Paste the AI's whole reply here</b><p class="muted small" style="margin-top:-6px">Tip: tap the <b>Copy</b> button on the AI's code box, then paste.</p>
          <textarea id="i-paste" rows="5" placeholder='Paste the reply (it starts with {"important":'>${esc(pasted)}</textarea>
          <button class="btn primary block" id="i-check">Review</button></div></div>`;
      on("#i-copy", async () => { try { await navigator.clipboard.writeText(P.text); toast("Prompt copied. Paste it into your AI and add your teacher's stuff."); } catch { promptSheet(P.text); } });
      const ta = app.querySelector("#i-paste"); ta.oninput = () => (pasted = ta.value);
      on("#i-check", () => {
        try { R = importantParse(pasted, P.ids, raw); } catch (e) { return toast(e.message); }
        if (!R.mark.length && !R.added.length && !R.qs.length) { R = null; return toast("Nothing important found in that reply. Check that the AI got your teacher's stuff."); }
        [...R.mark, ...R.added, ...R.qs].forEach((x) => (x.on = true)); draw(); scrollTo(0, 0);
      });
      return;
    }
    const box = (kind, i, ok) => `<input type="checkbox" class="fxck" data-k="${kind}" data-i="${i}" ${ok ? "checked" : ""} aria-label="Include this">`;
    const n = { mark: R.mark.filter((x) => x.on).length, added: R.added.filter((x) => x.on).length, qs: R.qs.filter((x) => x.on).length };
    app.innerHTML = `<div class="stack">${head("Review", "Uncheck anything you don't want. Nothing changes until you tap Save.")}
      <div class="fxsum"><span>⭐ ${R.mark.length} already in your set</span><span>➕ ${R.added.length} new</span><span>📝 ${R.qs.length} questions</span></div>
      ${R.mark.length ? `<h3>⭐ Already in your set (${R.mark.length})</h3><p class="muted small" style="margin-top:-6px">These just get a ⭐. Same word, same progress, nothing to relearn.</p>
        ${R.mark.map((m, i) => `<label class="fxrow">${box("mark", i, m.on)}<div class="grow"><b>${esc(m.k.term)}</b>${m.why ? `<div class="fxwhy">${esc(m.why)}</div>` : ""}</div></label>`).join("")}` : ""}
      ${R.added.length ? `<h3>➕ New important words (${R.added.length})</h3><p class="muted small" style="margin-top:-6px">Not in your set yet. They go into your upcoming lessons.</p>
        ${R.added.map((c, i) => `<label class="fxrow">${box("added", i, c.on)}<div class="grow"><b>${esc(c.term)}</b> <span class="muted small">· ${esc(c.topic)}</span><div class="muted small">${esc(c.simple)}</div></div></label>`).join("")}` : ""}
      ${R.qs.length ? `<h3>📝 Practice questions (${R.qs.length})</h3><p class="muted small" style="margin-top:-6px">Multiple choice, in your practice exams with a ⭐ tag.</p>
        ${R.qs.map((q, i) => `<label class="fxrow">${box("qs", i, q.on)}<div class="grow"><b>${esc(q.q)}</b><div class="small" style="color:var(--good)">✓ ${esc(q.choices[q.answer])}</div></div></label>`).join("")}` : ""}
      <div class="footbtn stack"><button class="btn primary block" id="i-save" ${n.mark + n.added + n.qs ? "" : "disabled"}>Save ${plural(n.mark + n.added + n.qs, "item")}</button><button class="btn ghost block" id="i-back">Back</button></div></div>`;
    app.querySelectorAll(".fxck").forEach((c) => (c.onchange = () => { R[c.dataset.k][+c.dataset.i].on = c.checked; const y = scrollY; draw(); scrollTo(0, y); }));
    on("#i-back", () => { R = null; draw(); });
    on("#i-save", async () => {
      const btn = app.querySelector("#i-save"); btn.disabled = true; btn.textContent = "Saving…";
      const mk = R.mark.filter((x) => x.on), ad = R.added.filter((x) => x.on), qs = R.qs.filter((x) => x.on);
      try {
        if (mk.length) await api(`/courses/${id}/important`, { method: "POST", body: { ids: mk.map((m) => m.k.id) } });
        if (ad.length || qs.length) await api(`/courses/${id}/cards`, { method: "POST", body: { cards: ad.map((c) => ({ ...c, important: 1 })), questions: qs.map((q) => ({ ...q, important: 1 })) } });
      } catch (e) { btn.disabled = false; btn.textContent = "Try again"; return toast(e.message || "Couldn't save. Try again."); }
      delete courseCache[id]; await loadMe(true).catch(() => {});
      toast([mk.length && `⭐ ${mk.length} marked`, ad.length && `${ad.length} new words`, qs.length && `${qs.length} questions`].filter(Boolean).join(" · ") + " saved.");
      go(`/important/${id}`);
    });
  };
  draw();
});
// ---------- 📚 Shared study sets (signed-in only) ----------
const setLine = (s) => [s.school, s.teacher ? `Prof. ${s.teacher}` : "", s.exam].filter(Boolean).map(esc).join(" · ");
const setBadges = (s) => `${plural(s.words, "word")}${s.questions ? ` · ${plural(s.questions, "question")}` : ""}${s.has_imp ? " · ⭐ important" : ""}${s.has_open ? " · ✍️ open-ended" : ""}`;
// Turn a shared set's data into what "Create subject" expects (same shape as a pasted AI reply).
const setParsed = (data) => {
  const cards = (data.cards || []).map((c) => cleanCard(c)).filter(Boolean), questions = (data.questions || []).map((q) => cleanQuestion(q)).filter(Boolean).map((q) => ({ ...q, question: q.q }));
  return { subject: "", cards, questions, cut: false, broken: false, badTerms: [], repeats: [], lastN: cards.length, lastTerm: cards[cards.length - 1]?.term || "",
    meta: { cardsTotal: cards.length, sections: [], unreadable: [], partsTotal: 1, part: 1 }, fromShared: true };
};
// Search + preview in a sheet. onPick({ set, data }) when they choose one.
function librarySheet(q0, onPick) {
  let q = q0 || "", res = null, view = null, t = 0;
  const el = sheet(`<div class="scroll libsheet" id="lib"></div>`, { wide: true });
  const box = el.querySelector("#lib");
  const search = async () => { try { res = (await api(`/shared/search?q=${encodeURIComponent(q)}`)).sets; } catch (e) { res = []; toast(e.message); } draw(); };
  const draw = () => {
    if (view) {
      const s = view.set;
      box.innerHTML = `<button class="linkbtn" id="lb-back">‹ Back to results</button>
        <h2 style="margin:8px 0 2px">${esc(s.title)}</h2><p class="muted small" style="margin:0">${setLine(s)}</p>
        <p class="small" style="margin:6px 0 0">${setBadges(s)} · by <b>@${esc(s.owner)}</b>${s.copies ? ` · ${plural(s.copies, "copy", "copies")}` : ""}</p>
        <p class="muted small" style="margin:8px 0 4px">Topics: ${view.topics.map(esc).join(" · ")}</p>
        <div class="libsample">${view.sample.map((w) => `<div><b>${w.important ? "⭐ " : ""}${esc(w.term)}</b><span>${esc(w.simple || "")}</span></div>`).join("")}</div>
        ${s.mine ? `<p class="muted small">This is your own set.</p>` : `<button class="btn primary block" id="lb-use">Use this set</button>`}
        <p class="muted small" style="margin:8px 0 0">Copying gives you your own class: your progress stays yours.${s.mine ? "" : ` <button class="linkbtn" id="lb-report">Report</button>`}</p>`;
      box.querySelector("#lb-back").onclick = () => { view = null; draw(); };
      const use = box.querySelector("#lb-use");
      if (use) use.onclick = async () => { use.disabled = true; use.textContent = "Loading…"; try { const r = await api(`/shared/${s.id}/data`); el.remove(); onPick(r); } catch (e) { use.disabled = false; use.textContent = "Use this set"; toast(e.message); } };
      const rep = box.querySelector("#lb-report");
      if (rep) rep.onclick = async () => {
        if (!(await confirmSheet("Report this set?", "For spam, mean or inappropriate stuff, or someone else's work shared without permission. Sets with several reports are hidden.", "Report"))) return;
        try { await api(`/shared/${s.id}/report`, { method: "POST", body: { reason: "user report" } }); toast("Thanks. We'll take a look."); } catch (e) { toast(e.message); }
      };
      return;
    }
    box.innerHTML = `<h2 style="margin:0 0 2px">📚 Shared study sets</h2><p class="muted small" style="margin:0 0 10px">Sets other students shared. Search your school, your professor's last name, or the class.</p>
      <input id="lb-q" type="search" placeholder="e.g. Rutgers Smith supply chain" value="${esc(q)}" autocomplete="off">
      <div class="liblist">${res == null ? `<p class="muted small">Searching…</p>` : res.length ? res.map((s, i) => `<button class="libitem" data-i="${i}"><b>${esc(s.title)}</b><span class="muted small">${setLine(s) || "&nbsp;"}</span><span class="small">${setBadges(s)} · @${esc(s.owner)}${s.copies ? ` · ${plural(s.copies, "copy", "copies")}` : ""}</span></button>`).join("")
        : `<p class="muted small">No shared sets match that yet. Try just your school, or just the professor's last name.</p>`}</div>`;
    const qi = box.querySelector("#lb-q");
    qi.oninput = () => { q = qi.value; clearTimeout(t); t = setTimeout(search, 350); };
    box.querySelectorAll("[data-i]").forEach((b) => (b.onclick = async () => { try { view = await api(`/shared/${res[+b.dataset.i].id}`); draw(); } catch (e) { toast(e.message); } }));
  };
  draw(); search();
}
// Owner: share / update / make private. Default is private.
route(/^\/share\/([\w-]+)$/, async (id) => {
  setCurClass(id);
  if (GUEST) { toast("Shared study sets need a free account. Make one in Settings."); return go(`/c/${id}`); }
  let raw, cur;
  try { [raw, cur] = await Promise.all([loadCourse(id), api(`/courses/${id}/share`).then((r) => r.set)]); } catch (e) { toast(e.message); return go(`/c/${id}`); }
  let openN = 0; try { openN = ((await api(`/fc/${id}`)).open || []).length; } catch {}
  const impN = raw.cards.filter((k) => k.important).length + raw.questions.filter((q) => q.important).length;
  const F = { title: cur?.title || raw.course.name, school: cur?.school || store.get("sm-my-school", ""), teacher: cur?.teacher || "", exam: cur?.exam || "",
    include_imp: cur ? !!cur.include_imp : true, include_open: cur ? !!cur.include_open : true };
  const draw = () => {
    app.innerHTML = `${topbar(`/c/${id}`)}<div class="stack">
      <div>${classTag(raw.course)}<div class="kicker" style="color:var(--accent-text)">📚 Share</div><h1 style="margin-top:4px">${cur ? "Your shared set" : "Share this class"}</h1>
      <p class="muted small" style="margin:2px 0 0">${cur ? `🌐 Public · ${plural(cur.copies, "copy", "copies")} so far · version ${cur.version}` : "🔒 Private right now. Sharing lets other students find and copy your words. Only your username shows, never your progress."}</p></div>
      <div class="card stack shareform">
        <label class="field">Title<input id="sh-title" maxlength="60" value="${esc(F.title)}" placeholder="e.g. Supply Chain Exam 2"></label>
        <label class="field">School<input id="sh-school" maxlength="60" value="${esc(F.school)}" placeholder="e.g. Rutgers University"></label>
        <div class="row"><label class="field grow">Professor's last name<input id="sh-teacher" maxlength="40" value="${esc(F.teacher)}" placeholder="e.g. Smith"></label>
          <label class="field grow">Exam (optional)<input id="sh-exam" maxlength="40" value="${esc(F.exam)}" placeholder="e.g. Exam 2"></label></div>
        ${impN ? `<label class="checkrow"><input type="checkbox" id="sh-imp" ${F.include_imp ? "checked" : ""}> Include ⭐ important words + teacher's questions</label>` : ""}
        ${openN ? `<label class="checkrow"><input type="checkbox" id="sh-open" ${F.include_open ? "checked" : ""}> Include ✍️ open-ended questions (${openN})</label>` : ""}
        <p class="muted small" style="margin:0">Only share notes you made or are allowed to share. Changed something later (like adding ⭐ important words)? Come back and tap <b>Update</b>: people who copied it get the new stuff (new words, ⭐ marks, exam questions) on their own. They can turn auto-updates off in their class.</p>
        <button class="btn primary block" id="sh-go">${cur ? "🔄 Update shared set" : "🌐 Make it public"}</button>
        ${cur ? `<button class="btn ghost block" id="sh-off">🔒 Make private again</button>` : ""}
      </div></div>`;
    const v = (x) => app.querySelector(x)?.value.trim() || "";
    app.querySelector("#sh-go").onclick = async () => {
      Object.assign(F, { title: v("#sh-title"), school: v("#sh-school"), teacher: v("#sh-teacher"), exam: v("#sh-exam"), include_imp: !!app.querySelector("#sh-imp")?.checked, include_open: !!app.querySelector("#sh-open")?.checked });
      if (!F.title) return toast("Give it a title.");
      if (!F.school && !F.teacher) return toast("Add your school or your professor's last name so classmates can find it.");
      store.set("sm-my-school", F.school);
      if (!cur) { // someone may have shared this class already
        try {
          const same = (await api(`/shared/search?q=${encodeURIComponent([F.school, F.teacher].filter(Boolean).join(" "))}`)).sets.filter((s) => !s.mine);
          if (same.length && !(await confirmSheet("Already shared?", `${same.slice(0, 3).map((s) => `“${s.title}” by @${s.owner}`).join(", ")} ${same.length === 1 ? "is" : "are"} already shared for ${esc([F.school, F.teacher].filter(Boolean).join(", "))}. Share yours too?`, "Share mine too"))) return;
        } catch {}
      }
      const b = app.querySelector("#sh-go"); b.disabled = true; b.textContent = "Saving…";
      try { cur = (await api(`/courses/${id}/share`, { method: "POST", body: F })).set; } catch (e) { b.disabled = false; draw(); return toast(e.message); }
      toast(cur.version > 1 ? "Updated. People who copied it will see the new stuff." : "Shared! Classmates can find it now."); draw();
    };
    const off = app.querySelector("#sh-off");
    if (off) off.onclick = async () => {
      if (!(await confirmSheet("Make it private?", "It disappears from search. People who already copied it keep their copy.", "Make private"))) return;
      try { await api(`/courses/${id}/unshare`, { method: "POST" }); } catch (e) { return toast(e.message); }
      cur = null; toast("Private again."); draw();
    };
  };
  draw();
});
// A copied class: bring in the owner's newer version (new words, ⭐ marks, questions). Your progress stays.
// Classes copied from a shared set pick up the owner's updates by themselves (unless auto-updates are off).
const shAutoBusy = new Set();
async function autoSharedUpdates() {
  if (GUEST || !ME) return;
  for (const c of ME.courses.filter((x) => x.shared_update && x.shared_auto && !shAutoBusy.has(x.id + ":" + x.shared_update.version))) {
    shAutoBusy.add(c.id + ":" + c.shared_update.version);
    try {
      const r = await getSharedUpdate(c);
      const what = [r.added && plural(r.added, "new word"), r.questions && plural(r.questions, "new exam question")].filter(Boolean).join(" and ");
      toast(`📚 ${c.name}: got @${c.shared_update.by}'s update${what ? ` (${what})` : ""}.`);
      if (location.hash === "" || location.hash === "#/" || location.hash === `#/c/${c.id}`) render();
    } catch {}
  }
}
async function getSharedUpdate(c) {
  const r = await api(`/shared/${c.shared_from}/data`), P = setParsed(r.data);
  const out = await api(`/courses/${c.id}/cards`, { method: "POST", body: { cards: P.cards, questions: P.questions } });
  if ((r.data.open || []).length) {
    const fc = await api(`/fc/${c.id}`).catch(() => ({ open: [] })), have = new Set((fc.open || []).map((o) => o.q.toLowerCase()));
    const add = r.data.open.filter((o) => o.q && !have.has(o.q.toLowerCase()));
    if (add.length) await api(`/fc/${c.id}/open`, { method: "POST", body: { open: (fc.open || []).concat(add), state: fc.open_state || null } });
  }
  await api(`/shared/${c.shared_from}/link`, { method: "POST", body: { course_id: c.id } });
  delete courseCache[c.id]; await loadMe();
  return out;
}
// ---------- Manage cards: see every flashcard, edit or delete (flashcards only, never the lesson words) ----------
async function fcManage(id) {
  setCurClass(id);
  let raw, cu = {};
  try { raw = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  try { cu = (await api(`/fc/${id}`)).custom || {}; } catch {}
  cu.hidden ||= []; cu.edits ||= {}; cu.added ||= [];
  const here = location.hash;
  let q = "", undo = null, undoT = 0, editing = null;
  const saveCu = () => api(`/fc/${id}/custom`, { method: "POST", body: { custom: cu } }).catch(() => toast("Couldn't save that change. Check your connection."));
  const draw = () => {
    if (location.hash !== here) return;
    const all = fcDeck(raw, cu, true), live = all.filter((c) => !c.hidden), nCh = cu.hidden.length + Object.keys(cu.edits).length;
    const ql = q.trim().toLowerCase(), list = ql ? live.filter((c) => (c.term + " " + c.def).toLowerCase().includes(ql)) : live;
    const form = (c, isNew) => `<div class="fcrow edit">${isNew ? `<b>New flashcard</b>` : ""}<label class="lbl">Front (term)</label><input class="input" id="e-term" maxlength="120" value="${esc(c.term)}" placeholder="Term">
          <label class="lbl">Back (definition)</label><textarea class="input" id="e-def" rows="3" maxlength="600" placeholder="What it means">${esc(c.def)}</textarea>
          <label class="lbl">Example <span class="muted">(optional)</span></label><textarea class="input" id="e-ex" rows="2" maxlength="400" placeholder="Leave blank if you don't want one">${esc(c.ex)}</textarea>
          <p class="muted small">${isNew || c.mine ? "Only in your flashcards. It won't be added to your lessons." : "Only changes this flashcard. Your lessons keep the original word."}</p>
          <div class="fcrowbtns"><button class="btn primary" id="e-save">${isNew ? "Add card" : "Save"}</button><button class="btn ghost" id="e-cancel">Cancel</button>${c.edited ? `<button class="btn ghost" id="e-orig">Use original</button>` : ""}</div></div>`;
    const row = (c) => editing === c.key ? form(c)
      : `<div class="fcrow" data-k="${esc(c.key)}"><div class="grow"><b>${esc(c.term)}</b>${c.mine ? ` <span class="pill">added</span>` : c.edited ? ` <span class="pill">edited</span>` : ""}<span class="muted small">${esc(c.def)}</span></div>
          <button class="fcib" data-edit="${esc(c.key)}" aria-label="Edit ${esc(c.term)}">✏️</button><button class="fcib del" data-del="${esc(c.key)}" aria-label="Delete ${esc(c.term)}">🗑️</button></div>`;
    app.innerHTML = `${topbar(`/cards/${id}`)}<div class="stack">
      <div>${classTag(raw.course)}<div class="kicker" style="color:var(--rev)">Flashcards</div>
      <div class="fmhead"><h1>Manage cards</h1><div class="fmtools"><button class="btn small primary" id="fm-add">+ Add</button>${nCh ? `<button class="btn small" id="fm-reset">↺ Reset</button>` : ""}</div></div>
      <p class="muted small">${plural(live.length, "card")} in your flashcards${cu.hidden.length ? ` · ${cu.hidden.length} deleted` : ""}. Changes here only affect flashcards, not your lessons.</p></div>
      <input class="input" id="fm-q" type="search" placeholder="Search cards" value="${esc(q)}">
      <div class="fclist">${editing === "new" ? form({ term: "", def: "", ex: "" }, true) : ""}${list.map(row).join("") || `<p class="muted">No cards match.</p>`}</div>
    </div>
    ${undo ? `<div class="fcundo"><span>Deleted “${esc(undo.term)}”</span><button id="fm-undo">Undo</button></div>` : ""}`;
    const qi = app.querySelector("#fm-q");
    qi.oninput = () => { q = qi.value; const pos = qi.selectionStart; draw(); const n = app.querySelector("#fm-q"); n.focus(); n.setSelectionRange(pos, pos); };
    app.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.del, c = all.find((x) => x.key === k);
      if (c.mine) { const i = cu.added.findIndex((a) => a.key === k); undo = { key: k, term: c.term, mine: cu.added[i], at: i }; cu.added.splice(i, 1); }
      else { if (!cu.hidden.includes(k)) cu.hidden.push(k); undo = { key: k, term: c.term }; } clearTimeout(undoT); undoT = setTimeout(() => { undo = null; draw(); }, 6000);
      saveCu(); draw();
    }));
    app.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => { editing = b.dataset.edit; draw(); app.querySelector("#e-term")?.focus(); }));
    const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
    on("#fm-add", () => { editing = "new"; q = ""; draw(); app.querySelector("#e-term")?.focus(); });
    on("#fm-undo", () => { if (undo.mine) cu.added.splice(undo.at, 0, undo.mine); else cu.hidden = cu.hidden.filter((k) => k !== undo.key); undo = null; clearTimeout(undoT); saveCu(); draw(); });
    on("#e-cancel", () => { editing = null; draw(); });
    on("#e-orig", () => { delete cu.edits[editing]; editing = null; saveCu(); draw(); });
    on("#e-save", () => {
      const v = (sel) => app.querySelector(sel).value.trim();
      const term = v("#e-term"), def = v("#e-def"), ex = v("#e-ex");
      if (!term || !def) return toast("Add a term and a definition. The example is optional.");
      const mine = editing === "new" ? null : cu.added.find((a) => a.key === editing);
      if (editing === "new" || mine) {
        if (mine) Object.assign(mine, { term, def, ex }); else cu.added.unshift({ key: "u-" + uid().slice(0, 12).replace(/[^\w-]/g, ""), term, def, ex });
        const added = editing === "new"; editing = null; saveCu(); draw(); toast(added ? "Flashcard added." : "Flashcard saved."); return;
      }
      const orig = fcDeck(raw, {}, true).find((c) => c.key === editing);
      const e = {};
      if (term !== orig.term) e.term = term; if (def !== orig.def) e.def = def; if (ex !== orig.ex) e.ex = ex;
      Object.keys(e).length ? (cu.edits[editing] = e) : delete cu.edits[editing];
      editing = null; saveCu(); draw(); toast("Flashcard saved.");
    });
    on("#fm-reset", async () => {
      const nDel = all.filter((c) => c.hidden).length, nEd = all.filter((c) => c.edited && !c.mine).length;
      const what = [nDel ? `bring back ${plural(nDel, "deleted card")}` : "", nEd ? `undo your edits on ${plural(nEd, "card")}` : ""].filter(Boolean).join(" and ") || "reset your flashcards";
      if (!(await confirmSheet("Are you sure?", `This will ${what}. ${cu.added.length ? `Cards you added (${cu.added.length}) stay. ` : ""}Your lessons aren't affected.`, nDel ? `Yes, bring back ${plural(nDel, "card")}` : "Yes, reset", { danger: true }))) return;
      cu = { hidden: [], edits: {}, added: cu.added }; undo = null; await saveCu(); draw(); toast("All flashcards are back.");
    });
  };
  draw();
}
// ---------- Open-ended questions: your own AI writes them (one copy-paste), you grade yourself ----------
const OPEN_STYLES = { mix: "Mix of all", explain: "Explain it", spot: "Spot the concept", apply: "Apply it", compare: "Compare" };
const OPEN_LEVELS = { easy: "Easy", exam: "Exam-level", hard: "Hard" };
function openPrompt(raw, have, opt) {
  const words = raw.cards.map((k) => `- ${k.term}: ${k.simple || k.definition || k.answer || ""}`.slice(0, 220)).join("\n");
  const used = new Set(have.flatMap((o) => o.words || []).map((w) => w.toLowerCase()));
  const fresh = raw.cards.map((k) => k.term).filter((t) => !used.has(t.toLowerCase()));
  const styleTxt = {
    mix: "a MIX of all four styles below, spread fairly evenly",
    explain: 'only "explain" questions', spot: 'only "spot" questions', apply: 'only "apply" questions', compare: 'only "compare" questions',
  }[opt.style];
  const level = { easy: "EASY: one idea per question, answerable in 1-2 sentences, everyday wording.",
    exam: "EXAM-LEVEL: like a real college short-answer exam question, 2-4 sentence answers, may connect 2 ideas.",
    hard: "HARD: makes the student connect several ideas, justify a decision or explain why, 3-6 sentence answers. Still fair: only uses the words below." }[opt.level];
  return `You are writing open-ended practice questions for a college student studying "${raw.course.subject}" for an exam.
Use ONLY the study words below (and the notes I paste after this, if any). Don't invent facts beyond normal course knowledge.

STUDY WORDS:
${words}

MAKE ${opt.n} QUESTIONS.
Style: ${styleTxt}.
- "explain": ask what something is and why it matters. ("What is X, and why does a business care about it?")
- "spot": give a short realistic example (2-3 sentences, a person or company doing something) and ask which concept it shows and how you can tell. Don't name the concept in the example.
- "apply": give a short realistic situation and ask the student to decide or solve something using the concepts.
- "compare": ask how 2 (or 3) related concepts are different and when you'd use each.
Difficulty: ${level}
Rules:
- Cover the MOST IMPORTANT ideas first. A question can use several words; you do NOT need one question per word.
- Every question must be different from the others (different idea or a clearly different angle).${have.length ? `
- I ALREADY HAVE these questions. Do NOT repeat them or ask the same thing in other words:
${have.slice(-80).map((o) => `  * ${o.q.slice(0, 140)}`).join("\n")}` : ""}${have.length && fresh.length ? `
- Focus first on words my current questions haven't covered: ${fresh.slice(0, 60).join(", ")}.` : ""}
- "answer": a model answer a strong student would write, in plain clear English.
- "points": the 2-4 KEY POINTS a good answer must include. Each point has "p" (the point, short) and "alts": 3-6 short words or phrases a student might use to say that point (synonyms, abbreviations, everyday wording, e.g. for "holding cost": "holding cost", "storage cost", "carrying cost", "cost to keep inventory").
- "words": the study words this question is about, spelled exactly like in the list.

HOW TO REPLY (very important, an app reads your reply automatically, so the format must be exact):
1. Put the whole reply inside ONE code block that starts with \`\`\`json and ends with \`\`\`, so the student can tap the Copy button. Write nothing before or after the code block.
2. It must be valid JSON: straight double quotes (") only, no curly quotes, no trailing commas, no comments, no line breaks inside a text value. If a text value needs a double quote, write \\" instead.
3. Use exactly these keys and nothing else: "open", "type", "q", "answer", "points", "p", "alts", "words".
4. "type" must be exactly one of: "explain", "spot", "apply", "compare".
5. Write all ${opt.n} questions. Don't stop early, don't add "..." and don't say "and so on".

Exact shape (this example has 1 question; yours has ${opt.n}):
\`\`\`json
{"open":[{"type":"explain","q":"The question?","answer":"The model answer.","points":[{"p":"First key point","alts":["way to say it","another way","short version"]},{"p":"Second key point","alts":["way to say it","another way"]}],"words":["Term from the list"]}]}
\`\`\``;
}
// Gentle check: which key points does a typed answer seem to mention? Forgives typos (1-2 letters off).
const _norm = (t) => String(t).toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
const _near = (a, b) => {
  if (a === b) return true;
  const lim = b.length > 7 ? 2 : b.length > 3 ? 1 : 0;
  if (!lim || Math.abs(a.length - b.length) > lim) return a.startsWith(b) && b.length > 4;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { let prev = dp[0]; dp[0] = i; for (let j = 1; j <= b.length; j++) { const t = dp[j]; dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; } }
  return dp[b.length] <= lim || (a.startsWith(b.slice(0, -1)) && b.length > 4);
};
const STOP = new Set("the a an of to and or in on for is are be it its that this with as by your you".split(" "));
function openHit(text, point) {
  const ws = _norm(text);
  return [point.p, ...point.alts].some((ph) => { const need = _norm(ph).filter((w) => !STOP.has(w)); return need.length && need.every((n) => ws.some((w) => _near(w, n))); });
}
// Copying an AI reply as rich text can add junk (a "\" at each line end, &#x20; for spaces, \_ escapes,
// curly quotes, trailing commas). Try the paste as-is, then cleaned up, then with quotes fixed too.
function openParse(txt) {
  const ent = { "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&#39;": "'", "&apos;": "'" };
  const clean = (t) => t.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&[a-z]+;/gi, (m) => ent[m.toLowerCase()] ?? m).replace(/\u00a0/g, " ").replace(/\\[ \t]*\r?\n/g, "\n").replace(/\\([\[\]_*#>~`|{}+.!-])/g, "$1")
    .replace(/,\s*([}\]])/g, "$1");
  const quotes = (t) => t.replace(/[\u201c\u201d\u201e\u2033]/g, '"').replace(/[\u2018\u2019]/g, "'");
  const cut = (t) => { const a = t.indexOf("{"), b = t.lastIndexOf("}"); return a < 0 || b < a ? null : t.slice(a, b + 1); };
  const s = String(txt || "");
  if (!cut(s)) throw new Error("That doesn't look like the AI's answer. Copy its whole reply and paste it here.");
  let j = null;
  for (const t of [clean(s), s, quotes(clean(s))]) { try { j = JSON.parse(cut(t)); break; } catch {} }
  if (!j) throw new Error("The AI's reply got cut off or has a typo. Tap the Copy button on the AI's code box and paste again, or ask it to \"send the full JSON again\".");
  const list = openClean(j.open || j.questions || j);
  if (!list.length) throw new Error("No questions found in that reply.");
  return list;
}
const _sim = (a, b) => { const A = new Set(_norm(a).filter((w) => !STOP.has(w))), B = new Set(_norm(b).filter((w) => !STOP.has(w))); let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.max(1, Math.min(A.size, B.size)); };

route(/^\/open\/([\w-]+)(\/go|\/make)?$/, async (id, sub) => {
  setCurClass(id);
  let raw, info = { open: [] };
  try { raw = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  try { info = await api(`/fc/${id}`); } catch {}
  let have = info.open || [];
  // Your place in the set, saved to the account (Continue / Restart, like flashcards).
  let ost = info.open_state && info.open_state.q ? { ...info.open_state, q: info.open_state.q.filter((x) => have.some((o) => o.id === x)) } : null;
  if (ost && !ost.q.length) ost = null;
  const here = location.hash;
  let oxp = info.open_xp || 0; const ocap = info.open_cap || 100, told = {};
  const saveOpen = (ev) => api(`/fc/${id}/open`, { method: "POST", body: { open: have, state: ost, ...(ev ? { ev } : {}) } }).then((r) => {
    if (!r || !ev) return;
    oxp = r.open_xp ?? oxp; if (ME?.user && r.xp != null) { ME.user.xp = r.xp; ME.user.points = r.points; }
    const pill = app.querySelector("#o-xp");
    if (pill) { pill.textContent = `⚡ ${oxp}/${ocap} XP today`; if (r.delta > 0) { pill.classList.remove("pop"); void pill.offsetWidth; pill.classList.add("pop"); } }
    if (r.delta > 0) toast(`+${r.delta} XP${r.delta >= 8 ? " for writing your answer" : ""}`);
    const msg = { cap: `You've hit today's ${ocap} XP from open-ended questions. Keep going, it just won't add XP.`, fast: "Take your time with each question. Super-quick answers don't earn XP.", stopped: "Open-ended XP is paused for today (too many super-quick answers)." }[r.note];
    if (msg && !told[r.note]) { told[r.note] = 1; toast(msg); }
  }).catch(() => toast("Couldn't save. Check your connection."));
  const head = (t, sub2) => `${topbar(sub === "/go" || sub === "/make" ? `/open/${id}` : `/study/${id}`)}<div>${classTag(raw.course)}<div class="kicker" style="color:var(--rev)">Open-ended</div><h1 style="margin-top:4px">${t}</h1>${sub2 ? `<p class="muted">${sub2}</p>` : ""}</div>`;

  if (sub === "/make" || (!have.length && sub !== "/go")) {
    const opt = { style: store.get("sm-open-style", "mix"), level: store.get("sm-open-level", "exam"), n: store.get("sm-open-n", 15) };
    const chips = (name, map, cur) => `<div class="ochips">${Object.entries(map).map(([v, l]) => `<button class="ochip ${String(cur) === String(v) ? "on" : ""}" data-${name}="${v}">${l}</button>`).join("")}</div>`;
    const drawMake = () => {
      app.innerHTML = `<div class="stack">${head(have.length ? "Make more questions" : "Unlock open-ended questions",
        have.length ? `You have ${plural(have.length, "question")}. New ones won't repeat them.` : "Questions like on a real exam, where you write the answer yourself. Then you check it against a model answer and its key points. Your own AI writes them, free, with one copy-paste.")}
        <div class="card stack"><b>1. Pick what you want</b>
          <div><span class="lbl">Style</span>${chips("st", OPEN_STYLES, opt.style)}</div>
          <div><span class="lbl">Difficulty</span>${chips("lv", OPEN_LEVELS, opt.level)}</div>
          <div><span class="lbl">How many</span>${chips("n", { 10: "10", 15: "15", 20: "20", 30: "30" }, opt.n)}</div>
          <p class="muted small">"Spot the concept" = a short example, you name the idea. "Apply it" = a real situation to solve. Your words are already in the prompt, no need to upload notes again.</p></div>
        <div class="card stack"><b>2. Copy the prompt into ChatGPT, Claude or Gemini</b>
          <button class="btn primary block" id="o-copy">📋 Copy prompt</button>
          <p class="muted small">Optional: paste some of your notes under it in the AI chat for even better questions. Bigger batches can take the AI a minute.</p></div>
        <div class="card stack"><b>3. Paste the AI's whole reply here</b>
          <p class="muted small">Tip: tap the <b>Copy</b> button on the AI's code box (top right of the box), then paste here.</p>
          <textarea id="o-paste" rows="5" placeholder='Paste the reply (it starts with {"open":'></textarea>
          <button class="btn primary block" id="o-add">Add questions</button></div>
      </div>`;
      const pick = (attr, key, k2) => app.querySelectorAll(`[data-${attr}]`).forEach((b) => (b.onclick = () => { opt[k2] = attr === "n" ? +b.dataset[attr] : b.dataset[attr]; store.set(key, opt[k2]); const v = app.querySelector("#o-paste").value; drawMake(); app.querySelector("#o-paste").value = v; }));
      pick("st", "sm-open-style", "style"); pick("lv", "sm-open-level", "level"); pick("n", "sm-open-n", "n");
      app.querySelector("#o-copy").onclick = async () => {
        const txt = openPrompt(raw, have, opt);
        try { await navigator.clipboard.writeText(txt); toast("Prompt copied. Paste it into your AI."); }
        catch { const ta = app.querySelector("#o-paste"); ta.value = txt; ta.select(); toast("Copy the selected text, then clear this box for the reply."); }
      };
      app.querySelector("#o-add").onclick = async () => {
        let list; try { list = openParse(app.querySelector("#o-paste").value); } catch (e) { return toast(e.message); }
        const before = list.length;
        list = list.filter((o, i) => !have.some((h) => _sim(h.q, o.q) > 0.75) && !list.slice(0, i).some((x) => _sim(x.q, o.q) > 0.75));
        if (!list.length) return toast("Those are all repeats of questions you already have. Copy the prompt again for new ones.");
        have = have.concat(list); await saveOpen();
        toast(`Added ${plural(list.length, "question")}${before > list.length ? ` (skipped ${before - list.length} repeat${before - list.length > 1 ? "s" : ""})` : ""}.`);
        go(`/open/${id}`);
      };
    };
    return drawMake();
  }

  if (sub !== "/go") {
    const cnt = (r) => have.filter((o) => o.rate === r).length;
    app.innerHTML = `<div class="stack">${head("Open-ended", "Write your answer (or think it), then check it against the model answer.")}
      <div class="card"><div class="spread"><span>Questions</span><b>${have.length}</b></div>
        <div class="spread" style="margin-top:6px"><span>✅ Nailed · 🟡 Partly · ❌ Missed</span><b>${cnt("nailed")} · ${cnt("partly")} · ${cnt("missed")}</b></div></div>
      ${ost ? `<button class="btn primary block" id="o-cont">Continue where I left off (${ost.done}/${ost.total})</button><button class="btn block" id="o-go">Restart (new order)</button>`
        : `<button class="btn primary block" id="o-go">Start</button>`}
      <button class="btn block" id="o-more">+ Make more questions</button>
      <p class="muted small">Missed and partly ones come first next time. XP: 8 per question when you write your answer, 4 if you just read it (once per question a day, up to ${ocap} a day).</p></div>`;
    app.querySelector("#o-go").onclick = () => { ost = null; saveOpen(); go(`/open/${id}/go`); };
    const oc = app.querySelector("#o-cont"); if (oc) oc.onclick = () => go(`/open/${id}/go`);
    app.querySelector("#o-more").onclick = () => go(`/open/${id}/make`);
    return;
  }

  if (!have.length) return go(`/open/${id}`);
  const rk = { missed: 0, partly: 1, "": 2, nailed: 3 };
  let q, done, total;
  if (ost) ({ q, done, total } = { q: ost.q.slice(), done: ost.done, total: ost.total || ost.q.length });
  else { q = shuffle(have.slice()).sort((a, b) => rk[a.rate || ""] - rk[b.rate || ""]).map((o) => o.id); done = 0; total = q.length; }
  let typed = "", shown = false;
  const draw = () => {
    if (location.hash !== here) return;
    if (!q.length) {
      app.innerHTML = `<div class="stack">${head(`All ${plural(total, "question")} done`)}<a class="btn primary block" href="#/open/${id}">Back</a></div>`;
      return;
    }
    const o = have.find((x) => x.id === q[0]);
    const hits = typed.trim() ? o.points.map((pt) => openHit(typed, pt)) : null;
    const miss = hits ? o.points.filter((_, i) => !hits[i]) : [];
    app.innerHTML = `<div class="stack opq">
      <div class="fctop"><a class="btn ghost small" href="#/open/${id}">✕</a><div class="bar grow"><i style="width:${(done / total) * 100}%"></i></div><span class="muted small">${done}/${total}</span></div>
      <div style="text-align:right"><span class="fcxp" id="o-xp">⚡ ${oxp}/${ocap} XP today</span></div>
      <div class="card"><span class="pill">${esc(OPEN_STYLES[o.type] || "Question")}</span><p class="opqq">${esc(o.q)}</p></div>
      ${shown ? `${typed.trim() ? `<div class="card"><div class="lbl">Your answer</div><p class="small">${esc(typed)}</p></div>` : ""}
        ${miss.length ? `<div class="otip">💡 Make sure you also mention: <b>${miss.map((m) => esc(m.p)).join(", ")}</b></div>` : hits && hits.length ? `<div class="otip ok">✨ Looks like you hit every key point.</div>` : ""}
        <div class="card"><div class="lbl">Model answer</div><p>${esc(o.answer)}</p>
          ${o.points.length ? `<div class="lbl" style="margin-top:10px">Key points</div><ul class="opts">${o.points.map((pt, i) => `<li class="${hits ? (hits[i] ? "hit" : "") : ""}">${hits && hits[i] ? "✓ " : ""}${esc(pt.p)}</li>`).join("")}</ul>` : ""}</div>
        <p class="muted small" style="text-align:center">How did you do?</p>
        <div class="orate"><button class="btn" data-r="missed">❌ Missed it</button><button class="btn" data-r="partly">🟡 Partly</button><button class="btn" data-r="nailed">✅ Nailed it</button></div>`
      : `<textarea id="o-ans" rows="6" placeholder="Type your answer (optional). Spelling doesn't need to be perfect.">${esc(typed)}</textarea>
        <button class="btn primary block" id="o-show">Show answer</button>`}
    </div>`;
    const ta = app.querySelector("#o-ans");
    if (ta) ta.oninput = () => (typed = ta.value);
    const sh = app.querySelector("#o-show");
    if (sh) sh.onclick = () => { shown = true; draw(); };
    app.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
      o.rate = b.dataset.r;
      const words = typed.trim().split(/\s+/).filter(Boolean).length;
      const k = q.shift();
      if (o.rate === "missed" && q.length) q.splice(Math.min(q.length, Math.max(2, Math.round(q.length * 0.25))), 0, k); else done++;
      ost = q.length ? { q: q.slice(), done, total } : null; saveOpen({ type: "rate", id: o.id, words });
      typed = ""; shown = false; draw(); scrollTo(0, 0);
    }));
  };
  draw();
});
// Saves go out one at a time, in order, so XP events never cross. Offline: the spot stays on this phone.
let fcChain = Promise.resolve();
function fcSync(id, S, ev, done) {
  const body = { state: S && S.q.length ? { q: S.q, done: S.done, total: S.total, again: S.again } : null, ts: S?.ts || Date.now() };
  if (ev) body.ev = ev;
  fcChain = fcChain.then(() => api(`/fc/${id}`, { method: "POST", body })).then((r) => {
    if (ME?.user && r) { ME.user.xp = r.xp; ME.user.points = r.points; }
    if (r && done) done(r);
  }).catch(() => {});
}
route(/^\/cards\/([\w-]+)\/manage$/, (id) => fcManage(id));
route(/^\/cards\/([\w-]+)(\/go)?$/, async (id, going) => {
  setCurClass(id);
  let raw, d;
  try { raw = await loadCourse(id); d = learnedOnly(raw); } catch (e) { toast(e.message); return go("/"); }
  let fcInfo = { xp_today: 0, cap: 100 };
  try { fcInfo = await api(`/fc/${id}`); } catch {}
  const deck = fcDeck(d, fcInfo.custom), byKey = new Map(deck.map((c) => [c.key, c]));
  // Your spot is saved on the account too, so it follows you between phone and computer (newest wins).
  try {
    const r = fcInfo; if (r.ts == null) throw 0;
    const loc = store.get(fcKey(id), null);
    if ((r.ts || 0) > (loc?.ts || 0)) r.state?.q?.length ? store.set(fcKey(id), { ...r.state, ts: r.ts }) : store.del(fcKey(id));
  } catch {}
  const saved = store.get(fcKey(id), null);
  const savedQ = saved ? saved.q.filter((k) => byKey.has(k)) : [];
  // New words added since you started this round join it (shuffled into what's left), so nothing gets left out.
  if (saved && savedQ.length) {
    if (!saved.all) saved.all = [...byKey.keys()];
    const add = deck.filter((c) => !saved.all.includes(c.key)).map((c) => c.key);
    if (add.length) { for (const k of add) savedQ.splice(Math.floor(Math.random() * (savedQ.length + 1)), 0, k); saved.all.push(...add); saved.total += add.length; }
  }
  const fresh = () => {
    const tricky = store.get(fcOrderKey(id), "rand") === "tricky";
    const isT = (c) => isTricky(d.progress[c.k.id]);
    const q = tricky ? shuffle(deck.filter(isT)).concat(shuffle(deck.filter((c) => !isT(c)))) : shuffle(deck.slice());
    const S = { q: q.map((c) => c.key), all: deck.map((c) => c.key), done: 0, total: q.length, again: 0, ts: Date.now() };
    store.set(fcKey(id), S); fcSync(id, S); return S;
  };
  if (!going) {
    const src = gameSrc(raw), ord = store.get(fcOrderKey(id), "rand"), allN = fcDeck(raw, fcInfo.custom).length;
    const learnedN = fcDeck({ cards: raw.cards.filter((k) => isLearned(raw, k)) }, fcInfo.custom).length;
    const cu = fcInfo.custom || {}, nCh = (cu.hidden || []).length + Object.keys(cu.edits || {}).length;
    const opt = (attr, v, cur, title, small) => `<button type="button" class="gopt ${cur === v ? "on" : ""}" ${attr}="${v}" aria-pressed="${cur === v}"><i class="r" aria-hidden="true"></i><span>${title}<small>${small}</small></span></button>`;
    const resume = savedQ.length && saved.total;
    app.innerHTML = `${topbar(`/study/${id}`)}<div class="stack">
      <div>${classTag(d.course)}<div class="kicker" style="color:var(--rev)">Flashcards</div><h1 style="margin-top:4px">Flip, then be honest</h1>
      <p class="muted">"Still learning" brings the card back a little later. You're done when every card is "Got it".</p></div>
      ${resume ? `<div class="card stack fcresume"><div><b>You were part way through</b><p class="muted small">${saved.done} of ${saved.total} cards done · ${plural(savedQ.length, "card")} left</p></div>
        <button class="btn primary block" id="fc-cont">Continue where I left off</button>
        <button class="btn block" id="fc-new">Restart in a new random order</button></div>` : ""}
      <a class="fcman" href="#/cards/${id}/manage"><span>🗂️ <b>Manage cards</b><small>See all, edit or delete flashcards</small></span><span class="muted small">${plural(allN, "card")}${nCh ? ` · ${nCh} changed` : ""} ›</span></a>
      <div class="gset">
        <div class="gbox" role="group" aria-label="Which words?"><span class="gq">📚 Which words?</span>${opt("data-gs", "learned", src, "From my daily lessons", `${plural(learnedN, "card")} from words I've had a lesson on`) + opt("data-gs", "all", src, "Whole study set", `all ${plural(allN, "card")} in this class, lesson or not`)}${impCount(raw) >= 2 ? opt("data-gs", "important", src, "⭐ Important only", `${plural(fcDeck({ cards: raw.cards.filter((k) => k.important) }, fcInfo.custom).length, "card")} marked important`) : ""}</div>
        <div class="gbox" role="group" aria-label="Front of the card"><span class="gq">🪧 Front of the card</span>${(() => { const sd = store.get(fcSideKey(id), "word"); return opt("data-fs", "word", sd, "Word first", "see the word, flip for the meaning") + opt("data-fs", "def", sd, "Definition first", "see the meaning, flip for the word") + opt("data-fs", "easy", sd, "Easy definition first", "the simple version, flip for the word"); })()}</div>
        <div class="gbox" role="group" aria-label="Order"><span class="gq">🔀 Order</span>${opt("data-fo", "rand", ord, "Random", "new shuffle every time")}${opt("data-fo", "tricky", ord, "Tricky words first", "words you've missed before, then the rest")}</div>
      </div>
      ${resume ? "" : deck.length ? `<div class="footbtn"><button class="btn primary block" id="fc-start">Start ${plural(deck.length, "card")}</button></div>`
        : `<p class="muted">No words yet with this pick. Choose "Whole study set" above.</p>`}
    </div>`;
    const restart = () => { fresh(); go(`/cards/${id}/go`); };
    app.querySelectorAll("[data-gs]").forEach((b) => (b.onclick = () => { store.set(gameSrcKey(id), b.dataset.gs); render(); }));
    app.querySelectorAll("[data-fo]").forEach((b) => (b.onclick = () => { store.set(fcOrderKey(id), b.dataset.fo); render(); }));
    app.querySelectorAll("[data-fs]").forEach((b) => (b.onclick = () => { store.set(fcSideKey(id), b.dataset.fs); render(); }));
    const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
    on("#fc-cont", () => go(`/cards/${id}/go`)); on("#fc-new", restart); on("#fc-start", restart);
    return;
  }
  let S = savedQ.length ? { ...saved, q: savedQ } : fresh();
  if (!S.q.length) return go(`/cards/${id}`);
  const here = location.hash;
  let flipped = false, easy = false, seen = false, hist = [], told = {};
  const save = (ev) => {
    S.ts = Date.now();
    S.q.length ? store.set(fcKey(id), S) : store.del(fcKey(id));
    fcSync(id, S, ev, (r) => {
      fcInfo = r; const pill = app.querySelector("#fc-xp");
      if (pill) { pill.textContent = `⚡ ${r.xp_today}/${r.cap} XP today`; if (r.delta > 0) { pill.classList.remove("pop"); void pill.offsetWidth; pill.classList.add("pop"); } }
      const msg = { cap: `You've hit today's ${r.cap} XP from flashcards. Keep going, it just won't add XP.`, fast: "Take a second to read each card. Super-fast taps don't earn XP.", stopped: "Flashcard XP is paused for today (too many super-fast taps)." }[r.note];
      if (msg && !told[r.note]) { told[r.note] = 1; toast(msg); }
    });
  };
  const side = store.get(fcSideKey(id), "word");
  const frontOf = (c) => side === "word" ? `<span class="fcterm">${esc(c.term)}</span>` : `<span class="fcdef fcfrontdef">${esc(side === "easy" ? c.easy || c.def : c.def)}</span>`;
  const backDef = (c) => side === "word" ? "" : `<span class="fcterm">${esc(c.term)}</span>${c.ex ? `<div class="fcex"><div class="lbl">Example</div>${esc(c.ex)}</div>` : ""}${c.vs ? `<div class="fcvs">${c.vs}</div>` : ""}`;
  const backOf = (c) => `<div class="fcdef">${esc(c.def)}</div>
      ${c.easy ? (easy ? `<div class="fceasy"><div class="lbl">Easy version</div>${esc(c.easy)}</div>` : `<button class="fceasybtn" id="fc-easy">Show easy version</button>`) : ""}
      ${c.ex ? `<div class="fcex"><div class="lbl">Example</div>${esc(c.ex)}</div>` : ""}
      ${c.vs ? `<div class="fcvs">${c.vs}</div>` : ""}`;
  const draw = (anim) => {
    if (location.hash !== here) return;
    if (!S.q.length) {
      store.del(fcKey(id));
      app.innerHTML = `${topbar(`/study/${id}`)}<div class="stack fcend">${classTag(d.course)}<div class="kicker" style="color:var(--rev)">Flashcards</div>
        <h1>All ${plural(S.total, "card")} done</h1>
        <div class="card"><div class="spread"><span>✓ Got it</span><b>${S.total}</b></div><div class="spread" style="margin-top:8px"><span>↺ "Still learning" taps</span><b>${S.again}</b></div><div class="spread" style="margin-top:8px"><span>⚡ Flashcard XP today</span><b id="fc-endxp"></b></div></div>
        <div class="footbtn stack"><button class="btn primary block" id="fc-re">Restart in a new random order</button><a class="btn ghost block" href="#/study/${id}">Done</a></div></div>`;
      app.querySelector("#fc-re").onclick = () => { fresh(); S = store.get(fcKey(id)); render(); };
      app.querySelector("#fc-endxp").textContent = `${fcInfo.xp_today || 0} / ${fcInfo.cap || 100}`;
      return;
    }
    const c = byKey.get(S.q[0]);
    if (flipped) seen = true;
    app.innerHTML = `<div class="fcwrap">
      <div class="fctop"><a class="btn ghost small" href="#/cards/${id}" aria-label="Leave (your spot is saved)">✕</a><div class="bar grow"><i style="width:${(S.done / S.total) * 100}%"></i></div><span class="muted small">${S.done}/${S.total}</span></div>
      <div class="fcsub"><button class="fcback1" id="fc-back" ${hist.length ? "" : "disabled"}>‹ Back</button><span class="fcxp" id="fc-xp">⚡ ${fcInfo.xp_today || 0}/${fcInfo.cap || 100} XP today</span></div>
      <div role="button" tabindex="0" class="fccard ${flipped ? "back" : ""} ${anim || ""}" id="fc-card" aria-label="${flipped ? "Card back. Tap to see the term" : "Tap to flip"}">
        <span class="fctag">${esc(c.tag)}</span>
        ${flipped ? (side === "word" ? `<span class="fcterm sm">${esc(c.term)}</span><span class="fcback">${backOf(c)}</span>` : `<span class="fcback">${backDef(c)}</span>`) : `<span class="fcfront">${frontOf(c)}</span>`}
        <span class="fchint">${flipped ? "Tap to flip back" : "Tap to flip"}</span>
      </div>
      <div class="fcbtns"><button class="btn fcstill" id="fc-still">↺ Still learning</button><button class="btn fcgot" id="fc-got">Got it ✓</button></div>
    </div>`;
    const card = app.querySelector("#fc-card");
    card.onclick = (e) => { if (e.target.closest("#fc-easy")) { easy = true; return draw(); } flipped = !flipped; draw("flip"); };
    app.querySelector("#fc-got").onclick = () => next(true);
    app.querySelector("#fc-still").onclick = () => next(false);
    app.querySelector("#fc-back").onclick = back;
  };
  // Back: undo the last Got it / Still learning and show that card again (no "are you sure?" pop-ups).
  const back = () => {
    if (!hist.length) return;
    const prev = hist.pop(), wasGot = S.done > prev.done;
    S = prev; flipped = false; easy = false; seen = false;
    save(wasGot ? { type: "undo", key: S.q[0] } : null); draw("outl");
  };
  const next = (ok) => {
    hist.push({ ...S, q: S.q.slice() }); if (hist.length > 50) hist.shift();
    const k = S.q.shift();
    if (ok) S.done++;
    else { S.again++; const at = Math.min(S.q.length, Math.max(2, Math.round(S.q.length * 0.25))); S.q.splice(at, 0, k); }
    const ev = ok ? { type: "got", key: k, flipped: seen } : null;
    flipped = false; easy = false; seen = false;
    save(ev); if (!S.q.length) fcSync(id, null, { type: "finish", total: S.total }, (r) => { fcInfo = r; const el = app.querySelector("#fc-endxp"); if (el) el.textContent = `${r.xp_today} / ${r.cap}`; });
    draw(ok ? "outr" : "outl");
  };
  const key = (e) => {
    if (location.hash !== here) return document.removeEventListener("keydown", key);
    if (e.key === " " || e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); flipped = !flipped; draw("flip"); }
    else if (e.key === "ArrowRight") next(true); else if (e.key === "ArrowLeft") next(false); else if (e.key === "Backspace") back();
  };
  document.addEventListener("keydown", key);
  // swipe: right = Got it, left = Still learning
  let sx = null;
  app.ontouchstart = (e) => { sx = e.target.closest("#fc-card") ? e.touches[0].clientX : null; };
  app.ontouchend = (e) => { if (sx == null || location.hash !== here) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 70) next(dx > 0); };
  draw();
});
// ---------- cram: rapid fire, speed round, missed words (one subject at a time) ----------
route(/^\/cram\/([\w-]+)\/(rapid|speed|missed|tricky|new|hard)$/, async (id, mode) => {
  setCurClass(id);
  let d;
  try { d = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  const missed0 = missedList(d);
  // Weakest first: missed words, then learned words by how well you know them, then ones not learned yet.
  // Weakest first: missed words, then tricky ones (missed before, even once), then by how well you know them.
  const weight = (k) => (missed0.includes(k.id) ? -2 : isLearned(d, k) ? need(d, k) / 2 : 9);
  const hardPick = mode === "hard" ? (() => { const want = store.get("sm-hard-pick-" + id, []); const got = want.map((x) => d.cards.find((k) => k.id === x)).filter(Boolean); return got.length ? got : hardList(d).filter((x) => x.lv !== "gotit").slice(0, 30).map((x) => x.k); })() : null;
  let pool = mode === "hard" ? hardPick
    : mode === "missed" ? shuffle(d.cards.filter((k) => missed0.includes(k.id)))
    : mode === "tricky" ? shuffle(d.cards.filter((k) => isTricky(d.progress[k.id])))
    // New words: ones you haven't learned yet, newest notes first.
    : mode === "new" ? d.cards.filter((k) => !isLearned(d, k)).sort((a, b) => (b.added_day || "").localeCompare(a.added_day || ""))
    : mode === "rapid" ? (() => { const r = mixPick(d, Math.min(25, d.cards.length)); markShown(d, r); return r; })()
    : shuffle([...d.cards]).sort((a, b) => weight(a) - weight(b));
  if (!pool.length) { toast(mode === "missed" || mode === "hard" ? "No hard words in this subject. Nice." : mode === "tricky" ? "No tricky words yet. Nice." : mode === "new" ? "No new words left. You've learned them all." : "This subject has no words yet."); return go(`/c/${id}`); }
  const ROUND = mode === "rapid" ? Math.min(25, pool.length) : mode === "missed" || mode === "tricky" || mode === "new" || mode === "hard" ? Math.min(30, pool.length) : Infinity;
  const SECS = 60, title = { rapid: "⚡ Rapid fire", speed: "⏱ Speed round", missed: "🎯 Missed words", tricky: "🧠 Tricky words", new: "🆕 New words", hard: "🔥 Hard words" }[mode];
  const S = { i: 0, right: 0, asked: 0, combo: 0, best: 0, xp: 0, wrong: new Set(), fixed: new Set(), again: new Set(), over: false, t0: 0, saved: false, tries: {}, lastOk: {} };
  // Missed / New / Tricky words go in stages, like lessons:
  //   1) (read the card) a hard question  2) a few words later, a second hard question the other way
  //   3) at the very end, a quick true or false. Miss any of them: the card comes back and that word starts over.
  // Rapid fire and Speed round stay mixed and fast.
  const staged = mode === "missed" || mode === "new" || mode === "tricky" || mode === "hard", cardFirst = mode === "missed" || mode === "new" || mode === "hard";
  let queue = pool.slice(0, ROUND === Infinity ? pool.length : ROUND).map((k) => ({ k, st: staged ? 1 : 0 })), timer = null;
  const ask = (it) => {
    const k = it.k;
    // "A vs B" cards: question 1 tests A, question 2 tests B, the last one tests C (or A again if there are only 2).
    // "A vs B" cards start with the match question (every term at once), like in lessons.
    if (it.st === 1) return isPair(k) ? matchQ(d, k) : meaningQ(d, k);
    if (it.st === 2) return isPair(k) ? pairQ(d, k, "meaning", 1) : hasExample(k) ? exampleQ(d, k) : termQ(d, k);
    if (it.st === 3) return isPair(k) ? pairQ(d, k, undefined, 2) : tfQ(d, k);
    return isPair(k) ? pairQ(d, k) : [meaningQ, termQ, tfQ, exampleQ][(Math.random() * 4) | 0](d, k);
  };
  // Progress as a steady percentage of the words in this round (words that come back don't change it).
  const roundWords = new Set(queue.map((x) => x.k.id)).size;
  const wordsDone = () => staged ? [...new Set(queue.map((x) => x.k.id))].filter((id) => S.lastOk[id] === true || (S.tries[id] || 0) > 4).length : Math.min(S.i, queue.length);
  const wordsLeft = () => Math.max(0, roundWords - wordsDone());
  // Drills: every right answer moves the bar (3 steps per word, the bonus true/false included). A wrong answer
  // doesn't move it, and it never goes backward even though that word has to start over.
  S.stage = {}; S.held = 0;
  const stepsLeft = () => [...new Set(queue.map((x) => x.k.id))].reduce((a, id) => a + ((S.tries[id] || 0) > 4 ? 0 : 4 - (S.stage[id] || 1)), 0);
  const pctDone = () => {
    if (!staged) return Math.round((wordsDone() / Math.max(1, roundWords)) * 100);
    const right = S.rightSteps || 0, now = Math.round((right / Math.max(1, right + stepsLeft())) * 100);
    return (S.held = Math.max(S.held, now));
  };
  const progressBits = () => `<div class="bar"><i style="width:${pctDone()}%"></i></div>
      <button type="button" class="combo pctbtn" id="cnum" aria-label="${plural(wordsLeft(), "word")} left">${pctDone()}%</button>`;
  const wireTop = () => {
    $("x").onclick = () => {
      const n = wordsLeft();
      if (!n) return finish(true);
      const el = sheet(`<h2>Stop now?</h2><p>${plural(n, "word")} left in this round. What you've done so far is saved.</p>
        <button class="btn primary block" id="st-go">Keep going</button><button class="btn ghost block" id="st-stop">Stop for now</button>`);
      el.querySelector("#st-go").onclick = () => el.remove();
      el.querySelector("#st-stop").onclick = () => { el.remove(); finish(true); };
    };
    if (mode !== "speed" && $("cnum")) $("cnum").onclick = () => toast(`${plural(wordsLeft(), "word")} left (${pctDone()}% done)`);
  };
  const stageNote = (it) => (it.st === 1 ? (S.tries[it.k.id] ? "starting over" : "check") : it.st === 2 ? "one more time" : it.st === 3 ? "bonus check: true or false" : "");

  function draw() {
    if (S.over) return;
    if (S.i >= queue.length) { if (mode === "speed") { queue = queue.concat(shuffle([...pool]).map((k) => ({ k, st: 0 }))); } else return finish(); }
    const it = queue[S.i], k = it.k;
    // Missed / New words: read the card first, then answer.
    if (cardFirst && it.st === 1 && !it.seen) {
      app.innerHTML = `<div class="sess"><div class="sesstop"><button class="iconbtn" id="x" aria-label="Stop">✕</button>
        ${progressBits()}</div>
        ${classTag(d.course)}<div class="kicker">${title} · ${S.tries[k.id] ? "one more look" : "read it, then answer"}</div>
        ${cardView(k)}<div class="footbtn"><button class="btn primary block" id="n">Test me</button></div></div>`;
      window.scrollTo(0, 0);
      wireTop();
      $("n").onclick = () => { it.seen = true; draw(); };
      return;
    }
    const q = ask(it);
    if (q.match) return drawMatch(it, q);
    const left = mode === "speed" ? Math.max(0, SECS - Math.floor((Date.now() - S.t0) / 1000)) : 0;
    app.innerHTML = `<div class="sess"><div class="sesstop"><button class="iconbtn" id="x" aria-label="Stop">✕</button>
      ${mode === "speed" ? `<div class="bar timebar"><i id="cbar" style="width:${(left / SECS) * 100}%"></i></div><span class="combo" id="cnum">${left}s</span>` : progressBits()}</div>
      ${classTag(d.course)}<div class="kicker">${title}${staged ? ` · ${stageNote(it)}` : ""}${mode === "speed" ? ` · ${S.right} right` : S.combo >= 3 ? ` · 🔥${S.combo}` : ""}${k.important ? " " + IMPTAG : ""}</div>
      <div class="qbody"><p class="prompt">${q.html}</p>
      <div class="opts">${q.opts.map((o, j) => `<button class="opt" data-j="${j}"><span class="k">${"ABCD"[j]}</span><span>${esc(o)}</span></button>`).join("")}</div>
      <button class="btn ghost idk" id="idk">${mode === "speed" ? "Skip" : "I don't know"}</button></div><div id="fb"></div></div>`;
    window.scrollTo(0, 0);
    if (mode === "speed") $("x").onclick = () => finish(true); else wireTop();
    let done = false;
    const pick = (btn) => { if (done || S.over) return; done = true; answer(it, q, btn); };
    app.querySelectorAll(".opt").forEach((b) => (b.onclick = () => pick(b)));
    $("idk").onclick = () => pick(null);
  }
  // Match each situation to its term (for "A vs B vs C" cards).
  function drawMatch(it, q) {
    const pick = q.rows.map(() => null);
    app.innerHTML = `<div class="sess"><div class="sesstop"><button class="iconbtn" id="x" aria-label="Stop">✕</button>${progressBits()}</div>
      ${classTag(d.course)}<div class="kicker">${title}${staged ? ` · ${stageNote(it)}` : ""}</div>
      <div class="qbody"><p class="prompt">Match each one to its term</p>
      <div class="match">${q.rows.map((r, i) => `<div class="mrow" data-i="${i}"><p>${esc(r.clue)}</p>
        <div class="mchips">${q.names.map((n, j) => `<button class="mchip" data-i="${i}" data-j="${j}">${esc(n)}</button>`).join("")}</div></div>`).join("")}</div>
      <button class="btn primary block" id="mcheck" disabled>Check</button>
      <button class="btn ghost idk" id="idk">I don't know</button></div><div id="fb"></div></div>`;
    window.scrollTo(0, 0);
    wireTop();
    let done = false;
    const paint = () => {
      app.querySelectorAll(".mchip").forEach((b) => b.classList.toggle("sel", pick[+b.dataset.i] === +b.dataset.j));
      $("mcheck").disabled = pick.some((x) => x === null);
    };
    app.querySelectorAll(".mchip").forEach((b) => (b.onclick = () => {
      if (done) return;
      const i = +b.dataset.i, j = +b.dataset.j;
      pick.forEach((x, r) => { if (x === j && r !== i) pick[r] = null; }); // each term goes with one situation
      pick[i] = j; paint();
    }));
    const grade = (idk) => {
      if (done || S.over) return; done = true;
      let all = !idk;
      app.querySelectorAll(".mrow").forEach((row) => {
        const i = +row.dataset.i, right = q.rows[i].ans, ok = !idk && q.names[pick[i]] === right;
        if (!ok) all = false;
        row.classList.add(ok ? "right" : "wrong");
        row.querySelectorAll(".mchip").forEach((b) => { b.disabled = true; if (q.names[+b.dataset.j] === right) b.classList.add("right"); else if (+b.dataset.j === pick[i]) b.classList.add("wrong"); });
      });
      $("mcheck").disabled = true;
      answer(it, q, null, { ok: all, idk });
    };
    $("mcheck").onclick = () => grade(false);
    $("idk").onclick = () => grade(true);
  }
  function answer(it, q, btn, forced) {
    const k = it.k, ok = forced ? forced.ok : !!btn && q.opts[btn.dataset.j] === q.ans;
    S.asked++;
    app.querySelectorAll(".opt").forEach((x) => { if (q.opts[x.dataset.j] === q.ans) x.classList.add("right"); else if (x !== btn) x.classList.add("dim"); x.disabled = true; });
    if (btn && !ok) btn.classList.add("wrong");
    // Staged drills: a word only counts as known after its final true/false. A miss anywhere starts it over.
    if (staged) { if (ok) { S.stage[k.id] = it.st + 1; S.rightSteps = (S.rightSteps || 0) + 1; } else S.stage[k.id] = 1; }
    if (!staged) S.lastOk[k.id] = ok;
    else if (!ok) S.lastOk[k.id] = false;
    else if (it.st === 1) queue.splice(Math.min(S.i + 4, queue.length), 0, { k, st: 2 }); // second question a few words later
    else if (it.st === 2) { S.lastOk[k.id] = true; queue.push({ k, st: 3 }); } // learned! quick true/false bonus check at the end
    S.touched = S.touched || new Set(); S.touched.add(k.id);
    if (ok) { (S.okIds ||= new Set()).add(k.id); S.right++; S.combo++; S.best = Math.max(S.best, S.combo); S.xp += mode === "speed" ? 3 : 5; chime("good"); buzz(10); petReact(S.combo % 5 === 0 ? "streak" : "good"); if (!S.wrong.has(k.id)) S.fixed.add(k.id); }
    else {
      S.combo = 0; S.wrong.add(k.id); S.fixed.delete(k.id); if (btn || (forced && !forced.idk)) { chime("bad"); buzz([30, 40, 30]); } petReact("bad");
      // Staged drills: the card comes back a few words later and the word starts over (up to 4 times).
      S.tries[k.id] = (S.tries[k.id] || 0) + 1;
      if (staged && S.tries[k.id] <= 4) queue.splice(Math.min(S.i + 3, queue.length), 0, { k, st: 1 });
    }
    const nextQ = () => { S.i++; draw(); };
    if (mode === "speed") return setTimeout(nextQ, ok ? 250 : 900);
    if (ok && !q.stmt) return setTimeout(nextQ, 550);
    if (ok) {
      $("fb").innerHTML = `<div class="feedback ok"><h3>Correct!</h3>${falseFix(d, q)}<button class="btn good block" id="cont">Next</button></div>`;
      const fb = app.querySelector(".feedback"); app.querySelector(".sess").style.paddingBottom = fb.offsetHeight + 16 + "px";
      $("cont").focus({ preventScroll: true }); $("cont").onclick = nextQ; return;
    }
    const parts = isPair(k) ? k.parts.map((p) => `<p class="small"><b>${esc(p.term)}</b>: ${esc(p.simple)}</p>`).join("") : `<p><b>${esc(k.term)}</b>: ${esc(k.simple)}</p>`;
    $("fb").innerHTML = `<div class="feedback no"><h3>${btn || (forced && !forced.idk) ? "Not quite" : "Here it is"}</h3>${falseFix(d, q)}${btn ? pickedNote(d, q.opts[btn.dataset.j], q.ans) : ""}${parts}${k.confuse ? `<p class="small">${esc(k.confuse)}</p>` : ""}
      <p class="small muted">${staged ? (S.tries[k.id] <= 4 ? `${cardFirst ? "You'll see the card again in a moment, then" : "In a moment"} this word starts over until you get it.` : "Still on your missed list. We'll keep drilling it next time.") : "Saved to your missed words."}</p>
      <button class="btn ghost block" id="seecard">📖 See the card</button><button class="btn bad block" id="cont">Next</button></div>`;
    $("seecard").onclick = () => cardSheet(k, d);
    const fb = app.querySelector(".feedback"); app.querySelector(".sess").style.paddingBottom = fb.offsetHeight + 16 + "px";
    $("cont").focus({ preventScroll: true }); $("cont").onclick = nextQ;
  }
  async function finish(quit) {
    if (S.over) return; S.over = true; clearInterval(timer);
    if (!S.asked) return go(`/c/${id}`);
    // Got it right (and never wrong this round) → off the list. Wrong → on the list.
    let fixed = [...S.fixed].filter((x) => missed0.includes(x)), stillWrong = [...S.wrong];
    // Missed-words drill: a word you finally got right (after seeing its card again) comes off the list.
    // It stays "tricky" for good, so it still comes back more often in reviews.
    if (staged) { fixed = Object.keys(S.lastOk).filter((x) => S.lastOk[x]); stillWrong = Object.keys(S.lastOk).filter((x) => !S.lastOk[x]); }
    await saveMissed(d, stillWrong, fixed);
    let newBest = false;
    if (mode === "speed") { const prev = store.get("sm-speed-" + id, 0); if (S.right > prev) { store.set("sm-speed-" + id, S.right); newBest = prev > 0; } }
    // Words you already learned and missed come up in reviews sooner. Right answers don't change your schedule.
    // New words drill: every word you went through now counts as learned (right or wrong), so it joins reviews and Rapid fire.
    const results = mode === "new" ? [...(S.touched || [])].map((card_id) => ({ card_id, ok: S.lastOk[card_id] === true, mode: "learn" }))
      : practiceResults(d, S.okIds || [], S.wrong);
    await saveRound({ course_id: id, kind: "review", results, xp: S.xp, counts: S.asked >= 5 });
    const nowMissed = missedList(d).length, acc = Math.round((S.right / S.asked) * 100);
    app.innerHTML = `<div class="sess"><div class="cele">
      <div class="big-emoji">${newBest ? "🏆" : mode === "speed" ? "⏱" : acc >= 80 ? "🎯" : "💪"}</div>
      <h1>${mode === "speed" ? (newBest ? `New best: ${S.right}!` : `${S.right} right in ${SECS} seconds`) : `${S.right} of ${S.asked} right`}</h1>
      <p class="muted">${mode === "speed" ? `Best: ${store.get("sm-speed-" + id, 0)}. ` : ""}${mode === "new" ? `${plural((S.touched || new Set()).size, "new word")} learned. ` : ""}${stillWrong.length ? `${plural(stillWrong.length, "word")} ${mode === "missed" ? "still on" : "saved to"} your missed words. ` : S.wrong.size ? "Got them all by the end. " : "Nothing missed. "}${fixed.length ? `${plural(fixed.length, "word")} fixed and taken off the list.` : ""}</p>
      <div class="tiles"><div class="tile xp"><b>${S.xp}</b><span>XP</span></div><div class="tile acc"><b>${acc}%</b><span>Correct</span></div><div class="tile fl"><b>${nowMissed}</b><span>Missed list</span></div></div>
      </div><div class="footbtn stack">
        ${nowMissed ? `<a class="btn primary block" href="#/cram/${id}/missed" id="again-missed">Drill my ${plural(nowMissed, "missed word")}</a>` : ""}
        <button class="btn ${nowMissed ? "" : "primary"} block" id="again">${mode === "speed" ? "Beat it" : "Go again"}</button>
        <a class="btn ghost block" href="#/c/${id}">Back to ${esc(d.course.name)}</a></div></div>`;
    if (!quit) { chime("win"); if (newBest || (mode !== "speed" && acc >= 80)) confetti(newBest ? 1.4 : 0.8); }
    $("again").onclick = () => render();
  }
  if (mode === "speed") {
    S.t0 = Date.now();
    timer = setInterval(() => {
      if (!location.hash.startsWith(`#/cram/${id}/`)) { clearInterval(timer); S.over = true; return; } // left the page
      const left = Math.max(0, SECS - Math.floor((Date.now() - S.t0) / 1000));
      if ($("cnum")) $("cnum").textContent = `${left}s`;
      if ($("cbar")) $("cbar").style.width = (left / SECS) * 100 + "%";
      if (left <= 0) finish();
    }, 250);
  }
  draw();
});

// ---------- Games (one class at a time): Match Rush, Sort It, True or False Blitz ----------
const GAMES = [
  ["bunker", "Bunker Defense", "Aliens are running at your bunker. Tap to shoot. Out of ammo? Answer questions to reload, fast. Wrong answers jam the gun.", "kills"],
  ["boss", "Boss Battle", "Your Maniac vs a boss. Right answers hit it, wrong answers get you hit. Chain combos, fill your power meter, then let it rip.", "pts"],
  ["fall", "Falling Words", "A meaning falls from the top. Tap the right word before it lands. If you have a Maniac, it lands on them! 3 lives, and it speeds up as you go.", "pts"],
  ["match", "Match Rush", "Beat the clock. Match terms to meanings. Every cleared board adds 8 seconds, every wrong pair costs 3.", "pairs"],
  ["sort", "Sort It", "The look-alike stuff from your \"A vs B\" cards. Sort each example into the right term.", "%"],
  ["tf", "True or False Blitz", "60 seconds. Does this term mean this? Tap, or use the arrow keys. Wrong answers cost a point.", "pts"],
];
// Bunker Defense saves its best as wave * 1000 + kills, so a later wave always beats more kills on an earlier one.
const fmtScore = (k, v) => (k === "bunker" ? `Wave ${Math.floor(v / 1000)} (${plural(v % 1000, "kill")})` : `${v} ${GAMES.find((g) => g[0] === k)?.[3] || ""}`);
// Boss Battle needs a hatched Maniac. Eggs see how many study days are left to unlock it.
function bossLock() {
  const p = myPet();
  if (!p) return "🔒 Needs a hatched Maniac. Claim your free egg on Home, then study 3 days to hatch it.";
  if (stageOf(p.days).id === "egg") { const n = Math.max(1, 3 - (p.days || 0)); return `🔒 Hatch your Maniac to unlock: ${plural(n, "more study day")}. Study anything to get there.`; }
  return null;
}
// Games only use words you've had lessons on: the words to play AND the wrong answer choices.
// (Once every lesson is done, that's simply every word.)
// You pick per class on the Games page: "Only words I've learned" or "Every word in the class" (for people who
// play games instead of daily lessons). Default: learned words, unless you've learned fewer than 4 so far.
const gameSrcKey = (id) => `sm-gamesrc-${id}`;
// Smart start: if you've been doing the daily lessons (a quarter of the words learned, at least 4), play your
// lesson words; if you mostly skip lessons and use Study & Games, play the whole set. Your own pick always wins.
// It picks once (the first time you open Games for that class) and then stays put, so it never flips on its own.
const gameSrc = (d) => {
  const id = d.course.id, mine = store.get(gameSrcKey(id), null); if (mine) return mine;
  return "all"; // default: every word in the class (lesson or not), so nothing goes missing
};
// The red "Pick one" glow goes away once you choose, or after you've played 2 games in that class (you're happy with it).
const gamesPlayedKey = (id) => `sm-games-played-${id}`;
const gamePicked = (key, id) => store.get(key, null) !== null || store.get(gamesPlayedKey(id), 0) >= 2;
// "⭐ Important only" (when the class has important words): just those, learned or not.
const impCount = (d) => d.cards.filter((k) => k.important).length;
const learnedOnly = (d) => {
  const src = gameSrc(d);
  if (src === "important" && impCount(d) >= 2) return { ...d, cards: d.cards.filter((k) => k.important), allCount: d.cards.length, impOnly: 1 };
  return src === "all" || src === "important" ? { ...d, allCount: d.cards.length } : { ...d, cards: d.cards.filter((k) => isLearned(d, k)), allCount: d.cards.length };
};
// Games: "A vs B" cards also play as normal words (each side is its own word), so they're never left out.
function gameWords(d) {
  const out = [];
  for (const k of d.cards) {
    if (!isPair(k)) { out.push(k); continue; }
    k.parts.forEach((p, i) => { if (!p.term || !p.simple) return; const id = `${k.id}~${i}`; out.push({ id, parent: k.id, term: p.term, simple: p.simple, definition: p.simple, example: p.example || p.scenario || "", topic: k.topic, important: k.important, parts: [] }); d.progress[id] = d.progress[k.id]; });
  }
  return out;
}
const parentId = (k) => k.parent || k.id;
// Sort It sets come from "A vs B" cards: each term is a bucket, its examples/situations/meanings are the cards to sort.
const sortSets = (d) => d.cards.filter(isPair).map((k) => ({ k, name: k.term, b: k.parts.filter((p) => p.term).map((p) => ({ term: p.term, items: [p.scenario, p.example, p.simple].filter(Boolean).map((t) => maskNames(t, k)) })) })).filter((s) => s.b.length >= 2);
let bdPick = null; // Bunker Defense: which question batches were picked (kept for "Play again", reset on the Games screen)
route(/^\/games\/([\w-]+)$/, async (id) => {
  bdPick = null;
  let d;
  let raw;
  try { raw = await loadCourse(id); d = learnedOnly(raw); } catch (e) { toast(e.message); return go("/"); }
  // Best scores live on your account (so they follow you to any device); older ones on this device are uploaded once.
  const acct = parseBest(d.course.games);
  for (const g of GAME_KINDS) { const loc = store.get(`sm-game-${g}-${id}`, null); if (loc != null && (acct[g] == null || loc > acct[g])) { acct[g] = loc; api(`/courses/${id}/game-best`, { method: "POST", body: { kind: g, score: loc } }).catch(() => {}); } }
  const best = (g) => acct[g] ?? null, sets = sortSets(d);
  app.innerHTML = `${topbar(`/study/${id}`)}<div class="stack">
    <div>${classTag(d.course)}<div class="kicker" style="color:var(--rev)">Games</div><h1 style="margin-top:4px">Learn it by playing</h1>
    <p class="muted">At the end, you pick which misses go on your missed words.</p></div>
    ${(() => {
      const src = gameSrc(raw), ord = store.get(gameWordsKey(id), "mix"), learnedN = d.allCount != null ? raw.cards.filter((k) => !isPair(k) && isLearned(raw, k)).length : 0, allN = raw.cards.filter((k) => !isPair(k)).length;
      const opt = (attr, v, cur, title, small) => `<button type="button" class="gopt ${cur === v ? "on" : ""}" ${attr}="${v}" aria-pressed="${cur === v}"><i class="r" aria-hidden="true"></i><span>${title}<small>${small}</small></span></button>`;
      const box = (key, q, inner) => `<div class="gbox ${gamePicked(key, id) ? "" : "need"}" role="group" aria-label="${q}">${gamePicked(key, id) ? "" : `<span class="gbadge">Pick one</span>`}<span class="gq">${q}</span>${inner}</div>`;
      return `<div class="gset">
        ${box(gameSrcKey(id), "📚 Which words?", opt("data-gs", "learned", src, "From my daily lessons", `${plural(learnedN, "word")} I've had a lesson on`) + opt("data-gs", "all", src, "Whole study set", `all ${allN} words in this class, lesson or not`) + (impCount(raw) >= 2 ? opt("data-gs", "important", src, "⭐ Important only", `${plural(impCount(raw), "word")} marked important`) : ""))}
        ${box(gameWordsKey(id), "🎯 What first?", opt("data-gw", "hard", ord, "Hardest first", "missed & weak words") + opt("data-gw", "mix", ord, "Random", "any word in the set, no repeats until you've seen them"))}
      </div>`;
    })()}
    <div class="ggrid">${GAMES.map(([k, n, desc, u]) => { const lock = k === "boss" || k === "bunker" ? bossLock() : null; const off = !!lock || (k === "sort" && !sets.length) || (k !== "sort" && d.cards.length < 4);
      return `<a class="gtile ${off ? "off" : ""} ${k === "boss" ? "gboss" : ""} ${k === "bunker" ? "gbunker" : ""}" href="${off ? "#/games/" + id : `#/game/${id}/${k}`}"><span class="gico" aria-hidden="true">${{ fall: "🌧", match: "🧩", sort: "🗂", tf: "⚡", boss: "🥊", bunker: "🛡️" }[k]}</span><b>${n}${k === "bunker" ? ` <span class="pill acc">New</span>` : ""}</b><span>${lock || (off ? (k === "sort" ? (sortSets({ ...d, cards: d.cards }).length || d.allCount === d.cards.length ? "Needs \"A vs B\" cards you've learned." : "Unlocks once you learn an \"A vs B\" card.") : "Learn 4+ words, or pick \"Every word\" above.") : desc)}</span><span class="best">${best(k) != null ? `Best: ${fmtScore(k, best(k))}` : "Not played yet"}</span></a>`; }).join("")}</div>
  </div>`;
  app.querySelectorAll("[data-gs]").forEach((b) => (b.onclick = () => { store.set(gameSrcKey(id), b.dataset.gs); render(); }));
  app.querySelectorAll("[data-gw]").forEach((b) => (b.onclick = () => { store.set(gameWordsKey(id), b.dataset.gw); render(); }));
});
let GAME_TOK = null;
route(/^\/game\/([\w-]+)\/(fall|match|sort|tf|boss|bunker)$/, async (id, kind) => {
  setCurClass(id);
  let d;
  try { d = learnedOnly(await loadCourse(id)); } catch (e) { toast(e.message); return go("/"); }
  store.set(gamesPlayedKey(id), store.get(gamesPlayedKey(id), 0) + 1); // counts toward hiding the red "Pick one" glow
  const gw = gameWords(d);
  if (gw.length < 4 && kind !== "sort") { toast("Learn a few more words first, or pick \"Every word in the class\"."); return go(`/games/${id}`); }
  const G = { dead: false, missed: [], right: [], raf: 0, to: 0 };
  const stop = () => { G.dead = true; G.stopBunker?.(); cancelAnimationFrame(G.raf); clearTimeout(G.to); clearInterval(G.tick); if (G.key) document.removeEventListener("keydown", G.key); };
  const here = location.hash, tok = (GAME_TOK = {}); // a newer game (even of the same kind) retires this one
  const alive = () => { if (location.hash !== here || GAME_TOK !== tok) { stop(); return false; } return !G.dead; };
  const meta = GAMES.find((g) => g[0] === kind);
  const hud = (right) => `<div class="sess"><div class="ghud"><a class="btn ghost small" href="#/games/${id}" id="gback">‹ Games</a><button type="button" class="btn ghost small gpause" id="gpause" aria-label="Pause">⏸</button><div class="hud">${right}</div></div>${classTag(d.course)}<div class="kicker">${meta[1]}</div>`;
  // ⏸ Pause, for every game: freezes the clock / falling word / boss timer. Leaving the app pauses too.
  const pauseGame = (on) => {
    if (G.dead || !!G.paused === on || kind === "bunker") return;
    const sess = app.querySelector(".sess"); if (!sess) return;
    if (on) {
      G.paused = true; G.pausedAt = performance.now();
      const bar = $("btbar"); if (bar) { bar.style.transition = "none"; bar.style.width = getComputedStyle(bar).width; }
      const ov = document.createElement("div"); ov.className = "gpaused"; ov.id = "gpaused";
      ov.innerHTML = `<div><b>⏸ Paused</b><span>Take your time. Nothing moves until you're back.</span><button type="button" class="btn primary block" id="gp-res">▶ Resume</button><a class="btn ghost block" href="#/games/${id}">Quit game</a></div>`;
      sess.appendChild(ov); ov.querySelector("#gp-res").onclick = () => pauseGame(false);
    } else {
      const gap = performance.now() - G.pausedAt; G.paused = false;
      if (G.end) G.end += gap; if (G.t0) G.t0 += gap; G.last = 0;
      const bar = $("btbar"); if (bar && G.tmax) { const left = Math.max(0, G.tmax - (performance.now() - G.t0) / 1000); requestAnimationFrame(() => { bar.style.transition = `width ${left}s linear, background-color 1s`; bar.style.width = "0%"; }); }
      $("gpaused")?.remove();
    }
  };
  const onPauseClick = (e) => { if (e.target.closest?.("#gpause")) pauseGame(!G.paused); };
  const onHide = () => { if (document.hidden || (innerWidth > innerHeight && innerHeight < 520 && matchMedia("(pointer: coarse)").matches)) pauseGame(true); };
  window.addEventListener("resize", onHide); cleanupFns.push(() => window.removeEventListener("resize", onHide));
  document.addEventListener("click", onPauseClick); document.addEventListener("visibilitychange", onHide);
  cleanupFns.push(() => { document.removeEventListener("click", onPauseClick); document.removeEventListener("visibilitychange", onHide); });
  const distract = (k, n) => shuffle(gw.filter((x) => x.id !== k.id && x.term !== k.term)).slice(0, n);
  const over = async (score, higherBetter = true, head = "", xpBasis = score) => {
    stop();
    const key = `sm-game-${kind}-${id}`, acctPrev = parseBest(d.course.games)[kind], locPrev = store.get(key, null);
    const prev = acctPrev == null ? locPrev : locPrev == null ? acctPrev : Math.max(acctPrev, locPrev);
    const isBest = prev == null || (higherBetter ? score > prev : score < prev);
    if (isBest) {
      store.set(key, score);
      d.course.games = JSON.stringify({ ...parseBest(d.course.games), [kind]: score });
      api(`/courses/${id}/game-best`, { method: "POST", body: { kind, score } }).catch(() => {});
    }
    const missIds = [...new Set(G.missed.map(parentId))];
    // Games are fast, so misses are NOT saved on their own: you pick which ones (if any) go to your missed words.
    // Right answers still count toward how well you know each word.
    const results = practiceResults(d, [...new Set(G.right.map(parentId))], []);
    const coins = gameXp(xpBasis);
    await saveRound({ course_id: id, kind: "review", results, xp: coins, streak: false, counts: G.right.length + G.missed.length >= 5 });
    const uniq = missIds.map((cid) => d.cards.find((k) => k.id === cid)).filter(Boolean);
    const already = new Set(missedList(d));
    app.innerHTML = `<div class="sess"><div class="cele">
      ${head || `<div class="big-emoji">${isBest && prev != null ? "🏆" : "🎮"}</div>`}
      <h1>${kind === "bunker" ? `Wave ${Math.floor(score / 1000)} · ${plural(score % 1000, "kill")}` : `${score} ${meta[3]}`}</h1>${coins ? `<p class="coinsline">🪙 +${coins} coins · ⚡ +${coins} XP</p>` : `<p class="muted small">Today's game coins are maxed out. Lessons still earn coins.</p>`}<p class="muted">${isBest && prev != null ? "New best!" : prev != null ? `Best: ${fmtScore(kind, Math.max(prev, score))}` : "First game!"}</p>
      ${uniq.length ? `<div class="stack" style="gap:8px;text-align:left;width:100%">
        <div class="kicker">You missed ${plural(uniq.length, "word")}</div>
        <p class="muted small" style="margin:0">Tick the ones you really didn't know to add them to your missed words. Tap a word to see its card.</p>
        ${uniq.map((k) => `<div class="gmiss pick"><label class="gchk"><input type="checkbox" data-id="${k.id}" ${already.has(k.id) ? "checked disabled" : ""} aria-label="Add ${esc(k.term)} to missed words"></label>
          <button type="button" class="gword" data-card="${k.id}"><b>${esc(k.term)}</b><span>${already.has(k.id) ? "Already in your missed words" : esc(k.simple)}</span></button></div>`).join("")}
        <button class="btn block" id="g-save" disabled>Add to missed words</button></div>` : `<p class="muted">Nothing missed. Clean run.</p>`}
      </div><div class="footbtn stack"><button class="btn primary block" id="again">Play again</button><a class="btn ghost block" href="#/games/${id}">Back to games</a></div></div>`;
    const boxes = () => [...app.querySelectorAll(".gchk input:not([disabled])")];
    const sync = () => { const n = boxes().filter((x) => x.checked).length, b = $("g-save"); if (b) { b.disabled = !n; b.textContent = n ? `Add ${plural(n, "word")} to missed words` : "Add to missed words"; b.classList.toggle("primary", !!n); } };
    boxes().forEach((x) => (x.onchange = sync));
    app.querySelectorAll("[data-card]").forEach((b) => (b.onclick = () => cardSheet(d.cards.find((k) => k.id === b.dataset.card), d)));
    if ($("g-save")) $("g-save").onclick = async () => {
      const pick = boxes().filter((x) => x.checked).map((x) => x.dataset.id);
      if (!pick.length) return;
      $("g-save").disabled = true;
      await saveMissed(d, pick, []);
      await saveRound({ course_id: id, kind: "review", results: practiceResults(d, [], pick), xp: 0, counts: false });
      boxes().forEach((x) => { if (x.checked) x.disabled = true; });
      $("g-save").textContent = `✓ Added ${plural(pick.length, "word")}`; $("g-save").classList.remove("primary");
      toast(`${plural(pick.length, "word")} added to your missed words.`);
    };
    if (isBest && prev != null) confetti(1); chime("win");
    $("again").onclick = () => render();
  };

  if (kind === "fall") {
    // Falling Words: a meaning falls; tap the right word before it hits the floor. 3 lives, speeds up.
    const words = gw;
    let bag = [];
    Object.assign(G, { score: 0, lives: 3, speed: 16, y: 0, last: 0, pause: false, cur: null, opts: [] });
    // A hatched Maniac stands at the bottom: words fall toward it, it gets scared as they get close,
    // and a missed word lands on it (bruise, then a bandage, then it's knocked out). Eggs / no pet: the plain floor.
    const pet = myPet() && petMode() !== "off" && stageOf(myPet().days).id !== "egg" ? myPet() : null;
    const petBox = pet ? (["baby", "kid"].includes(stageOf(pet.days).id) ? 156 : 124) : 0;
    app.innerHTML = hud(`<span>Score <b id="fs">0</b></span><span class="lives" id="fl"></span>`) + `<div class="arena${pet ? " haspet" : ""}" id="arena"><div class="drop" id="drop"></div>${pet ? `<div class="fpet" id="fpet" style="width:${petBox}px;height:${petBox}px" aria-hidden="true"></div>` : ""}<div class="floor"></div></div><div class="gopts" id="fo"></div></div>`;
    const drop = $("drop"), arena = $("arena"), fo = $("fo"), fpet = $("fpet");
    const lives = () => { $("fl").innerHTML = [0, 1, 2].map((i) => `<i class="${i < G.lives ? "" : "off"}"></i>`).join(""); }; lives();
    let petState = "";
    const petShow = (mood, cls = "") => {
      if (!fpet) return; const key = mood + cls + (3 - G.lives);
      if (key === petState) return; petState = key;
      fpet.className = "fpet " + cls; fpet.innerHTML = petSVG(pet, { size: petBox, mood, hurt: 3 - G.lives });
    };
    petShow("idle");
    const floorY = () => arena.clientHeight - drop.offsetHeight - 8;
    // Where the word lands: on top of the Maniac's head (or the floor without one).
    const headTop = () => { const g = fpet && fpet.querySelector("svg > g"); if (!g) return null; return g.getBoundingClientRect().top - arena.getBoundingClientRect().top; };
    let landAt = null;
    const maxY = () => { if (fpet && landAt == null) landAt = headTop(); return fpet && landAt != null ? Math.max(40, landAt - drop.offsetHeight + 4) : floorY(); };
    const spawn = () => {
      if (!alive()) return;
      if (!bag.length) bag = gamePick(d, words.length, words).filter((k) => k !== G.cur);
      const k = bag.shift() || words[0]; G.cur = k; markShown(d, [k]);
      G.opts = shuffle([k, ...distract(k, Math.min(3, words.length - 1))]);
      drop.className = "drop"; drop.textContent = maskTerm(k.simple, k); G.y = 0; G.pause = false; drop.style.transform = "translateY(0px)";
      if (G.lives > 0) petShow("idle");
      fo.innerHTML = G.opts.map((o, i) => `<button class="gopt" data-o="${i}">${esc(o.term)}</button>`).join("");
    };
    const lose = (clicked) => {
      G.pause = true; G.lives--; lives(); G.missed.push(G.cur); chime("bad"); buzz([30, 40, 30]);
      if (fpet) {
        // The word slams down onto the Maniac, then it shows the hurt.
        G.y = maxY(); drop.style.transition = "transform .18s ease-in"; drop.style.transform = `translateY(${G.y}px)`;
        setTimeout(() => {
          petState = ""; petShow("yikes", G.lives <= 0 ? "ko" : "ouch");
          // The answer text makes the card taller: bounce it back up so it never covers the Maniac.
          const up = Math.max(0, (landAt ?? floorY()) - drop.offsetHeight - 14);
          drop.style.transition = "transform .3s cubic-bezier(.3,1.6,.6,1)"; drop.style.transform = `translateY(${up}px)`;
          setTimeout(() => { drop.style.transition = ""; }, 320);
        }, clicked >= 0 ? 190 : 10);
      }
      const pk = clicked != null && G.opts[clicked] && G.opts[clicked] !== G.cur ? G.opts[clicked] : null;
      drop.className = "drop no"; drop.innerHTML = `<b>${esc(G.cur.term)}</b> · ${esc(G.cur.simple)}${pk ? `<span class="droppick">✗ <b>${esc(pk.term)}</b> · ${esc(pk.simple)}</span>` : ""}`;
      fo.querySelectorAll(".gopt").forEach((b, i) => { if (G.opts[i] === G.cur) b.classList.add("right"); else if (i === clicked) b.classList.add("wrong"); b.disabled = true; });
      G.to = setTimeout(() => { if (!alive()) return; G.lives <= 0 ? over(G.score) : spawn(); }, pk ? 3000 : 1700);
    };
    fo.onclick = (e) => {
      const b = e.target.closest(".gopt"); if (!b || G.pause || G.dead) return;
      const i = +b.dataset.o;
      if (G.opts[i] === G.cur) {
        G.pause = true; G.score += 10 + Math.round(10 * (1 - G.y / Math.max(1, maxY()))); $("fs").textContent = G.score;
        G.speed = Math.min(60, G.speed + 1.6); G.right.push(G.cur); b.classList.add("right"); drop.className = "drop ok"; chime("good"); buzz(8);
        petState = ""; petShow("happy", "yay");
        G.to = setTimeout(spawn, 420);
      } else lose(i);
    };
    const tick = (t) => {
      if (!alive()) return;
      if (!G.last) G.last = t; const dt = Math.min(0.1, (t - G.last) / 1000); G.last = t;
      if (!G.pause && !G.paused) {
        // With a Maniac the drop has less distance to fall, so it falls slower: same time to impact as before.
        const my = maxY(), f = fpet ? my / Math.max(1, 300 - drop.offsetHeight - 8) : 1; // 300 = the arena height without a Maniac
        G.y += G.speed * f * dt; if (G.y >= my) { G.y = my; lose(-1); } drop.style.transform = `translateY(${G.y}px)`;
        if (fpet && !G.pause) petShow(G.y / my > 0.55 ? "yikes" : "idle", G.y / my > 0.55 ? "scared" : "");
      }
      G.raf = requestAnimationFrame(tick);
    };
    spawn(); G.raf = requestAnimationFrame(tick);
  }

  if (kind === "bunker") {
    if (bossLock() || gw.length < 4) { toast(bossLock() || "Needs at least 4 words."); return go(`/games/${id}`); }
    // Bunker Defense: questions are a mix of your words (meaning / which term / example) and practice-exam questions.
    // Long questions (big examples) come up less often, and aliens slow down while one is on screen.
    const words = gw, pick = () => { if (!G.bag?.length) G.bag = gamePick(d, Math.min(40, words.length), words); return G.bag.shift(); };
    const plainLen = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length;
    const allExam = (d.questions || []).filter((q) => Array.isArray(q.choices) && q.choices.length >= 2 && q.choices[q.answer] != null);
    // If you've added question batches, pick which ones first (all checked by default = a random mix of everything).
    const ORIG = "Original", bnames = batchNames(allExam);
    if (bnames.length && bdPick?.id !== id) {
      const all = [ORIG, ...bnames], saved = store.get("sm-bd-batches-" + id, null);
      const sel = new Set((saved || all).filter((b) => all.includes(b))); if (!sel.size) all.forEach((b) => sel.add(b));
      const cnt = (b) => (b === ORIG ? allExam.filter((q) => !q.batch).length : allExam.filter((q) => q.batch === b).length);
      const draw = () => {
        app.innerHTML = `<div class="sess"><div class="ghud"><a class="btn ghost small" href="#/games/${id}">‹ Games</a><span class="bd-title">🛡️ Bunker Defense</span></div>
          <div class="card stack xcard" style="margin-top:12px"><div class="xsec"><b>Which questions?</b><span class="muted small">All checked = a random mix of everything. Uncheck any you want to skip.</span>
            <div class="xlist">${all.map((b) => `<div class="xbrow ${sel.has(b) ? "on" : ""}"><button type="button" class="xbpick" data-b="${esc(b)}"><span class="xbox">${sel.has(b) ? "✓" : ""}</span><span class="grow">${b === ORIG ? "📘 Original <span class=\"muted small\" style=\"font-weight:600\">· your words + first questions</span>" : esc(b)}</span><small>${b === ORIG ? plural(words.length, "word") : plural(cnt(b), "question")}</small></button></div>`).join("")}</div></div>
            <button class="btn primary block" id="bd-start" ${sel.size ? "" : "disabled"}>${sel.size ? (sel.size === all.length ? "▶ Play · mix of everything" : `▶ Play · ${plural(sel.size, "pick")}`) : "Check at least one"}</button></div></div>`;
        app.querySelectorAll(".xbpick").forEach((b) => (b.onclick = () => { const k = b.dataset.b; sel.has(k) ? sel.delete(k) : sel.add(k); draw(); }));
        $("bd-start").onclick = () => { store.set("sm-bd-batches-" + id, [...sel]); bdPick = { id, sel: [...sel] }; render(); };
      };
      return draw();
    }
    const useSel = bnames.length ? new Set(bdPick.sel) : null;
    const examQs = useSel ? allExam.filter((q) => !q.batch && useSel.has(ORIG)) : allExam;
    // the sources to mix evenly: "Original" (your words + first questions) and each picked batch
    const srcs = useSel ? [...useSel].filter((b) => b === ORIG || bnames.includes(b)) : [ORIG];
    const fromBatch = (b) => { const xs = allExam.filter((q) => q.batch === b); return xs.length ? aiQ(xs[Math.floor(Math.random() * xs.length)]) : null; };
    let sinceLong = 9;
    const wordQ = (k) => {
      if (k.parent) { const others = shuffle(words.filter((x) => x.term !== k.term)).slice(0, 3).map((x) => x.term); return { k, html: `Which term fits?<span class="sub">${esc(k.simple)}</span>`, opts: shuffle([k.term, ...others]), ans: k.term }; }
      const r = Math.random();
      try { return r < 0.45 ? meaningQ(d, k) : r < 0.75 ? termQ(d, k) : exampleQ(d, k); } catch { return termQ(d, k); }
    };
    const nextQ = () => {
      for (let tries = 0; tries < 6; tries++) {
        const src = srcs[Math.floor(Math.random() * srcs.length)] || ORIG;
        let q = src !== ORIG ? fromBatch(src) : examQs.length && Math.random() < 0.3 ? (() => { const x = examQs[Math.floor(Math.random() * examQs.length)]; return aiQ(x); })() : wordQ(pick());
        if (!q || !q.opts || q.opts.length < 2) continue;
        q.opts = q.opts.slice(0, 4); if (!q.opts.includes(q.ans)) continue;
        q.long = plainLen(q.html) + Math.max(...q.opts.map((t) => String(t).length)) > 170;
        if (q.long && sinceLong < 5 && tries < 5) continue; // not too many long ones
        sinceLong = q.long ? 0 : sinceLong + 1;
        return q;
      }
      return wordQ(pick());
    };
    const examGraded = [];
    const pet = myPet(), petSrc = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(petSVG(pet, { size: 300, anim: false, wear: { hat: "army" } }).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" '));
    app.innerHTML = `<div class="sess bdsess"><div class="ghud"><a class="btn ghost small" href="#/games/${id}" id="gback">‹ Games</a><span class="bd-title">🛡️ Bunker Defense</span></div><div id="bdroot"></div></div>`;
    G.stopBunker = bunker($("bdroot"), {
      petSrc, sprite: "/img/bunker-alien.webp", frames: 14, fw: 123, fh: 180, sound: store.get("sm-sound", true), buzz, alive,
      // supply drop: quick "which word is this?" questions, like Falling Words (short, fast)
      quickQ: () => { const k = pick(), others = shuffle(words.filter((x) => x.term !== k.term)).slice(0, 3).map((x) => x.term); return { k, html: `Which word?<span class="sub">${esc(k.simple || k.definition || "")}</span>`, opts: shuffle([k.term, ...others]), ans: k.term }; },
      nextQ, onAnswer: (q, ok) => { if (q.k) (ok ? G.right : G.missed).push(q.k); else if (q.qid) examGraded.push({ q, ok, pick: null }); },
      onEnd: ({ wave, kills }) => {
        if (examGraded.some((g) => !g.ok)) examMissSave(id, examGraded);
        over(wave * 1000 + kills, true, `<div class="big-emoji">🛡️</div>`, kills * 6 + (wave - 1) * 25);
      },
    });
    return;
  }
  if (kind === "boss") {
    if (bossLock() || gw.length < 4) { toast(bossLock() || "Needs at least 4 words."); return go(`/games/${id}`); }
    // Boss Battle: your Maniac vs a random boss. Right = you hit (fast = critical), wrong or time up = it hits you
    // and you see the right answer; that word comes back later. 5 in a row charges a triple-damage Mania Blast.
    // At half health the boss powers up (shorter timer). 3 hearts.
    // A different random boss and stage every fight (never the same boss twice in a row).
    // All 16 bosses have the same odds, big bosses included (so a big boss is a lucky/unlucky surprise).
    const lastB = store.get("sm-boss-last", ""), pool = BOSSES.filter((b) => b.id !== lastB);
    const pet = myPet(), boss = pool[Math.floor(Math.random() * pool.length)], stage = STAGES[Math.floor(Math.random() * STAGES.length)];
    store.set("sm-boss-last", boss.id);
    const words = gw, N = Math.min(12, words.length);
    const queue = gamePick(d, N, words);
    const BIG = !!boss.big, base = Math.ceil(100 / (N * (BIG ? 1.6 : 1))); // big bosses take ~60% more hits
    Object.assign(G, { hp: 100, hearts: 3, combo: 0, best: 0, power: 0, blast: false, rage: false, score: 0, q: null, t0: 0, left: 0, busy: false, asked: 0, mv: 0, finish: "" });
    const petSize = ["baby", "kid"].includes(stageOf(pet.days).id) ? 150 : 124;
    app.innerHTML = hud(`<span class="bhearts" id="bh"></span><span class="btime" id="bt">15</span>`) + `
      <div class="bbars"><div class="bbar me"><i id="bme" style="width:100%"></i></div><b class="bvs">VS</b><div class="bbar foe"><i id="bfoe" style="width:100%"></i></div></div>
      <div class="bnames"><span>${esc(pet.name || "Your Maniac")}</span><span>${esc(boss.name)}</span></div>
      <div class="bpower"><span>POWER</span><div><i id="bpw" style="width:0%"></i></div><span id="bcombo"></span></div>
      <div class="barena stage-${stage.id}" id="barena"><div class="bstage" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div><span class="bstagename">${esc(stage.name)}</span><div class="bfx" id="bfx"></div>
        <div class="bme" id="bmeP" aria-hidden="true"></div>
        <div class="bfoe ${BIG ? "bigboss" : ""}" id="bfoeP" style="--bc:${boss.color}">${bossSVG(boss, BIG ? 158 : 132)}<div class="bmarks" id="bmarks"></div></div></div>
      <div class="bcard" id="bcard"></div></div>`;
    const meP = $("bmeP"), foeP = $("bfoeP"), card = $("bcard"), fx = $("bfx");
    // The golden aura lives inside your Maniac, so it moves with every punch and kick.
    const drawMe = (mood = "idle", cls = "") => { meP.className = "bme " + cls; meP.innerHTML = `<div class="baura ${G.combo >= 3 ? "on" : ""}" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>${petSVG(pet, { size: petSize, mood, hurt: 3 - G.hearts })}`; };
    // How far to dash so a punch or kick actually lands on the boss.
    const setReach = () => { const a = meP.getBoundingClientRect(), b = foeP.getBoundingClientRect(); meP.style.setProperty("--reach", Math.max(40, b.left - a.right + a.width * 0.45) + "px"); };
    const fxAdd = (cls, delay, life, style = "") => setTimeout(() => { if (!alive()) return; const e = document.createElement("i"); e.className = "bfxi " + cls; if (style) e.style.cssText = style; fx.appendChild(e); setTimeout(() => e.remove(), life); }, delay);
    // Where things are in the arena (so blasts come out of your Maniac's body and land on the boss).
    const ctr = (el) => { const a = $("barena").getBoundingClientRect(), r = el.getBoundingClientRect(); return { x: r.left - a.left + r.width / 2, y: r.top - a.top + r.height * 0.55, w: a.width }; };
    const fxAt = (cls, delay, life, css) => setTimeout(() => { if (!alive()) return; const e = document.createElement("i"); e.className = "bfxi " + cls; e.style.cssText = css(); fx.appendChild(e); setTimeout(() => e.remove(), life); }, delay);
    // Boss gets beat up as its health drops: a bruise, then a bandage, then cracks and sweat.
    // ...and gets angrier: redder and shakier the more you hit it.
    const marks = () => { const m = $("bmarks"); if (!m) return; m.className = "bmarks" + (G.hp <= 75 ? " m1" : "") + (G.hp <= 50 ? " m2" : "") + (G.hp <= 25 ? " m3" : "");
      foeP.classList.toggle("angry1", G.hp <= 75 && G.hp > 50); foeP.classList.toggle("angry2", G.hp <= 50 && G.hp > 25); foeP.classList.toggle("angry3", G.hp <= 25); };
    const hitSpark = (delay) => fxAt("bspark", delay, 450, () => { const f = ctr(foeP); return `left:${f.x - 30}px;top:${f.y - 30}px`; });
    const pop = (text, cls) => { const e = document.createElement("div"); e.className = "bpop " + cls; e.textContent = text; fx.appendChild(e); setTimeout(() => e.remove(), 1300); };
    const bars = () => {
      $("bh").innerHTML = [0, 1, 2].map((i) => `<i class="${i < G.hearts ? "" : "off"}">♥</i>`).join("");
      $("bfoe").style.width = Math.max(0, G.hp) + "%"; $("bme").style.width = (G.hearts / 3) * 100 + "%";
      $("bpw").style.width = G.power + "%"; $("bpw").parentElement.classList.toggle("full", G.power >= 100);
      $("bcombo").textContent = G.combo >= 2 ? `COMBO x${G.combo}` : "";
    };
    drawMe(); bars();
    // Intro: VS splash and a taunt, then fight.
    card.innerHTML = `<div class="bintro">${BIG ? `<div class="bigwarn">⚠️ BIG BOSS ⚠️</div><p class="muted small" style="margin:0">Way tougher, hits harder and gives you less time. Good luck.</p>` : `<div class="bvsbig">VS</div>`}<p>“${esc(boss.taunt)}”</p><button class="btn primary block" id="bgo">FIGHT!</button></div>`;
    pop(BIG ? "WARNING!" : "ROUND 1", BIG ? "round warnp" : "round");
    if (BIG) { $("barena").classList.add("bigfight"); buzz([60, 60, 60]); }
    $("bgo").onclick = () => { pop("FIGHT!", "fight"); chime("good"); ask(); };
    // The clock gets shorter as the fight goes on (and shorter again once the boss powers up).
    const timerMax = () => Math.max(BIG ? 4 : 5, Math.round(15 - G.asked * 0.7) - (G.rage ? 3 : 0) - (BIG ? 2 : 0));
    const ask = () => {
      if (!alive()) return;
      if (G.hp <= 0) return win();
      if (G.hearts <= 0) return lose();
      if (!queue.length) queue.push(...gamePick(d, Math.min(6, words.length), words));
      const k = queue.shift(); G.q = k; markShown(d, [k]); G.busy = false; G.asked++;
      const rev = Math.random() < 0.35; // sometimes show the meaning and ask for the word
      const opts = shuffle([k, ...distract(k, 3)]);
      card.innerHTML = `<div class="bq ${G.power >= 100 ? "charged" : ""}"><div class="kicker">${G.power >= 100 ? "⚡ POWER FULL: next hit is a MANIA BLAST" : rev ? "Which word is this?" : "Attack! Pick the meaning"}</div>
        <div class="bprompt">${rev ? esc(maskTerm(k.simple, k)) : `What does <b>${esc(k.term)}</b> mean?`}</div>
        <div class="btimer"><i id="btbar"></i></div>
        <div class="bopts">${opts.map((o, i) => `<button class="bopt" data-i="${i}">${esc(rev ? o.term : maskTerm(o.simple, o))}</button>`).join("")}</div></div>`;
      card.querySelector(".bq").animate([{ transform: "translateY(60%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], { duration: 300, easing: "cubic-bezier(.2,.9,.3,1)" });
      G.t0 = performance.now(); G.left = timerMax();
      const tb = $("btbar"); requestAnimationFrame(() => { tb.style.transition = `width ${G.left}s linear, background-color 1s`; tb.style.width = "0%"; });
      $("bt").textContent = G.left;
      G.tmax = G.left; clearInterval(G.tick); G.tick = setInterval(() => {
        if (!alive()) return clearInterval(G.tick);
        if (G.busy || G.paused) return;
        const tm = G.tmax || (G.tmax = timerMax());
        G.left = Math.max(0, tm - Math.floor((performance.now() - G.t0) / 1000)); $("bt").textContent = G.left; $("bt").classList.toggle("low", G.left <= 3); $("btbar")?.classList.toggle("low", G.left <= 3);
        if (G.left <= 0) answer(-1, opts);
      }, 250);
      card.querySelectorAll(".bopt").forEach((b) => (b.onclick = () => answer(+b.dataset.i, opts)));
    };
    const answer = (i, opts) => {
      if (G.busy) return; G.busy = true; clearInterval(G.tick); const tbs = $("btbar"); if (tbs) { tbs.style.transition = "none"; tbs.style.width = getComputedStyle(tbs).width; }
      const k = G.q, ok = i >= 0 && opts[i] === k, secs = (performance.now() - G.t0) / 1000;
      card.querySelectorAll(".bopt").forEach((b, j) => { if (opts[j] === k) b.classList.add("right"); else if (j === i) b.classList.add("wrong"); b.disabled = true; });
      if (ok) {
        G.right.push(k); G.combo++; G.best = Math.max(G.best, G.combo);
        const blast = G.power >= 100, crit = secs < 4;
        let dmg = base * (blast ? 3 : crit ? 1.5 : 1) + Math.min(10, (G.combo - 1) * 2);
        dmg = Math.round(dmg); G.hp -= dmg; G.score += dmg * 10 + (crit ? 20 : 0);
        G.power = blast ? 0 : Math.min(100, G.power + 20);
        const hitFoe = (delay = 0) => setTimeout(() => { foeP.classList.remove("hit", "atk-slam", "atk-throw", "atk-zap", "atk-pound", "atk-spin"); void foeP.offsetWidth; foeP.classList.add("hit"); }, delay);
        const shake = (delay = 0) => setTimeout(() => { const a = $("barena"); if (!a || !alive()) return; a.classList.remove("shake"); void a.offsetWidth; a.classList.add("shake"); }, delay);
        let land = 0; // when the damage lands
        if (blast) {
          // Ultimates take turns: an energy wave, a star storm, a meteor slam.
          const u = (store.get("sm-boss-ult", -1) + 1) % 3; store.set("sm-boss-ult", u); // rotates across fights too
          const me = ctr(meP);
          if (u === 0) {
            drawMe("happy", "charge"); pop("MANIA... MANIA... BLAST!", "blastp");
            for (let n = 0; n < 8; n++) fxAt("bsuck", n * 60, 600, () => { const a = (n / 8) * Math.PI * 2; return `left:${me.x + 10}px;top:${me.y}px;--dx:${Math.cos(a) * 60}px;--dy:${Math.sin(a) * 60}px`; });
            fxAt("borb", 0, 900, () => `left:${me.x + 14 - 18}px;top:${me.y - 18}px`);
            fxAt("bbeam", 800, 1000, () => `left:${me.x + 20}px;top:${me.y - 26}px;width:${me.w - me.x}px`);
            land = 900; G.finish = "launch";
          } else if (u === 1) { drawMe("happy", "charge"); pop("STAR STORM!", "blastp"); fxAt("borb star", 0, 500, () => `left:${me.x - 18}px;top:${me.y - 50}px`); for (let n = 0; n < 9; n++) fxAdd("bstar", 350 + n * 90, 700, `--x:${55 + Math.random() * 35}%`); land = 600; G.finish = "launch"; }
          else { drawMe("happy", "meteor"); pop("METEOR SLAM!", "blastp"); fxAdd("bimpact", 700, 700); land = 700; G.finish = "launch"; }
          fxAdd("bflash", land, 400); shake(land); hitFoe(land); setTimeout(() => confetti(1), land); buzz([20, 30, 60]);
        } else if (crit) {
          // Fast answer: a quick 3-hit flurry, then an energy ball that bursts on the boss.
          const me = ctr(meP), fo = ctr(foeP);
          setReach(); drawMe("happy", "flurry"); fxAdd("bspeed", 0, 500);
          fxAt("bball", 300, 380, () => `left:${me.x}px;top:${me.y - 11}px;--tx:${fo.x - me.x}px`);
          fxAt("bburst", 650, 500, () => `left:${fo.x - 30}px;top:${fo.y - 30}px`);
          pop("CRITICAL!", "crit"); land = 650; hitFoe(land); shake(land); G.finish = "launch";
        } else {
          // Regular hits take turns: punch, kick, headbutt, energy ball.
          const mv = ["punch", "kick", "headbutt", "ki"][G.mv++ % 4]; setReach();
          if (mv === "ki") { const me = ctr(meP), fo = ctr(foeP); drawMe("happy", "throwki"); fxAt("bball blue", 200, 380, () => `left:${me.x}px;top:${me.y - 11}px;--tx:${fo.x - me.x}px`); fxAt("bburst blue", 560, 450, () => `left:${fo.x - 30}px;top:${fo.y - 30}px`); land = 560; G.finish = "launch"; }
          else { drawMe("happy", mv); land = 220; G.finish = "fall"; }
          pop({ punch: ["POW!", "BAM!"][G.mv % 2], kick: "KICK!", headbutt: "BONK!", ki: "ZAP!" }[mv], "hitp"); hitFoe(land); hitSpark(land);
        }
        setTimeout(marks, land);
        setTimeout(() => pop(`-${dmg}`, "dmg"), land + 100);
        if (G.combo >= 3 && !blast) setTimeout(() => pop(`${G.combo} HIT COMBO!`, "combo"), land + 200);
        // 3+ in a row: a golden aura flares up and stays until you miss.
        if (G.combo === 3) { pop("POWERING UP!", "pup"); }
        meP.querySelector(".baura")?.classList.toggle("on", G.combo >= 3);
        chime("good");
        if (!G.rage && G.hp > 0 && G.hp <= 50) {
          G.rage = true; setTimeout(() => { foeP.classList.add("rage"); fxAdd("bring", 0, 900); fxAdd("bring", 250, 900); shake(0); pop(`${boss.name} is getting MAD!`, "rage"); buzz([40, 40, 40]); }, 700);
        }
        bars();
        setTimeout(() => { if (!alive()) return; if (G.hp <= 0) win(); else ask(); }, (G.rage && G.hp <= 50 && G.hp + dmg > 50 ? 2300 : 900) + (blast ? 900 : crit ? 300 : 0));
      } else {
        G.missed.push(k); queue.splice(Math.min(queue.length, 2 + Math.floor(Math.random() * 3)), 0, k); // comes back soon
        G.combo = 0; G.hearts--; G.power = Math.max(0, G.power - 20); meP.querySelector(".baura")?.classList.remove("on");
        // The boss feeds off your mistakes: it gets a little health back.
        const heal = Math.min(100 - G.hp, 2); if (heal > 0) G.hp += heal;
        // Each boss attacks its own way.
        const atk = boss.attack;
        // How far the boss has to lunge to actually reach your Maniac (bigger bosses, bigger Maniacs...).
        { const a = meP.getBoundingClientRect(), b = foeP.getBoundingClientRect(); foeP.style.setProperty("--breach", -Math.max(40, b.left - a.right + b.width * 0.4) + "px"); }
        foeP.classList.remove("hit", "attack", "atk-slam", "atk-throw", "atk-zap", "atk-pound", "atk-spin"); void foeP.offsetWidth; foeP.classList.add("atk-" + atk);
        // You only get hurt the moment the attack actually lands on you.
        const hurtAt = { slam: 350, spin: 400, throw: 640, zap: 380, pound: 690 }[atk] || 400;
        if (heal > 0) setTimeout(() => { if (!alive()) return; pop(`+${heal}`, "heal"); marks(); bars(); }, hurtAt + 150);
        // Every boss uses its own stuff: papers, books, clocks, candy, ice...
        const fo = ctr(foeP), me = ctr(meP), shot = (delay, cls) => setTimeout(() => { if (!alive()) return; const e = document.createElement("i"); e.className = "bfxi bproj " + cls; e.innerHTML = projSVG(boss); e.style.cssText = `left:${fo.x - 15}px;top:${fo.y - 20}px;--tx:${me.x - fo.x}px;--ty:${me.y - fo.y}px`; fx.appendChild(e); setTimeout(() => e.remove(), 700); }, delay);
        if (atk === "throw") { shot(80, "lob"); shot(200, "lob"); if (BIG) shot(320, "lob"); }
        if (atk === "zap") { fxAdd("bzap", 80, 450); shot(60, "fast"); }
        if (atk === "pound") { fxAdd("bquake", 150, 600); shot(250, "roll"); }
        if (atk === "slam" || atk === "spin") fxAt("bproj hitme", 300, 500, () => `left:${me.x - 15}px;top:${me.y - 30}px`);
        if (atk === "slam" || atk === "spin") setTimeout(() => { const e = fx.querySelector(".hitme"); if (e) e.innerHTML = projSVG(boss); }, 310);
        if (i < 0) pop("TOO SLOW!", "bonk");
        setTimeout(() => { if (!alive()) return; drawMe("yikes", G.hearts <= 0 ? "ko" : "ouch"); fxAt("bspark", 0, 450, () => { const m = ctr(meP); return `left:${m.x - 30}px;top:${m.y - 30}px`; }); pop(["BONK!", "OOF!", "OUCH!"][G.missed.length % 3], "bonk"); $("barena").classList.add("shake"); setTimeout(() => $("barena")?.classList.remove("shake"), 400); bars(); }, hurtAt);
        chime("bad"); setTimeout(() => buzz([30, 40, 30]), hurtAt);
        const pk = i >= 0 ? opts[i] : null;
        setTimeout(() => {
          if (!alive()) return;
          card.innerHTML = `<div class="bq bad"><div class="kicker" style="color:var(--bad)">${G.hearts <= 0 ? "Knocked out!" : `Ouch! ${plural(G.hearts, "heart")} left · this word comes back`}</div>
            <div class="bans ok"><b>${esc(k.term)}</b> = ${esc(k.simple)}</div>
            ${pk ? `<div class="bans no">You picked <b>${esc(pk.term)}</b> = ${esc(pk.simple)}</div>` : `<div class="bans no">Time ran out.</div>`}
            <button class="btn primary block" id="bup">${G.hearts <= 0 ? "See results" : "Get back up"}</button></div>`;
          $("bup").onclick = () => { if (G.hearts > 0) drawMe(); ask(); };
        }, hurtAt + 500);
      }
    };
    const win = () => {
      // Beams, blasts and critical hits send the boss flying off screen; punches and kicks knock it flat.
      clearInterval(G.tick); foeP.classList.add(G.finish === "launch" ? "kofly" : "ko"); pop("K.O.!", "ko"); chime("win"); confetti(1.4);
      G.score += G.hearts * 100 + G.best * 15;
      setTimeout(() => alive() && over(G.score, true, `<div class="bko">K.O.!</div><div class="bres">${esc(pet.name || "Your Maniac")} beat ${esc(boss.name)} · ${plural(G.hearts, "heart")} left · best combo x${G.best}</div>`), 1800);
    };
    const lose = () => {
      clearInterval(G.tick);
      setTimeout(() => alive() && over(G.score, true, `<div class="bko lost">DEFEATED</div><div class="bres">${esc(boss.name)} wins this time. Rematch with the words you missed fresh in your head!</div>`), 300);
    };
  }

  if (kind === "match") {
    // Match Rush: 5 terms + their meanings per board. 45 seconds, +8 per cleared board, -3 per wrong pair.
    Object.assign(G, { left: 45, score: 0, sel: null, last: 0, tiles: [], done: 0 });
    const words = gw;
    app.innerHTML = hud(`<span>Pairs <b id="ms">0</b></span><span><b id="mt">45</b>s</span>`) + `<div class="gtimer"><i id="mbar" style="width:100%"></i></div><div class="mgrid" id="mg"></div></div>`;
    const deal = () => {
      const ts = gamePick(d, Math.min(5, words.length), words); markShown(d, ts); G.done = 0; G.n = ts.length;
      G.tiles = shuffle(ts.flatMap((k) => [{ k, side: "term", x: k.term }, { k, side: "def", x: maskTerm(k.simple, k) }]));
      $("mg").innerHTML = G.tiles.map((t, i) => `<button class="mt ${t.side}" data-i="${i}">${esc(t.x)}</button>`).join("");
    };
    $("mg").onclick = (e) => {
      const b = e.target.closest(".mt"); if (!b || G.dead || b.classList.contains("gone")) return;
      const t = G.tiles[+b.dataset.i];
      if (!G.sel) { G.sel = { b, t }; b.classList.add("sel"); return; }
      if (G.sel.b === b) { b.classList.remove("sel"); G.sel = null; return; }
      if (G.sel.t.side === t.side) { G.sel.b.classList.remove("sel"); G.sel = { b, t }; b.classList.add("sel"); return; }
      const a = G.sel; G.sel = null; a.b.classList.remove("sel");
      if (a.t.k.id === t.k.id) {
        a.b.classList.add("gone"); b.classList.add("gone"); G.score++; G.done++; G.right.push(t.k); $("ms").textContent = G.score; chime("good"); buzz(8);
        if (G.done === G.n) { G.left += 8; G.to = setTimeout(() => alive() && deal(), 250); }
      } else {
        G.left -= 3; G.missed.push((a.t.side === "term" ? a.t : t).k); chime("bad"); buzz([20, 30, 20]);
        [a.b, b].forEach((el) => { el.classList.add("no", "shake"); setTimeout(() => el.classList.remove("no", "shake"), 420); });
      }
    };
    const tick = (ts) => {
      if (!alive()) return;
      if (G.paused) { G.last = ts; G.raf = requestAnimationFrame(tick); return; }
      if (!G.last) G.last = ts; G.left -= Math.min(0.1, (ts - G.last) / 1000); G.last = ts;
      if (!$("mt")) return stop(); // you left the game: stop the clock
      const l = Math.max(0, G.left); $("mt").textContent = Math.ceil(l);
      const bar = $("mbar"); bar.style.width = Math.min(100, (100 * l) / 45) + "%"; bar.className = l < 10 ? "low" : "";
      if (l <= 0) return over(G.score);
      G.raf = requestAnimationFrame(tick);
    };
    deal(); G.raf = requestAnimationFrame(tick);
  }

  if (kind === "sort") {
    // Sort It: examples from your "A vs B" cards. 12 cards, mostly from your weak pair cards.
    const sets = sortSets(d);
    if (!sets.length) { toast("Sort It needs \"A vs B\" cards in this class."); return go(`/games/${id}`); }
    const pickSets = gamePick(d, sets.length, sets.map((x) => x.k)).map((k) => sets.find((x) => x.k.id === k.id));
    let items = shuffle(pickSets.flatMap((st) => st.b.flatMap((bk, j) => bk.items.map((x) => ({ x, st, j }))))).slice(0, 12);
    markShown(d, [...new Set(items.map((it) => it.st.k))]);
    Object.assign(G, { i: 0, score: 0, lock: false });
    const next = () => {
      if (!alive()) return;
      if (G.i >= items.length) return over(Math.round((100 * G.score) / items.length));
      const it = items[G.i];
      app.innerHTML = hud(`<span>${G.i + 1} / ${items.length}</span><span>Right <b>${G.score}</b></span>`) + `
        <p class="muted" style="margin:0">${esc(it.st.name)}</p>
        <div class="sortcard" id="sc">${esc(it.x)}</div>
        <div class="buckets">${it.st.b.map((bk, j) => `<button class="bucket" data-b="${j}">${esc(bk.term)}</button>`).join("")}</div>
        <p class="small" id="sfb" style="min-height:22px"></p></div>`;
      app.querySelectorAll("[data-b]").forEach((b) => (b.onclick = () => {
        if (G.lock || G.dead) return; G.lock = true;
        const ok = +b.dataset.b === it.j;
        if (ok) { G.score++; G.right.push(it.st.k); $("sc").classList.add("ok"); chime("good"); }
        else { G.missed.push(it.st.k); $("sc").classList.add("no"); $("sfb").innerHTML = `It's <b>${esc(it.st.b[it.j].term)}</b>.`; chime("bad"); }
        G.to = setTimeout(() => { G.lock = false; G.i++; next(); }, ok ? 450 : 1400);
      }));
    };
    next();
  }

  if (kind === "tf") {
    // True or False Blitz: 60 seconds. Wrong answers cost a point.
    const words = gw;
    let bag = [];
    Object.assign(G, { score: 0, end: performance.now() + 60000, cur: null, truth: true, lock: false });
    app.innerHTML = hud(`<span>Score <b id="bs">0</b></span><span><b id="bt">60</b>s</span>`) + `<div class="gtimer"><i id="bbar" style="width:100%"></i></div>
      <div class="tfcard" id="tc"><div class="t" id="tt"></div><div class="dd" id="td"></div></div>
      <div class="tfb"><button class="btn block" data-tf="0">False <kbd>←</kbd></button><button class="btn primary block" data-tf="1">True <kbd>→</kbd></button></div>
      <p class="small" id="tfx" style="min-height:44px"></p></div>`;
    const next = () => {
      if (!bag.length) bag = gamePick(d, words.length, words);
      G.cur = bag.shift(); markShown(d, [G.cur]); G.truth = Math.random() < 0.5;
      const other = distract(G.cur, 1)[0] || G.cur; G.other = other;
      $("tt").textContent = G.cur.term; $("td").textContent = "means: " + maskTerm(G.truth ? G.cur.simple : other.simple, G.cur); $("tc").className = "tfcard";
      if (!G.truth && other === G.cur) G.truth = true;
    };
    const ans = (v) => {
      if (G.dead || G.lock) return; const ok = v === G.truth;
      if (ok) { G.score++; G.right.push(G.cur); $("tfx").textContent = ""; chime("good"); }
      else { G.score = Math.max(0, G.score - 1); G.missed.push(G.cur); $("tfx").innerHTML = `<b>${esc(G.cur.term)}</b> means: ${esc(G.cur.simple)}${!G.truth && G.other !== G.cur ? `<br><span class="muted">That other meaning is <b>${esc(G.other.term)}</b>.</span>` : ""}`; chime("bad"); }
      $("bs").textContent = G.score; $("tc").className = "tfcard " + (ok ? "ok" : "no"); G.lock = true;
      G.to = setTimeout(() => { G.lock = false; if (alive()) next(); }, ok ? 220 : 1100);
    };
    app.querySelectorAll("[data-tf]").forEach((b) => (b.onclick = () => ans(b.dataset.tf === "1")));
    G.key = (e) => { if (G.paused) return; if (e.key === "ArrowRight") { e.preventDefault(); ans(true); } if (e.key === "ArrowLeft") { e.preventDefault(); ans(false); } };
    document.addEventListener("keydown", G.key);
    const tick = () => {
      if (!alive()) return;
      if (G.paused) { G.raf = requestAnimationFrame(tick); return; }
      const l = G.end - performance.now(); $("bt").textContent = Math.max(0, Math.ceil(l / 1000));
      const bar = $("bbar"); bar.style.width = Math.max(0, l / 600) + "%"; bar.className = l < 10000 ? "low" : "";
      if (l <= 0) return over(G.score);
      G.raf = requestAnimationFrame(tick);
    };
    next(); tick();
  }
});

// ---------- practice exam ----------
// ---------- ❌ Questions I got wrong (practice exam) ----------
// Every practice-exam question you miss is kept here (by batch), until YOU remove it. Look them over or retake just these.
const plainQ = (html) => String(html || "").replace(/<span class="sub">/g, " (").replace(/<\/span>/g, ")").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const missKey = (q) => q.mk || (q.qid ? "q:" + q.qid : `c:${q.k?.id || ""}:${plainQ(q.html).slice(0, 80)}`);
async function examMissSave(id, graded) {
  let f; try { f = await api(`/fc/${id}`); } catch { return null; }
  const bank = Array.isArray(f.miss) ? f.miss : [], byK = new Map(bank.map((m) => [m.k, m])), T = todayStr();
  for (const g of graded) {
    const q = g.q, key = missKey(q), m = byK.get(key);
    if (!g.ok) {
      const pick = g.pick !== null ? q.opts[g.pick] : null;
      if (m) Object.assign(m, { n: m.n + 1, last: T, pick, right: 0 });
      else { const e = { k: key, q: plainQ(q.html), opts: [...q.opts], ans: q.ans, why: q.why || (q.k ? `${q.k.term}: ${q.k.simple || ""}` : ""), topic: q.topic || "General", batch: q.batch || "Original", n: 1, last: T, pick, right: 0, imp: q.imp ? 1 : 0 }; bank.push(e); byK.set(key, e); }
    } else if (m) m.right = (m.right || 0) + 1;
  }
  try { return (await api(`/fc/${id}/miss`, { method: "POST", body: { miss: bank } })).miss; } catch { return bank; }
}
const missToQ = (m) => ({ mk: m.k, topic: m.topic, batch: m.batch, html: esc(m.q), opts: shuffle([...m.opts]), ans: m.ans, why: m.why, imp: m.imp });
route(/^\/exam\/([\w-]+)\/missed$/, async (id) => {
  setCurClass(id);
  let d, bank = []; const here = location.hash;
  try { d = await loadCourse(id); bank = (await api(`/fc/${id}`)).miss || []; } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here) return;
  let pick = store.get("sm-miss-batch-" + id, "all"), sort = store.get("sm-miss-sort", "most");
  const save = async () => { try { bank = (await api(`/fc/${id}/miss`, { method: "POST", body: { miss: bank } })).miss; } catch (e) { toast(e.message); } };
  const draw = () => {
    if (location.hash !== here) return;
    const names = [...new Set(bank.map((m) => m.batch || "Original"))].sort((a, b) => (a === "Original" ? -1 : b === "Original" ? 1 : a.localeCompare(b)));
    if (pick !== "all" && !names.includes(pick)) pick = "all";
    const list = bank.filter((m) => pick === "all" || (m.batch || "Original") === pick).sort((a, b) => (sort === "most" ? b.n - a.n || (b.last > a.last ? 1 : -1) : b.last > a.last ? 1 : b.last < a.last ? -1 : b.n - a.n));
    const chip = (v, label, n) => `<button type="button" class="ochip ${pick === v ? "on" : ""}" data-pk="${esc(v)}">${label} <small>${n}</small></button>`;
    app.innerHTML = `${topbar(`/exam/${id}`)}<div class="stack">
      <div>${classTag(d.course)}<h1 style="margin-top:6px">❌ Questions I got wrong</h1>
        <p class="muted small" style="margin:2px 0 0">Every practice-exam question you missed stays here until you remove it. Look them over, or retake just these.</p></div>
      ${bank.length ? `
      <div class="ochips">${chip("all", "All", bank.length)}${names.map((b) => chip(b, b === "Original" ? "📘 Original" : esc(b), bank.filter((m) => (m.batch || "Original") === b).length)).join("")}</div>
      <div class="spread"><div class="seg">${[["most", "Most missed"], ["new", "Newest"]].map(([v, t]) => `<button type="button" data-so="${v}" aria-pressed="${sort === v}">${t}</button>`).join("")}</div></div>
      <button class="btn primary block" id="mq-go">📝 Retake ${list.length === bank.length ? "all" : "these"} ${plural(list.length, "question")}</button>
      ${list.map((m) => `<div class="card stack mqcard" style="gap:8px">
        <div class="spread"><span class="pill">${m.batch === "Original" ? "📘 Original" : esc(m.batch)}${m.imp ? " · ⭐" : ""}</span><span class="small ${m.n > 1 ? "mqbad" : "muted"}">Missed ${m.n}×${m.right ? ` · ✓ right ${m.right}× since` : ""}</span></div>
        <p class="prompt" style="font-size:17px;margin:0">${esc(m.q)}</p>
        <ul class="mqopts">${m.opts.map((o) => `<li class="${o === m.ans ? "ok" : o === m.pick ? "no" : ""}">${o === m.ans ? "✓ " : o === m.pick ? "✗ " : ""}${esc(o)}</li>`).join("")}</ul>
        ${m.why ? `<p class="small muted" style="margin:0">${esc(m.why)}</p>` : ""}
        <button class="btn sm ${m.right ? "primary" : ""}" data-rm="${esc(m.k)}">✓ I've got it, remove</button></div>`).join("")}`
      : `<div class="card"><p style="margin:0">Nothing here yet. 🎉 When you miss a question on a practice exam, it shows up here so you can go over it.</p></div>`}
    </div>`;
    app.querySelectorAll("[data-pk]").forEach((b) => (b.onclick = () => { pick = b.dataset.pk; store.set("sm-miss-batch-" + id, pick); draw(); }));
    app.querySelectorAll("[data-so]").forEach((b) => (b.onclick = () => { sort = b.dataset.so; store.set("sm-miss-sort", sort); draw(); }));
    app.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => { bank = bank.filter((m) => m.k !== b.dataset.rm); draw(); toast("Removed. Nice."); await save(); }));
    const gob = app.querySelector("#mq-go"); if (gob) gob.onclick = () => { store.set("sm-exam-missrun-" + id, list.map((m) => m.k)); go(`/exam/${id}`); };
  };
  draw();
});
route(/^\/exam\/([\w-]+)$/, async (id) => {
  setCurClass(id);
  let d, bank = [];
  try { d = await loadCourse(id); } catch (e) { toast(e.message); return go("/"); }
  try { bank = (await api(`/fc/${id}`)).miss || []; } catch {}
  const missRun = store.get("sm-exam-missrun-" + id, null); store.del("sm-exam-missrun-" + id);
  const learnedTopics = new Set(d.cards.filter((k) => isLearned(d, k)).map((k) => k.topic));
  const topics = [...new Set(d.cards.map((k) => k.topic))];
  const hasImp = d.cards.some((k) => k.important) || d.questions.some((q) => q.important);
  const S = { count: 20, from: store.get("sm-exam-from-" + id, "all"), timer: false, topics: new Set(topics), instant: store.get("sm-exam-instant", false), only: hasImp && store.get("sm-exam-only-" + id, "mix") === "important" ? "important" : "mix" };
  const coverKey = "sm-examcov-" + id, examCovered = () => store.get(coverKey, []);
  // Question batches: "Original" = your words + the questions you made the class with. Each "More practice" add is its own batch.
  const ORIG = "Original", batches = batchNames(d.questions);
  const savedB = store.get("sm-exam-batches-" + id, null);
  S.batches = new Set((savedB || [ORIG, ...batches]).filter((b) => b === ORIG || batches.includes(b)));
  if (!S.batches.size) S.batches = new Set([ORIG, ...batches]);
  const splitEven = (n, caps) => { const q = caps.map(() => 0); let left = n; while (left > 0) { const open = caps.map((_, i) => i).filter((i) => q[i] < caps[i]); if (!open.length) break; const each = Math.max(1, Math.floor(left / open.length)); for (const i of shuffle(open)) { if (left <= 0) break; const add = Math.min(each, caps[i] - q[i], left); q[i] += add; left -= add; } } return q; };
  // ⋯ on a batch: rename it or delete it.
  const batchSheet = (name) => {
    const el = sheet(`<h2 style="margin-top:0">${esc(name)}</h2><p class="muted small" style="margin-top:0">${plural(d.questions.filter((q) => q.batch === name).length, "question")}</p>
      <label class="field">Rename<input id="bs-name" value="${esc(name)}" maxlength="40"></label>
      <button class="btn primary block" id="bs-save">Save name</button>
      <button class="btn block" id="bs-del" style="color:var(--bad)">🗑️ Delete these questions</button>`);
    const done = async (body, msg) => { try { await api(`/courses/${id}/batch`, { method: "POST", body: { name, ...body } }); } catch (e) { return toast(e.message); } el.remove(); delete courseCache[id]; toast(msg); render(); };
    el.querySelector("#bs-save").onclick = () => { const to = el.querySelector("#bs-name").value.trim(); if (!to || to === name) return el.remove(); if (batches.includes(to)) return toast("You already have one with that name."); store.set("sm-exam-batches-" + id, [...S.batches].map((b) => (b === name ? to : b))); done({ rename: to }, "Renamed."); };
    el.querySelector("#bs-del").onclick = () => { if (!confirm(`Delete all ${d.questions.filter((q) => q.batch === name).length} questions in "${name}"? This can't be undone.`)) return; done({ delete: true }, "Deleted."); };
  };
  const poolFor = () => {
    const p0 = poolBase(), useB = (q) => S.batches.has(q.batch || ORIG);
    return batches.length ? { cards: S.batches.has(ORIG) ? p0.cards : [], qs: p0.qs.filter(useB) } : p0;
  };
  const poolBase = () => {
    // ⭐ Important only: just important words and your teacher's questions, learned or not (it's what's on the exam).
    if (S.only === "important") return { cards: d.cards.filter((k) => k.important && S.topics.has(k.topic)), qs: d.questions.filter((q) => q.important) };
    const okTopic = (t) => S.topics.has(t) && (S.from === "all" || learnedTopics.has(t));
    return { cards: d.cards.filter((k) => okTopic(k.topic) && (S.from === "all" || isLearned(d, k))), qs: d.questions.filter((q) => q.batch || okTopic(q.topic) || q.important) };
  };
  const setup = () => {
    const p = poolFor(), avail = p.cards.length + p.qs.length;
    const seg = (name, vals, cur, fmt = (v) => v) => `<div class="seg wrap">${vals.map((v) => `<button type="button" data-${name}="${v}" aria-pressed="${String(cur) === String(v)}">${fmt(v)}</button>`).join("")}</div>`;
    const n = Math.min(S.count, avail), on = (v) => (v ? "on" : "");
    const summary = [S.instant ? "Answers right away" : "Score at the end", S.timer ? "Timer on" : "No timer", S.only === "important" ? "" : S.from === "all" ? "Everything" : "What I've learned", S.topics.size === topics.length ? "All topics" : `${S.topics.size} of ${topics.length} topics`].filter(Boolean).join(" · ");
    const cov = avail ? (() => { const c2 = new Set(examCovered()), fresh = p.cards.filter((k) => !c2.has(k.id)).length, miss = missedList(d).filter((x) => p.cards.some((k) => k.id === x)).length;
      return `Each word comes up once. First: ${[miss ? `<b>${plural(miss, "missed word")}</b>` : "", fresh < p.cards.length && fresh ? `<b>${plural(fresh, "word")}</b> not in a practice exam yet` : ""].filter(Boolean).join(", then ") || "a fresh mix of every word"}.`; })() : "";
    app.innerHTML = `${topbar("/c/" + id)}<div class="stack">
      <div>${classTag(d.course)}<h1 style="margin-top:6px">Practice exam</h1></div>
      <div class="card stack xcard">
        <div class="xsec"><b>How many questions?</b>${seg("n", [10, 20, 30, 50], S.count)}</div>
        ${batches.length ? `<div class="xsec"><b>Which questions?</b>
          <div class="xlist">${[ORIG, ...batches].map((b) => { const cnt = b === ORIG ? poolBase().cards.length + poolBase().qs.filter((q) => !q.batch).length : d.questions.filter((q) => q.batch === b).length;
            return `<div class="xbrow ${on(S.batches.has(b))}"><button type="button" class="xbpick" data-b="${esc(b)}"><span class="xbox">${S.batches.has(b) ? "✓" : ""}</span><span class="grow">${b === ORIG ? "📘 Original" : esc(b)}</span><small>${cnt}</small></button>${b === ORIG ? "" : `<button type="button" class="xbmenu" data-bm="${esc(b)}" aria-label="Rename or delete ${esc(b)}">⋯</button>`}</div>`; }).join("")}</div>
          <span class="muted small">Pick more than one to mix them evenly.</span></div>` : ""}
        ${hasImp ? `<label class="xtoggle"><input type="checkbox" id="e-imp" ${S.only === "important" ? "checked" : ""}><span><b>⭐ Only important</b><small>Just your important words and your teacher's questions</small></span></label>` : ""}
        <button class="btn primary block" id="e-go" ${avail ? "" : "disabled"}>${avail ? `Start exam · ${plural(n, "question")}` : "Learn a lesson first, or set Cover to Everything"}</button>
        <details class="xmore" ${S.more ? "open" : ""}><summary><b>⚙️ More settings</b><span class="muted small">${esc(summary)}</span></summary>
          <div class="stack" style="gap:12px;margin-top:12px">
            <div class="xsec"><b>Answers</b>${seg("fb", ["end", "instant"], S.instant ? "instant" : "end", (v) => (v === "instant" ? "Show right away" : "Score at the end"))}</div>
            <div class="xsec"><b>Timer</b>${seg("timer", ["off", "on"], S.timer ? "on" : "off", (v) => (v === "on" ? "1 min / question" : "Off"))}</div>
            ${S.only === "important" ? "" : `<div class="xsec"><b>Cover</b>${seg("from", ["learned", "all"], S.from, (v) => (v === "learned" ? "What I've learned" : "Everything"))}</div>`}
            <div class="xsec"><b>Topics</b><div class="ochips">${topics.map((tp) => `<button type="button" class="ochip ${on(S.topics.has(tp))}" data-topic="${esc(tp)}">${esc(tp)}</button>`).join("")}</div></div>
            ${cov ? `<p class="muted small" style="margin:0">${cov}${p.qs.length ? ` Includes ${plural(p.qs.length, "exam-style question")}.` : ""}</p>` : ""}
          </div></details>
      </div>
      ${bank.length ? `<a class="xmissbtn" href="#/exam/${id}/missed"><span>❌</span><span class="grow"><b>Questions I got wrong</b><small>Look them over or retake just those, by batch</small></span><span class="no-badge">${bank.length}</span></a>` : ""}
      <a class="btn block" href="#/more/${id}?from=exam">➕ Add more questions</a></div>`;
    app.querySelector("details.xmore").ontoggle = (e) => (S.more = e.target.open);
    const imp = app.querySelector("#e-imp"); if (imp) imp.onchange = () => { S.only = imp.checked ? "important" : "mix"; store.set("sm-exam-only-" + id, S.only); setup(); };
    app.querySelectorAll("[data-bm]").forEach((b) => (b.onclick = () => batchSheet(b.dataset.bm)));
    app.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => { S.count = +b.dataset.n; setup(); }));
    app.querySelectorAll("[data-b]").forEach((b) => (b.onclick = () => { const k = b.dataset.b; if (S.batches.has(k) && S.batches.size === 1) return toast("Keep at least one."); S.batches.has(k) ? S.batches.delete(k) : S.batches.add(k); store.set("sm-exam-batches-" + id, [...S.batches]); setup(); }));
    app.querySelectorAll("[data-from]").forEach((b) => (b.onclick = () => { S.from = b.dataset.from; store.set("sm-exam-from-" + id, S.from); setup(); }));
    app.querySelectorAll("[data-only]").forEach((b) => (b.onclick = () => { S.only = b.dataset.only; store.set("sm-exam-only-" + id, S.only); setup(); }));
    app.querySelectorAll("[data-fb]").forEach((b) => (b.onclick = () => { S.instant = b.dataset.fb === "instant"; store.set("sm-exam-instant", S.instant); setup(); }));
    app.querySelectorAll("[data-timer]").forEach((b) => (b.onclick = () => { S.timer = b.dataset.timer === "on"; setup(); }));
    app.querySelectorAll("[data-topic]").forEach((b) => (b.onclick = () => { const k = b.dataset.topic; if (S.topics.has(k) && S.topics.size === 1) return toast("Keep at least one topic."); S.topics.has(k) ? S.topics.delete(k) : S.topics.add(k); setup(); }));
    $("e-go").onclick = () => run(p);
  };
  const run = (p) => {
    if (!batches.length) return runQs(pickQs(p, Math.min(S.count, p.cards.length + p.qs.length)));
    const groups = [...S.batches].map((b) => (b === ORIG ? { b, p: { cards: p.cards, qs: p.qs.filter((q) => !q.batch) } } : { b, p: { cards: [], qs: p.qs.filter((q) => q.batch === b) } })).filter((g) => g.p.cards.length + g.p.qs.length);
    const quota = splitEven(Math.min(S.count, groups.reduce((a, g) => a + g.p.cards.length + g.p.qs.length, 0)), groups.map((g) => g.p.cards.length + g.p.qs.length));
    runQs(shuffle(groups.flatMap((g, i) => (!quota[i] ? [] : g.b === ORIG ? pickQs(g.p, quota[i]) : shuffle(g.p.qs).slice(0, quota[i]).map(aiQ)))));
  };
  const pickQs = (p, n) => {
    // Cover every word if it fits: AI exam questions take only ~20% of the spots (more if there aren't enough words).
    const impQ = p.qs.filter((q) => q.important).length;
    const aiN = S.only === "important" ? Math.min(p.qs.length, Math.max(n - p.cards.length, Math.ceil(n * 0.6)))
      : Math.min(p.qs.length, Math.max(n - p.cards.length, Math.round(n * 0.2), Math.min(impQ, Math.round(n / 2))));
    const aiPicked = shuffle(p.qs.filter((q) => q.important)).concat(shuffle(p.qs.filter((q) => !q.important))).slice(0, aiN), ai = aiPicked.map(aiQ);
    const aiAns = new Set(aiPicked.map((q) => String(q.choices?.[q.answer] ?? q.answer ?? "").toLowerCase()));
    d.seen = S.from === "all" ? null : new Set(d.cards.filter((k) => isLearned(d, k)).map((k) => k.id));
    // Each word once, in this order: missed words, then words that haven't been in a practice exam yet, then the rest.
    // Words already tested by one of the AI questions go last, so the exam doesn't repeat itself.
    // Inside each group, the lowest "Know it" score goes first.
    const missed = new Set(missedList(d)), covered = new Set(examCovered()), rank = (k) => (missed.has(k.id) ? 0 : !covered.has(k.id) ? 1 : 2) + (aiAns.has(k.term.toLowerCase()) ? 3 : 0) + Math.max(0, Math.min(0.9, (need(d, k) + 4) / 30 + Math.random() * 0.1));
    const picked = shuffle([...p.cards]).sort((a, b) => rank(a) - rank(b)).slice(0, n - ai.length);
    // Remember which words were covered; once every word has had a turn, start the rotation over.
    const nowCovered = new Set([...covered, ...picked.map((k) => k.id)]);
    store.set(coverKey, p.cards.every((k) => nowCovered.has(k.id)) ? [] : [...nowCovered]);
    const cardQs = picked.map((k, j) => (isPair(k) ? pairQ(d, k) : [meaningQ, exampleQ, termQ, tfQ][j % 4](d, k)));
    return shuffle(ai.concat(cardQs));
  };
  let missMode = false;
  const runQs = (qs) => {
    const answers = new Array(qs.length).fill(null);
    const endAt = S.timer ? Date.now() + qs.length * 60e3 : 0;
    let i = 0, timerId = null;
    const tick = () => {
      const el = $("timer"); if (!el) return;
      const ms = endAt - Date.now();
      if (ms <= 0) { clearInterval(timerId); return done(); }
      el.textContent = `${Math.floor(ms / 60e3)}:${pad(Math.floor((ms % 60e3) / 1000))}`;
    };
    if (endAt) { timerId = setInterval(tick, 1000); cleanupFns.push(() => clearInterval(timerId)); }
    const show = () => {
      window.scrollTo(0, 0);
      const q = qs[i];
      app.innerHTML = `<div class="sess">
        <div class="sesstop"><button class="iconbtn" id="x" aria-label="Quit">✕</button><div class="bar"><i style="width:${(i / qs.length) * 100}%"></i></div>
          <span class="combo" id="timer" style="color:var(--muted)">${endAt ? "" : `${i + 1}/${qs.length}`}</span></div>
        ${classTag(d.course)}<div class="kicker">${q.imp || q.k?.important ? IMPTAG + " " : ""}Question ${i + 1} of ${qs.length} · ${esc(q.topic || "")}${S.instant && i ? ` · ${answers.slice(0, i).filter((a, j) => a >= 0 && qs[j].opts[a] === qs[j].ans).length}/${i} right` : ""}</div>
        <div class="qbody"><p class="prompt">${q.html}</p>
        <div class="opts">${q.opts.map((o, j) => `<button class="opt ${answers[i] === j ? "sel" : ""}" data-j="${j}"><span class="k">${"ABCDE"[j]}</span><span>${esc(o)}</span></button>`).join("")}</div></div>
        <button class="btn ghost idk ${answers[i] === -1 ? "on" : ""}" id="e-idk">I don't know</button>
        <div class="footbtn row" id="e-foot">${i && !S.instant ? `<button class="btn" id="prev" aria-label="Previous question">◀</button>` : ""}<button class="btn primary grow" id="nx" ${answers[i] === null ? "disabled" : ""}>${i === qs.length - 1 ? "Finish exam" : "Next"}</button></div><div id="fb"></div></div>`;
      if (endAt) tick();
      let armed = false;
      $("x").onclick = () => { if (armed) { clearInterval(timerId); return go(`/c/${id}`); } armed = true; toast("Tap ✕ again to quit the exam."); };
      const next = () => { if (i < qs.length - 1) { i++; show(); } else done(); };
      // "Show right away": lock the answer, show right/wrong and why, then Next.
      const reveal = () => {
        const ok = answers[i] >= 0 && q.opts[answers[i]] === q.ans;
        app.querySelectorAll(".opt").forEach((x) => { x.disabled = true; const o = q.opts[+x.dataset.j]; x.classList.toggle("right", o === q.ans); x.classList.toggle("wrong", +x.dataset.j === answers[i] && !ok); if (o !== q.ans && +x.dataset.j !== answers[i]) x.classList.add("dim"); });
        $("e-idk").hidden = true; $("e-foot").hidden = true;
        const why = q.why || (q.k ? `${q.k.term}: ${q.k.simple}` : "");
        $("fb").innerHTML = `<div class="feedback ${ok ? "ok" : "no"}"><h3>${ok ? "Correct!" : answers[i] === -1 ? "Here's the answer" : "Not quite"}</h3>
          ${ok ? "" : `${answers[i] >= 0 ? pickedNote(d, q.opts[answers[i]], q.ans) : ""}<p style="margin:0"><b>✓ ${esc(q.ans)}</b></p>`}${falseFix(d, q)}${why ? `<p class="small" style="margin:0">${esc(why)}</p>` : ""}
          <button class="btn primary block" id="e-next">${i === qs.length - 1 ? "See my score" : "Next"}</button></div>`;
        chime(ok ? "good" : "bad"); buzz(ok ? 8 : [20, 40, 20]); petReact(ok ? "good" : "bad");
        $("e-next").onclick = next; $("e-next").focus();
      };
      if (S.instant && answers[i] !== null) return reveal();
      app.querySelectorAll(".opt").forEach((b) => (b.onclick = () => { answers[i] = +b.dataset.j; if (S.instant) return reveal(); app.querySelectorAll(".opt").forEach((x) => x.classList.toggle("sel", x === b)); $("e-idk").classList.remove("on"); $("nx").disabled = false; buzz(8); }));
      $("e-idk").onclick = () => { answers[i] = -1; if (S.instant) return reveal(); app.querySelectorAll(".opt").forEach((x) => x.classList.remove("sel")); $("e-idk").classList.add("on"); $("nx").disabled = false; };
      if ($("prev")) $("prev").onclick = () => { i--; show(); };
      $("nx").onclick = next;
    };
    const done = async () => {
      clearInterval(timerId);
      const graded = qs.map((q, j) => ({ q, pick: answers[j] >= 0 ? answers[j] : null, ok: answers[j] >= 0 && q.opts[answers[j]] === q.ans }));
      const score = graded.filter((g) => g.ok).length, pct = Math.round((score / qs.length) * 100);
      const byTopic = {};
      graded.forEach((g) => { const t = g.q.topic || "General"; byTopic[t] ||= { r: 0, n: 0 }; byTopic[t].n++; if (g.ok) byTopic[t].r++; });
      const missCards = [...new Set(graded.filter((g) => !g.ok && g.q.k).map((g) => g.q.k.id))];
      examMissSave(id, graded).then((b) => { if (b) bank = b; });
      const gotNow = missMode ? graded.filter((g) => g.ok).map((g) => g.q.mk) : [];
      MISSES.set(id, missCards);
      saveMissed(d, missCards, []);
      const before = await saveRound({ course_id: id, kind: "exam", xp: score * 5 + (pct === 100 ? 20 : 0), exam: { score, total: qs.length },
        results: practiceResults(d, graded.filter((g) => g.ok && g.q.k).map((g) => g.q.k.id), missCards) });
      const goalHit = !before.goalDone && goalInfo().done;
      const verdict = pct >= 90 ? "You're ready. 🎯" : pct >= 80 ? "Looking strong." : pct >= 70 ? "Getting there." : "Good practice. Study the misses.";
      app.innerHTML = `${topbar("/c/" + id)}<div class="stack">
        <div class="cele" style="padding:10px 0"><div class="big-emoji">${pct >= 80 ? "🏆" : pct >= 60 ? "📈" : "💪"}</div><h1>${pct}%</h1><p class="muted">${score} of ${qs.length} right. ${verdict}${goalHit ? " Daily goal done!" : ""}</p></div>
        <div class="card stack"><h3>By topic</h3>${Object.entries(byTopic).sort((a, b) => a[1].r / a[1].n - b[1].r / b[1].n).map(([t, v]) => {
          const tp = Math.round((v.r / v.n) * 100);
          return `<div class="stack" style="gap:4px"><div class="spread small"><span>${esc(t)}</span><b style="color:${tp >= 80 ? "var(--good)" : tp >= 60 ? "var(--gold)" : "var(--bad)"}">${v.r}/${v.n}</b></div><div class="bar" style="height:8px"><i style="width:${tp}%;background:${tp >= 80 ? "var(--good)" : tp >= 60 ? "var(--gold)" : "var(--bad)"}"></i></div></div>`;
        }).join("")}</div>
        ${missCards.length ? `<button class="btn primary block" id="r-miss">📘 Learn the ${missCards.length === 1 ? "word" : missCards.length + " words"} you missed</button><p class="small muted" style="margin:-6px 0 0;text-align:center">Like a daily lesson: see each card, then get quizzed on it.</p>` : ""}
        ${graded.some((g) => !g.ok) ? `<h3>What you missed</h3>${graded.filter((g) => !g.ok).map((g) => `<div class="card stack" style="gap:8px">
          <p class="prompt" style="font-size:18px">${g.q.html}</p>
          ${g.pick !== null ? `<p class="small" style="color:var(--bad)">✗ You said: ${esc(g.q.opts[g.pick])}</p>${(() => { const w = whatPicked(d, g.q.opts[g.pick], g.q.ans); return w ? `<p class="small muted">${w.isWord ? `<b>${esc(w.term)}</b> means: ${esc(w.simple)}` : `That's the meaning of <b>${esc(w.term)}</b>.`}</p>` : ""; })()}` : `<p class="small muted">You said you didn't know</p>`}
          <p class="small" style="color:var(--good)">✓ ${esc(g.q.ans)}</p>${falseFix(d, g.q)}
          ${g.q.why || g.q.k ? `<p class="small muted">${esc(g.q.why || (g.q.k.term + ": " + g.q.k.simple))}</p>` : ""}</div>`).join("")}` : ""}
        ${gotNow.length ? `<button class="btn primary block" id="r-rmgot">✓ Remove the ${plural(gotNow.length, "question")} I got right from my wrong list</button>` : ""}
        ${graded.some((g) => !g.ok) ? `<a class="btn block" href="#/exam/${id}/missed">❌ See all my wrong questions</a>` : ""}
        <div class="row"><button class="btn grow" id="r-again">Practice again</button><a class="btn grow" href="#/c/${id}">Done</a></div>
        <a class="btn block" href="#/more/${id}?from=exam">➕ Add more practice questions or words</a>
      </div>`;
      chime("win"); confetti(pct >= 80 ? 1.4 : 0.6);
      if ($("r-miss")) $("r-miss").onclick = () => go(`/s/${id}/misses`);
      if ($("r-rmgot")) $("r-rmgot").onclick = async (e) => {
        e.target.disabled = true; let f; try { f = await api(`/fc/${id}`); } catch (er) { e.target.disabled = false; return toast(er.message); }
        const keep = (f.miss || []).filter((m) => !gotNow.includes(m.k));
        try { bank = (await api(`/fc/${id}/miss`, { method: "POST", body: { miss: keep } })).miss; } catch (er) { e.target.disabled = false; return toast(er.message); }
        e.target.textContent = "✓ Removed"; toast(`Removed ${plural(gotNow.length, "question")}. Nice work.`);
      };
      $("r-again").onclick = setup;
    };
    show();
  };
  if (missRun?.length) { const ms = bank.filter((m) => missRun.includes(m.k)); if (ms.length) { missMode = true; return runQs(shuffle(ms.map(missToQ))); } }
  setup();
});

// ---------- settings ----------
route(/^\/settings$/, async () => {
  const u = ME.user;
  const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === u.remind_hour ? "selected" : ""}>${((h + 11) % 12) + 1}:00 ${h < 12 ? "AM" : "PM"}</option>`).join("");
  app.innerHTML = `${topbar("/")}<div class="stack">
    <h1>Settings</h1>
    ${GUEST ? `<div class="card stack">
      <h3>👤 You're using it without an account</h3>
      <div class="notice warn">Everything is saved only in this browser on this device.</div>
      <div class="notice">Don't use a private or incognito window, and don't clear your browsing data, or it's gone.${isIOS ? " On iPhone, the home screen app and Safari keep separate data, so stick to one." : ""}</div>
      <a class="btn primary block" href="#/join">Create an account and keep everything</a>
      <a class="btn block" href="#/welcome" id="s-signin">I already have an account</a>
    </div>` : ""}
    <div class="card">
      ${GUEST ? "" : `<div class="setrow"><span>Username</span><div style="max-width:60%;text-align:right"><input id="s-user" value="${esc(u.username || "")}" autocapitalize="none" spellcheck="false" maxlength="20"><span class="small" id="s-user-msg" style="display:block;color:var(--muted)"></span></div></div>`}
      <div class="setrow"><span>Name</span><input id="s-name" value="${esc(u.name || "")}" style="max-width:55%"></div>
      <div class="setrow"><span>Look</span><div class="seg" role="group" aria-label="Light or dark">${[["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button data-th="${v}" aria-pressed="${themeNow() === v}">${l}</button>`).join("")}</div></div>
      ${plannedToday() ? `<div class="setrow"><span>Daily goal<br><span class="muted small">set by your subjects' plans</span></span><span style="text-align:right">${plural(plannedToday(), "lesson")} today<br><span class="muted small">${ME.courses.filter((c) => c.plan?.perDay).map((c) => `${esc(c.name)}: ${c.plan.perDay}`).join(" · ")}</span></span></div>`
        : `<div class="setrow"><span>Daily goal<br><span class="muted small">review rounds a day</span></span><div class="seg" role="group" aria-label="Rounds per day">${[1, 2, 3, 5].map((n) => `<button data-g="${n}" aria-pressed="${u.daily_goal === n}">${n}</button>`).join("")}</div></div>`}
      ${GUEST ? "" : `<div class="setrow"><span>Reminder time</span><select id="s-hour" aria-label="Reminder time">${hours}</select></div>`}
      ${GUEST || !ME.cron ? "" : (() => { const mins = Math.round((Date.now() - ME.cron.last) / 60000), ok = ME.cron.src === "cf" && mins <= 30;
        return `<p class="small ${ok ? "muted" : ""}" style="margin:-4px 0 0;${ok ? "" : "color:var(--flame)"}">${ok ? "✓ Reminder timer is running (checked " + (mins < 2 ? "just now" : mins + " min ago") + ")." : (ME.cron.src === "cf" ? "⚠️ Reminders may come late: the 15-minute reminder timer hasn't checked in for " + (mins < 60 ? mins + " min" : Math.round(mins / 60) + " h") + "." : "⚠️ Reminders may come late: only the slow backup timer is running, not the 15-minute one.")}</p>`; })()}
      ${GUEST ? "" : `<div class="setrow"><span>Show me on the leaderboard</span><div class="seg"><button id="s-lb" aria-pressed="${!u.lb_hidden}">${u.lb_hidden ? "Hidden" : "Shown"}</button></div></div>`}
      <div class="setrow"><span>Maniac during lessons</span><div class="seg" role="group" aria-label="Maniac during lessons">${[["on", "Corner"], ["end", "End"], ["off", "Off"]].map(([v, l]) => `<button data-pm="${v}" aria-pressed="${petMode() === v}">${l}</button>`).join("")}</div></div>
      ${!u.pet && store.get("sm-egg-hidden", false) ? `<div class="setrow"><span>Free Maniac egg</span><button class="btn sm" id="s-egg">Show it again</button></div>` : ""}
      <div class="setrow"><span>Sounds</span><div class="seg"><button id="s-snd" aria-pressed="${store.get("sm-sound", true)}">${store.get("sm-sound", true) ? "On" : "Off"}</button></div></div>
    </div>
    ${GUEST ? "" : `<div class="card stack"><h3>Daily reminders</h3><p class="muted small" id="n-status">Checking…</p>
      <button class="btn primary block" id="n-on" hidden>Turn on reminders</button><button class="btn block" id="n-test" hidden>Send a test reminder</button></div>
    <div class="card stack"><h3>Password recovery</h3>
      <p class="muted small">${u.has_security ? "✓ Security questions are set. You can use them if you forget your password." : "Set security questions so you can reset your password if you forget it."}</p>
      <button class="btn block" id="s-sec">${u.has_security ? "Change security questions" : "Set up security questions"}</button></div>`}
    <div class="card stack"><h3>Put it on your home screen</h3>
      <p class="muted small">Opens like a real app at <b style="color:var(--fg)">studymania.app</b>. ${GUEST ? "Without an account, do this first and always open it from the icon." : isIOS ? "On iPhone, reminders only work from the home screen app. You'll sign in once there." : ""}</p>
      <button class="btn block" id="s-home">Show me how (iPhone, Samsung, Android)</button></div>
    <div class="card stack">
      ${GUEST ? `<button class="btn ghost danger" id="s-wipe">Erase everything on this device</button>` : `
      <p class="muted small">Signed in as @${esc(u.username || "")} (${esc(u.email)}). Best streak: ${plural(u.best_streak || 0, "day")}. Streak freezes: ${u.freezes || 0} of 2. Get them in the <a href="#/shop">shop</a>.</p>
      <button class="btn block" id="s-out">Sign out</button><button class="btn ghost danger" id="s-del">Delete my account</button>`}
    </div></div>`;
  const patch = async (body) => { try { const r = await api("/me", { method: "PATCH", body }); ME.user = { ...ME.user, ...r.user }; toast("Saved."); } catch (e) { toast(e.message); } };
  $("s-name").onchange = (e) => patch({ name: e.target.value });
  if ($("s-user")) { wireUsernameCheck($("s-user"), $("s-user-msg"), u.username); $("s-user").onchange = (e) => patch({ username: e.target.value }); }
  if ($("s-lb")) $("s-lb").onclick = async (e) => { const hide = !ME.user.lb_hidden; await patch({ lb_hidden: hide }); e.target.textContent = hide ? "Hidden" : "Shown"; e.target.setAttribute("aria-pressed", !hide); };
  app.querySelectorAll("[data-th]").forEach((b) => (b.onclick = () => { store.set("sm-theme", b.dataset.th); applyTheme(b.dataset.th); render(); }));
  if ($("s-hour")) $("s-hour").onchange = async (e) => { await patch({ remind_hour: +e.target.value, tz: tz() }); pushUI(); };
  app.querySelectorAll("[data-g]").forEach((b) => (b.onclick = async () => { await patch({ daily_goal: +b.dataset.g }); app.querySelectorAll("[data-g]").forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
  app.querySelectorAll("[data-pm]").forEach((b) => (b.onclick = () => { store.set("sm-pet-mode", b.dataset.pm); app.querySelectorAll("[data-pm]").forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
  if ($("s-egg")) $("s-egg").onclick = () => { store.set("sm-egg-hidden", false); go("/"); };
  $("s-snd").onclick = (e) => { const v = !store.get("sm-sound", true); store.set("sm-sound", v); e.target.textContent = v ? "On" : "Off"; e.target.setAttribute("aria-pressed", v); if (v) chime("good"); };
  if ($("s-signin")) $("s-signin").onclick = (e) => { e.preventDefault(); GUEST = false; store.set("sm-guest", false); ME = null; authView("login"); };
  if ($("s-home")) $("s-home").onclick = homeScreenSheet;
  if ($("s-sec")) $("s-sec").onclick = () => securitySheet(false, () => render());
  const twice = (btn, label, fn) => { let armed = false; btn.onclick = async () => { if (!armed) { armed = true; btn.textContent = label; return; } await fn(); }; };
  if ($("s-wipe")) twice($("s-wipe"), "Tap again to erase everything", async () => { clearGuest(); GUEST = false; store.set("sm-guest", false); ME = null; go("/welcome"); });
  if ($("s-out")) $("s-out").onclick = async () => { await api("/logout", { method: "POST" }).catch(() => {}); ME = null; go("/welcome"); };
  if ($("s-del")) twice($("s-del"), "Tap again to delete everything", async () => { await api("/account", { method: "DELETE" }); ME = null; go("/welcome"); });
  if (!GUEST) pushUI();
});

async function pushUI() {
  const st = $("n-status"), on = $("n-on"), test = $("n-test");
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    st.textContent = isIOS && !standalone ? "Add Study Mania to your home screen first, then open it from there to turn on reminders." : "This browser can't do reminders. Try Chrome, or Safari from the home screen.";
    return;
  }
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  if (sub && Notification.permission === "granted") store.set("sm-push-on", true);
  if (sub && Notification.permission === "granted") {
    const h = +$("s-hour").value, h2 = secondReminderHour(h), fmt = (x) => `${((x + 11) % 12) + 1}:00 ${x < 12 ? "AM" : "PM"}`;
    st.textContent = `On. On days you haven't studied yet, you'll get a nudge at ${fmt(h)}${h2 !== null ? `, and one more at ${fmt(h2)} if you still haven't` : ""}.`;
    test.hidden = false;
  }
  else if (Notification.permission === "denied") {
    const ua = navigator.userAgent;
    const how = /iPhone|iPad|iPod/.test(ua)
      ? "Open the <b>Settings</b> app → <b>Notifications</b> → <b>Study Mania</b> → turn on <b>Allow Notifications</b>. Not in the list? Delete Study Mania from your home screen, add it again from Safari, open it and tap turn on."
      : /Android/.test(ua)
      ? "Press and hold the Study Mania icon → <b>App info</b> (ⓘ) → <b>Notifications</b> → turn on. Or in Chrome: ⋮ → <b>Settings</b> → <b>Site settings</b> → <b>Notifications</b> → studymania.app → <b>Allow</b>."
      : "Click the icon left of studymania.app in the address bar → set <b>Notifications</b> to <b>Allow</b>, then reload.";
    st.innerHTML = "<b>Notifications are blocked.</b> To turn them on: " + how;
  }
  else { st.textContent = "Get one nudge a day so you don't break your streak."; on.hidden = false; }
  on.onclick = enablePush;
  test.onclick = async () => {
    test.disabled = true;
    try { const r = await api("/push/test", { method: "POST" }); toast(r.sent ? "Sent! It should pop up in a few seconds." : r.why || "Couldn't send. Turn reminders off and on again.", 6000); }
    catch (e) { toast(e.message); }
    test.disabled = false;
  };
}
async function enablePush() {
  try {
    const { key } = await api("/push/key");
    if (!key) return toast("Reminders aren't set up on the server yet.");
    if ((await Notification.requestPermission()) !== "granted") return toast("No problem. You can turn reminders on later.");
    const reg = await navigator.serviceWorker.ready, raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    await api("/push/subscribe", { method: "POST", body: sub.toJSON() });
    store.set("sm-push-on", true);
    await api("/me", { method: "PATCH", body: { tz: tz() } });
    toast("Reminders on."); render();
  } catch (e) { toast(e.message || "Couldn't turn on reminders."); }
}

// ---------- boot ----------
// Study Mania lives at studymania.app now. The old address forwards there,
// except for no-account users, whose progress is stored on the old address,
// and home-screen apps, which keep running from where they were installed.
const OLD_HOME_SCREEN_APP = navigator.standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches;
if (location.hostname === "studymania.pages.dev" && !OLD_HOME_SCREEN_APP) {
  if (!hasGuestData()) { location.replace("https://studymania.app/" + location.hash); }
  else setTimeout(() => toast("Study Mania moved to studymania.app. Make an account in Settings to take your progress with you.", 8000), 1500);
}
// Offline support + automatic updates: check for a new version on open and whenever the app comes back
// to the screen. When one is ready, reload into it (but never in the middle of a lesson or exam).
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((reg) => {
    reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
  }).catch(() => {});
  let hadController = !!navigator.serviceWorker.controller, pendingReload = false;
  const safeToReload = () => !/^#\/(s|exam|add|cram|study|game)\//.test(location.hash) && !/^#\/add$/.test(location.hash);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) { hadController = true; return; } // first install, nothing to refresh
    if (safeToReload()) location.reload(); else pendingReload = true;
  });
  window.addEventListener("hashchange", () => { if (pendingReload && safeToReload()) location.reload(); });
}
// ---------- 🎤 Presentations: practice a talk, a script, a pitch or a Q&A defense ----------
// Separate from classes (no lessons, no hard words). A little XP per part (capped), and practice only
// lights the streak on days with no lessons waiting.
const TALK_INFO = {
  slides: { what: "You have slides and talk about each one. You don't memorize every word: just your opening line, a few points, and the takeaway for each slide.",
    good: "Class presentations, group projects (just your slides), work updates.",
    ex: `<b>Slide 3 · Our results</b><br>Opening: "So what did we actually find?"<br>Points: sales up 23% · mostly repeat buyers · costs stayed flat<br>Takeaway: "The loyalty program paid for itself."` },
  qa: { what: "No slides. Someone asks you questions and you answer out loud: a professor, a panel, an interviewer.",
    good: "Project or thesis defenses, oral exams, interviews, the Q&A after any talk.",
    ex: `<b>Q: "Why did you only survey 120 people?"</b><br>Answer: "120 was enough for a 9% margin of error, and it's what we could reach in 3 weeks."<br>Follow-up they might ask: "Would a bigger sample change the result?"` },
  script: { what: "You have to say it exactly, word for word. You practice one chunk at a time, with hints you can tap when you get stuck.",
    good: "Speeches, monologues, a memorized intro or closing.",
    ex: `<b>Opening</b><br>"Good morning everyone. Three years ago, I couldn't swim a single lap…"<br><b>Part 2</b><br>"What changed wasn't my strength. It was my coach."` },
  pitch: { what: "A short pitch, about 1 to 2 minutes, to sell an idea: hook, problem, solution, proof, and the ask.",
    good: "Startup or class pitches, elevator pitches, Shark Tank-style projects.",
    ex: `<b>Hook</b>: "Every semester, 40% of students cram the night before."<br><b>Problem</b>: cramming doesn't stick<br><b>Ask</b>: "We're asking for $5,000 to launch at 3 schools."` },
};
const TALK_STYLES = {
  word: ["📜 Word for word", "Learn it piece by piece, then say it from memory."],
  keys: ["🎯 Key points", "Say the main ideas in your own words."],
  run: ["⏱️ Run-through", "Start to finish out loud, with a timer."],
  hot: ["🔥 Q&A hot seat", "Random questions, 30 seconds each, plus follow-ups."],
};
const TALK_PARTS = { open: "Openings", points: "Main points", close: "Closings & handoffs", script: "Script", qa: "Q&A" };
const TALK_DEF_STYLE = { slides: "keys", qa: "hot", script: "word", pitch: "run" };
const talkTag = `<span class="talktag">🎤 Presentation</span>`;
const talkWhen = (t) => { if (!t.date) return ""; const n = daysUntil(t.date); return n < 0 ? "Done" : n === 0 ? "Today!" : n === 1 ? "Tomorrow" : `in ${n} days`; };
function talkTile(t) {
  const n = t.date ? daysUntil(t.date) : null, parts = [t.slides && plural(t.slides, TALK_KINDS[t.kind]?.short === "Pitch" ? "part" : "slide"), t.qa && plural(t.qa, "question")].filter(Boolean).join(" · ");
  return `<a class="ctile talk" href="#/talk/${t.id}" style="--sc:${colorVar(t.color)}"><b class="ct-name">${esc(t.title)}</b>${talkTag}
    ${t.date ? `<span class="ct-exam ${n !== null && n >= 0 && n <= 3 ? "warn" : ""}">${talkWhen(t)}</span>` : ""}<span class="ct-meta">${parts || "Add your talk →"}</span></a>`;
}
function talkInfoSheet(kind) {
  const k = TALK_KINDS[kind], i = TALK_INFO[kind];
  const el = sheet(`<h2 style="margin-top:0">${k.icon} ${k.name}</h2><p>${i.what}</p><p class="muted small"><b>Good for:</b> ${i.good}</p>
    <div class="lbl">Example</div><div class="talkex">${i.ex}</div><button class="btn primary block" id="ti-ok" style="margin-top:12px">Got it</button>`);
  el.querySelector("#ti-ok").onclick = () => el.remove();
}
function talkPrompt(t) {
  const kind = t.kind, when = t.date ? ` It's on ${t.date}.` : "";
  const how = {
    slides: `This is a slide presentation with talking points. Put ONE entry in "slides" for each slide I present. If it's a group presentation, include only MY slides, and make "close" my handoff line to the next speaker.
- "open": the opening line for that slide (1 sentence, how I'd actually say it).
- "points": 3 to 5 short talking points (a few words each, not full sentences). About 30 to 40 seconds per slide.
- "close": the takeaway line (or my handoff line).
- "keys": the exact numbers, names and terms I must say on that slide.
- "hook": a tiny memory chain of the points, like "Lifestyle → Entertainment → Brand connection".
- "title": just the slide's title, and "n": its real slide number in the deck (so if my part starts at slide 9, the first one is "n": 9).
- "intro" / "outro": ONLY if I say something before my first slide's opening line or after my last slide's closing line. Never repeat a line that's already in a slide. Leave them "" otherwise.
Also add 5 to 8 likely audience questions in "qa".`,
    qa: `This is a Q&A / defense (no slides). Put 12 to 20 likely questions in "qa", including the tough ones (mark those "tough": true).
- "q": the question. "alt": 2 other ways it could be asked.
- "a": my direct answer, 1 to 3 sentences (20 to 40 seconds out loud).
- "why": the reasoning or proof behind MY answer, in my voice (1 to 2 sentences). Not what the question is testing.
- "follow": the follow-up question they'd most likely ask next.
- "keys": the exact numbers, names and terms my answer must include.
Leave "slides" and "script" empty.`,
    script: `This is a word-for-word script. Split the WHOLE script into "script" chunks of 1 to 3 sentences each, in order, with a short "label" for each (like "Opening", "Slide 2: Pricing"). Copy my words EXACTLY, never reword or shorten them. Also add 3 to 5 likely questions in "qa" if people can ask questions after.`,
    pitch: `This is a short pitch (about 1 to 2 minutes). Use "slides" as the sections of the pitch, in order: Hook, Problem, Solution, Proof, Ask (skip any that don't fit).
- "title": the section name. "open": the exact line I'll say to start it.
- "points": 1 to 3 short beats. "keys": numbers and names I must say.
Also add 5 to 8 tough questions an investor or judge could ask in "qa".`,
  }[kind];
  return `I'm practicing a presentation in an app called Study Mania. It's called "${t.title}".${when}

FIRST: look back through this chat. If my presentation, slides, script, notes or answers are already here, use them. If not, ask me to paste or attach them, then wait.

Then ask me ONE question before writing anything: "Do you already have exact opening and closing lines you want to say, or should I write them for you?" Wait for my answer. (Skip this question if I already told you.)

Rules:
- Keep MY exact words wherever I wrote them. Don't reword my lines.
- Only write new lines where I asked you to or where something is missing.
- Keep it natural, the way a student would actually say it out loud.
- Never put the same line in two places.

${how}

When you're done, reply with ONLY this JSON in ONE code block (leave out anything that doesn't apply, use empty lists):
{"talk":{"intro":"","slides":[{"n":1,"title":"","open":"","points":[""],"close":"","keys":[""],"hook":""}],"outro":"","script":[{"label":"","text":""}],"qa":[{"q":"","alt":[""],"a":"","why":"","follow":"","keys":[""],"tough":false}]}}`;
}
function talkParse(txt) {
  const j = looseJSON(txt), d = cleanTalkData(j.talk || j);
  if (!d.slides.length && !d.qa.length && !d.script.length && !d.intro) throw new Error("No presentation found in that reply. Copy the AI's whole reply and paste it here.");
  return d;
}
// Every practice "part" is one cue → answer.
function talkItems(t, parts, slidesOn) {
  const d = t.data, out = [], N = d.slides.length, mine = d.slides.map((s, i) => [s, i]).filter(([s, i]) => s.mine !== false && (!slidesOn || slidesOn.includes(i)));
  const pitch = t.kind === "pitch", unit = pitch ? "Part" : "Slide", num = (s, i) => s.n || i + 1, real = d.slides.some((s) => s.n);
  const sl = (s, i) => `${mine.length > 1 ? `Your ${unit.toLowerCase()} ${mine.findIndex(([, j]) => j === i) + 1} of ${mine.length} · ` : ""}${unit} ${num(s, i)}${real || pitch ? "" : ` of ${N}`}${s.title ? `: ${s.title}` : ""}`;
  const first = mine[0] ? `${unit} ${num(mine[0][0], mine[0][1])}` : "your first slide";
  if (parts.has("open") && d.intro) out.push({ id: "i", part: "open", grp: "Start", gname: "your opening", where: `Your opening · before ${first}`, cue: "The very first thing you say to start the whole talk", ans: d.intro, exact: true });
  for (const [s, i] of mine) {
    const g = { grp: String(num(s, i)), gname: `${unit} ${num(s, i)}${s.title ? ` (${s.title})` : ""}`, where: sl(s, i) };
    if (parts.has("open") && s.open) out.push({ id: `s${i}o`, part: "open", ...g, cue: `The first thing you say on this ${unit.toLowerCase()}`, ans: s.open, exact: true, keys: s.keys });
    if (parts.has("points") && s.points.length) out.push({ id: `s${i}p`, part: "points", ...g, cue: `The ${plural(s.points.length, "point")} you cover on this ${unit.toLowerCase()}`, ans: s.points, keys: s.keys.length ? s.keys : s.points });
    if (parts.has("close") && s.close) out.push({ id: `s${i}c`, part: "close", ...g, cue: `The last thing you say on this ${unit.toLowerCase()} (takeaway or handoff)`, ans: s.close, exact: true });
  }
  if (parts.has("close") && d.outro) out.push({ id: "o", part: "close", grp: "End", gname: "your closing", where: "Your closing · after your last slide", cue: "The last thing you say to end the whole talk", ans: d.outro, exact: true });
  if (parts.has("script")) d.script.forEach((x, i) => out.push({ id: `x${i}`, part: "script", grp: String(i + 1), gname: `Part ${i + 1}${x.label ? ` (${x.label})` : ""}`, where: `Part ${i + 1} of ${d.script.length}${x.label ? ` · ${x.label}` : ""}`, cue: i ? `Comes right after: "…${d.script[i - 1].text.split(" ").slice(-5).join(" ")}"` : "The very start of your script", ans: x.text, exact: true }));
  // The AI sometimes puts the same line in two places (like the talk's first line AND slide 1's opening). Practice it once.
  const seen = new Set();
  for (let k = out.length - 1; k >= 0; k--) { const x = out[k]; if (Array.isArray(x.ans)) continue; const n = _norm(x.ans).join(" "); if (seen.has(n)) out.splice(k, 1); else seen.add(n); }
  if (parts.has("qa")) d.qa.forEach((x, i) => out.push({ id: `q${i}`, part: "qa", grp: "Q&A", gname: "the Q&A", where: `Question ${i + 1} of ${d.qa.length}${x.tough ? " · tough one" : ""}`, cue: x.q, alts: x.alt, ans: x.a, why: x.why, follow: x.follow, keys: x.keys }));
  return out;
}
// Forgiving check: numbers can be said as words ("twenty three" = 23), small typos are fine.
const NUMW = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
function numWords(text) {
  const ws = _norm(String(text).replace(/(\d),(\d{3})/g, "$1$2").replace(/-/g, " ")), out = [];
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (w in NUMW) {
      let n = NUMW[w];
      if (n >= 20 && NUMW[ws[i + 1]] > 0 && NUMW[ws[i + 1]] < 10) n += NUMW[ws[++i]];
      if (ws[i + 1] === "hundred") { n *= 100; i++; if (ws[i + 1] === "and") i++; if (ws[i + 1] in NUMW) { let m = NUMW[ws[++i]]; if (m >= 20 && NUMW[ws[i + 1]] > 0 && NUMW[ws[i + 1]] < 10) m += NUMW[ws[++i]]; n += m; } }
      if (ws[i + 1] === "thousand") { n *= 1000; i++; }
      out.push(String(n));
    } else if (w === "percent") continue; else out.push(w);
  }
  return out;
}
const talkHit = (said, key) => { const ws = numWords(said), need = numWords(key).filter((w) => !STOP.has(w)); return need.length > 0 && need.filter((n) => ws.some((w) => _near(w, n))).length >= Math.ceil(need.length * 0.75); };
// Which words of the real line did you say? (in order, forgiving with typos and numbers)
function talkDiff(said, text) {
  const ws = numWords(said); let i = 0;
  return String(text).split(/\s+/).filter(Boolean).map((tok) => {
    const need = numWords(tok); if (!need.length) return { tok, hit: true };
    const hit = need.every((w) => { const j = ws.slice(i, i + 8).findIndex((x) => _near(x, w)); if (j < 0) return false; i += j + 1; return true; });
    return { tok, hit };
  });
}
const talkCompare = (said, text) => {
  const d = talkDiff(said, text), pct = Math.round((d.filter((x) => x.hit).length / Math.max(1, d.length)) * 100);
  return `<div class="otip ${pct >= 85 ? "ok" : ""}">${pct >= 85 ? "✨" : "📝"} You got about <b>${pct}%</b> of the words.${pct < 100 ? " The <u>underlined</u> words are ones we didn't catch. The mic can miss words, so trust yourself when you rate it." : ""}</div>
    <div class="card tcmp"><div class="lbl">What you said</div><p class="small">${esc(said)}</p>
      <div class="lbl" style="margin-top:10px">The real line</div><p class="tdiff">${d.map((x) => x.hit ? esc(x.tok) : `<u>${esc(x.tok)}</u>`).join(" ")}</p></div>`;
};
const talkMatch = (said, text) => { const ws = numWords(said), need = numWords(text); if (!need.length) return 0; let i = 0, hit = 0; for (const n of need) { const j = ws.indexOf(ws.slice(i).find((w) => _near(w, n))); if (j >= i) { hit++; i = j + 1; } } return hit / need.length; };
const hintOf = (text, lv) => String(text).split(/\s+/).map((w, i) => (lv >= 2 && i < 4) ? w : w.replace(/^([^a-z0-9]*[a-z0-9])[a-z0-9'’]*/i, "$1_")).join(" ");
// Mic: one phrase at a time (keeps going until you tap Stop or 60s), never redraws the page, always lets go.
let talkRec = null;
const micStop = () => { if (talkRec) talkRec.quit(); };
const micHTML = () => (window.SpeechRecognition || window.webkitSpeechRecognition) ? `<div class="tmic"><button type="button" class="btn small" id="tg-mic">🎤 Tap to speak</button><span class="muted small" id="tg-micst"></span></div>` : "";
function micBind(onText) {
  const btn = app.querySelector("#tg-mic"), ta = app.querySelector("#tg-ans"), st = app.querySelector("#tg-micst");
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!btn || !ta || !SR) return;
  const ui = (on, msg) => { if (!btn.isConnected) return; btn.textContent = on ? "⏹️ Stop" : "🎤 Tap to speak"; btn.classList.toggle("primary", on); if (st) st.textContent = msg || ""; };
  btn.onclick = () => {
    if (talkRec) return talkRec.quit();
    let r; try { r = new SR(); } catch { return ui(false, "The mic doesn't work here. Use the 🎙️ on your keyboard instead."); }
    let want = true, kept = ta.value.trim(), heard = false, starts = 0, cap = 0;
    const t0 = Date.now();
    const quit = (msg) => { if (!want) return; want = false; talkRec = null; clearTimeout(cap); try { r.stop(); } catch {} setTimeout(() => { try { r.abort(); } catch {} }, 1200); ui(false, msg); };
    cap = setTimeout(() => quit(), 60000);
    r.lang = navigator.language || "en-US"; r.continuous = false; r.interimResults = true;
    r.onresult = (e) => { let mid = ""; for (let i = e.resultIndex; i < e.results.length; i++) { const x = e.results[i]; if (x.isFinal) kept = (kept + " " + x[0].transcript).trim(); else mid += x[0].transcript; } heard = true; if (!ta.isConnected) return quit(); ta.value = (kept + " " + mid).trim(); onText(ta.value); };
    r.onerror = (e) => { if (["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error)) quit("Mic is blocked. Use the 🎙️ on your keyboard instead."); else if (e.error === "no-speech" && !heard) quit("Didn't hear anything. Tap to try again, or use the 🎙️ on your keyboard."); };
    r.onend = () => { if (!want) return; if (ta.isConnected) kept = ta.value.trim(); if (ta.isConnected && starts < 8 && Date.now() - t0 < 55000) { starts++; try { r.start(); return; } catch {} } quit(); };
    talkRec = { quit: () => quit() };
    try { r.start(); starts++; ui(true, "Listening… tap Stop when you're done."); } catch { quit("The mic doesn't work here. Use the 🎙️ on your keyboard instead."); }
  };
}
const talkKey = (style, items) => `${style}:${(style === "word" ? items.map((x) => x.id) : items.map((x) => x.id).sort()).join(",")}`;
async function talkLoad(id) { const r = await api(`/talks/${id}`); r.talk.data = cleanTalkData(r.talk.data || {}); return r; }
const talkHead = (back, t, title, sub) => `${topbar(back)}<div><div class="classtag" style="--sc:${colorVar(t.color)}"><span class="dot"></span>${esc(t.title)}</div>${talkTag}<h1 style="margin-top:6px">${title}</h1>${sub ? `<p class="muted">${sub}</p>` : ""}</div>`;

// New presentation: pick a type (with ⓘ), name, date.
route(/^\/talk\/new$/, () => {
  const S = { kind: store.get("sm-talk-kind", "slides"), title: "", date: "" };
  const draw = () => {
    app.innerHTML = `<div class="stack">${topbar("/add")}
      <a class="talkswitch" href="#/add">📚 Adding a class instead? <b>Switch back</b></a>
      <div>${talkTag}<h1 style="margin-top:6px">Practice a presentation</h1><p class="muted">Get your talk into Study Mania, then practice just the parts you want: your openings, the main points, the Q&A.</p></div>
      <div class="field" style="font-weight:700;font-size:15px">What kind is it?
        <div class="tkinds">${Object.entries(TALK_KINDS).map(([k, v]) => `<div class="tkind ${S.kind === k ? "on" : ""}" role="button" tabindex="0" data-k="${k}"><span class="tk-ic">${v.icon}</span><span class="tk-name">${v.name}</span><button type="button" class="ibtn" data-i="${k}" aria-label="What is ${v.name}?">i</button></div>`).join("")}</div></div>
      <label class="field">Name it<input id="t-title" value="${esc(S.title)}" placeholder="e.g. Marketing group project" maxlength="80"></label>
      <label class="field">When is it? <span class="muted small">(optional)</span><input id="t-date" type="date" value="${esc(S.date)}"></label>
      <button class="btn primary block" id="t-next">Next</button></div>`;
    app.querySelector("#t-title").oninput = (e) => (S.title = e.target.value);
    app.querySelector("#t-date").oninput = (e) => (S.date = e.target.value);
    app.querySelectorAll("[data-k]").forEach((b) => (b.onclick = (e) => { if (e.target.closest("[data-i]")) return; S.kind = b.dataset.k; store.set("sm-talk-kind", S.kind); draw(); }));
    app.querySelectorAll("[data-i]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); talkInfoSheet(b.dataset.i); }));
    app.querySelector("#t-next").onclick = async (e) => {
      if (!S.title.trim()) return toast("Give it a name first.");
      e.target.disabled = true;
      try { const r = await api("/talks", { method: "POST", body: { title: S.title, kind: S.kind, date: S.date || null, color: ((ME.talks || []).length + ME.courses.length) % COLORS } }); await loadMe(); go(`/talk/${r.id}/make`); }
      catch (er) { e.target.disabled = false; toast(er.message); }
    };
  };
  draw();
});

// Get the talk in: one copy-paste with your own AI, or type it yourself.
route(/^\/talk\/([\w-]+)\/make$/, async (id) => {
  const here0 = location.hash; let R; try { R = await talkLoad(id); } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here0) return;
  const t = R.talk, has = t.data.slides.length || t.data.qa.length || t.data.script.length;
  const on = (sel, f) => { const el = app.querySelector(sel); if (el) el.onclick = f; };
  app.innerHTML = `<div class="stack">${talkHead(`/talk/${id}`, t, has ? "Redo it with AI" : "Add your presentation", "Your own AI (ChatGPT, Claude or Gemini) turns your slides or notes into practice cards. Free, one copy-paste.")}
    <div class="card stack"><b>1. Copy the prompt</b>
      <button class="btn primary block" id="tm-copy">📋 Copy prompt</button>
      <p class="muted small"><b>Best:</b> paste it into the same AI chat where you made your presentation, so it already has everything. Otherwise attach your slides, script or notes with it.</p></div>
    <div class="card stack"><b>2. Answer its question</b><p class="muted small" style="margin:0">It'll ask once if you have exact opening and closing lines, or if it should write them.</p></div>
    <div class="card stack"><b>3. Paste the AI's whole reply here</b>
      <p class="muted small">Tip: tap the <b>Copy</b> button on the AI's code box (top right of the box), then paste here.</p>
      <textarea id="tm-paste" rows="5" placeholder='Paste the reply (it starts with {"talk":'></textarea>
      <button class="btn primary block" id="tm-add">${has ? "Replace with this" : "Add it"}</button></div>
    <button class="btn ghost block" id="tm-hand">Or type it in yourself</button></div>`;
  on("#tm-copy", async () => { const p = talkPrompt(t); try { await navigator.clipboard.writeText(p); toast("Prompt copied. Paste it into your AI."); } catch { promptSheet(p); } });
  on("#tm-hand", () => go(`/talk/${id}/edit`));
  on("#tm-add", async () => {
    let d; try { d = talkParse(app.querySelector("#tm-paste").value); } catch (e) { return toast(e.message); }
    if (has && !confirm("Replace what you have now with this? Your practice history for it resets.")) return;
    try { await api(`/talks/${id}`, { method: "PATCH", body: { data: d, progress: {} } }); await loadMe(); } catch (e) { return toast(e.message); }
    toast(`Added ${[d.slides.length && plural(d.slides.length, t.kind === "pitch" ? "part" : "slide"), d.script.length && plural(d.script.length, "script part"), d.qa.length && plural(d.qa.length, "question")].filter(Boolean).join(", ")}.`);
    go(`/talk/${id}`);
  });
});

// Overview + pick what to practice and how.
route(/^\/talk\/([\w-]+)$/, async (id) => {
  const here0 = location.hash; let R; try { R = await talkLoad(id); } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here0) return;
  const t = R.talk, d = t.data, k = TALK_KINDS[t.kind];
  if (!d.slides.length && !d.qa.length && !d.script.length && !d.intro) return go(`/talk/${id}/make`);
  const SK = `sm-talk-opt-${id}`, all = talkItems(t, new Set(Object.keys(TALK_PARTS)), null);
  const avail = Object.keys(TALK_PARTS).filter((p) => all.some((x) => x.part === p));
  const O = { parts: avail, style: TALK_DEF_STYLE[t.kind], slides: null, ...store.get(SK, {}) };
  O.parts = O.parts.filter((p) => avail.includes(p)); if (!O.parts.length) O.parts = avail.slice();
  const prog = t.progress || {}, rated = (p) => all.filter((x) => x.part === p && prog.r?.[x.id]).length, nailed = (p) => all.filter((x) => x.part === p && prog.r?.[x.id] === "nailed").length;
  const mySlides = d.slides.map((s, i) => [s, i]).filter(([s]) => s.mine !== false);
  const resumable = () => { const its = talkItems(t, new Set(O.style === "hot" ? ["qa"] : O.parts), O.slides); return its.length && prog.sess?.key === talkKey(O.style, its); };
  const draw = () => {
    const styles = Object.entries(TALK_STYLES).filter(([s]) => s !== "hot" || avail.includes("qa"));
    if (!styles.some(([s]) => s === O.style)) O.style = styles[0][0];
    const n = talkItems(t, new Set(O.style === "hot" ? ["qa"] : O.parts), O.slides).length;
    app.innerHTML = `<div class="stack">${topbar("/")}
      <div><div class="classtag" style="--sc:${colorVar(t.color)}"><span class="dot"></span>${k.icon} ${esc(k.name)} <button type="button" class="ibtn" id="tv-i" aria-label="What is this?">i</button></div>${talkTag}
        <h1 style="margin-top:6px">${esc(t.title)}</h1>${t.date ? `<p class="muted" style="margin:0">${esc(t.date)} · <b>${talkWhen(t)}</b></p>` : ""}</div>
      <div class="card stack"><b>What do you want to practice?</b>
        <div class="tparts">${avail.map((p) => `<label class="tpart"><input type="checkbox" data-p="${p}" ${O.parts.includes(p) ? "checked" : ""} ${O.style === "hot" ? "disabled" : ""}><span>${TALK_PARTS[p]}</span><small>${nailed(p)}/${all.filter((x) => x.part === p).length} nailed</small></label>`).join("")}</div>
        ${mySlides.length > 1 && O.style !== "hot" ? `<div><span class="lbl">${t.kind === "pitch" ? "Parts" : "Slides"}</span><div class="ochips hardchips"><button class="ochip ${!O.slides ? "on" : ""}" data-sl="all">All</button>${mySlides.map(([s, i]) => `<button class="ochip ${O.slides?.includes(i) ? "on" : ""}" data-sl="${i}">${t.kind === "pitch" ? esc(s.title || i + 1) : i + 1}</button>`).join("")}</div></div>` : ""}</div>
      <div class="card stack"><b>How do you like to prepare?</b>
        <div class="tstyles">${styles.map(([s, [nm, sub]]) => `<button class="tstyle ${O.style === s ? "on" : ""}" data-st="${s}"><b>${nm}</b><small>${sub}</small></button>`).join("")}</div></div>
      ${resumable() ? `<button class="btn primary block" id="tv-cont">▶ Continue where I left off</button><button class="btn block" id="tv-go">New round (keeps what you learned)</button>`
        : `<button class="btn primary block" id="tv-go" ${n ? "" : "disabled"}>${n ? `Start · ${plural(n, "part")}` : "Pick something to practice"}</button>`}
      <p class="muted small" style="text-align:center;margin:-4px 0 0">⚡ ${R.xp_today}/${R.cap} XP today from this. ${ME.courses.some((c) => !c.paused && c.plan?.todayLeft > 0) ? "Practice lights your 🔥 streak on days you have no lessons left." : "No lessons waiting today, so practice lights your 🔥 streak."}</p>
      ${O.style === "word" && Object.keys(prog.lv || {}).length ? `<button class="linkbtn" id="tv-reset" style="align-self:center">↺ Restart memorizing from scratch</button>` : ""}
      <a class="btn block" href="#/talk/${id}/all">🃏 Look over everything (no quiz)</a>
      <div class="tvlinks"><a href="#/talk/${id}/edit">✏️ Edit</a><a href="#/talk/${id}/make">🤖 Redo with AI</a><button class="linkbtn" id="tv-del">🗑️ Delete</button></div></div>`;
    const save = () => store.set(SK, O);
    app.querySelector("#tv-i").onclick = () => talkInfoSheet(t.kind);
    app.querySelectorAll("[data-p]").forEach((b) => (b.onchange = () => { O.parts = avail.filter((p) => app.querySelector(`[data-p="${p}"]`).checked); save(); draw(); }));
    app.querySelectorAll("[data-sl]").forEach((b) => (b.onclick = () => {
      const v = b.dataset.sl; if (v === "all") O.slides = null; else { const i = +v, s = new Set(O.slides || []); s.has(i) ? s.delete(i) : s.add(i); O.slides = s.size ? [...s].sort((a, b) => a - b) : null; }
      save(); draw();
    }));
    app.querySelectorAll("[data-st]").forEach((b) => (b.onclick = () => { O.style = b.dataset.st; save(); draw(); }));
    app.querySelector("#tv-go").onclick = () => go(`/talk/${id}/go/new`);
    const tc = app.querySelector("#tv-cont"); if (tc) tc.onclick = () => go(`/talk/${id}/go`);
    const tr = app.querySelector("#tv-reset"); if (tr) tr.onclick = () => { if (confirm("Restart memorizing from scratch? Everything starts back at \"Read it\".")) go(`/talk/${id}/go/reset`); };
    app.querySelector("#tv-del").onclick = async () => {
      if (!confirm(`Delete "${t.title}"? This can't be undone.`)) return;
      try { await api(`/talks/${id}`, { method: "DELETE" }); await loadMe(); toast("Deleted."); go("/"); } catch (e) { toast(e.message); }
    };
  };
  draw();
});

// Edit by hand (also how you add a talk without AI).
route(/^\/talk\/([\w-]+)\/edit$/, async (id) => {
  const here0 = location.hash; let R; try { R = await talkLoad(id); } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here0) return;
  const t = R.talk, D = JSON.parse(JSON.stringify(t.data)), pitch = t.kind === "pitch";
  if (!D.slides.length && !D.qa.length && !D.script.length) { if (t.kind === "qa") D.qa.push({ q: "", alt: [], a: "", why: "", follow: "", keys: [], tough: false }); else if (t.kind === "script") D.script.push({ label: "Opening", text: "" }); else D.slides.push({ title: pitch ? "Hook" : "", open: "", points: [], close: "", keys: [], mine: true }); }
  const ta = (k, v, ph, rows = 2) => `<textarea data-f="${k}" rows="${rows}" placeholder="${esc(ph)}">${esc(v)}</textarea>`;
  const inp = (k, v, ph) => `<input data-f="${k}" value="${esc(v)}" placeholder="${esc(ph)}">`;
  const draw = () => {
    app.innerHTML = `<div class="stack tedit">${talkHead(`/talk/${id}`, t, "Edit", "Everything is optional. Points go one per line.")}
      <label class="field">Name${inp("title", t.title, "Name")}</label>
      <label class="field">Date <span class="muted small">(optional)</span><input type="date" data-f="date" value="${esc(t.date || "")}"></label>
      ${t.kind !== "qa" ? `<label class="field">First line of your talk${ta("intro", D.intro, "Good morning everyone…")}</label>` : ""}
      ${t.kind !== "qa" && t.kind !== "script" || D.slides.length ? `<h3>${pitch ? "Parts" : "Slides"}</h3>${D.slides.map((s, i) => `<div class="card stack">
        <div class="spread"><b>${pitch ? "Part" : "Slide"} ${s.n || i + 1}</b><span class="tedrow">${!pitch ? `<label class="tedchk"><input type="checkbox" data-f="slides.${i}.mine" ${s.mine !== false ? "checked" : ""}> I present this</label>` : ""}<button class="linkbtn" data-del="slides.${i}">Remove</button></span></div>
        ${inp(`slides.${i}.title`, s.title, pitch ? "Hook / Problem / Ask…" : "Slide title")}
        ${ta(`slides.${i}.open`, s.open, "Opening line")}
        ${ta(`slides.${i}.points`, s.points.join("\n"), "Talking points, one per line", 3)}
        ${ta(`slides.${i}.close`, s.close, "Takeaway or handoff line")}
        ${inp(`slides.${i}.keys`, s.keys.join(", "), "Must-say words, with commas")}
        ${inp(`slides.${i}.hook`, s.hook || "", "Memory chain: A → B → C")}</div>`).join("")}
        <button class="btn block" data-add="slides">+ Add ${pitch ? "part" : "slide"}</button>` : ""}
      ${t.kind === "script" || D.script.length ? `<h3>Script</h3>${D.script.map((s, i) => `<div class="card stack"><div class="spread"><b>Part ${i + 1}</b><button class="linkbtn" data-del="script.${i}">Remove</button></div>
        ${inp(`script.${i}.label`, s.label, "Label (like Opening)")}${ta(`script.${i}.text`, s.text, "Exact words, 1 to 3 sentences", 3)}</div>`).join("")}
        <button class="btn block" data-add="script">+ Add script part</button>` : ""}
      ${t.kind !== "qa" ? `<label class="field">Last line of your talk${ta("outro", D.outro, "Thank you, any questions?")}</label>` : ""}
      <h3>Q&A</h3>${D.qa.map((q, i) => `<div class="card stack"><div class="spread"><b>Question ${i + 1}</b><span class="tedrow"><label class="tedchk"><input type="checkbox" data-f="qa.${i}.tough" ${q.tough ? "checked" : ""}> Tough</label><button class="linkbtn" data-del="qa.${i}">Remove</button></span></div>
        ${ta(`qa.${i}.q`, q.q, "The question")}${ta(`qa.${i}.a`, q.a, "Your answer", 3)}${ta(`qa.${i}.why`, q.why, "Why / proof (optional)")}
        ${inp(`qa.${i}.follow`, q.follow, "Likely follow-up question (optional)")}${inp(`qa.${i}.keys`, q.keys.join(", "), "Must-say words, with commas")}</div>`).join("")}
      <button class="btn block" data-add="qa">+ Add question</button>
      <button class="btn primary block" id="te-save">Save</button></div>`;
    app.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => { read(); const k = b.dataset.add;
      D[k].push(k === "qa" ? { q: "", alt: [], a: "", why: "", follow: "", keys: [], tough: false } : k === "script" ? { label: "", text: "" } : { title: "", open: "", points: [], close: "", keys: [], mine: true }); draw(); }));
    app.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { read(); const [k, i] = b.dataset.del.split("."); D[k].splice(+i, 1); draw(); }));
    app.querySelector("#te-save").onclick = async (e) => {
      read(); e.target.disabled = true;
      try { await api(`/talks/${id}`, { method: "PATCH", body: { title: t.title, date: t.date || null, data: D } }); await loadMe(); toast("Saved."); go(`/talk/${id}`); }
      catch (er) { e.target.disabled = false; toast(er.message); }
    };
  };
  const read = () => app.querySelectorAll("[data-f]").forEach((el) => {
    const path = el.dataset.f.split("."), v = el.type === "checkbox" ? el.checked : el.value;
    if (path.length === 1) { if (path[0] === "title" || path[0] === "date") t[path[0]] = v; else D[path[0]] = v; return; }
    const o = D[path[0]][+path[1]], f = path[2];
    o[f] = f === "points" ? String(v).split("\n").map((x) => x.trim()).filter(Boolean) : f === "keys" ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : v;
  });
  draw();
});

// Practice: cue only → say it (or type / dictate) → Show answer → Nailed / Partly / Missed.
// Word-for-word: teach it first, then memorize. Each line goes Read it → Fill the gaps → First letters → From memory.
// One line at a time, slide by slide, and it keeps going back to earlier slides to check you still remember.
// Saves your spot. Coming back? You re-read what you were working on before you continue.
const LEARN_STEPS = ["Read it", "Fill the gaps", "First letters", "From memory"];
function talkChunks(ans) {
  if (Array.isArray(ans)) return ans.slice();
  const out = [];
  for (const piece of String(ans).split(/(?<=[,.;:!?—–])\s+/)) {
    const ws = piece.split(/\s+/).filter(Boolean), n = Math.ceil(ws.length / 6), per = Math.ceil(ws.length / n);
    for (let i = 0; i < ws.length; i += per) out.push(ws.slice(i, i + per).join(" "));
  }
  return out.filter(Boolean);
}
// A long line (or two sentences) is learned in pieces first, then put together.
function talkSplit(text) {
  // Anything but a short line gets split in two (three if it's really long), at the most natural spot near the middle:
  // after a comma or period, or before a word like "because", "and", "but", "which".
  const ws = String(text).split(/\s+/).filter(Boolean);
  if (ws.length <= 10) return [String(text)];
  const JOIN = /^(because|and|but|which|so|while|instead|where|when|that|by|to|rather|then|or)$/i;
  const cut = (w) => {
    let best = Math.round(w.length / 2), score = 99;
    for (let i = Math.max(1, Math.ceil(w.length * 0.25)); i <= Math.floor(w.length * 0.75); i++) {
      const nat = /[.!?]$/.test(w[i - 1]) ? -1.5 : /[,;:—–]$/.test(w[i - 1]) ? 0 : JOIN.test(w[i].replace(/[^a-z]/gi, "")) ? 1 : 4, d = Math.abs(i - w.length / 2) / w.length * 6 + nat;
      if (d < score) { score = d; best = i; }
    }
    return [w.slice(0, best).join(" "), w.slice(best).join(" ")];
  };
  let out = cut(ws);
  while (out.length < 4) { const n = out.map((x) => x.split(" ").length), k = n.indexOf(Math.max(...n)); if (n[k] <= 16) break; out.splice(k, 1, ...cut(out[k].split(" "))); }
  return out;
}
const talkBlank = (c) => c.split(/\s+/).map((w) => w.replace(/^([^a-z0-9]*[a-z0-9])([a-z0-9'’]*)/i, (_, a, b) => a + "_".repeat(Math.min(b.length, 5)))).join(" ");
const talkLetters = (c) => c.split(/\s+/).map((w) => w.replace(/^([^a-z0-9]*[a-z0-9])[a-z0-9'’]*/i, "$1")).join(" ");
function talkLearn(id, t, R, items, prog, fresh) {
  const key = talkKey("word", items), base = items; items = [];
  for (const x of base) {
    const ps = x.exact ? talkSplit(x.ans) : [x.ans];
    if (ps.length < 2) { items.push(x); continue; }
    const half = (i) => ps.length === 2 ? (i ? "2nd half" : "1st half") : `part ${i + 1} of ${ps.length}`;
    ps.forEach((p, i) => items.push({ ...x, id: `${x.id}~${i + 1}`, ans: p, before: ps.slice(0, i).join(" "), piece: half(i).replace(/^./, (c) => c.toUpperCase()),
      say: `Say ONLY ${ps.length === 2 ? "the " : ""}${half(i)} of this line.${i ? " The part before it is shown so you know where you are." : ""}${i < ps.length - 1 ? ` Stop after "…${p.split(/\s+/).slice(-4).join(" ")}"` : ""}` }));
    items.push({ ...x, together: ps.length, needs: ps.map((_, i) => `${x.id}~${i + 1}`), say: `Say the WHOLE line, all ${ps.length} parts together.` });
  }
  const whole = items.filter((x) => !x.piece);
  const here = location.hash, byId = Object.fromEntries(items.map((x) => [x.id, x])), groups = [...new Set(items.map((x) => x.grp))];
  prog.lv = prog.lv || {};
  const sv = !fresh && prog.sess?.key === key ? prog.sess : null, L = (a) => (a || []).map((i) => byId[i]).filter(Boolean);
  let st = {}, flip = {}, pending, active, learned, shaky, final = null, cur = null, stay = false, refresh = false, steps = 0, due = {}, gap = {}, reviewing = null, lastRv = 0, fin = {};
  if (sv) {
    st = { ...sv.st }; flip = { ...(sv.flip || {}) }; active = L(sv.active); learned = new Set((sv.learned || []).filter((i) => byId[i]));
    // Rebuild what's left from the current list, so nothing gets lost if the line pieces changed since you saved.
    pending = items.filter((x) => !active.includes(x) && !learned.has(x.id)); for (const x of items) if (st[x.id] == null) st[x.id] = x.together ? 1 : 0; shaky = new Set(sv.shaky || []); final = sv.final ? L(sv.final) : null;
    cur = byId[sv.cur] || null; stay = !!cur && active[0] === cur; refresh = true; steps = sv.steps || 0; due = { ...(sv.due || {}) }; gap = { ...(sv.gap || {}) };
  } else {
    // Lines you learned on another day start with a quick from-memory check; half-learned ones go one step back.
    for (const x of items) { const lv = prog.lv[x.id]; st[x.id] = lv >= 4 ? 3 : lv ? Math.max(x.together ? 1 : 0, lv - 1) : x.together ? 1 : 0; }
    pending = items.slice(); active = []; learned = new Set(); shaky = new Set();
  }
  let shown = false, typed = "", xpT = R.xp_today;
  cleanupFns.push(micStop);
  const saveSess = () => { prog.sess = { key, st, flip, active: active.map((x) => x.id), pending: pending.map((x) => x.id), learned: [...learned], shaky: [...shaky], final: final && final.map((x) => x.id), cur: cur?.id, steps, due, gap, at: Date.now() }; };
  const send = (ev) => api(`/talks/${id}/practice`, { method: "POST", body: { ev, progress: prog } }).then((r) => {
    if (!r) return; xpT = r.xp_today; if (r.delta > 0 && ME?.user) ME.user.xp += r.delta;
    const pill = app.querySelector("#tg-xp"); if (pill) pill.textContent = `⚡ ${xpT}/${r.cap} XP today`; return r;
  }).catch(() => null);
  const pick = () => {
    // Like lessons: lines you already finished pop back up for a quick from-memory check while you learn the next ones
    // (sooner if you struggled, later each time you nail it).
    reviewing = null;
    const rv = (active.length || pending.length) && steps - (lastRv || 0) >= 2 && whole.find((y) => learned.has(y.id) && due[y.id] != null && due[y.id] <= steps && y !== cur);
    if (rv) lastRv = steps;
    if (rv) { reviewing = rv; return rv; }
    // Bring in the next line when there's nothing to work on, or every line in play is past "Fill the gaps".
    const ready = (y) => !y.needs || y.needs.every((n) => learned.has(n));
    const nx = pending.find(ready);
    if (nx && (!active.length || (active.length < 3 && active.every((x) => st[x.id] >= 2)))) { pending.splice(pending.indexOf(nx), 1); active.unshift(nx); }
    if (!active.length) return null;
    if (active.length > 1 && active[0] === cur) active.push(active.shift());
    return active[0];
  };
  const finish = async () => {
    delete prog.sess;
    const r = await send({ type: "done", items: whole.length });
    if (location.hash !== here) return;
    if (r?.streak_lit) { ME.user.streak = (ME.user.streak || 0) + 1; ME.user.last_study_day = todayStr(); }
    const lessonsLeft = ME.courses.some((c) => !c.paused && c.plan?.todayLeft > 0), weak = items.filter((x) => shaky.has(x.id) || x.needs?.some((n) => shaky.has(n)));
    app.innerHTML = `<div class="cele"><div class="big-emoji">🎤</div><h2>${weak.length ? "Almost there!" : "You've got it memorized!"}</h2>
      <p class="muted" style="margin:0">${plural(whole.length, "line")} learned word for word.</p>
      ${weak.length ? `<div class="otip" style="text-align:left">🔁 Go over these again later: <b>${weak.map((x) => esc(x.gname)).filter((v, i, a) => a.indexOf(v) === i).join(", ")}</b>. Coming back after a break is what makes it stick.</div>` : `<p class="muted small">Tip: run it once more tonight and once tomorrow. That's what locks it in.</p>`}
      ${r?.streak_lit ? `<div class="notice ok">🔥 Streak lit! No lessons were waiting today, so practice counted.</div>` : lessonsLeft && ME.user.last_study_day !== todayStr() ? `<p class="muted small">Practice lights your streak only on days with no lessons left. Do today's lesson to keep it going.</p>` : ""}
      <button class="btn primary block" id="tg-again">Practice again</button><a class="btn block" href="#/talk/${id}">Done</a></div>`;
    app.querySelector("#tg-again").onclick = () => go(`/talk/${id}/go/new`);
  };
  const strip = (x) => groups.length < 2 ? "" : `<div class="tstrip">${groups.map((g) => {
    const its = items.filter((y) => y.grp === g), all = final ? its.every((y) => !final.includes(y)) : its.every((y) => learned.has(y.id)), started = its.some((y) => st[y.id] > 0 || learned.has(y.id));
    const nm = g === "Start" ? "Opening" : g === "End" ? "Closing" : g === "Q&A" ? "Q&A" : `${t.kind === "pitch" || t.kind === "script" ? "Part" : "Slide"} ${g}`;
    return `<span class="tchip ${x.grp === g ? "on" : all ? "done" : started ? "started" : ""}">${all && x.grp !== g ? "✓ " : ""}${esc(nm)}</span>`;
  }).join("")}</div>`;
  const draw = () => {
    if (location.hash !== here) return;
    // Welcome back: re-read what you were in the middle of, then keep going.
    if (refresh) {
      const mid = [...active, ...items.filter((x) => learned.has(x.id))].filter((x, i, a) => a.indexOf(x) === i);
      if (!mid.length) { refresh = false; return draw(); }
      app.innerHTML = `<div class="stack opq talkgo"><div class="fctop"><a class="btn ghost small" href="#/talk/${id}">✕</a><div class="grow"></div></div>
        <div><div class="kicker">Welcome back</div><h2 style="margin:4px 0">Read these once more out loud</h2><p class="muted small" style="margin:0">Quick refresher of what you were working on. Then you pick up where you left off.</p></div>
        ${items.filter((x) => mid.includes(x) && !(x.piece && mid.some((y) => y.needs?.includes(x.id)))).map((x) => `<div class="card"><div class="twhere">${esc(x.where)}</div><div class="muted small">${esc(x.cue)}</div><div class="tlines">${talkChunks(x.ans).map((c) => `<div>${esc(c)}</div>`).join("")}</div></div>`).join("")}
        <button class="btn primary block" id="tg-ready">I read them ✓ Keep going</button></div>`;
      app.querySelector("#tg-ready").onclick = () => { refresh = false; draw(); scrollTo(0, 0); };
      return;
    }
    if (!final && !shown && !stay) cur = pick();
    stay = false;
    if (!cur && !final) { if (whole.length < 2) return finish(); final = whole.slice(); }
    if (final && !final.length) return finish();
    const x = final ? final[0] : cur, s = final || reviewing ? 3 : st[x.id], ch = talkChunks(x.ans);
    if (!final) cur = x;
    const stepsDone = items.reduce((a, y) => a + (learned.has(y.id) ? 4 : st[y.id]), 0), pct = final ? 90 + 10 * (1 - final.length / whole.length) : (stepsDone / (items.length * 4)) * 90;
    const newest = Math.max(-1, ...items.filter((y) => !pending.includes(y)).map((y) => groups.indexOf(y.grp)));
    const back = !final && !reviewing && s >= 1 && groups.indexOf(x.grp) < newest;
    const body = s === 0 ? `<div class="tlines">${ch.map((c) => `<div>${esc(c)}</div>`).join("")}</div>`
      : s === 1 ? `<div class="tlines">${ch.map((c, i) => { const h = (i + (flip[x.id] || 0)) % 2; return `<div class="${h ? "gap" : ""}">${esc(h ? talkBlank(c) : c)}</div>`; }).join("")}</div>`
      : s === 2 ? `<div class="tlines letters">${ch.map((c) => `<div>${esc(talkLetters(c))}</div>`).join("")}</div>` : "";
    const tip = final ? "Final run: say each one from memory, in order, like the real thing."
      : s === 0 ? `Read it out loud <b>2 times</b>, slowly, one piece at a time.`
      : s === 1 ? "Say the whole thing out loud, filling in the blank parts."
      : s === 2 ? "Only the first letter of each word. Say the whole thing."
      : "No help this time. Say it from memory.";
    const match = shown && s === 3 && typed.trim() ? Math.round(talkMatch(typed, x.ans) * 100) : null;
    app.innerHTML = `<div class="stack opq talkgo">
      <div class="fctop"><a class="btn ghost small" href="#/talk/${id}" aria-label="Save and exit">✕</a><div class="bar grow"><i style="width:${pct}%"></i></div><button class="btn ghost small" id="tg-restart" title="Restart from scratch">↺ Restart</button></div>
      ${strip(x)}
      <div class="spread"><span class="lsteps">${final ? `<b>Final run · ${whole.length - final.length + 1}/${whole.length}</b>` : reviewing ? `<b>🔁 Quick check</b>` : LEARN_STEPS.map((n, i) => `<i class="${i < s ? "done" : i === s ? "on" : ""}">${i + 1}</i>`).join("") + `<b>${LEARN_STEPS[s]}</b>`}</span><span class="fcxp" id="tg-xp">⚡ ${xpT}/${R.cap} XP today</span></div>
      ${reviewing ? `<div class="trevisit">🔁 Quick check on <b>${esc(x.gname)}</b>, which you already learned. Say it from memory.</div>` : back ? `<div class="trevisit">🔁 Back to <b>${esc(x.gname)}</b>. Do you still remember it?</div>` : !final && s === 0 ? `<div class="trevisit new">🆕 New: <b>${esc(x.gname)}</b></div>` : ""}
      ${x.together && s <= 1 && !final ? `<div class="trevisit new">🧩 You learned it in ${x.together} pieces. Now put them together.</div>` : ""}
      <div class="card"><div class="twhere">${esc(x.where)}</div><p class="opqq">${esc(x.cue)}</p>${x.say ? `<div class="tsayit">${x.piece ? `<span class="tpiece">🧩 ${x.piece}</span> ` : `<span class="tpiece">🧩 Whole line</span> `}${esc(x.say)}</div>` : ""}${x.before ? `<div class="tbefore"><span class="lbl">Already learned (don't say this)</span>${esc(x.before)}</div>` : ""}${shown ? "" : body}</div>
      ${shown ? `${match !== null ? talkCompare(typed, x.ans) : `<div class="card"><div class="lbl">${x.piece ? `The ${esc(x.piece.toLowerCase())}` : "Exact words"}</div><div class="tlines">${ch.map((c) => `<div>${esc(c)}</div>`).join("")}</div></div>`}
        <p class="muted small" style="text-align:center">How did you do?</p>
        <div class="orate"><button class="btn" data-r="missed">❌ Missed it</button><button class="btn" data-r="partly">🟡 Partly</button><button class="btn" data-r="nailed">✅ Nailed it</button></div>`
      : `<p class="muted small" style="margin:0">${tip}</p>
        ${s === 3 ? `<div class="tsay"><textarea id="tg-ans" rows="3" placeholder="Optional: type it, or tap 🎙️ on your keyboard and talk">${esc(typed)}</textarea>${micHTML()}</div>` : ""}
        <button class="btn primary block" id="tg-show">${s === 0 ? "I read it out loud ✓" : "Check it"}</button>
        ${!final && !reviewing && s >= 1 ? `<button class="btn ghost small" id="tg-back">↩ Too hard? Go back to "${LEARN_STEPS[s - 1]}"</button>` : ""}`}
    </div>`;
    const ta = app.querySelector("#tg-ans"); if (ta) ta.oninput = () => (typed = ta.value);
    micBind((v) => (typed = v));
    app.querySelector("#tg-restart")?.addEventListener("click", () => { if (confirm("Restart memorizing these from scratch? Everything starts back at \"Read it\".")) { micStop(); go(`/talk/${id}/go/reset`); } });
    app.querySelector("#tg-back")?.addEventListener("click", () => { micStop(); st[x.id] = s - 1; prog.lv[x.id] = Math.min(prog.lv[x.id] || 0, s - 1) || prog.lv[x.id]; stay = true; typed = ""; saveSess(); send(null); draw(); scrollTo(0, 0); });
    app.querySelector("#tg-show")?.addEventListener("click", () => {
      micStop();
      if (s === 0) { st[x.id] = 1; prog.lv[x.id] = Math.max(prog.lv[x.id] || 0, 1); active.push(active.shift()); steps++; saveSess(); send(null); draw(); return scrollTo(0, 0); }
      shown = true; draw();
    });
    app.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
      const r = b.dataset.r; prog.r[x.id] = r;
      steps++;
      if (final) { final.shift(); if (r !== "nailed") { shaky.add(x.id); prog.lv[x.id] = Math.min(prog.lv[x.id] || 0, 3); fin[x.id] = (fin[x.id] || 0) + 1; if (fin[x.id] <= 2) final.push(x); } }
      else if (reviewing) {
        if (r === "nailed") { gap[x.id] = Math.min(6, (gap[x.id] || 3) + 1); due[x.id] = steps + gap[x.id]; }
        else { learned.delete(x.id); delete due[x.id]; st[x.id] = r === "partly" ? 2 : 1; active.unshift(x); stay = true; cur = x; shaky.add(x.id); prog.lv[x.id] = st[x.id]; gap[x.id] = 3; toast(r === "partly" ? "Let's go over that one again with first letters." : "No worries. Let's relearn that one."); }
        reviewing = null;
      } else {
        if (r === "nailed") st[x.id]++; else if (r === "missed") { st[x.id] = Math.max(s === 3 ? 1 : 0, s - 1); shaky.add(x.id); } else flip[x.id] = (flip[x.id] || 0) + 1;
        if (st[x.id] >= 4) { learned.add(x.id); active.splice(active.indexOf(x), 1); if (!x.piece) { gap[x.id] = 3; due[x.id] = steps + 3; for (const y of whole) if (y !== x && learned.has(y.id) && whole.indexOf(y) < whole.indexOf(x)) due[y.id] = Math.min(due[y.id] ?? steps, steps); } }
        else active.push(active.shift());
        prog.lv[x.id] = Math.max(st[x.id], learned.has(x.id) ? 4 : 0);
      }
      shown = false; typed = "";
      saveSess(); send({ type: "rate", id: x.id, rate: r }); draw(); scrollTo(0, 0);
    }));
  };
  draw();
}
// Look over everything: one card per slide (opening to memorize, talking points, closing takeaway), like a study sheet. No quiz.
route(/^\/talk\/([\w-]+)\/all$/, async (id) => {
  const here0 = location.hash; let R; try { R = await talkLoad(id); } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here0) return;
  const t = R.talk, d = t.data, pitch = t.kind === "pitch", unit = pitch ? "Part" : "Slide";
  const pt = (p) => { const m = p.match(/^([^:]{2,40}):\s+(.+)$/); return m ? `<b>${esc(m[1])}:</b> ${esc(m[2])}` : esc(p); };
  const secs = (s) => Math.max(15, Math.round((([s.open, s.close].join(" ").split(/\s+/).length + s.points.join(" ").split(/\s+/).length * 2.5) / 2.5) / 5) * 5);
  const mine = d.slides.map((s, i) => [s, i]).filter(([s]) => s.mine !== false), introDup = d.intro && mine[0] && _norm(d.intro).join(" ") === _norm(mine[0][0].open).join(" ");
  const cards = [];
  if (d.intro && !introDup) cards.push(`<div class="tcard"><div class="tc-k">Your opening · before ${unit} ${mine[0] ? mine[0][0].n || mine[0][1] + 1 : 1}</div><div class="tc-lbl">Memorize</div><p class="tc-q">“${esc(d.intro)}”</p></div>`);
  mine.forEach(([s, i], k) => cards.push(`<div class="tcard">
    <div class="spread"><div class="tc-k">${unit} ${s.n || i + 1}${mine.length > 1 ? ` · your ${k + 1} of ${mine.length}` : ""}</div><span class="muted small">~${secs(s)} sec</span></div>
    ${s.title ? `<h2 class="tc-t">${esc(s.title)}</h2>` : ""}
    ${s.open ? `<div class="tc-lbl">Opening · memorize</div><p class="tc-q">“${esc(s.open)}”</p>` : ""}
    ${s.points.length ? `<div class="tc-hr"></div><b>Main talking points</b><ul class="tc-pts">${s.points.map((p) => `<li>${pt(p)}</li>`).join("")}</ul>` : ""}
    ${s.close ? `<div class="tc-box"><div class="tc-lbl">Closing takeaway</div>“${esc(s.close)}”</div>` : ""}
    ${s.hook ? `<p class="muted small" style="margin:8px 0 0">Remember: ${esc(s.hook)}</p>` : s.keys.length ? `<p class="muted small" style="margin:8px 0 0">Must say: ${s.keys.map(esc).join(" · ")}</p>` : ""}</div>`));
  if (d.outro && !(mine.length && _norm(d.outro).join(" ") === _norm(mine[mine.length - 1][0].close).join(" "))) cards.push(`<div class="tcard"><div class="tc-k">Your closing · end of the talk</div><div class="tc-lbl">Memorize</div><p class="tc-q">“${esc(d.outro)}”</p></div>`);
  d.script.forEach((x, i) => cards.push(`<div class="tcard"><div class="tc-k">Part ${i + 1} of ${d.script.length}</div>${x.label ? `<h2 class="tc-t">${esc(x.label)}</h2>` : ""}<div class="tc-lbl">Word for word</div><p class="tc-q">${esc(x.text)}</p></div>`));
  d.qa.forEach((x, i) => cards.push(`<div class="tcard"><div class="tc-k">Question ${i + 1} of ${d.qa.length}${x.tough ? " · tough one" : ""}</div><h2 class="tc-t">${esc(x.q)}</h2>
    ${x.a ? `<div class="tc-lbl">Your answer</div><p class="tc-q">${esc(x.a)}</p>` : ""}${x.why ? `<div class="tc-box"><div class="tc-lbl">Why / proof</div>${esc(x.why)}</div>` : ""}
    ${x.follow ? `<p class="muted small" style="margin:8px 0 0">They might follow up: ${esc(x.follow)}</p>` : ""}</div>`));
  if (!cards.length) return go(`/talk/${id}`);
  let i = 0, list = store.get("sm-talk-all-list", false);
  const draw = () => {
    app.innerHTML = `<div class="stack talkall">${talkHead(`/talk/${id}`, t, "Look it over", "Just reading, no quiz.")}
      <div class="ochips hardchips"><button class="ochip ${!list ? "on" : ""}" data-v="0">🃏 One at a time</button><button class="ochip ${list ? "on" : ""}" data-v="1">📄 All on one page</button></div>
      ${list ? cards.join("") : `${cards[i]}<div class="spread"><button class="btn" id="ta-prev" ${i <= 0 ? "disabled" : ""}>‹ Back</button><span class="muted small">${i + 1} / ${cards.length}</span><button class="btn" id="ta-next" ${i >= cards.length - 1 ? "disabled" : ""}>Next ›</button></div>`}
      <a class="btn primary block" href="#/talk/${id}">Practice it</a></div>`;
    const on = (s, f) => { const el = app.querySelector(s); if (el) el.onclick = f; };
    on("#ta-prev", () => { i--; draw(); }); on("#ta-next", () => { i++; draw(); });
    app.querySelectorAll("[data-v]").forEach((b) => (b.onclick = () => { list = b.dataset.v === "1"; store.set("sm-talk-all-list", list); draw(); }));
  };
  draw();
});
route(/^\/talk\/([\w-]+)\/go(\/new|\/reset)?$/, async (id, fresh) => {
  const here0 = location.hash; let R; try { R = await talkLoad(id); } catch (e) { toast(e.message); return go("/"); }
  if (location.hash !== here0) return;
  if (fresh) history.replaceState(null, "", `#/talk/${id}/go`);
  const t = R.talk, here = location.hash, O = { parts: Object.keys(TALK_PARTS), style: TALK_DEF_STYLE[t.kind], slides: null, ...store.get(`sm-talk-opt-${id}`, {}) };
  const style = O.style, hot = style === "hot", run = style === "run";
  let items = talkItems(t, new Set(hot ? ["qa"] : O.parts), O.slides);
  if (!items.length) return go(`/talk/${id}`);
  const prog = { r: {}, ...(t.progress || {}) };
  if (fresh === "/reset") { const base = new Set(items.map((x) => x.id)); for (const k of Object.keys(prog.lv || {})) if (base.has(k.split("~")[0])) delete prog.lv[k]; for (const k of Object.keys(prog.r || {})) if (base.has(k.split("~")[0])) delete prog.r[k]; delete prog.sess; }
  if (style === "word") return talkLearn(id, t, R, items, prog, !!fresh);
  const key = talkKey(style, items), sv = !fresh && prog.sess?.key === key ? prog.sess : null, byId = Object.fromEntries(items.map((x) => [x.id, x]));
  if (hot) items = shuffle(items).map((x) => ({ ...x, cue: shuffle([x.cue, ...(x.alts || [])])[0] }));
  let q = sv ? sv.q.map((i) => byId[i]).filter(Boolean) : items.slice(), done = sv ? sv.done : 0, typed = "", shown = false, hint = 0, xpT = R.xp_today, said = new Set(), timer = null, t0 = Date.now() - (sv?.el || 0), it0 = Date.now(), slow = [], micNote = "";
  const total = items.length, canMic = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  cleanupFns.push(() => { clearInterval(timer); micStop(); });
  const saveSess = () => { prog.sess = q.length ? { key, q: q.map((x) => x.id), done, el: Date.now() - t0, at: Date.now() } : undefined; };
  const send = (ev) => api(`/talks/${id}/practice`, { method: "POST", body: { ev, progress: prog } }).then((r) => {
    if (!r) return; xpT = r.xp_today;
    if (r.delta > 0 && ME?.user) ME.user.xp += r.delta;
    const pill = app.querySelector("#tg-xp"); if (pill) pill.textContent = `⚡ ${xpT}/${r.cap} XP today`;
    return r;
  }).catch(() => null);
  const fmt = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const finish = async () => {
    clearInterval(timer); delete prog.sess;
    const r = await send({ type: "done", items: total });
    if (location.hash !== here) return;
    if (r?.streak_lit) { ME.user.streak = (ME.user.streak || 0) + 1; ME.user.last_study_day = todayStr(); }
    const lessonsLeft = ME.courses.some((c) => !c.paused && c.plan?.todayLeft > 0), cnt = (v) => items.filter((x) => prog.r[x.id] === v).length;
    app.innerHTML = `<div class="cele"><div class="big-emoji">🎤</div><h2>Nice practice!</h2>
      <p class="muted" style="margin:0">✅ ${cnt("nailed")} nailed · 🟡 ${cnt("partly")} partly · ❌ ${cnt("missed")} missed${run ? ` · ⏱️ ${fmt(Date.now() - t0)} total` : ""}</p>
      ${run && slow.length ? `<div class="otip" style="text-align:left">🐢 Took a while: <b>${slow.map(esc).join(", ")}</b>. Aim for about 30 to 40 seconds per slide.</div>` : ""}
      ${r?.streak_lit ? `<div class="notice ok">🔥 Streak lit! No lessons were waiting today, so practice counted.</div>` : lessonsLeft && ME.user.last_study_day !== todayStr() ? `<p class="muted small">Practice lights your streak only on days with no lessons left. Do today's lesson to keep it going.</p>` : ""}
      <button class="btn primary block" id="tg-again">Practice again</button><a class="btn block" href="#/talk/${id}">Done</a></div>`;
    app.querySelector("#tg-again").onclick = () => go(`/talk/${id}/go/new`);
  };
  const draw = () => {
    if (location.hash !== here) return;
    if (!q.length) return finish();
    const x = q[0], ansText = Array.isArray(x.ans) ? x.ans.join(" · ") : x.ans;
    const keys = (x.keys || []).filter(Boolean), hits = typed.trim() ? keys.map((k2) => said.has(k2) || talkHit(typed, k2)) : null;
    const match = x.exact && typed.trim() ? Math.round(talkMatch(typed, x.ans) * 100) : null;
    clearInterval(timer);
    app.innerHTML = `<div class="stack opq talkgo">
      <div class="fctop"><a class="btn ghost small" href="#/talk/${id}">✕</a><div class="bar grow"><i style="width:${(done / total) * 100}%"></i></div><span class="muted small">${done}/${total}</span></div>
      <div class="spread">${hot || run ? `<span class="fcxp" id="tg-clock">${hot ? "⏳ 0:30" : `⏱️ ${fmt(Date.now() - t0)}`}</span>` : "<span></span>"}<span class="fcxp" id="tg-xp">⚡ ${xpT}/${R.cap} XP today</span></div>
      <div class="card"><div class="twhere">${esc(x.where)}</div><p class="opqq">${esc(x.cue)}</p>
        ${!shown && hint && x.exact ? `<p class="thint">${esc(hintOf(x.ans, hint))}</p>` : ""}</div>
      ${shown ? `
        ${match !== null ? talkCompare(typed, x.ans) : typed.trim() ? `<div class="card"><div class="lbl">What you said</div><p class="small">${esc(typed)}</p></div>` : ""}
        ${match !== null ? "" : `<div class="card"><div class="lbl">${x.part === "qa" ? "Your answer" : x.exact ? "Exact words" : "Your points"}</div>
          ${Array.isArray(x.ans) ? `<ul class="opts">${x.ans.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : `<p>${esc(ansText)}</p>`}
          ${x.why ? `<div class="lbl" style="margin-top:8px">Why</div><p class="small">${esc(x.why)}</p>` : ""}
          ${keys.length && !x.exact ? `<div class="lbl" style="margin-top:8px">Must say</div><div class="tkeys">${keys.map((k2, i) => `<button class="tkey ${hits?.[i] ? "hit" : ""}" data-key="${i}">${hits?.[i] ? "✓ " : ""}${esc(k2)}</button>`).join("")}</div>
            ${hits && hits.some((h) => !h) ? `<p class="muted small" style="margin:6px 0 0">Mic might've missed it. Tap one if you said it.</p>` : ""}` : ""}</div>`}
        ${x.follow ? `<div class="otip">🙋 They might follow up with: <b>${esc(x.follow)}</b></div>` : ""}
        <p class="muted small" style="text-align:center">How did you do?</p>
        <div class="orate"><button class="btn" data-r="missed">❌ Missed it</button><button class="btn" data-r="partly">🟡 Partly</button><button class="btn" data-r="nailed">✅ Nailed it</button></div>`
      : `<p class="muted small" style="margin:0">${run ? "Say it out loud like it's the real thing." : "Say it out loud. Typing or talking it in is optional, it just helps check you."}</p>
        ${run ? "" : `<div class="tsay"><textarea id="tg-ans" rows="4" placeholder="Optional: type it, or tap 🎙️ on your keyboard and talk">${esc(typed)}</textarea>
          ${micHTML()}</div>`}
        ${x.exact && !run ? `<button class="btn ghost small" id="tg-hint">💡 ${hint ? "More hint" : "Hint"}</button>` : ""}
        <button class="btn primary block" id="tg-show">${run ? "Done, show me" : "Show answer"}</button>`}
    </div>`;
    const clk = app.querySelector("#tg-clock");
    if (hot && !shown) { const end = it0 + 30000; timer = setInterval(() => { const l = end - Date.now(); if (!clk.isConnected) return clearInterval(timer); clk.textContent = l > 0 ? `⏳ 0:${String(Math.ceil(l / 1000)).padStart(2, "0")}` : "⏳ Time! Wrap it up"; clk.classList.toggle("warn", l <= 5000); }, 250); }
    if (run) timer = setInterval(() => { if (!clk.isConnected) return clearInterval(timer); clk.textContent = `⏱️ ${fmt(Date.now() - t0)}`; }, 500);
    const ta = app.querySelector("#tg-ans");
    if (ta) ta.oninput = () => (typed = ta.value);
    micBind((v) => (typed = v));
    const hb = app.querySelector("#tg-hint"); if (hb) hb.onclick = () => { hint = Math.min(2, hint + 1); draw(); };
    app.querySelector("#tg-show")?.addEventListener("click", () => { micStop(); if (run && Date.now() - it0 > 50000) slow.push(x.where); shown = true; draw(); });
    app.querySelectorAll("[data-key]").forEach((b) => (b.onclick = () => { const k2 = keys[+b.dataset.key]; said.has(k2) ? said.delete(k2) : said.add(k2); draw(); }));
    app.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => {
      const r = b.dataset.r; prog.r[x.id] = r; send({ type: "rate", id: x.id, rate: r });
      q.shift();
      if (r === "missed" && !run && q.length) q.splice(Math.min(q.length, Math.max(2, Math.round(q.length * 0.25))), 0, x); else done++;
      typed = ""; shown = false; hint = 0; said = new Set(); it0 = Date.now(); saveSess(); if (q.length) send(null); draw(); scrollTo(0, 0);
    }));
  };
  draw();
});

window.addEventListener("online", flushOutbox);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && ME && (location.hash === "" || location.hash === "#/")) loadMe().then(render).catch(() => {});
});
render();
