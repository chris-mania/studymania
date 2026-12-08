// 🎤 Presentations: shared by the server (src/talks.js), the guest copy (local.mjs) and the app.
export const TALKXP = { PER: 2, CAP: 40, GAP: 3000 }; // a little XP per part practiced, max 40 a day per presentation
export const TALK_KINDS = {
  slides: { icon: "🖥️", name: "Slides with talking points", short: "Slides" },
  qa: { icon: "🙋", name: "Q&A / defense", short: "Q&A" },
  script: { icon: "📜", name: "Word-for-word script", short: "Script" },
  pitch: { icon: "⚡", name: "Short pitch", short: "Pitch" },
};
const s = (v, n = 600) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const arr = (v, n, f) => (Array.isArray(v) ? v : []).slice(0, n).map(f).filter(Boolean);
const keys = (v) => [...new Set(arr(v, 16, (k) => s(k, 60)))];
export function cleanTalkData(d = {}) {
  return {
    intro: s(d.intro, 1500),
    outro: s(d.outro, 1500),
    slides: arr(d.slides, 60, (x) => {
      // "Slide 9 — Selling a lifestyle" → n: 9, title: "Selling a lifestyle" (so the app can say which real slide it is)
      let title = s(x?.title, 160), n = parseInt(x?.n, 10) || 0;
      const m = title.match(/^(?:slide|part)\s*#?\s*(\d{1,3})\s*[—–:\-.)]*\s*/i);
      if (m) { n = n || +m[1]; title = title.slice(m[0].length); }
      const o = { n: n > 0 && n < 500 ? n : 0, title: title.slice(0, 120), open: s(x?.open, 800), points: arr(x?.points, 8, (p) => s(p, 400)), close: s(x?.close, 800), keys: keys(x?.keys), hook: s(x?.hook, 160), mine: x?.mine === false ? false : true };
      return o.title || o.open || o.points.length || o.close ? o : null;
    }),
    script: arr(d.script, 60, (x) => (s(x?.text, 3000) ? { label: s(x?.label, 80), text: s(x?.text, 3000) } : null)),
    qa: arr(d.qa, 60, (x) => {
      const q = s(x?.q, 400); if (!q) return null;
      return { q, alt: arr(x?.alt, 4, (a) => s(a, 400)), a: s(x?.a, 1200), why: s(x?.why, 800), follow: s(x?.follow, 400), keys: keys(x?.keys), tough: !!x?.tough };
    }),
  };
}
export function cleanTalk(b = {}) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : null;
  return { title: s(b.title, 80), kind: TALK_KINDS[b.kind] ? b.kind : "slides", date, color: Math.max(0, Math.min(11, parseInt(b.color, 10) || 0)), data: cleanTalkData(b.data || {}) };
}
// One rated part = a little XP, once per part per day, with a short gap so tapping through fast doesn't farm.
export function talkEvent(rec, day, ev, now) {
  if (!rec || rec.day !== day) rec = { day, xp: 0, seen: {}, last: 0 };
  if (ev?.type !== "rate" || !ev.id) return { rec, delta: 0, note: null };
  const id = String(ev.id).slice(0, 40);
  if (rec.seen[id]) return { rec, delta: 0, note: null };
  if (now - (rec.last || 0) < TALKXP.GAP) return { rec, delta: 0, note: "slow" };
  rec.seen[id] = 1; rec.last = now;
  const delta = Math.max(0, Math.min(TALKXP.PER, TALKXP.CAP - rec.xp));
  rec.xp += delta;
  return { rec, delta, note: delta ? null : "cap" };
}
export const talkPracticedToday = (rec, day) => !!rec && rec.day === day && Object.keys(rec.seen || {}).length >= 3;
