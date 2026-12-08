// 🎤 Presentations ("talks"): practicing a presentation, a script, a pitch or a Q&A defense.
// Completely separate from classes: own table, own drills, never in lesson plans / hard words / games.
// Practice gives a little XP (capped) and only counts for the streak on days you have no lessons waiting.
import { talkEvent, cleanTalk, TALKXP, talkPracticedToday } from "../public/talk.mjs";

export const TALK_TABLES_DELETE = (uid) => [["DELETE FROM talks WHERE user_id = ?", uid]];
const now = () => Date.now();
const J = (s, d) => { try { return JSON.parse(s || "null") ?? d; } catch { return d; } };
export const talkSummary = (t) => { const d = J(t.data, {}); return { id: t.id, title: t.title, kind: t.kind, date: t.date, color: t.color || 0, slides: (d.slides || []).length, qa: (d.qa || []).length }; };
export async function talkList(env, uid) {
  return (await env.DB.prepare("SELECT id, title, kind, date, color, data FROM talks WHERE user_id = ? ORDER BY COALESCE(date, '9999'), created_at").bind(uid).all()).results.map(talkSummary);
}

export async function talks(path, method, req, env, user, day, h) {
  const { json, err, readBody, lessonsLeftToday, lightStreak } = h;
  if (path === "/talks" && method === "POST") {
    const b = await readBody(req), t = cleanTalk(b);
    if (!t.title) return err("Give it a name.", 400);
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM talks WHERE user_id = ?").bind(user.id).first()).n;
    if (n >= 50) return err("That's a lot of presentations. Delete an old one first.", 400);
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO talks (id, user_id, title, kind, date, color, data, progress, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)")
      .bind(id, user.id, t.title, t.kind, t.date, t.color, JSON.stringify(t.data), now(), now()).run();
    return json({ id });
  }
  const m = path.match(/^\/talks\/([\w-]+)(\/practice)?$/);
  if (!m) return null;
  const t = await env.DB.prepare("SELECT * FROM talks WHERE id = ? AND user_id = ?").bind(m[1], user.id).first();
  if (!t) return err("That presentation wasn't found.", 404);
  if (!m[2] && method === "GET") { const rec = J(t.xp_rec, null); return json({ talk: { ...t, data: J(t.data, {}), progress: J(t.progress, {}), xp_rec: undefined }, xp_today: rec?.day === day ? rec.xp : 0, cap: TALKXP.CAP }); }
  if (!m[2] && method === "PATCH") {
    const b = await readBody(req), c = cleanTalk({ title: b.title ?? t.title, kind: b.kind ?? t.kind, date: b.date !== undefined ? b.date : t.date, color: b.color ?? t.color, data: b.data ?? J(t.data, {}) });
    const prog = b.progress !== undefined ? JSON.stringify(b.progress || {}).slice(0, 200000) : t.progress;
    await env.DB.prepare("UPDATE talks SET title = ?, kind = ?, date = ?, color = ?, data = ?, progress = ?, updated_at = ? WHERE id = ?")
      .bind(c.title || t.title, c.kind, c.date, c.color, JSON.stringify(c.data), prog, now(), t.id).run();
    return json({ ok: true });
  }
  if (!m[2] && method === "DELETE") { await env.DB.prepare("DELETE FROM talks WHERE id = ?").bind(t.id).run(); return json({ ok: true }); }
  if (m[2] && method === "POST") {
    const b = await readBody(req);
    let rec = J(t.xp_rec, null), delta = 0, note = null, streakLit = false;
    if (b.ev) ({ rec, delta, note } = talkEvent(rec, day, b.ev, now()));
    const st = [env.DB.prepare("UPDATE talks SET xp_rec = ?, progress = COALESCE(?, progress) WHERE id = ?").bind(JSON.stringify(rec), b.progress ? JSON.stringify(b.progress).slice(0, 200000) : null, t.id)];
    if (delta) {
      st.push(env.DB.prepare("INSERT INTO days (user_id, day, xp, rounds) VALUES (?, ?, ?, 0) ON CONFLICT(user_id, day) DO UPDATE SET xp = xp + excluded.xp").bind(user.id, day, delta));
      st.push(env.DB.prepare("UPDATE users SET xp = xp + ?, points = COALESCE(points, 0) + ? WHERE id = ?").bind(delta, Math.floor(delta / 2), user.id));
    }
    await env.DB.batch(st);
    // A finished practice round counts for the streak only when there are no lessons waiting today.
    if (b.ev?.type === "done" && talkPracticedToday(rec, day) && user.last_study_day !== day && !user.paused_since && (await lessonsLeftToday(env, user, day)) === 0) streakLit = await lightStreak(env, user, day);
    return json({ delta, note, xp_today: rec?.day === day ? rec.xp : 0, cap: TALKXP.CAP, streak_lit: streakLit });
  }
  return null;
}
