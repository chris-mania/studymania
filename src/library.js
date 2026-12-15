// 📚 Shared study sets ("the library"). A class is private until its owner shares it. Sharing saves a snapshot
// (words, the AI's exam questions, and, if the owner picks them, ⭐ important words + teacher questions and
// open-ended questions). Signed-in people can search by school / teacher / title and copy a set into a new class:
// no AI and no prompt. When the owner presses "Update shared set", people who copied it see "Updates available".
// Progress is never shared, only the study material. Only usernames show.
import { checkMessage } from "../public/social.mjs";

const now = () => Date.now();
const clean = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const REPORT_HIDE = 3; // hidden from search after this many reports from different people

export const LIBRARY_TABLES_DELETE = (uid) => [
  ["DELETE FROM shared_reports WHERE user_id = ?", uid],
  ["DELETE FROM shared_sets WHERE owner_id = ?", uid],
];

async function snapshot(env, course, inc) {
  const cards = (await env.DB.prepare("SELECT * FROM cards WHERE course_id = ? ORDER BY ord").bind(course.id).all()).results;
  const qs = (await env.DB.prepare("SELECT topic, q, choices, answer, why, important, batch FROM questions WHERE course_id = ? ORDER BY ord").bind(course.id).all()).results;
  const fc = await env.DB.prepare("SELECT open FROM flashcards WHERE user_id = ? AND course_id = ?").bind(course.user_id, course.id).first();
  const J = (s, d) => { try { return JSON.parse(s || "null") ?? d; } catch { return d; } };
  const outCards = cards.map((c) => {
    const o = { topic: c.topic, term: c.term, full: c.full, definition: c.definition, simple: c.simple, hook: c.hook, example: c.example, answer: c.answer,
      traps: J(c.traps, []), confuse: c.confuse, related: J(c.related, []), formula: c.formula, question: c.question, parts: J(c.parts, []), scenario: c.scenario };
    if (inc.imp && c.important) o.important = 1;
    return o;
  });
  const outQs = qs.filter((q) => inc.imp || !q.important).map((q) => ({ topic: q.topic, question: q.q, choices: J(q.choices, []), answer: q.answer, why: q.why, ...(inc.imp && q.important ? { important: 1 } : {}), ...(q.batch ? { batch: q.batch } : {}) }));
  const open = inc.open ? J(fc?.open, []).map(({ rate, id, ...o }) => o) : [];
  return { cards: outCards, questions: outQs, open };
}
const pub = (s, me) => ({ id: s.id, title: s.title, school: s.school, teacher: s.teacher, exam: s.exam, owner: s.owner || "", words: s.words, questions: s.n_questions,
  has_imp: s.has_imp, has_open: s.has_open, copies: s.copies, version: s.version, updated_at: s.updated_at, mine: s.owner_id === me, public: s.hidden ? 0 : 1 });

export async function library(path, method, req, env, user, day, h) {
  const { json, err, readBody, ownCourse } = h;
  // ----- the owner's side: share / update / make private -----
  const cm = path.match(/^\/courses\/([\w-]+)\/(share|unshare)$/);
  if (cm) {
    const course = await ownCourse(env, cm[1], user.id);
    if (!course) return err("That subject wasn't found.", 404);
    const cur = await env.DB.prepare("SELECT s.*, u.username AS owner FROM shared_sets s JOIN users u ON u.id = s.owner_id WHERE s.course_id = ?").bind(course.id).first();
    if (cm[2] === "share" && method === "GET") return json({ set: cur ? { ...pub(cur, user.id), include_imp: cur.inc_imp, include_open: cur.inc_open } : null });
    if (cm[2] === "unshare" && method === "POST") { await env.DB.prepare("DELETE FROM shared_sets WHERE course_id = ? AND owner_id = ?").bind(course.id, user.id).run(); return json({ ok: true }); }
    if (cm[2] === "share" && method === "POST") {
      const b = await readBody(req);
      const title = clean(b.title, 60), school = clean(b.school, 60), teacher = clean(b.teacher, 40), exam = clean(b.exam, 40);
      if (!title) return err("Give your set a title.", 400);
      for (const [label, v] of [["Title", title], ["School", school], ["Teacher", teacher], ["Exam", exam]]) {
        if (!v) continue; const bad = checkMessage(v.length < 2 ? v + "  " : v);
        if (bad && !/Write a little more/.test(bad)) return err(`${label}: ${bad}`, 400);
      }
      const inc = { imp: b.include_imp ? 1 : 0, open: b.include_open ? 1 : 0 };
      const data = await snapshot(env, course, inc);
      if (data.cards.length < 3) return err("Add at least 3 words before sharing.", 400);
      const search = [title, school, teacher, exam, course.name].join(" ").toLowerCase();
      const common = [title, school, teacher, exam, JSON.stringify(data), data.cards.length, data.questions.length, data.cards.some((c) => c.important) || data.questions.some((q) => q.important) ? 1 : 0, data.open.length ? 1 : 0, inc.imp, inc.open, search, now()];
      if (cur) await env.DB.prepare(`UPDATE shared_sets SET title = ?, school = ?, teacher = ?, exam = ?, data = ?, words = ?, n_questions = ?, has_imp = ?, has_open = ?, inc_imp = ?, inc_open = ?, search = ?, updated_at = ?, version = version + 1 WHERE id = ?`).bind(...common, cur.id).run();
      else await env.DB.prepare(`INSERT INTO shared_sets (title, school, teacher, exam, data, words, n_questions, has_imp, has_open, inc_imp, inc_open, search, updated_at, id, owner_id, course_id, version, copies, reports, hidden, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, ?)`).bind(...common, crypto.randomUUID(), user.id, course.id, now()).run();
      const s = await env.DB.prepare("SELECT s.*, u.username AS owner FROM shared_sets s JOIN users u ON u.id = s.owner_id WHERE s.course_id = ?").bind(course.id).first();
      return json({ set: pub(s, user.id) });
    }
    return null;
  }
  // ----- everyone (signed in): search, preview, copy, report -----
  if (path === "/shared/search" && method === "GET") {
    const q = new URL(req.url).searchParams.get("q") || "";
    const toks = q.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2).slice(0, 6);
    const where = ["s.hidden = 0"], args = [];
    for (const t of toks) { where.push("s.search LIKE ?"); args.push(`%${t}%`); }
    const rows = (await env.DB.prepare(`SELECT s.id, s.title, s.school, s.teacher, s.exam, s.words, s.n_questions, s.has_imp, s.has_open, s.copies, s.version, s.updated_at, s.owner_id, s.hidden, u.username AS owner
      FROM shared_sets s JOIN users u ON u.id = s.owner_id WHERE ${where.join(" AND ")} ORDER BY s.copies DESC, s.updated_at DESC LIMIT 30`).bind(...args).all()).results;
    return json({ sets: rows.map((r) => pub(r, user.id)) });
  }
  const sm = path.match(/^\/shared\/([\w-]+)(\/data|\/link|\/report)?$/);
  if (sm) {
    const s = await env.DB.prepare("SELECT s.*, u.username AS owner FROM shared_sets s JOIN users u ON u.id = s.owner_id WHERE s.id = ?").bind(sm[1]).first();
    if (!s || (s.hidden && s.owner_id !== user.id)) return err("That shared set isn't available anymore.", 404);
    if (!sm[2] && method === "GET") {
      const data = JSON.parse(s.data || "{}");
      return json({ set: pub(s, user.id), topics: [...new Set((data.cards || []).map((c) => c.topic || "General"))], sample: (data.cards || []).slice(0, 12).map((c) => ({ term: c.term, simple: c.simple, important: c.important || 0 })) });
    }
    if (sm[2] === "/data" && method === "GET") return json({ set: pub(s, user.id), data: JSON.parse(s.data || "{}") });
    if (sm[2] === "/link" && method === "POST") {
      // A class was made (or updated) from this set: remember which version it has. Counts a copy once per class.
      const b = await readBody(req), course = await ownCourse(env, String(b.course_id || ""), user.id);
      if (!course) return err("That subject wasn't found.", 404);
      const first = course.shared_from !== s.id;
      await env.DB.prepare("UPDATE courses SET shared_from = ?, shared_ver = ? WHERE id = ?").bind(s.id, s.version, course.id).run();
      if (first && s.owner_id !== user.id) await env.DB.prepare("UPDATE shared_sets SET copies = copies + 1 WHERE id = ?").bind(s.id).run();
      return json({ ok: true, version: s.version });
    }
    if (sm[2] === "/report" && method === "POST") {
      if (s.owner_id === user.id) return err("That's your own set.", 400);
      const b = await readBody(req);
      await env.DB.prepare("INSERT OR IGNORE INTO shared_reports (set_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)").bind(s.id, user.id, clean(b.reason, 200), now()).run();
      const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM shared_reports WHERE set_id = ?").bind(s.id).first()).n;
      await env.DB.prepare("UPDATE shared_sets SET reports = ?, hidden = CASE WHEN ? >= ? THEN 1 ELSE hidden END WHERE id = ?").bind(n, n, REPORT_HIDE, s.id).run();
      return json({ ok: true });
    }
  }
  return null;
}
// For /me: which copied classes have a newer version of their shared set.
export async function sharedUpdates(env, courses) {
  const ids = [...new Set(courses.map((c) => c.shared_from).filter(Boolean))];
  if (!ids.length) return {};
  const rows = (await env.DB.prepare(`SELECT s.id, s.version, s.hidden, u.username AS owner FROM shared_sets s JOIN users u ON u.id = s.owner_id WHERE s.id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results;
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}
