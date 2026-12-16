// 🛡️ Bunker Defense (alien apocalypse). Your Maniac holds a bunker; parasite aliens run straight at you from a
// crashed starship on the horizon. Tap the battlefield to fire the cannon. Ammo runs out fast: answer study
// questions in the terminal below to reload (+6). Wrong = the gun jams for 1.5s while they keep coming.
// Everything stays on one screen (no popups) so you always feel them closing in.
//
// bunker(root, opts) -> stop()
//   opts.petSrc   data: URL of your Maniac (wearing the army helmet)
//   opts.sprite   URL of the alien run sprite sheet (frames side by side) + opts.frames, opts.fw, opts.fh
//   opts.nextQ()  -> { html, opts:[..], ans, long }  (the app builds questions from lessons + practice exams)
//   opts.onAnswer(q, ok)   opts.onEnd({ wave, kills, right, answered })   opts.alive() -> false when you leave
//   opts.sound    play sounds?   opts.buzz(pattern)   opts.skipIntro

const WAVE_KILLS = (w) => Math.min(12, 10 + Math.floor((w - 1) / 2));
const TYPES = {
  walker: { hp: 1, travel: 15, anim: 1, size: 1, tint: null },
  runner: { hp: 1, travel: 9, anim: 1.7, size: 0.92, tint: "rgba(120,255,140,.28)" },
  brute: { hp: 3, travel: 18, anim: 0.75, size: 1.38, tint: "rgba(255,60,40,.30)" },
};
const MAXHP = 5, START_AMMO = 7, RELOAD = 6, MAX_AMMO = 30, JAM_MS = 1500, ATTACK_MS = 1500;

export function bunker(root, o) {
  root.innerHTML = `<div class="bd">
    <div class="bd-hud"><button type="button" class="bd-pause" id="bd-pause" aria-label="Pause">⏸</button><span class="bd-w">WAVE <b id="bd-wave">1</b></span><span class="bd-k">☠ <b id="bd-kills">0</b></span>
      <span class="bd-hp" id="bd-hp" aria-label="Bunker health"></span><span class="bd-ammo" id="bd-ammo"><i id="bd-bul"></i><b id="bd-an">0</b></span></div>
    <div class="bd-field" id="bd-field"><canvas id="bd-cv"></canvas><button type="button" class="bd-skip" id="bd-skip">Skip ▶</button></div>
    <div class="bd-term" id="bd-term"><div class="bd-top"><span class="bd-tag">AMMO TERMINAL</span><span class="bd-streak" id="bd-streak"></span></div>
      <div class="bd-q" id="bd-q"></div><div class="bd-opts" id="bd-opts"></div><div class="bd-jam" id="bd-jam"><b>⚠ GUN JAMMED</b><i></i></div></div>
    <div class="bd-paused" id="bd-paused" hidden><div><b>⏸ Paused</b><span>The aliens are frozen. Take your time.</span>
      <button type="button" class="bd-resume" id="bd-resume">▶ Resume</button><button type="button" class="bd-quit" id="bd-quit">End game</button></div></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const cv = $("#bd-cv"), field = $("#bd-field"), ctx = cv.getContext("2d");
  let W = 0, H = 0, DPR = Math.min(2, window.devicePixelRatio || 1);
  const resize = () => { const r = field.getBoundingClientRect(); W = r.width; H = r.height; cv.width = W * DPR; cv.height = H * DPR; cv.style.width = W + "px"; cv.style.height = H + "px"; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); bg = null; };
  let bg = null;
  window.addEventListener("resize", resize);

  // ---------- sound (tiny WebAudio blips; off when Study Mania sounds are off) ----------
  let AC = null;
  const tone = (f, dur, type = "square", vol = 0.08, slide = 0) => {
    if (!o.sound) return; try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const t = AC.currentTime, os = AC.createOscillator(), g = AC.createGain();
      os.type = type; os.frequency.setValueAtTime(f, t); if (slide) os.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); os.connect(g).connect(AC.destination); os.start(t); os.stop(t + dur);
    } catch {} };
  const noise = (dur, vol = 0.15, hp = 800) => {
    if (!o.sound) return; try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)(); const t = AC.currentTime, n = Math.floor(AC.sampleRate * dur), b = AC.createBuffer(1, n, AC.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2;
      const s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); s.buffer = b; f.type = "highpass"; f.frequency.value = hp; g.gain.value = vol; s.connect(f).connect(g).connect(AC.destination); s.start(t);
    } catch {} };
  const sfx = { shot: () => { noise(0.18, 0.22, 500); tone(120, 0.12, "square", 0.06, -80); }, empty: () => tone(900, 0.04, "square", 0.05), hit: () => tone(220, 0.09, "sawtooth", 0.05, -120),
    kill: () => { tone(160, 0.2, "sawtooth", 0.06, -110); noise(0.12, 0.08, 1500); }, reload: () => { tone(520, 0.06, "square", 0.05); setTimeout(() => tone(780, 0.08, "square", 0.05), 70); },
    jam: () => tone(110, 0.35, "sawtooth", 0.07, -40), hurt: () => { noise(0.25, 0.25, 200); tone(80, 0.3, "sine", 0.12, -40); }, boom: () => { noise(0.9, 0.35, 60); tone(60, 0.8, "sine", 0.2, -40); },
    perk: () => [660, 880, 1100].forEach((f, i) => setTimeout(() => tone(f, 0.1, "triangle", 0.06), i * 70)) };

  // ---------- images ----------
  const sheet = new Image(); sheet.src = o.sprite;
  const pet = new Image(); pet.src = o.petSrc;
  const tinted = {};
  const tintSheet = (col) => { const c = document.createElement("canvas"); c.width = sheet.width; c.height = sheet.height; const x = c.getContext("2d"); x.drawImage(sheet, 0, 0); x.globalCompositeOperation = "source-atop"; x.fillStyle = col; x.fillRect(0, 0, c.width, c.height); return c; };

  // ---------- state ----------
  const S = { t: 0, wave: 1, kills: 0, waveKills: 0, hp: MAXHP, ammo: START_AMMO, aliens: [], fx: [], tracers: [], spread: 0, slowUntil: 0, streak: 0,
    nextSpawn: 2.2, banner: null, shake: 0, hurt: 0, flash: 0, aim: { x: 0.5, y: 0.5 }, recoil: 0, over: false, phase: o.skipIntro ? "play" : "intro", introT: 0,
    jamUntil: 0, q: null, right: 0, answered: 0, reveal: o.skipIntro ? 1 : 0, ended: false, waveStart: 0 };
  const horizon = () => H * 0.30, wallTop = () => H * 0.86;
  const wreck = { x: 0.80, smoke: [] };
  // where something at depth z (1 = horizon, 0 = at the wall) shows up on screen
  const P = (z) => { const d = 1 + z * 11; return (1 / d - 1 / 12) / (1 - 1 / 12); };
  const project = (a) => {
    const p = P(a.z), y = horizon() + (wallTop() + H * 0.05 - horizon()) * p;
    const h = (H * 0.035 + H * 0.62 * p) * TYPES[a.type].size;
    let x = W / 2 + a.lane * (W * 0.05 + W * 0.40 * p) + Math.sin(S.t * 2 + a.seed) * 4 * p;
    if (a.z > 0.8 && wreck.sx) { const k = (a.z - 0.8) / 0.2; x = x * (1 - k) + wreck.sx * k; } // they pour out of the wreck
    return { x, y, h, w: h * (o.fw / o.fh), p };
  };

  // ---------- spawning & waves ----------
  const speedMul = () => Math.min(1.7, 1 + (S.wave - 1) * 0.08);
  const spawnGap = () => Math.max(1.25, 3.3 - (S.wave - 1) * 0.28);
  const spawn = () => {
    const r = Math.random(), w = S.wave;
    const type = w >= 2 && r < Math.min(0.22, 0.08 + w * 0.025) ? "brute" : w >= 1 && r < Math.min(0.55, 0.2 + w * 0.06) ? "runner" : "walker";
    const lanes = [-0.78, -0.45, -0.12, 0.2, 0.52, 0.82], used = S.aliens.filter((a) => a.z > 0.7).map((a) => a.lane);
    const free = lanes.filter((l) => !used.includes(l)); const lane = (free.length ? free : lanes)[Math.floor(Math.random() * (free.length || lanes.length))];
    S.aliens.push({ type, z: 1, lane, hp: TYPES[type].hp, frame: Math.random() * 14, seed: Math.random() * 9, atk: 0, hitFlash: 0, dead: 0 });
  };
  const waveClear = () => {
    S.banner = { text: `WAVE ${S.wave} CLEARED`, sub: "They're getting faster…", t: 2 };
    for (const a of S.aliens) if (!a.dead) { a.dead = 0.001; burst(project(a), 18, "#7dff6a"); }
    S.wave++; S.waveKills = 0; S.nextSpawn = 2.6; sfx.perk(); hud();
  };

  // ---------- effects ----------
  const burst = (pt, n, col) => { for (let i = 0; i < n; i++) S.fx.push({ x: pt.x, y: pt.y - pt.h * 0.6, vx: (Math.random() - 0.5) * 260 * (0.4 + pt.p), vy: (Math.random() - 0.9) * 240 * (0.4 + pt.p), life: 0.6 + Math.random() * 0.4, t: 0, col, r: 2 + Math.random() * 4 * (0.4 + pt.p) }); };
  const muzzle = () => { const c = cannon(); return { x: c.x + Math.cos(c.a) * c.len, y: c.y + Math.sin(c.a) * c.len }; };
  const cannon = () => { const x = W * 0.6, y = H + H * 0.06, tx = S.aim.x * W, ty = S.aim.y * H; const a = Math.atan2(ty - y, tx - x); return { x, y, a: Math.max(-Math.PI + 0.25, Math.min(-0.25, a)), len: H * 0.34 * (1 - S.recoil * 0.12) }; };

  // ---------- shooting ----------
  const hitTest = (px, py) => {
    let best = null;
    for (const a of S.aliens) { if (a.dead) continue; const q = project(a), pad = 14 + q.w * 0.08;
      if (px > q.x - q.w * 0.36 - pad && px < q.x + q.w * 0.36 + pad && py > q.y - q.h - pad && py < q.y + pad) if (!best || a.z < best.z) best = a; }
    return best;
  };
  const rayHit = (ang) => { const m = muzzle(); let best = null, bd = 1e9;
    for (let s = 0; s < 1400; s += 12) { const x = m.x + Math.cos(ang) * s, y = m.y + Math.sin(ang) * s; if (y < horizon() - 20 || x < 0 || x > W) break; const a = hitTest(x, y); if (a && s < bd) { best = a; bd = s; break; } }
    return { a: best, end: best ? null : { x: m.x + Math.cos(ang) * 1400, y: m.y + Math.sin(ang) * 1400 } }; };
  const damage = (a) => {
    a.hp--; a.hitFlash = 0.15; const q = project(a); burst(q, 7, "#9cff7a");
    if (a.hp <= 0) { a.dead = 0.001; S.kills++; S.waveKills++; burst(q, 22, "#5df04a"); sfx.kill(); o.buzz?.([15]); hud(); if (S.waveKills >= WAVE_KILLS(S.wave)) waveClear(); }
    else sfx.hit();
  };
  const fire = (px, py) => {
    if (S.phase !== "play" || S.over || S.paused) return;
    S.aim = { x: px / W, y: py / H };
    if (S.ammo <= 0) { sfx.empty(); const am = $("#bd-ammo"); am.classList.remove("shake"); void am.offsetWidth; am.classList.add("shake"); const t = $("#bd-term"); t.classList.remove("nudge"); void t.offsetWidth; t.classList.add("nudge"); return; }
    S.ammo--; S.recoil = 1; sfx.shot(); o.buzz?.([8]);
    const c = cannon(), m = muzzle(), base = Math.atan2(py - m.y, px - m.x);
    const angs = S.spread > 0 ? [base - 0.11, base, base + 0.11] : [base];
    if (S.spread > 0) S.spread--;
    S.fx.push({ flash: true, x: m.x, y: m.y, t: 0, life: 0.08 });
    for (const ang of angs) {
      // the middle bullet goes exactly where you tapped
      let a = ang === base ? hitTest(px, py) : null, end = { x: px, y: py };
      if (!a) { const r = rayHit(ang); a = r.a; if (!a && ang !== base) end = r.end; }
      if (a) { const q = project(a); end = { x: q.x, y: q.y - q.h * 0.55 }; damage(a); }
      else if (ang === base) S.fx.push({ x: px, y: py, vx: 0, vy: 0, life: 0.25, t: 0, col: "#ffd27a", r: 3, dust: true });
      S.tracers.push({ x1: m.x, y1: m.y, x2: end.x, y2: end.y, t: 0 });
    }
    hud(); void c;
  };
  const onTap = (e) => { const r = cv.getBoundingClientRect(); fire(e.clientX - r.left, e.clientY - r.top); };
  cv.addEventListener("pointerdown", (e) => { e.preventDefault(); onTap(e); });
  cv.addEventListener("pointermove", (e) => { if (S.phase !== "play") return; const r = cv.getBoundingClientRect(); S.aim = { x: (e.clientX - r.left) / W, y: (e.clientY - r.top) / H }; });

  // ---------- HUD ----------
  function hud() {
    $("#bd-wave").textContent = S.wave; $("#bd-kills").textContent = S.kills;
    $("#bd-hp").innerHTML = Array.from({ length: MAXHP }, (_, i) => `<i class="${i < S.hp ? "on" : ""}"></i>`).join("");
    $("#bd-an").textContent = S.ammo; $("#bd-bul").innerHTML = "▮".repeat(Math.min(S.ammo, 10)) + (S.ammo > 10 ? "+" : "");
    $("#bd-ammo").classList.toggle("empty", S.ammo === 0);
    $("#bd-streak").innerHTML = S.spread > 0 ? `💥 Spread x${S.spread}` : S.streak >= 2 ? `🔥 ${S.streak} in a row` : "";
  }

  // ---------- ammo terminal (questions) ----------
  const showQ = () => {
    if (S.over) return;
    S.q = o.nextQ();
    $("#bd-q").innerHTML = S.q.html; $("#bd-q").classList.toggle("long", !!S.q.long);
    $("#bd-opts").innerHTML = S.q.opts.map((t, i) => `<button type="button" class="bd-opt" data-i="${i}">${t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</button>`).join("");
    root.querySelectorAll(".bd-opt").forEach((b) => (b.onclick = () => answer(+b.dataset.i, b)));
  };
  const answer = (i, btn) => {
    if (S.phase !== "play" || S.over || S.paused || performance.now() < S.jamUntil) return;
    const q = S.q, ok = q.opts[i] === q.ans; S.answered++;
    o.onAnswer(q, ok);
    const term = $("#bd-term");
    if (ok) {
      S.right++; S.streak++; S.ammo = Math.min(MAX_AMMO, S.ammo + RELOAD); sfx.reload(); o.buzz?.([10, 30, 10]);
      btn.classList.add("ok"); term.classList.remove("good", "bad"); void term.offsetWidth; term.classList.add("good");
      S.fx.push({ text: `+${RELOAD} AMMO`, x: W * 0.6, y: H * 0.78, t: 0, life: 0.9, col: "#7dff8a" });
      if (S.streak % 5 === 0) { if (S.hp < MAXHP) S.hp++; S.slowUntil = S.t + 3; S.banner = { text: "BUNKER REPAIRED", sub: "+1 HP · aliens slowed", t: 1.6, small: true }; sfx.perk(); }
      else if (S.streak % 3 === 0) { S.spread = 3; S.banner = { text: "SPREAD SHOT", sub: "Next 3 shots fire 3 bullets", t: 1.4, small: true }; sfx.perk(); }
      hud(); setTimeout(showQ, 180);
    } else {
      S.streak = 0; sfx.jam(); o.buzz?.([40, 40, 40]);
      btn.classList.add("no"); root.querySelectorAll(".bd-opt").forEach((b) => { b.disabled = true; if (q.opts[+b.dataset.i] === q.ans) b.classList.add("ok"); });
      S.jamUntil = performance.now() + JAM_MS; term.classList.remove("good", "bad"); void term.offsetWidth; term.classList.add("bad", "jammed");
      setTimeout(() => { term.classList.remove("jammed"); showQ(); }, JAM_MS); hud();
    }
  };

  // ---------- drawing ----------
  const buildBg = () => {
    const c = document.createElement("canvas"); c.width = W * DPR; c.height = H * DPR; const x = c.getContext("2d"); x.setTransform(DPR, 0, 0, DPR, 0, 0);
    const hz = horizon();
    let g = x.createLinearGradient(0, 0, 0, hz); g.addColorStop(0, "#07070f"); g.addColorStop(0.6, "#1a1030"); g.addColorStop(1, "#4a1d2c"); x.fillStyle = g; x.fillRect(0, 0, W, hz + 1);
    for (let i = 0; i < 70; i++) { x.fillStyle = `rgba(255,255,255,${0.2 + Math.random() * 0.6})`; x.fillRect(Math.random() * W, Math.random() * hz * 0.85, 1.2, 1.2); }
    x.fillStyle = "#c9f5d0"; x.globalAlpha = 0.85; x.beginPath(); x.arc(W * 0.18, hz * 0.32, Math.max(10, H * 0.05), 0, 7); x.fill(); x.globalAlpha = 0.5; x.fillStyle = "#8b5cff"; x.beginPath(); x.arc(W * 0.27, hz * 0.2, Math.max(4, H * 0.018), 0, 7); x.fill(); x.globalAlpha = 1;
    // ruined city
    x.fillStyle = "#120c1a"; let cx = 0; while (cx < W) { const bw = 14 + Math.random() * 36, bh = 8 + Math.random() * hz * 0.32; x.fillRect(cx, hz - bh, bw, bh); if (Math.random() < 0.4) { x.fillStyle = "rgba(255,180,90,.35)"; x.fillRect(cx + 4, hz - bh + 6, 3, 3); x.fillStyle = "#120c1a"; } cx += bw + 2; }
    // ground
    g = x.createLinearGradient(0, hz, 0, H); g.addColorStop(0, "#2a1f24"); g.addColorStop(0.5, "#3a2c24"); g.addColorStop(1, "#4a3826"); x.fillStyle = g; x.fillRect(0, hz, W, H - hz);
    x.strokeStyle = "rgba(255,220,180,.05)"; x.lineWidth = 1;
    for (let i = -8; i <= 8; i++) { x.beginPath(); x.moveTo(W / 2 + i * W * 0.02, hz); x.lineTo(W / 2 + i * W * 0.2, H); x.stroke(); }
    for (let z = 0.05; z < 1; z += 0.12) { const y = hz + (wallTop() + H * 0.05 - hz) * P(z); x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); }
    // craters
    for (let i = 0; i < 9; i++) { const z = Math.random(), p = P(z), y = hz + (wallTop() - hz) * p, r = 6 + 40 * p; x.fillStyle = "rgba(0,0,0,.25)"; x.beginPath(); x.ellipse(Math.random() * W, y, r, r * 0.3, 0, 0, 7); x.fill(); }
    return c;
  };
  const drawWreck = (alpha = 1, glow = 1) => {
    const hz = horizon(), x0 = W * wreck.x, s = Math.max(16, H * 0.07);
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x0, hz + 2); ctx.rotate(-0.22);
    ctx.fillStyle = "#555b66"; ctx.beginPath(); ctx.ellipse(0, -s * 0.25, s * 1.2, s * 0.35, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "#3a3f48"; ctx.beginPath(); ctx.ellipse(-s * 0.1, -s * 0.42, s * 0.5, s * 0.22, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = `rgba(120,255,160,${0.5 * glow})`; for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.arc(i * s * 0.35, -s * 0.22, s * 0.06, 0, 7); ctx.fill(); }
    ctx.restore();
    ctx.save(); const gl = ctx.createRadialGradient(x0, hz, 2, x0, hz, s * 2.2); gl.addColorStop(0, `rgba(255,120,40,${0.45 * glow * alpha})`); gl.addColorStop(1, "rgba(255,80,20,0)"); ctx.fillStyle = gl; ctx.fillRect(x0 - s * 2.5, hz - s * 2.5, s * 5, s * 3); ctx.restore();
    if (Math.random() < 0.5) wreck.smoke.push({ x: x0 + (Math.random() - 0.5) * s, y: hz - s * 0.3, r: s * 0.2, t: 0 });
    for (const p of wreck.smoke) { p.t += 0.016; p.y -= 0.35; p.x -= 0.15; p.r += 0.12; ctx.fillStyle = `rgba(60,55,65,${Math.max(0, 0.35 - p.t * 0.12) * alpha})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); }
    wreck.smoke = wreck.smoke.filter((p) => p.t < 3);
    wreck.sx = x0;
  };
  const drawAlien = (a) => {
    const q = project(a), T = TYPES[a.type], f = Math.floor(a.frame) % o.frames;
    const img = T.tint ? (tinted[a.type] ||= tintSheet(T.tint)) : sheet;
    let lunge = 0; if (a.z <= 0 && !a.dead) lunge = Math.max(0, Math.sin(Math.min(1, a.atk / 0.35) * Math.PI)) * 0.08;
    const h = q.h * (1 + lunge), w = q.w * (1 + lunge);
    ctx.save();
    if (a.dead) { ctx.globalAlpha = Math.max(0, 1 - a.dead * 2.2); ctx.translate(q.x, q.y); ctx.rotate(a.dead * 1.6 * (a.seed > 4.5 ? 1 : -1)); ctx.translate(-q.x, -q.y); }
    ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.beginPath(); ctx.ellipse(q.x, q.y, w * 0.3, w * 0.06, 0, 0, 7); ctx.fill();
    ctx.drawImage(img, f * o.fw, 0, o.fw, o.fh, q.x - w / 2, q.y - h, w, h);
    if (a.hitFlash > 0) { ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = a.hitFlash * 4; ctx.drawImage(img, f * o.fw, 0, o.fw, o.fh, q.x - w / 2, q.y - h, w, h); }
    ctx.restore();
    if (a.type === "brute" && !a.dead) { const bw = Math.max(26, w * 0.42), by = q.y - h - 8; ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fillRect(q.x - bw / 2 - 1, by - 1, bw + 2, 7); ctx.fillStyle = "#ff5a4a"; ctx.fillRect(q.x - bw / 2, by, bw * (a.hp / 3), 5); }
  };
  const drawBunker = (rise) => {
    const yOff = (1 - rise) * H * 0.5;
    ctx.save(); ctx.translate(0, yOff);
    // sandbag wall
    const wt = wallTop();
    ctx.fillStyle = "#5e5038"; ctx.fillRect(0, wt + 10, W, H - wt);
    const bagW = Math.max(46, W / 9), bagH = Math.max(16, H * 0.05);
    for (let row = 0; row < 3; row++) for (let i = -1; i < W / bagW + 1; i++) {
      const x = i * bagW + (row % 2 ? bagW / 2 : 0), y = wt + row * bagH * 0.8;
      ctx.fillStyle = row === 0 ? "#8a7650" : row === 1 ? "#7a6846" : "#6a5a3e"; ctx.beginPath(); ctx.ellipse(x + bagW / 2, y + bagH / 2, bagW / 2 - 1, bagH / 2, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,.25)"; ctx.lineWidth = 1.5; ctx.stroke(); ctx.strokeStyle = "rgba(255,255,255,.08)"; ctx.beginPath(); ctx.moveTo(x + bagW * 0.2, y + bagH * 0.3); ctx.lineTo(x + bagW * 0.8, y + bagH * 0.3); ctx.stroke();
    }
    // your Maniac in its army helmet, crouched behind the sandbags on the left, manning the bunker with you
    if (pet.complete && pet.naturalWidth) {
      const s = Math.min(W * 0.46, H * 0.56), bob = Math.sin(S.t * 3) * 2 + S.recoil * 3, px = -s * 0.08, py = H - s * 0.72 + bob;
      ctx.save(); ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 14; ctx.drawImage(pet, px, py, s, s); ctx.restore();
    }
    // cannon
    const c = cannon();
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.a);
    const bw2 = Math.max(18, H * 0.065);
    let g = ctx.createLinearGradient(0, -bw2 / 2, 0, bw2 / 2); g.addColorStop(0, "#9aa3ad"); g.addColorStop(0.5, "#4b525c"); g.addColorStop(1, "#262a31");
    ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(0, -bw2 / 2, c.len, bw2, 6); ctx.fill();
    ctx.fillStyle = "#1b1e23"; ctx.fillRect(c.len - bw2 * 0.5, -bw2 * 0.62, bw2 * 0.5, bw2 * 1.24);
    ctx.fillStyle = "#3d6b3a"; ctx.fillRect(c.len * 0.25, -bw2 * 0.58, c.len * 0.22, bw2 * 1.16);
    ctx.restore();
    // turret base + gun shield (olive armor plate with rivets and a hazard stripe)
    ctx.fillStyle = "#2f3a26"; ctx.beginPath(); ctx.arc(c.x, c.y, H * 0.15, Math.PI, 0); ctx.fill(); ctx.fillStyle = "#4f5d34"; ctx.beginPath(); ctx.arc(c.x, c.y, H * 0.12, Math.PI, 0); ctx.fill();
    ctx.save(); ctx.translate(c.x, c.y - H * 0.11); ctx.rotate((c.a + Math.PI / 2) * 0.35);
    const sw = H * 0.24, sh = H * 0.07; ctx.fillStyle = "#56653a"; ctx.beginPath(); ctx.moveTo(-sw / 2, sh / 2); ctx.lineTo(-sw / 2 + 8, -sh / 2); ctx.lineTo(sw / 2 - 8, -sh / 2); ctx.lineTo(sw / 2, sh / 2); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "#2c3520"; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = "#2c3520"; for (const k of [-0.38, -0.2, 0.2, 0.38]) { ctx.beginPath(); ctx.arc(sw * k, 0, 2.2, 0, 7); ctx.fill(); }
    ctx.fillStyle = "#e0b33a"; ctx.fillRect(-sw * 0.12, -sh * 0.32, sw * 0.24, sh * 0.22); ctx.restore();
    ctx.restore();
  };
  const drawFx = (dt) => {
    for (const t of S.tracers) { t.t += dt; ctx.strokeStyle = `rgba(255,230,140,${Math.max(0, 1 - t.t / 0.12)})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(t.x1, t.y1); ctx.lineTo(t.x2, t.y2); ctx.stroke(); }
    S.tracers = S.tracers.filter((t) => t.t < 0.12);
    for (const p of S.fx) {
      p.t += dt; const k = 1 - p.t / p.life; if (k <= 0) continue;
      if (p.flash) { const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 46); g.addColorStop(0, `rgba(255,250,200,${k})`); g.addColorStop(1, "rgba(255,160,40,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 46, 0, 7); ctx.fill(); continue; }
      if (p.text) { ctx.save(); ctx.globalAlpha = k; ctx.fillStyle = p.col; ctx.font = `900 ${Math.round(H * 0.06)}px system-ui,sans-serif`; ctx.textAlign = "center"; ctx.fillText(p.text, p.x, p.y - p.t * 40); ctx.restore(); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; ctx.fillStyle = p.col; ctx.globalAlpha = k; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    }
    S.fx = S.fx.filter((p) => p.t < p.life);
  };
  const bannerDraw = (dt) => {
    if (!S.banner) return; S.banner.t -= dt; if (S.banner.t <= 0) { S.banner = null; return; }
    const b = S.banner, a = Math.min(1, b.t * 3, (b.small ? 1.6 : 2) - b.t + 0.6);
    ctx.save(); ctx.globalAlpha = Math.max(0, Math.min(1, a)); ctx.textAlign = "center";
    ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.fillRect(0, H * (b.small ? 0.06 : 0.36), W, H * (b.small ? 0.16 : 0.22));
    ctx.fillStyle = b.small ? "#ffd84a" : "#7dff8a"; ctx.font = `900 ${Math.round(H * (b.small ? 0.065 : 0.09))}px system-ui,sans-serif`; ctx.fillText(b.text, W / 2, H * (b.small ? 0.135 : 0.47));
    if (b.sub) { ctx.fillStyle = "#fff"; ctx.font = `600 ${Math.round(H * 0.04)}px system-ui,sans-serif`; ctx.fillText(b.sub, W / 2, H * (b.small ? 0.19 : 0.54)); }
    ctx.restore();
  };

  // ---------- intro: ship crashes, a parasite crawls out, your Maniac mans the bunker ----------
  const intro = { ship: { x: 1.15, y: -0.15 }, boom: false, alien: null };
  const drawIntro = (dt) => {
    const t = (S.introT += dt), hz = horizon();
    if (t < 1.5) { // ship streaking down
      const k = t / 1.5, sx = W * (1.1 - k * 0.32), sy = -H * 0.1 + (hz - -H * 0.1) * k;
      for (let i = 0; i < 14; i++) { const j = i / 14; ctx.fillStyle = `rgba(255,${140 + i * 6},40,${0.6 * (1 - j)})`; ctx.beginPath(); ctx.arc(sx + j * W * 0.18, sy - j * H * 0.25, (12 - i * 0.6) * (H / 300), 0, 7); ctx.fill(); }
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(-0.9); ctx.fillStyle = "#6c7380"; ctx.beginPath(); ctx.ellipse(0, 0, H * 0.06, H * 0.02, 0, 0, 7); ctx.fill(); ctx.restore();
    } else {
      if (!intro.boom) { intro.boom = true; S.shake = 0.6; S.flash = 1; sfx.boom(); o.buzz?.([80, 40, 120]); for (let i = 0; i < 40; i++) S.fx.push({ x: W * 0.78, y: hz, vx: (Math.random() - 0.5) * 300, vy: -Math.random() * 260, life: 1 + Math.random(), t: 0, col: Math.random() < 0.5 ? "#ff9a3a" : "#ffd36a", r: 2 + Math.random() * 3 }); }
      drawWreck(Math.min(1, (t - 1.5) * 3), 1.4);
      if (t > 2.1) { // a parasite crawls out of the wreck and comes for you
        if (!intro.alien) intro.alien = { type: "walker", z: 1, lane: 0.35, hp: 1, frame: 0, seed: 1, atk: 0, hitFlash: 0, dead: 0 };
        const a = intro.alien; if (t < 3.6) { a.z = Math.max(0.78, a.z - dt * 0.12); a.frame += dt * 14; } drawAlien(a);
      }
    }
    const rise = Math.max(0, Math.min(1, (t - 3.4) / 0.7)); S.reveal = rise;
    if (t > 3.4) { S.aim = { x: 0.5 + Math.sin(t * 2.2) * 0.25, y: 0.42 }; }
    if (t > 3.7) { ctx.save(); ctx.textAlign = "center"; ctx.globalAlpha = Math.min(1, (t - 3.7) * 3); ctx.fillStyle = "rgba(0,0,0,.5)"; ctx.fillRect(0, H * 0.06, W, H * 0.16); ctx.fillStyle = t > 4.9 ? "#7dff8a" : "#ffd84a"; ctx.font = `900 ${Math.round(H * 0.08)}px system-ui,sans-serif`; ctx.fillText(t > 4.9 ? "GO!" : "HOLD THE BUNKER", W / 2, H * 0.15); ctx.fillStyle = "#fff"; ctx.font = `600 ${Math.round(H * 0.035)}px system-ui,sans-serif`; ctx.fillText(t > 4.9 ? "Tap to shoot · answer to reload" : "They're coming…", W / 2, H * 0.2); ctx.restore(); }
    if (t > 5.4) startPlay();
  };
  const startPlay = () => {
    if (S.phase === "play") return;
    S.phase = "play"; S.reveal = 1; $("#bd-skip").style.display = "none"; $("#bd-term").classList.remove("off");
    if (intro.alien) { intro.alien.z = Math.max(0.78, intro.alien.z); S.aliens.push(intro.alien); }
    S.nextSpawn = 1.2; showQ(); hud();
  };
  $("#bd-skip").onclick = () => { if (!intro.boom) { intro.boom = true; } S.introT = 9; startPlay(); };
  if (S.phase === "intro") $("#bd-term").classList.add("off"); else $("#bd-skip").style.display = "none";

  // ---------- main loop ----------
  let last = performance.now(), raf = 0, stopped = false;
  const end = () => {
    if (S.ended) return; S.ended = true;
    setTimeout(() => { if (!stopped) { stop(); o.onEnd({ wave: S.wave, kills: S.kills, right: S.right, answered: S.answered }); } }, 1700);
  };
  const loop = (now) => {
    if (stopped) return;
    if (!o.alive()) return stop();
    if (S.paused) { last = now; raf = requestAnimationFrame(loop); return; } // frozen: nothing moves
    const dt = Math.min(0.05, (now - last) / 1000); last = now; S.t += dt;
    if (!W) resize();
    if (!bg && W) bg = buildBg();
    ctx.save();
    if (S.shake > 0) { S.shake -= dt; ctx.translate((Math.random() - 0.5) * 14 * S.shake, (Math.random() - 0.5) * 14 * S.shake); }
    if (bg) ctx.drawImage(bg, 0, 0, W, H);
    if (S.phase === "intro") { drawIntro(dt); drawBunker(S.reveal); }
    else {
      drawWreck(1, 1);
      // the game
      const slow = S.t < S.slowUntil ? 0.4 : 1, read = S.q?.long ? 0.65 : 1;
      if (!S.over) {
        if (!S.banner || S.banner.small) S.nextSpawn -= dt;
        const alive = S.aliens.filter((a) => !a.dead).length;
        if (S.nextSpawn <= 0 && alive < 4 + S.wave) { spawn(); S.nextSpawn = spawnGap() * (0.75 + Math.random() * 0.5); }
      }
      for (const a of S.aliens) {
        const T = TYPES[a.type];
        if (a.dead) { a.dead += dt; continue; }
        a.hitFlash = Math.max(0, a.hitFlash - dt);
        if (a.z > 0) { a.z = Math.max(0, a.z - (dt / T.travel) * speedMul() * slow * read); a.frame += dt * 16 * T.anim * slow; }
        else if (!S.over) { // at the wall: claw at the bunker
          a.frame += dt * 6; a.atk += dt * slow;
          if (a.atk >= ATTACK_MS / 1000) { a.atk = 0; S.hp--; S.hurt = 1; S.shake = 0.35; sfx.hurt(); o.buzz?.([60]); hud();
            if (S.hp <= 0) { S.over = true; S.banner = { text: "BUNKER OVERRUN", sub: `Wave ${S.wave} · ${S.kills} kills`, t: 2.2 }; end(); } }
        }
      }
      S.aliens = S.aliens.filter((a) => !a.dead || a.dead < 0.5);
      [...S.aliens].sort((a, b) => b.z - a.z).forEach(drawAlien);
      drawBunker(1);
      if (S.t < S.slowUntil) { ctx.fillStyle = "rgba(90,160,255,.12)"; ctx.fillRect(0, 0, W, H); }
    }
    drawFx(dt);
    S.recoil = Math.max(0, S.recoil - dt * 6);
    if (S.hurt > 0) { S.hurt -= dt * 1.6; const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.9); g.addColorStop(0, "rgba(255,0,0,0)"); g.addColorStop(1, `rgba(255,0,0,${0.5 * Math.max(0, S.hurt)})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    if (S.flash > 0) { S.flash -= dt * 2; ctx.fillStyle = `rgba(255,240,200,${Math.max(0, S.flash)})`; ctx.fillRect(0, 0, W, H); }
    bannerDraw(dt);
    ctx.restore();
    raf = requestAnimationFrame(loop);
  };
  const go = () => { resize(); hud(); raf = requestAnimationFrame(loop); };
  let loaded = 0; const ready = () => { if (++loaded === 2) go(); };
  sheet.onload = ready; pet.onload = ready; sheet.onerror = ready; pet.onerror = ready;
  // ---------- pause ----------
  const pause = (on) => { if (S.over || S.ended) return; S.paused = on; $("#bd-paused").hidden = !on; $("#bd-pause").textContent = on ? "▶" : "⏸"; };
  $("#bd-pause").onclick = () => pause(!S.paused);
  $("#bd-resume").onclick = () => pause(false);
  $("#bd-quit").onclick = () => { if (S.ended) return; S.ended = true; stop(); o.onEnd({ wave: S.wave, kills: S.kills, right: S.right, answered: S.answered }); };
  const onVis = () => { if (document.hidden && S.phase === "play") pause(true); };
  document.addEventListener("visibilitychange", onVis);
  function stop() { if (stopped) return; document.removeEventListener("visibilitychange", onVis); stopped = true; cancelAnimationFrame(raf); window.removeEventListener("resize", resize); try { if (AC && AC.state !== "closed") AC.close().catch(() => {}); } catch {} }
  return stop;
}
