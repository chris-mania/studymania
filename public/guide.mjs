// Study guide: builds a simple paper study guide (white, black Arial/Helvetica, no lines) from a class's words,
// shown in the app, as a PDF (pdf-lib, loaded only when needed) or a Word .docx (built here, no library).
// Loaded only when someone opens the Study guide screen.

// Helvetica = Arial widths (1/1000 of the font size) for ASCII 32-126, regular and bold. Same numbers everywhere,
// so "does it fit on one page" gives the same answer on every phone and in the PDF.
const WID = {"r": [278, 278, 355, 556, 556, 889, 667, 222, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 222, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584], "b": [278, 333, 474, 556, 556, 889, 722, 278, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 278, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]};
const widthOf = (t, bold, size) => { let w = 0; const tb = bold ? WID.b : WID.r; for (const ch of t) { const c = ch.charCodeAt(0); w += c >= 32 && c <= 126 ? tb[c - 32] : 556; } return (w * size) / 1000; };

// Characters the PDF's built-in font can't draw get a close stand-in.
const SUB = { "→": "->", "←": "<-", "↔": "<->", "⇒": "=>", "≈": "~", "≤": "<=", "≥": ">=", "≠": "!=", "×": "x", "÷": "/", "−": "-", "–": "-", "—": " - ", "‘": "'", "’": "'", "“": '"', "”": '"', "…": "...", "•": "-", "·": "-", "√": "sqrt", "∑": "Sum", "Δ": "Delta", "π": "pi", "µ": "u", "²": "^2", "³": "^3", "½": "1/2", "¼": "1/4", "¾": "3/4", "°": " deg", "€": "EUR", "£": "GBP", " ": " " };
export const plain = (t) => String(t || "").replace(/[^\x20-\x7e]/g, (ch) => SUB[ch] ?? (ch.normalize("NFKD").replace(/[^\x20-\x7e]/g, "") || ""))
  .replace(/\s+/g, " ").trim();

// ----- What goes on the page -----
// opts: { layout: "guide" | "page", simple, book, ex, order: "topic" | "az", pick: Set of card ids }
const bookOf = (k) => k.definition || (k.answer && k.answer !== k.simple ? k.answer : "") || k.simple || "";
export function blocks(course, cards, opts) {
  const out = [{ t: "title", text: opts.layout === "page" ? "Cheat Sheet" : "Study Guide" },
    { t: "meta", text: [course.name, course.exam_date ? "Exam " + new Date(course.exam_date + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }) : ""].filter(Boolean).join(" - ") }];
  let list = cards.filter((k) => opts.pick.has(k.id));
  if (list.some((k) => k.important)) out.push({ t: "meta", text: "* = important (marked from your teacher's review)" });
  if (opts.order === "az") list = list.slice().sort((a, b) => a.term.localeCompare(b.term));
  const page = opts.layout === "page";
  const defs = (k, simple, book) => {
    const s = simple || "", bk = book || "";
    const a = [];
    if (opts.book && bk) a.push(["Definition", bk]);
    if (opts.simple && s && !(opts.book && bk && s.trim() === bk.trim())) a.push(["Simple", s]);
    if (!a.length) a.push(["Definition", bk || s]);
    return a;
  };
  let topic = null;
  for (let k of list) {
    const tp = k.topic || "General";
    if (opts.order !== "az" && tp !== topic) { topic = tp; out.push({ t: "h2", text: tp }); }
    const parts = Array.isArray(k.parts) && k.parts.length ? k.parts.filter((p) => p.term) : null;
    if (k.important && !String(k.term).endsWith(" *")) k = { ...k, term: k.term + " *" };
    if (parts) {
      if (page) { out.push({ t: "p", runs: [{ b: 1, x: k.term + ": " }, { x: parts.map((p) => p.term + " = " + (p.simple || "") + (opts.ex && p.example ? " (Ex: " + p.example + ")" : "")).join("; ") }] }); continue; }
      out.push({ t: "li", l: 0, runs: [{ b: 1, x: k.term }] });
      for (const p of parts) out.push({ t: "li", l: 1, runs: [{ b: 1, x: p.term + ": " }, { x: p.simple || "" }].concat(opts.ex && p.example ? [{ x: " Example: " + p.example }] : []) });
      continue;
    }
    const d = defs(k, k.simple, bookOf(k)), ex = opts.ex && k.example ? k.example : "";
    if (page) {
      const runs = [{ b: 1, x: k.term + ": " }, { x: d.map((x) => x[1]).join(" | ") }];
      if (ex) runs.push({ x: " Ex: " + ex });
      out.push({ t: "p", runs }); continue;
    }
    if (d.length === 1 && !ex) { out.push({ t: "li", l: 0, runs: [{ b: 1, x: k.term + ": " }, { x: d[0][1] }] }); continue; }
    out.push({ t: "li", l: 0, runs: [{ b: 1, x: k.term }] });
    for (const [lab, txt] of d) out.push({ t: "li", l: 1, runs: [{ b: 1, x: lab + ": " }, { x: txt }] });
    if (ex) out.push({ t: "li", l: 1, runs: [{ b: 1, x: "Example: " }, { x: ex }] });
  }
  return out;
}

// ----- Layout (points; US Letter) -----
const PW = 612, PH = 792;
function lay(B, s, cols, page) {
  const M = page ? 30 : 54, gap = page ? 14 : 0, top = M, bottom = PH - M;
  const colW = (PW - 2 * M - gap * (cols - 1)) / cols;
  const pages = [[]]; let col = 0, y = top;
  const lh = (sz) => sz * (page ? 1.22 : 1.38);
  const newCol = () => { col++; if (col >= cols) { col = 0; pages.push([]); } y = page && col === 0 && pages.length > 1 ? top : (col ? colTop : top); };
  let colTop = top;
  const put = (o) => pages[pages.length - 1].push(o);
  for (const b of B) {
    if (b.t === "title" || b.t === "meta") { // across the full width, top of the first page
      const sz = b.t === "title" ? s * (page ? 1.45 : 1.6) : s * 0.9;
      if (b.t === "meta" && !b.text) continue;
      put({ x: M, y: y + sz, sz, runs: [{ b: b.t === "title", x: plain(b.text) }] });
      y += lh(sz) + (b.t === "meta" ? s * (page ? 0.5 : 0.9) : s * 0.1);
      colTop = y; continue;
    }
    const sz = b.t === "h2" ? s * (page ? 1.12 : 1.22) : s;
    const before = b.t === "h2" ? s * (page ? 0.55 : 0.9) : 0, after = b.t === "h2" ? s * 0.2 : b.t === "p" ? s * 0.18 : s * 0.12;
    const ind = b.t === "li" ? (b.l ? 34 : 16) * (s / 11) : 0, tx = ind + (b.t === "li" ? 13 * (s / 11) : 0);
    const runs = (b.runs || [{ b: 1, x: b.text }]).map((r) => ({ ...r, x: (/^\s/.test(r.x) ? " " : "") + plain(r.x) + (/\s$/.test(r.x) ? " " : "") }));
    // word-wrap the runs into lines
    const words = []; for (const r of runs) for (const w of r.x.split(/(?<= )/)) if (w) words.push({ b: !!r.b, x: w });
    const lines = []; let cur = [], cw = 0; const maxW = colW - tx;
    for (const w of words) {
      const ww = widthOf(w.x, w.b, sz), wt = widthOf(w.x.trimEnd(), w.b, sz);
      if (cur.length && cw + wt > maxW) { lines.push(cur); cur = []; cw = 0; }
      cur.push(w); cw += ww;
    }
    if (cur.length) lines.push(cur);
    const need = before + lines.length * lh(sz) + (b.t === "h2" ? lh(s) : 0); // keep a heading with its first line
    if (y + Math.min(need, before + lh(sz) * 2) > bottom) newCol(); else y += y === colTop || y === top ? 0 : before;
    const x0 = M + col * (colW + gap);
    lines.forEach((ln, i) => {
      if (y + lh(sz) > bottom) newCol();
      const xb = M + col * (colW + gap);
      const o = { x: xb + tx, y: y + sz, sz, runs: [] };
      for (const w of ln) { const last = o.runs[o.runs.length - 1]; if (last && last.b === w.b) last.x += w.x; else o.runs.push({ b: w.b, x: w.x }); }
      if (i === 0 && b.t === "li") o.bullet = { x: xb + ind + 3 * (s / 11), l: b.l };
      put(o); y += lh(sz);
    });
    y += after;
    void x0;
  }
  return { pages, cols, s };
}
// One page: the biggest text that fits on a single page (1, 2 or 3 columns). Returns { s, cols, fits }.
export function fitOnePage(B, min = 5) {
  let best = null;
  for (const cols of [1, 2, 3]) {
    for (let s = 11; s >= min; s -= 0.25) {
      if (lay(B, s, cols, true).pages.length === 1) { if (!best || s > best.s) best = { s, cols, fits: true }; break; }
    }
  }
  return best || { s: min, cols: 3, fits: false };
}
export function layout(B, opts) {
  if (opts.layout !== "page") return lay(B, 11, 1, false);
  const f = opts.fit || fitOnePage(B); return { ...lay(B, f.s, f.cols, true), fits: f.fits };
}

// ----- One-pager (a real 1-page summary, not every word squeezed in) -----
const head = (course, title) => [{ t: "title", text: title }, { t: "meta", text: [course.name, course.exam_date ? "Exam " + new Date(course.exam_date + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }) : ""].filter(Boolean).join(" - ") }];
const P = (term, text) => ({ t: "p", runs: term ? [{ b: 1, x: term + ": " }, { x: text || "" }] : [{ x: text || "" }] });
// Quick one-pager from the words the app already has: formulas, look-alikes, weak spots, then key terms.
// Stays readable (7 pt or bigger); if it doesn't all fit, the words you know best are left out first.
export function quickOnePager(course, cards, progress) {
  const wc = (k) => progress?.[k.id]?.wrong_count || 0, box = (k) => progress?.[k.id]?.box || 0;
  const pairs = cards.filter((k) => Array.isArray(k.parts) && k.parts.length);
  const singles = cards.filter((k) => !(Array.isArray(k.parts) && k.parts.length));
  const formulas = singles.filter((k) => k.formula);
  const weak = singles.filter((k) => wc(k) > 0 && !k.formula).sort((a, b) => wc(b) - wc(a));
  const used = new Set([...formulas, ...weak].map((k) => k.id));
  // Look-alikes the app can spot on its own (works before any practice): terms that share a key word,
  // like "High Inventory Turnover" / "Low Inventory Turnover", or "Fixed Cost" / "Variable Cost".
  const STOPW = new Set("the and of for to in on a an vs with by from your what how why when".split(" "));
  const keyw = (t) => String(t).toLowerCase().replace(/\(.*?\)/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOPW.has(w));
  const groups = new Map();
  for (const k of singles) { if (used.has(k.id)) continue; for (const w of keyw(k.term)) { if (!groups.has(w)) groups.set(w, []); groups.get(w).push(k); } }
  const alike = [], inAlike = new Set();
  for (const [, g] of [...groups].sort((a, b) => a[1].length - b[1].length)) {
    const gg = g.filter((k) => !inAlike.has(k.id));
    if (gg.length < 2 || gg.length > 4) continue;
    alike.push(gg); gg.forEach((k) => inAlike.add(k.id));
    if (alike.length >= 8) break;
  }
  alike.forEach((g) => g.forEach((k) => used.add(k.id)));
  const rest = singles.filter((k) => !used.has(k.id));
  const build = (keep) => {
    const B = head(course, "One-Pager");
    if (formulas.length) { B.push({ t: "h2", text: "Formulas" }); formulas.forEach((k) => B.push(P(k.term, k.formula))); }
    if (pairs.length || alike.length) {
      B.push({ t: "h2", text: "Don't mix up" });
      pairs.forEach((k) => B.push(P(k.term, k.parts.filter((p) => p.term).map((p) => p.term + " = " + (p.simple || "")).join("; "))));
      alike.forEach((g) => B.push({ t: "p", runs: g.flatMap((k, i) => [{ b: 1, x: (i ? " vs " : "") + k.term + ": " }, { x: String(k.simple || k.answer || "").replace(/\.?\s*$/, ".") }]) }));
    }
    if (weak.length) { B.push({ t: "h2", text: "Your weak spots" }); weak.forEach((k) => B.push(P(k.term, k.simple || k.answer))); }
    let topic = null;
    for (const k of rest) {
      if (!keep.has(k.id)) continue;
      const tp = k.topic || "General";
      if (tp !== topic) { topic = tp; B.push({ t: "h2", text: tp }); }
      B.push(P(k.term, k.simple || k.answer));
    }
    return B;
  };
  // Drop the best-known key terms first until it fits at a readable size.
  const order = rest.slice().sort((a, b) => box(b) - box(a) || wc(a) - wc(b)); // best known first
  const keep = new Set(rest.map((k) => k.id));
  let B = build(keep), fit = fitOnePage(B, 7), dropped = 0;
  if (!fit.fits) {
    let lo = 0, hi = order.length; // binary search: fewest words to drop
    while (lo < hi) { const mid = (lo + hi) >> 1; const k2 = new Set(order.slice(mid).map((k) => k.id)); if (fitOnePage(build(k2), 7).fits) hi = mid; else lo = mid + 1; }
    dropped = lo; const k2 = new Set(order.slice(lo).map((k) => k.id));
    B = build(k2); fit = fitOnePage(B, 7);
    if (!fit.fits) fit = fitOnePage(B, 5);
  }
  return { B, fit, dropped };
}
// AI one-pager: the AI's sections ({ title, sections: [{ heading, points: [{ term, text }] }] }) laid out on one page.
export function aiOnePager(course, j) {
  const B = head(course, String(j.title || "One-Pager").slice(0, 80));
  for (const sec of (Array.isArray(j.sections) ? j.sections : []).slice(0, 20)) {
    if (!sec) continue;
    if (sec.heading) B.push({ t: "h2", text: String(sec.heading).slice(0, 80) });
    for (const pt of (Array.isArray(sec.points) ? sec.points : []).slice(0, 40)) {
      if (typeof pt === "string") { B.push(P("", pt.slice(0, 400))); continue; }
      if (!pt || !(pt.text || pt.term)) continue;
      B.push(P(String(pt.term || "").slice(0, 100), String(pt.text || "").slice(0, 400)));
    }
  }
  return { B, fit: fitOnePage(B, 5) };
}

// ----- In-app view (same look, as HTML) -----
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const runsHTML = (runs) => runs.map((r) => (r.b ? "<b>" + esc(r.x) + "</b>" : esc(r.x))).join("");
export function html(B, opts, fit) {
  const page = opts.layout === "page";
  let h = "", open = 0;
  const close = (to) => { while (open > to) { h += "</ul>"; open--; } };
  for (const b of B) {
    if (b.t !== "li") close(0);
    if (b.t === "title") h += '<h1>' + esc(b.text) + "</h1>";
    else if (b.t === "meta") h += b.text ? '<div class="gmeta">' + esc(b.text) + "</div>" : "";
    else if (b.t === "h2") h += "<h2>" + esc(b.text) + "</h2>";
    else if (b.t === "p") h += "<p>" + runsHTML(b.runs) + "</p>";
    else { const want = b.l + 1; while (open < want) { h += "<ul>"; open++; } close(want); h += "<li>" + runsHTML(b.runs) + "</li>"; }
  }
  close(0);
  const st = page && fit ? ' style="--gs:' + fit.s + 'pt;--gc:' + fit.cols + '"' : "";
  return '<div class="gpaper' + (page ? " gpage" : "") + '"' + st + ">" + h + "</div>";
}

// ----- PDF -----
let libP = null;
const loadPdfLib = () => (libP ||= new Promise((ok, no) => { if (window.PDFLib) return ok(window.PDFLib); const s = document.createElement("script"); s.src = "/vendor/pdf-lib.min.js"; s.onload = () => ok(window.PDFLib); s.onerror = () => { libP = null; no(new Error("Couldn't load the PDF maker. Check your connection and try again.")); }; document.head.appendChild(s); }));
export async function pdf(B, opts) {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const L = layout(B, opts), doc = await PDFDocument.create();
  const R = await doc.embedFont(StandardFonts.Helvetica), BD = await doc.embedFont(StandardFonts.HelveticaBold), black = rgb(0, 0, 0);
  doc.setTitle(B[0].text + (B[1]?.text ? " - " + B[1].text : "")); doc.setCreator("Study Mania");
  for (const items of L.pages) {
    const pg = doc.addPage([PW, PH]);
    for (const o of items) {
      let x = o.x; const y = PH - o.y;
      if (o.bullet) { if (o.bullet.l) pg.drawCircle({ x: o.bullet.x + o.sz * 0.2, y: y + o.sz * 0.3, size: o.sz * 0.17, borderColor: black, borderWidth: Math.max(0.4, o.sz * 0.06) }); else pg.drawCircle({ x: o.bullet.x + o.sz * 0.2, y: y + o.sz * 0.3, size: o.sz * 0.19, color: black }); }
      for (const r of o.runs) { const f = r.b ? BD : R; pg.drawText(r.x, { x, y, size: o.sz, font: f, color: black }); x += widthOf(r.x, r.b, o.sz); } // same widths the layout used (pdf-lib's own measure adds kerning the drawing doesn't)
    }
  }
  return new Blob([await doc.save()], { type: "application/pdf" });
}

// ----- Word (.docx): a few XML files in a zip -----
const xe = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export function docx(B, opts) {
  const page = opts.layout === "page", f = page ? opts.fit || fitOnePage(B) : { s: 11, cols: 1 };
  const hp = (pt) => Math.round(pt * 2); // half-points
  const run = (t, b, sz) => '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' + (b ? "<w:b/>" : "") + '<w:sz w:val="' + hp(sz) + '"/><w:szCs w:val="' + hp(sz) + '"/></w:rPr><w:t xml:space="preserve">' + xe(t) + "</w:t></w:r>";
  const para = (inner, { after = 0, before = 0, num = null, keep = false } = {}) => "<w:p><w:pPr>" + (keep ? "<w:keepNext/>" : "") + (num != null ? '<w:numPr><w:ilvl w:val="' + num + '"/><w:numId w:val="1"/></w:numPr>' : "") + '<w:spacing w:before="' + Math.round(before * 20) + '" w:after="' + Math.round(after * 20) + '" w:line="' + (page ? 250 : 276) + '" w:lineRule="auto"/></w:pPr>' + inner + "</w:p>";
  const s = f.s;
  let body = "";
  for (const b of B) {
    if (b.t === "title") body += para(run(b.text, 1, s * (page ? 1.45 : 1.6)), { after: s * 0.2 });
    else if (b.t === "meta") { if (b.text) body += para(run(b.text, 0, s * 0.9), { after: s * (page ? 0.5 : 0.9) }); }
    else if (b.t === "h2") body += para(run(b.text, 1, s * (page ? 1.12 : 1.22)), { before: s * (page ? 0.5 : 0.9), after: s * 0.2, keep: true });
    else body += para(b.runs.map((r) => run(r.x, r.b, s)).join(""), { after: b.t === "p" ? s * 0.15 : s * 0.1, num: b.t === "li" ? b.l : null });
  }
  const m = page ? 600 : 1080; // twips: 0.42in / 0.75in
  const sect = '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="' + m + '" w:right="' + m + '" w:bottom="' + m + '" w:left="' + m + '" w:header="0" w:footer="0" w:gutter="0"/>' + (f.cols > 1 ? '<w:cols w:num="' + f.cols + '" w:space="280"/>' : "") + "</w:sectPr>";
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const files = {
    "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>',
    "_rels/.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>',
    "word/numbering.xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ' + W + '><w:abstractNum w:abstractNumId="0">'
      + [["•", 360], ["o", 1080]].map(([c, ind], l) => '<w:lvl w:ilvl="' + l + '"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="' + c + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + ind + '" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="' + (l ? "Courier New" : "Symbol") + '" w:hAnsi="' + (l ? "Courier New" : "Symbol") + '" w:hint="default"/></w:rPr></w:lvl>').join("")
      .replace('w:val="•"', 'w:val=""')
      + '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    "word/document.xml": '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W + "><w:body>" + body + sect + "</w:body></w:document>",
  };
  return new Blob([zip(files)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
// Minimal zip (stored, no compression).
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [name, text] of Object.entries(files)) {
    const nm = enc.encode(name), data = enc.encode(text), c = crc32(data);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0)];
    parts.push(new Uint8Array(head), nm, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
    off += head.length + nm.length + data.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(files).length), ...u16(Object.keys(files).length), ...u32(cdSize), ...u32(off), ...u16(0)]);
  return new Blob([...parts, ...central, end]);
}
