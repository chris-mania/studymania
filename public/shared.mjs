// Logic shared by the server (Worker), the no-account mode (browser) and the app screens.

export const INTERVALS = [1, 1, 2, 4, 8, 16]; // days until next review, by level

// ---------- dates (YYYY-MM-DD strings) ----------
const pad = (n) => String(n).padStart(2, "0");
export const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function addDays(day, n) {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
export const daysBetween = (a, b) => Math.round((new Date(b + "T12:00:00Z") - new Date(a + "T12:00:00Z")) / 864e5);
export function niceDate(day) {
  try { return new Date(day + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }); }
  catch { return day; }
}

// ---------- spaced repetition ----------
// With an exam date, nothing is allowed to "wait" past the exam: every learned word
// comes back during the last few days before it (the final sweep), spread over 3 days.
// Tricky words (missed at least once, ever) never get the longest gaps: they top out at 4 days.
export const TRICKY_MAX_BOX = 3;
export const isTricky = (p) => (p?.wrong_count || 0) > 0;
export function nextReview(prevBox, ok, mode, day, examDate, tricky = false) {
  const top = tricky || !ok ? TRICKY_MAX_BOX : 5;
  const box = mode === "learn" ? (ok ? 1 : 0) : ok ? Math.min(top, (prevBox ?? 0) + 1) : 0;
  let due = addDays(day, INTERVALS[box]);
  if (isDay(examDate) && day < examDate) {
    const sweep = addDays(examDate, -1 - (box % 3));
    if (due > sweep) due = sweep > day ? sweep : addDays(day, 1);
  }
  return { box, due };
}

// ---------- "Know it" score: how well you know each word, 0 to 10 ----------
// Built from: right vs wrong (recent answers count more), how many times and over how many
// days you've been tested (one right answer the day you learn it can't be a 10), whether the
// LAST answer was wrong (then it's 4 at most), and how long since you last saw it (it slowly
// fades, faster for newer words). Answer speed is never used.
// hist = last 20 answers, oldest first, "1" right / "0" wrong. last_seen = day of the last answer.
export const HIST_MAX = 20;
export const addHist = (hist, ok) => (String(hist || "") + (ok ? "1" : "0")).slice(-HIST_MAX);
export function mastery(p, today) {
  if (!p?.learned_at) return null;
  let hist = String(p.hist || "").replace(/[^01]/g, "");
  const right = p.right_count || 0, wrong = p.wrong_count || 0;
  let acc, n, lastWrong;
  if (hist) {
    let sw = 0, so = 0;
    for (let i = hist.length - 1, w = 1; i >= 0; i--, w *= 0.85) { sw += w; if (hist[i] === "1") so += w; }
    acc = so / sw; n = Math.max(hist.length, Math.min(right + wrong, 40)); lastWrong = hist.endsWith("0");
  } else {
    // Older words saved before the score existed: use the totals.
    n = right + wrong;
    acc = n ? right / n : (p.box || 0) >= 1 ? 1 : 0.5;
    n = Math.max(n, 1); lastWrong = wrong > 0 && (p.box || 0) === 0;
  }
  // Answers spread over more days count for more than many answers in one sitting.
  const span = p.learned_at && today ? Math.max(0, daysBetween(p.learned_at, p.last_seen || today)) : 0;
  const nEff = Math.min(n, 2 + 1.5 * span);
  const sure = 1 - Math.pow(0.5, nEff / 1.5);
  let s = 5 + (10 * acc - 5) * sure;
  if (lastWrong) s = Math.min(s, 4);
  // Fading: past its normal review gap, the score drops a little each day you don't see it.
  const seen = p.last_seen || (p.due && isDay(p.due) ? addDays(p.due, -INTERVALS[Math.min(5, p.box || 0)]) : p.learned_at);
  if (today && isDay(seen)) {
    const gap = INTERVALS[Math.min(5, p.box || 0)], away = daysBetween(seen, today);
    if (away > gap) s -= Math.min(5, (2 * (away - gap)) / (gap + 2));
  }
  return Math.max(0, Math.min(10, Math.round(s * 10) / 10));
}
export const masteryLevel = (m) => (m == null ? null : m >= 8.5 ? "mastered" : m >= 6.5 ? "good" : m >= 3.5 ? "getting" : "shaky");
export const LEVEL_NAMES = { mastered: "Mastered", good: "Good", getting: "Getting there", shaky: "Shaky" };
export const lastSeen = (p) => p?.last_seen || null;
// Time to see this word again? The weaker it is, the sooner: 1 day for shaky words up to ~12 days for mastered ones.
export function retestGap(m) { return m == null ? 0 : m < 4 ? 1 : m < 6 ? 2 : m < 7.5 ? 3 : m < 8.5 ? 5 : m < 9.5 ? 8 : 12; }
// 🔥 Hard words: every word you've gotten wrong (ever, or the missed list now), with a level from its "Know it" score.
// "vhard" < 3.5, "hard" < 6.5, "getting" < 8.5, "gotit" otherwise. A word still on the missed list is at least "hard".
// Returns null for words you've never gotten wrong.
export const HARD_LEVELS = { vhard: "Very hard", hard: "Hard", getting: "Getting there", gotit: "Got it" };
export function hardLevel(p, inMissed, today) {
  if (!inMissed && !((p?.wrong_count || 0) > 0)) return null;
  const m = mastery(p, today);
  let lv = m == null ? "hard" : m < 3.5 ? "vhard" : m < 6.5 ? "hard" : m < 8.5 ? "getting" : "gotit";
  if (inMissed && (lv === "getting" || lv === "gotit")) lv = "hard";
  return lv;
}
export function needsRetest(p, today) {
  if (!p?.learned_at) return false;
  const seen = p.last_seen || p.learned_at;
  return daysBetween(seen, today) >= retestGap(mastery(p, today));
}
// How much a word needs practice right now (lower = needs it more). Used to order everything.
export function needScore(p, today) {
  const m = mastery(p, today);
  if (m == null) return 20;
  const seen = p.last_seen || p.learned_at, away = isDay(seen) ? daysBetween(seen, today) : 0;
  return m - Math.min(4, away / Math.max(1, retestGap(m))) + (p.due && p.due <= today ? -1 : 0);
}
// After an answer: a weak word comes back sooner than its normal review date.
export function pullDue(due, m, day) {
  const cap = m == null ? null : m <= 4 ? addDays(day, 1) : m <= 6 ? addDays(day, 2) : m <= 7.5 ? addDays(day, 4) : null;
  return cap && (!due || cap < due) ? cap : due;
}

// Game best scores, saved on the class so they follow your account. Higher is better in every game.
export const GAME_KINDS = ["fall", "match", "sort", "tf", "boss", "bunker"];
const LOWER_BETTER = {};
export function parseBest(json) { try { const o = JSON.parse(json || "{}"); return o && typeof o === "object" ? o : {}; } catch { return {}; } }
export function mergeBest(json, kind, score) {
  const o = parseBest(json), n = Number(score);
  if (!GAME_KINDS.includes(kind) || !Number.isFinite(n) || n < 0 || n > 1e6) return o;
  const prev = o[kind];
  if (prev == null || (LOWER_BETTER[kind] ? n < prev : n > prev)) o[kind] = Math.round(n * 10) / 10;
  return o;
}

// Monday of the week a day falls in (for the weekly leaderboard).
export function weekStart(day) {
  const dow = new Date(day + "T12:00:00Z").getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

// Older words to sprinkle into a lesson: overdue and missed words first, then weak ones,
// plus one word you already know well so nothing gets forgotten.
export function pickThrowbacks(cards, progress, excludeIds, today, n = 3) {
  const pool = cards.filter((c) => progress[c.id]?.learned_at && !excludeIds.has(c.id));
  if (!pool.length) return [];
  // Lowest "Know it" score + longest since you saw it first.
  const score = (c) => needScore(progress[c.id], today) - (isTricky(progress[c.id]) ? 0.5 : 0) + Math.random() * 1.2;
  const sorted = [...pool].sort((a, b) => score(a) - score(b));
  const out = sorted.slice(0, Math.max(0, n - 1));
  // Plus one word you know well that you haven't seen in the longest time, so nothing is forgotten.
  const seen = (c) => progress[c.id].last_seen || progress[c.id].learned_at || "";
  const strong = pool.filter((c) => (mastery(progress[c.id], today) ?? 0) >= 6.5 && !out.includes(c)).sort((a, b) => seen(a).localeCompare(seen(b)));
  const extra = strong.length ? strong[0] : sorted[n - 1];
  if (extra && !out.includes(extra)) out.push(extra);
  return out.slice(0, n);
}

export const MAX_LESSONS_PER_DAY = 4;

// Second reminder: 6 hours after the first, but never past midnight.
// If 6 hours would run into tomorrow, halve the gap (3, then 2, then 1). Returns null if there's no room.
export function secondReminderHour(first) {
  let gap = 6;
  while (first + gap > 23 && gap > 1) gap = Math.ceil(gap / 2);
  return first + gap <= 23 ? first + gap : null;
}

// ---------- lessons ----------
// Cards are grouped by (batch of notes, topic), in order, then split into lessons of up to 5.
export function buildLessons(cards, big = null) {
  const keys = [], groups = {};
  for (const c of cards) {
    const k = (c.added_day || "") + "|" + (c.topic || "General");
    if (!groups[k]) { groups[k] = []; keys.push(k); }
    groups[k].push(c);
  }
  const lessons = [];
  for (const k of keys) {
    const ws = groups[k];
    // Catching up after a missed day: words you haven't learned yet go in bigger lessons (big.size words).
    const parts = big ? [[ws.filter(big.isOld), 5], [ws.filter((c) => !big.isOld(c)), big.size]] : [[ws, 5]];
    const chunks = [];
    for (const [list, max] of parts) {
      if (!list.length) continue;
      // Normal: lessons of at most 5. Catch-up: about `max` words each, never more than 10.
      let n = max === 5 ? Math.ceil(list.length / 5) : Math.max(1, Math.round(list.length / max));
      while (Math.ceil(list.length / n) > Math.max(5, CATCHUP_MAX_WORDS)) n++;
      const size = Math.ceil(list.length / n);
      for (let i = 0; i < n; i++) chunks.push(list.slice(i * size, (i + 1) * size));
    }
    chunks.forEach((cs, i) => lessons.push({ topic: ws[0].topic || "General", batch: ws[0].added_day || "", part: chunks.length > 1 ? i + 1 : 0, cards: cs }));
  }
  lessons.forEach((l, i) => (l.n = i + 1));
  return lessons;
}

// ---------- the daily plan ----------
// progress: { cardId: { learned_at, ... } }
// "More notes are coming": guess how much is still missing and when it should arrive.
export const CADENCE_DAYS = { class: 3, week: 7, unsure: 7 };
export function moreNotesInfo(course, lessons, today) {
  if (!course.as_you_go || course.notes_done) return null;
  const have = +course.more_have || 0, total = +course.more_total || 0;
  if (have > 0 && total > 0 && total <= have) return null; // everything is in
  const lastBatch = lessons.reduce((m, l) => (l.batch && l.batch > m ? l.batch : m), "") || today;
  const every = CADENCE_DAYS[course.more_every] || 7;
  let missing = null, future;
  if (have > 0 && total > have) { missing = total - have; future = Math.round((lessons.length / have) * missing); }
  else { const share = Math.min(0.95, Math.max(0.2, +course.more_share || 0.75)); future = Math.round(lessons.length * (1 / share - 1)); }
  const next = addDays(lastBatch, every);
  return { future: Math.max(1, future), missing, have, total, next, overdue: today > next, every };
}

export function planFor(course, lessons, progress, today) {
  const learned = (c) => !!progress[c.id]?.learned_at;
  const done = (l) => l.cards.every(learned);
  const doneToday = (l) => done(l) && l.cards.some((c) => progress[c.id].learned_at === today);
  const left = lessons.filter((l) => !done(l));
  const todayDone = lessons.filter(doneToday).length;
  // Work from the state at the start of today so the number doesn't jump around after each lesson.
  const startLeft = left.concat(lessons.filter(doneToday));
  const out = { total: lessons.length, left: left.length, todayDone, perDay: 0, todayLeft: 0, phase: "learn", label: "", cls: "acc", finishOn: null };
  const more = moreNotesInfo(course, lessons, today);
  out.more = more;
  const avgWords = lessons.length ? lessons.reduce((a, l) => a + l.cards.length, 0) / lessons.length : 5;
  const amount = (n) => `${n} lesson${n > 1 ? "s" : ""} (~${Math.max(1, Math.round(n * avgWords))} words)`;
  const nextNote = more ? (more.overdue ? " · got your new notes yet?" : ` · more notes ~${niceDate(more.next)}`) : "";

  const exam = isDay(course.exam_date) ? course.exam_date : null;
  const reviewDays = Math.max(0, course.review_days ?? 3);
  let deadline = null; // last day for new lessons (inclusive)

  if (exam) {
    const toExam = daysBetween(today, exam);
    if (toExam < 0) return { ...out, phase: "over", label: "Exam is over", cls: "" };
    deadline = addDays(exam, -reviewDays - 1);
    if (daysBetween(today, deadline) < 0) {
      // Inside the review window.
      out.phase = "review";
      out.perDay = Math.min(startLeft.length, MAX_LESSONS_PER_DAY); out.todayLeft = Math.max(0, out.perDay - todayDone);
      out.label = left.length ? `Final sweep, but ${left.length} lesson${left.length > 1 ? "s" : ""} still to learn` : `Final sweep · ${toExam === 0 ? "exam today" : toExam + " day" + (toExam > 1 ? "s" : "") + " to go"}`;
      out.cls = left.length ? "warn" : "ok";
      return out;
    }
  } else if (isDay(course.finish_by)) {
    deadline = course.finish_by;
  }

  if (!startLeft.length && more) return { ...out, phase: "waiting", label: more.overdue ? "Caught up 🎉 Got your new notes yet?" : `Caught up on everything you have 🎉 More notes expected ~${niceDate(more.next)}`, cls: "ok" };
  if (!startLeft.length) return { ...out, phase: exam ? "review" : "done", label: exam ? "All lessons learned · review until the exam" : "All lessons learned", cls: "ok" };

  if (!deadline) {
    // No deadline: go at your own pace, show when you'd finish at 1 a day.
    out.perDay = 1;
    out.finishOn = addDays(today, startLeft.length - 1);
    out.label = more ? `1 lesson a day at your own pace${nextNote}` : `At 1 lesson a day you finish ${niceDate(out.finishOn)}`;
    out.cls = "";
  } else {
    // Spread what you have AND the notes still coming evenly over the days left,
    // so there's never a pile-up at the end. The guess is replaced by real numbers once they're pasted.
    const avail = Math.max(1, daysBetween(today, deadline) + 1);
    const work = startLeft.length + (more ? more.future : 0);
    const need = Math.ceil(work / avail);
    out.perDay = Math.min(need, MAX_LESSONS_PER_DAY, startLeft.length); // can't do lessons that don't exist yet
    out.finishOn = more ? null : addDays(today, Math.ceil(startLeft.length / out.perDay) - 1);
    if (need > MAX_LESSONS_PER_DAY) {
      out.label = more ? `Behind: ${MAX_LESSONS_PER_DAY} a day is the max${nextNote}` : `Behind: ${MAX_LESSONS_PER_DAY} a day gets you done ${niceDate(out.finishOn)}`;
      out.cls = "warn";
    } else {
      out.label = more ? `${amount(out.perDay)} a day${nextNote}` : `${amount(out.perDay)} a day · done ${niceDate(out.finishOn)}${exam && reviewDays ? `, then ${reviewDays} review day${reviewDays > 1 ? "s" : ""}` : ""}`;
      out.cls = more?.overdue ? "warn" : "acc";
    }
  }
  out.todayLeft = Math.max(0, out.perDay - todayDone);
  return out;
}

// Summary used on the home screen.
// Lessons + today's plan. Missed a day? Keep the same number of lessons a day you were doing,
// and put the missed words into your next lessons instead (a few extra words each, max 9).
export const CATCHUP_MAX_WORDS = 10;
// Lots of time and only a few lessons left (and no more notes coming)? Make the lessons you haven't
// started smaller (down to 3 words) so they spread across the days before the exam instead of
// finishing weeks early. Words you've already learned keep their lessons.
function stretched(course, cards, progress, today, lessons, plan) {
  if (plan.phase !== "learn" || plan.more || plan.perDay !== 1 || !plan.left) return null;
  const exam = isDay(course.exam_date) ? course.exam_date : null;
  const deadline = exam ? addDays(exam, -Math.max(0, course.review_days ?? 3) - 1) : isDay(course.finish_by) ? course.finish_by : null;
  if (!deadline) return null;
  const avail = daysBetween(today, deadline) + 1, startLeft = plan.left + plan.todayDone;
  if (avail <= startLeft + 1) return null; // already fills the time
  const isOld = (c) => !!progress[c.id]?.learned_at && progress[c.id].learned_at < today;
  const wordsLeft = cards.filter((c) => !isOld(c)).length;
  const size = Math.max(3, Math.min(5, Math.ceil(wordsLeft / avail)));
  if (size >= 5) return null;
  const small = buildLessons(cards, { size, isOld });
  const sp = planFor(course, small, progress, today);
  if (sp.total <= lessons.length) return null;
  return { lessons: small, plan: { ...sp, stretch: size } };
}
export function lessonsAndPlan(course, cards, progress, today) {
  const r = catchUpPlan(course, cards, progress, today);
  return (!r.plan.catchup && stretched(course, cards, progress, today, r.lessons, r.plan)) || r;
}
function catchUpPlan(course, cards, progress, today) {
  let lessons = buildLessons(cards), plan = planFor(course, lessons, progress, today);
  if (plan.phase !== "learn" || !plan.left) return { lessons, plan };
  const studied = Object.values(progress).map((p) => p?.learned_at).filter((d) => d && d < today);
  if (!studied.length) return { lessons, plan };
  const last = studied.reduce((a, b) => (b > a ? b : a));
  if (daysBetween(last, today) < 2) return { lessons, plan }; // didn't miss a day
  // The pace you were on the last day you studied this class.
  const before = {}; for (const [id, p] of Object.entries(progress)) if (p?.learned_at && p.learned_at < last) before[id] = p;
  const pace = planFor(course, buildLessons(cards), before, last).perDay || 1;
  if (plan.perDay <= pace) return { lessons, plan };
  const isOld = (c) => !!progress[c.id]?.learned_at && progress[c.id].learned_at < today;
  const wordsLeft = cards.filter((c) => !isOld(c)).length;
  const startLeftLessons = Math.round(plan.left + plan.todayDone);
  const target = Math.max(1, Math.ceil((startLeftLessons * pace) / plan.perDay));
  const size = Math.min(CATCHUP_MAX_WORDS, Math.max(6, Math.ceil(wordsLeft / target)));
  const bigLessons = buildLessons(cards, { size, isOld });
  const bigPlan = planFor(course, bigLessons, progress, today);
  if (bigPlan.perDay >= plan.perDay) return { lessons, plan }; // didn't help
  bigPlan.catchup = { extra: size - 5, pace: bigPlan.perDay };
  bigPlan.label = `Catching up: ${bigPlan.perDay} lesson${bigPlan.perDay > 1 ? "s" : ""} a day with a few extra words · ${bigPlan.label.replace(/^\d+ lessons? \(~\d+ words\) a day · /, "")}`;
  return { lessons: bigLessons, plan: bigPlan };
}

// Tricky-word lessons: once every lesson is learned and the exam is still coming, each day gets one short
// lesson of 3-4 of your shakiest tricky words (missed before and not mastered yet). Once you really know
// a word (mastered), it leaves this list for good. Not enough tricky ones? Your weakest other words fill in.
export function drillPick(cards, progress, today, n = 4) {
  const learned = cards.filter((c) => progress[c.id]?.learned_at);
  const score = (c) => mastery(progress[c.id], today) ?? 0;
  const tricky = learned.filter((c) => isTricky(progress[c.id]) && score(c) < 8.5).sort((a, b) => score(a) - score(b));
  const weak = learned.filter((c) => !tricky.includes(c) && score(c) < 6.5).sort((a, b) => score(a) - score(b));
  const pool = tricky.concat(weak).slice(0, n);
  return pool.length >= 2 ? pool : [];
}
export const trickyLeft = (cards, progress, today) => cards.filter((c) => progress[c.id]?.learned_at && isTricky(progress[c.id]) && (mastery(progress[c.id], today) ?? 0) < 8.5).length;
function withDrill(course, cards, progress, today, p) {
  if (course.archived || !isDay(course.exam_date) || daysBetween(today, course.exam_date) < 0) return p;
  if (p.phase !== "review" || p.left || p.perDay || !cards.length) return p;
  const done = course.drill_day === today, words = drillPick(cards, progress, today).length;
  if (!words && !done) return p;
  return { ...p, perDay: 1, todayLeft: done ? 0 : 1, todayDone: done ? 1 : 0, drill: { words, left: trickyLeft(cards, progress, today) },
    label: "All lessons learned 🎉 · one short tricky-word lesson a day until the exam" };
}

export function summarize(course, cards, progress, today) {
  let { lessons, plan: p } = lessonsAndPlan(course, cards, progress, today);
  // A finished class: keeps its words (for cram, games, practice exams) but has no more daily lessons or reviews.
  p = withDrill(course, cards, progress, today, p);
  if (course.archived) p = { ...p, perDay: 0, todayLeft: 0, todayDone: 0, phase: "finished", more: null, label: "Finished · no daily lessons. Cram or test yourself anytime" };
  // Paused by the person: no daily lessons or tricky-word lessons from this class until they resume. "next" stays
  // the real next lesson, so "every lesson learned" (which unlocks the free streak break) can't be faked by pausing.
  // On resume, planFor spreads what's left over the days still before the exam.
  else if (course.paused) p = { ...p, perDay: 0, todayLeft: 0, todayDone: 0, drill: null, paused: 1, label: "Paused · no daily lessons until you resume" };
  let learned = 0, due = 0, strong = 0, tricky = 0, retest = 0;
  const know = { mastered: 0, good: 0, getting: 0, shaky: 0 };
  for (const c of cards) {
    const pr = progress[c.id];
    if (pr?.learned_at) { learned++; if (pr.due && pr.due <= today) due++; else if (needsRetest(pr, today)) retest++; know[masteryLevel(mastery(pr, today))]++; }
    if ((pr?.box || 0) >= 2) strong++;
    if (isTricky(pr)) tricky++;
  }
  return {
    id: course.id, name: course.name, color: course.color || 0, exam_date: course.exam_date || null,
    review_days: course.review_days ?? 3, finish_by: course.finish_by || null, as_you_go: course.as_you_go ? 1 : 0, keep_up_days: course.keep_up_days ?? 3,
    missed: mergeMissed(course.missed, [], []).filter((id) => cards.some((k) => k.id === id)).length,
    more_total: course.more_total ?? null, more_have: course.more_have ?? null, more_every: course.more_every || null, more_share: course.more_share ?? null, notes_done: course.notes_done ? 1 : 0,
    important: cards.filter((k) => k.important).length,
    shared_from: course.shared_from || null, shared_ver: course.shared_ver || 0, shared_auto: course.shared_auto === 0 ? 0 : 1,
    hard: (() => { const ms = new Set(mergeMissed(course.missed, [], [])); return cards.filter((k) => { const lv = hardLevel(progress[k.id], ms.has(k.id), today); return lv && lv !== "gotit"; }).length; })(),
    archived: course.archived ? 1 : 0, paused: course.paused && !course.archived ? 1 : 0,
    total: cards.length, learned, due: course.archived ? 0 : due, retest: course.archived ? 0 : retest, strong, tricky, know, lessons: lessons.length, plan: p,
    next: course.archived ? null : (() => { const l = lessons.find((x) => !x.cards.every((c) => progress[c.id]?.learned_at)); return l ? { n: l.n, topic: l.topic, words: l.cards.length } : null; })(),
  };
}

// ---------- cleaning what the AI sent ----------
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : typeof v === "number" ? String(v) : "");
// Missed-words list for ONE subject: add new misses, drop ones you got right. Newest first, max 500.
export function mergeMissed(list, add, remove) {
  let cur = list;
  if (typeof cur === "string") { try { cur = JSON.parse(cur); } catch { cur = []; } }
  if (!Array.isArray(cur)) cur = [];
  const rm = new Set((Array.isArray(remove) ? remove : []).map(String));
  const ad = (Array.isArray(add) ? add : []).map(String).filter((x) => !rm.has(x));
  return [...new Set([...ad, ...cur.map(String)])].filter((x) => !rm.has(x)).slice(0, 500);
}
export function cleanCard(c) {
  if (!c || typeof c !== "object") return null;
  const term = str(c.term, 140);
  const simple = str(c.simple, 500) || str(c.answer, 500) || str(c.definition, 500);
  if (!term || !simple) return null;
  const arr = (a, n, max) => (Array.isArray(a) ? a.map((t) => str(t, max)).filter(Boolean).slice(0, n) : []);
  return {
    topic: str(c.topic, 80) || "General", term, full: str(c.full, 160), definition: str(c.definition, 700), simple,
    hook: str(c.hook, 400), example: str(c.example, 700), answer: str(c.answer, 500) || simple,
    traps: arr(c.traps, 3, 500), confuse: str(c.confuse, 400), related: arr(c.related, 6, 100),
    formula: str(c.formula, 240), question: str(c.question, 300), scenario: str(c.scenario, 500),
    important: c.important ? 1 : 0, // ⭐ marked important (e.g. from the teacher's review session)
    // "pair" card: 2-3 small look-alike terms learned together
    parts: Array.isArray(c.parts) ? c.parts.filter((p) => p && p.term).slice(0, 3).map((p) => ({ term: str(p.term, 100), simple: str(p.simple || p.definition, 300), example: str(p.example, 400), scenario: str(p.scenario, 400) })) : [],
  };
}
export function cleanQuestion(q) {
  if (!q || typeof q !== "object") return null;
  const text = str(q.question || q.q, 600);
  const choices = Array.isArray(q.choices) ? q.choices.map((t) => str(t, 400)).filter(Boolean).slice(0, 5) : [];
  if (!text || choices.length < 2) return null;
  let answer = -1;
  if (typeof q.answer === "number") answer = q.answer;
  else if (typeof q.answer === "string") {
    const a = q.answer.trim().toLowerCase();
    answer = choices.findIndex((c) => c.toLowerCase() === a);
    if (answer < 0 && /^[a-e]$/i.test(a)) answer = a.charCodeAt(0) - 97;
    if (answer < 0) answer = choices.findIndex((c) => c.toLowerCase().includes(a) || a.includes(c.toLowerCase()));
  }
  if (answer < 0 || answer >= choices.length) return null;
  return { topic: str(q.topic, 80) || "General", q: text, choices, answer, why: str(q.why, 500), important: q.important ? 1 : 0, ...(str(q.batch, 40) ? { batch: str(q.batch, 40) } : {}) };
}

// ---------- Flashcard XP (same rules on the server and in guest mode) ----------
// 2 XP the first time a card gets "Got it" each day, only if it was flipped, up to 100 XP per class per day.
// Anti-farm: a card pays once a day (restarting or Back + Got it again pays nothing new); "Got it" faster
// than 1.5s after the last one pays nothing, and 5 of those stop pay for the rest of the day; Back takes the
// XP back; the +20 stack bonus pays once per class per day and needs at least half the stack paid.
export const FC = { PER: 2, CAP: 100, BONUS: 20, GAP: 1500, STRIKES: 5 };
export function fcEvent(rec, day, ev, now, nCards) {
  if (!rec || rec.day !== day) rec = { day, paid: {}, xp: 0, bonus: 0, last: 0, strikes: 0 };
  const key = String(ev?.key || "").slice(0, 80), type = ev?.type;
  let delta = 0, note = null;
  if (type === "got" && key) {
    if (rec.paid[key]) note = "paid";
    else if (!ev.flipped) note = "flip";
    else if (now - rec.last < FC.GAP) { rec.strikes++; note = "fast"; }
    else if (rec.strikes >= FC.STRIKES) note = "fast";
    else if (rec.xp >= FC.CAP) note = "cap";
    else { delta = FC.PER; rec.paid[key] = FC.PER; rec.xp += FC.PER; }
    rec.last = now;
  } else if (type === "undo" && key && rec.paid[key]) {
    delta = -rec.paid[key]; rec.xp -= rec.paid[key]; delete rec.paid[key];
  } else if (type === "finish" && !rec.bonus) {
    const total = Math.min(Math.max(1, parseInt(ev.total, 10) || 0), nCards || 1e4);
    if (Object.keys(rec.paid).length >= Math.min(Math.ceil(total / 2), FC.CAP / FC.PER)) { delta = FC.BONUS; rec.bonus = FC.BONUS; }
  }
  if (rec.strikes >= FC.STRIKES && note === "fast") note = "stopped";
  return { rec, delta, note };
}

// Lessons give half as many coins as XP (XP is unchanged). Reviews and games stay 1 coin per XP.
export const lessonCoins = (xp, kind) => (kind === "lesson" ? Math.round(xp / 2) : xp);

// Manage cards: a person's flashcard-only changes, cleaned up (sizes capped).
export function fcCustom(cu) {
  const str = (v, n) => (v == null ? undefined : String(v).slice(0, n));
  const hidden = [...new Set((Array.isArray(cu?.hidden) ? cu.hidden : []).map((k) => String(k).slice(0, 80)))].slice(0, 3000);
  const edits = {};
  for (const [k, e] of Object.entries(cu?.edits || {}).slice(0, 3000)) {
    if (!e || typeof e !== "object") continue;
    const o = { term: str(e.term, 120), def: str(e.def, 600), ex: str(e.ex, 400) };
    for (const x in o) if (o[x] === undefined) delete o[x];
    if (Object.keys(o).length) edits[String(k).slice(0, 80)] = o;
  }
  // Cards the person added themselves (term + definition required, example optional).
  const added = [];
  for (const c of (Array.isArray(cu?.added) ? cu.added : []).slice(0, 1000)) {
    const term = str(c?.term, 120)?.trim(), def = str(c?.def, 600)?.trim();
    if (!term || !def) continue;
    added.push({ key: /^u-[\w-]{1,40}$/.test(c.key) ? c.key : "u-" + Math.random().toString(36).slice(2, 10), term, def, ex: str(c.ex, 400)?.trim() || "" });
  }
  return { hidden, edits, added };
}

// ---------- Open-ended questions (made by the person's own AI, graded by the person) ----------
export function openClean(list) {
  const str = (v, n) => String(v ?? "").trim().slice(0, n);
  const out = [];
  for (const o of (Array.isArray(list) ? list : []).slice(0, 300)) {
    const q = str(o?.q, 500), answer = str(o?.answer, 1500);
    if (!q || !answer) continue;
    const points = (Array.isArray(o.points) ? o.points : []).slice(0, 6).map((x) => ({ p: str(x?.p ?? x, 160), alts: (Array.isArray(x?.alts) ? x.alts : []).slice(0, 8).map((a) => str(a, 80)).filter(Boolean) })).filter((x) => x.p);
    out.push({ id: /^o-[\w-]{1,40}$/.test(o.id) ? o.id : "o-" + Math.random().toString(36).slice(2, 10), q, answer, points,
      type: str(o.type, 20), words: (Array.isArray(o.words) ? o.words : []).slice(0, 8).map((w) => str(w, 120)), rate: ["nailed", "partly", "missed"].includes(o.rate) ? o.rate : "" });
  }
  return out;
}

// Open-ended XP: 8 if you typed a real answer (6+ words), 4 if you only read it. Same XP whatever you rate
// yourself (so tapping "Nailed it" can't farm). Each question pays once a day, 100 XP cap per class per day,
// and an answer within 8s of the last paid one pays nothing (5 of those stop pay for the day).
export const OPENXP = { TYPED: 8, READ: 4, WORDS: 6, CAP: 100, GAP: 8000, STRIKES: 5 };
export function openEvent(rec, day, ev, now) {
  if (!rec || rec.day !== day) rec = { day, paid: {}, xp: 0, last: 0, strikes: 0 };
  const id = String(ev?.id || "").slice(0, 50);
  let delta = 0, note = null;
  if (ev?.type === "rate" && id) {
    if (rec.paid[id]) note = "paid";
    else if (now - rec.last < OPENXP.GAP) { rec.strikes++; note = rec.strikes >= OPENXP.STRIKES ? "stopped" : "fast"; }
    else if (rec.strikes >= OPENXP.STRIKES) note = "stopped";
    else if (rec.xp >= OPENXP.CAP) note = "cap";
    else { delta = Math.min(OPENXP.CAP - rec.xp, (+ev.words || 0) >= OPENXP.WORDS ? OPENXP.TYPED : OPENXP.READ); rec.paid[id] = delta; rec.xp += delta; }
    if (note !== "paid") rec.last = now;
  }
  return { rec, delta, note };
}

// ❌ Practice-exam questions you got wrong (kept until you remove them). Shared by the server and the guest copy.
export function missClean(list) {
  const s = (v, n) => String(v ?? "").slice(0, n);
  return (Array.isArray(list) ? list : []).slice(0, 400).map((m) => m && typeof m === "object" && m.k && m.q ? {
    k: s(m.k, 120), q: s(m.q, 900), opts: (Array.isArray(m.opts) ? m.opts : []).slice(0, 5).map((o) => s(o, 400)), ans: s(m.ans, 400), why: s(m.why, 600),
    topic: s(m.topic, 80), batch: s(m.batch, 40) || "Original", n: Math.max(1, Math.min(999, parseInt(m.n, 10) || 1)), last: s(m.last, 10),
    pick: m.pick == null ? null : s(m.pick, 400), right: Math.max(0, Math.min(999, parseInt(m.right, 10) || 0)), imp: m.imp ? 1 : 0,
  } : null).filter((m) => m && m.opts.length >= 2);
}
// 📖 Your own lessons (a name + which words), saved per class.
export function lessonsClean(list) {
  return (Array.isArray(list) ? list : []).slice(0, 30).map((l) => l && Array.isArray(l.ids) ? { name: String(l.name || "My lesson").slice(0, 40), ids: [...new Set(l.ids.map((x) => String(x).slice(0, 60)))].slice(0, 20) } : null).filter((l) => l && l.ids.length);
}
