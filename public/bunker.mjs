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

// kills to clear a wave: 10-12 early on, then one more every wave from 17 (max 20)
const WAVE_KILLS = (w) => (w < 17 ? Math.min(12, 10 + Math.floor((w - 1) / 2)) : Math.min(20, 12 + (w - 16)));
const TYPES = {
  walker: { hp: 1, travel: 15, anim: 1, size: 1, tint: null },
  runner: { hp: 1, travel: 9, anim: 1.7, size: 0.92, tint: "rgba(120,255,140,.28)" },
  brute: { hp: 3, travel: 18, anim: 0.75, size: 1.38, tint: "rgba(255,60,40,.30)" },
  // every 5th wave: the Mother Parasite (huge, slow, 10 hits, its leap does 2 damage)
  mother: { hp: 10, travel: 26, anim: 0.55, size: 1.95, tint: "rgba(150,0,70,.40)", dmg: 2 },
  // wave 18+: purple Splitters. Kill one and it bursts into 2 small fast ones.
  splitter: { hp: 2, travel: 15, anim: 1.1, size: 1.08, tint: "rgba(150,70,255,.42)" },
  spawnling: { hp: 1, travel: 6.5, anim: 2, size: 0.6, tint: "rgba(200,140,255,.4)" },
  // boss every 5 waves: the Titan. Walks in slow, pounds the bunker when it gets there (doesn't leap), more HP each time.
  titan: { hp: 14, travel: 30, anim: 0.8, size: 2.05, tint: null, sheet: "walk", boss: true },
};
// The three sprite sheets (run / die / jump), all rendered from the same camera. "box" is each sheet's crop in
// world units, so they line up and draw at the same size as the run.
const SHEETS = {
  run: { url: "/img/bunker-alien.webp", frames: 14, fw: 123, fh: 180, box: { l: -58.43, r: 61.71, t: 71.98, b: -103.51 } },
  die: { url: "/img/bunker-die.webp", frames: 16, fw: 140, fh: 150, box: { l: -98.87, r: 93.7, t: 96.42, b: -109.58 } },
  jump: { url: "/img/bunker-jump.webp", frames: 16, fw: 149, fh: 190, box: { l: -90.6, r: 79.09, t: 116.38, b: -100.01 } },
  crawl: { url: "/img/bunker-crawl.webp", frames: 16, fw: 148, fh: 110, own: true, box: { l: -59.96, r: 73.42, t: -24.25, b: -123.11 } },
  side: { url: "/img/bunker-crawl-side.webp", frames: 16, fw: 210, fh: 90, own: true, box: { l: -117.7, r: 105.38, t: -22.1, b: -117.48 } }, // faces left
  walk: { url: "/img/bunker-titan.webp", frames: 16, fw: 181, fh: 220, box: { l: -74.72, r: 81.75, t: 86.62, b: -103.18 } },
};
const SUPPLY_AMMO = 15, SUPPLY_TIME = 30, SUPPLY_FALL = 7;
const MAXHP = 5, START_AMMO = 7, RELOAD = 6, MAX_AMMO = 30, JAM_MS = 1500, CROUCH = 0.9, LEAP = 0.75;

export function bunker(root, o) {
  // phones and tablets say "TAP", computers say "CLICK"
  const ACT = (() => { try { return matchMedia("(pointer: coarse)").matches ? "TAP" : "CLICK"; } catch { return "TAP"; } })();
  root.innerHTML = `<div class="bd">
    <div class="bd-hud"><button type="button" class="bd-pause" id="bd-pause" aria-label="Pause">⏸</button><span class="bd-w">WAVE <b id="bd-wave">1</b></span><span class="bd-k">☠ <b id="bd-kills">0</b></span>
      <span class="bd-hp" id="bd-hp" aria-label="Bunker health"></span><span class="bd-ammo" id="bd-ammo"><i id="bd-bul"></i><b id="bd-an">0</b></span></div>
    <div class="bd-field" id="bd-field"><canvas id="bd-cv"></canvas><button type="button" class="bd-skip" id="bd-skip">Skip ▶</button><button type="button" class="bd-strike" id="bd-strike" hidden>✈ AIRSTRIKE</button></div>
    <div class="bd-term" id="bd-term"><div class="bd-top"><span class="bd-tag">AMMO TERMINAL</span><span class="bd-streak" id="bd-streak"></span></div>
      <div class="bd-q" id="bd-q"></div><div class="bd-opts" id="bd-opts"></div><div class="bd-jam" id="bd-jam"><b>⚠ GUN JAMMED</b><i></i></div></div>
    <div class="bd-supply" id="bd-supply" hidden><div class="bds-in"><div class="bds-head"><b>📦 SUPPLY DROP</b><span id="bds-time">30</span></div>
      <div class="bds-sub">Get <b>3 in a row</b> in 30 seconds for <b>+${SUPPLY_AMMO} ammo</b>. One miss and the crate's empty.</div>
      <div class="bds-dots" id="bds-dots"></div><div class="bds-bar"><i id="bds-bar"></i></div><div class="bd-q" id="bds-q"></div><div class="bd-opts" id="bds-opts"></div></div></div>
    <div class="bd-paused" id="bd-paused" hidden><div><b>⏸ Paused</b><span>The aliens are frozen. Take your time.</span>
      <button type="button" class="bd-resume" id="bd-resume">▶ Resume</button><button type="button" class="bd-quit" id="bd-quit">End game</button></div></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const cv = $("#bd-cv"), field = $("#bd-field"), ctx = cv.getContext("2d");
  let W = 0, H = 0, DPR = Math.min(2, window.devicePixelRatio || 1);
  const resize = () => { const r = field.getBoundingClientRect(); W = r.width; H = r.height; cv.width = W * DPR; cv.height = H * DPR; cv.style.width = W + "px"; cv.style.height = H + "px"; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); bg = null; };
  let bg = null;
  window.addEventListener("resize", resize);
  // the battlefield redraws itself whenever its box changes size (rotating, browser bars showing/hiding)
  let RO = null; try { RO = new ResizeObserver(() => { if (field.getBoundingClientRect().width) resize(); }); RO.observe(field); } catch {}
  // try to keep the phone upright (works on Android; iPhone can't lock, so we pause and ask instead)
  try { screen.orientation?.lock?.("portrait").catch(() => {}); } catch {}
  const sideways = (() => { try { return matchMedia("(orientation: landscape) and (max-height: 520px) and (pointer: coarse)"); } catch { return null; } })();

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
    growl: () => { tone(90, 0.5, "sawtooth", 0.05, 40); noise(0.3, 0.05, 300); }, perk: () => [660, 880, 1100].forEach((f, i) => setTimeout(() => tone(f, 0.1, "triangle", 0.06), i * 70)) };

  // ---------- images ----------
  const IMG = {}; for (const k in SHEETS) { IMG[k] = new Image(); IMG[k].src = SHEETS[k].url; }
  const sheet = IMG.run;
  const pet = new Image(); pet.src = o.petSrc;
  const tinted = {};
  const tintSheet = (img, col) => { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const x = c.getContext("2d"); x.drawImage(img, 0, 0); x.globalCompositeOperation = "source-atop"; x.fillStyle = col; x.fillRect(0, 0, c.width, c.height); return c; };
  const imgFor = (key, type) => { const col = TYPES[type].tint, img = IMG[key]; if (!col || !img.naturalWidth) return img; return (tinted[key + type] ||= tintSheet(img, col)); };
  const RB = SHEETS.run.box, RH = RB.t - RB.b, RCX = (RB.l + RB.r) / 2;
  // draw frame f of a sheet so its feet sit at q.y and it's the same size as the run; returns where it landed
  const drawSheet = (key, type, f, q, scale = 1, lift = 0) => {
    const m = SHEETS[key], bx = m.box, u = (q.h / RH) * scale, w = (bx.r - bx.l) * u, h = (bx.t - bx.b) * u;
    const left = q.x + (bx.l - RCX) * u, top = q.y - lift - (bx.t - (m.own ? bx.b : RB.b)) * u;
    ctx.drawImage(imgFor(key, type), Math.max(0, Math.min(m.frames - 1, f)) * m.fw, 0, m.fw, m.fh, left, top, w, h);
    return { left, top, w, h, f };
  };

  // ---------- state ----------
  const S = { t: 0, wave: 1, kills: 0, waveKills: 0, hp: MAXHP, ammo: START_AMMO, aliens: [], fx: [], tracers: [], spread: 0, slowUntil: 0, streak: 0,
    nextSpawn: 2.2, banner: null, shake: 0, hurt: 0, flash: 0, aim: { x: 0.5, y: 0.5 }, recoil: 0, over: false, phase: o.skipIntro ? "play" : "intro", introT: 0,
    jamUntil: 0, q: null, right: 0, answered: 0, reveal: o.skipIntro ? 1 : 0, ended: false, waveStart: 0 };
  const horizon = () => H * 0.30, wallTop = () => H * 0.86;
  const wreck = { x: 0.5, smoke: [] }; // the ship crashes top center
  // where something at depth z (1 = horizon, 0 = at the wall) shows up on screen
  const P = (z) => { const d = 1 + z * 11; return (1 / d - 1 / 12) / (1 - 1 / 12); };
  const project = (a) => {
    const p = P(a.z), y = horizon() + (wallTop() + H * 0.05 - horizon()) * p;
    const h = (H * 0.035 + H * 0.62 * p) * TYPES[a.type].size;
    let x = W / 2 + a.lane * (W * 0.05 + W * 0.40 * p) + Math.sin(S.t * 2 + a.seed) * 4 * p;
    if (a.z > 0.35 && a.ox != null) { let k = (a.z - 0.35) / 0.65; k = k * k * (3 - 2 * k); let s = a.side ?? 1; s = s * s * (3 - 2 * s); const cur = a.sx != null ? a.sx + (a.ox - a.sx) * s : a.ox; x = x * (1 - k) + W * cur * k; } // from a random spot along the back, angling in gradually
    return { x, y, h, w: h * (SHEETS.run.fw / SHEETS.run.fh), p };
  };

  // ---------- spawning & waves ----------
  const speedMul = () => Math.min(1.7, 1 + (S.wave - 1) * 0.08) + Math.min(0.2, Math.max(0, S.wave - 15) * 0.02);
  const spawnGap = () => Math.max(S.wave > 15 ? 1.05 : 1.25, 3.3 - (S.wave - 1) * 0.28);
  const spawn = () => {
    const r = Math.random(), w = S.wave;
    const split = w >= 20 ? 0.14 : w >= 18 ? 0.07 : 0;
    const type = r < split ? "splitter" : w >= 2 && r < split + Math.min(0.22, 0.08 + w * 0.025) ? "brute" : w >= 1 && r < split + Math.min(0.55, 0.2 + w * 0.06) ? "runner" : "walker";
    // random spot anywhere along the back (not just the ship), so you can't camp one place
    const used = S.aliens.filter((a) => a.z > 0.7 && !a.dead).map((a) => a.ox);
    let ox = 0.5; for (let i = 0; i < 8; i++) { ox = 0.06 + Math.random() * 0.88; if (used.every((u) => Math.abs(u - ox) > 0.14)) break; }
    const sx = wreck.x + (Math.random() - 0.5) * 0.07, sdur = 0.35 + Math.abs(ox - sx) * 2.4; // crawls out of the ship, then crawls off left or right before turning to come at you
    const lane = Math.max(-0.85, Math.min(0.85, (ox - 0.5) * 1.6 + (Math.random() - 0.5) * 0.5));
    const crawl = w >= 5 && Math.random() < Math.min(0.5, 0.15 + (w - 5) * 0.06); // from wave 5 some stay down and crawl the whole way (about half by wave 11)
    S.aliens.push({ type, z: 1, lane, ox, sx, side: 0, sdur, em: 0, crawl, hp: TYPES[type].hp, max: TYPES[type].hp, frame: Math.random() * 14, seed: Math.random() * 9, atk: 0, hitFlash: 0, dead: 0 });
  };
  const waveClear = () => {
    S.banner = { text: `WAVE ${S.wave} CLEARED`, sub: "They're getting faster…", t: 2 };
    for (const a of S.aliens) if (!a.dead) { a.dead = 0.001; burst(project(a), 18, "#7dff6a"); }
    S.wave++; S.waveKills = 0; S.nextSpawn = 2.6; S.waveT = 0; S.dropped = S.wave % 2 === 0; S.dropAt = 0; sfx.perk(); hud(); // supply drops on waves 1, 3, 5…
    if (S.wave % 5 === 0) setTimeout(() => { if (stopped || S.over) return;
      const n = S.wave / 5, hp = TYPES.titan.hp + (n - 1) * 4; // 14, 18, 22, 26…
      S.banner = { text: "⚠ THE TITAN", sub: `${hp} hits to bring it down`, t: 2.4 }; sfx.boom(); S.shake = 0.6; o.buzz?.([120, 60, 120]);
      S.aliens.push({ type: "titan", z: 1, ox: wreck.x + (Math.random() - 0.5) * 0.08, lane: (Math.random() - 0.5) * 0.4, hp, max: hp, frame: 0, seed: 3, atk: 0, hitFlash: 0, dead: 0 });
      if (S.wave >= 15) S.aliens.push({ type: "mother", z: 1, ox: wreck.x + (Math.random() - 0.5) * 0.08, lane: 0.55, hp: TYPES.mother.hp, max: TYPES.mother.hp, frame: 5, seed: 6, atk: 0, hitFlash: 0, dead: 0 }); }, 2300);
    S.stampede = S.wave >= 12 && Math.random() < 0.35 ? 8 + Math.random() * 10 : 0;
  };

  // ---------- effects ----------
  const burst = (pt, n, col) => { for (let i = 0; i < n; i++) S.fx.push({ x: pt.x, y: pt.y - pt.h * 0.6, vx: (Math.random() - 0.5) * 260 * (0.4 + pt.p), vy: (Math.random() - 0.9) * 240 * (0.4 + pt.p), life: 0.6 + Math.random() * 0.4, t: 0, col, r: 2 + Math.random() * 4 * (0.4 + pt.p) }); };
  const muzzle = () => { const c = cannon(); return { x: c.x + Math.cos(c.a) * c.len, y: c.y + Math.sin(c.a) * c.len }; };
  const cannon = () => { const x = W * 0.6, y = H + H * 0.06, tx = S.aim.x * W, ty = Math.min(S.aim.y * H, wallTop() - 8); const a = Math.atan2(ty - y, tx - x); return { x, y, a: Math.max(-Math.PI + 0.1, Math.min(-0.1, a)), len: H * 0.34 * (1 - S.recoil * 0.12) }; };

  // ---------- ✈ airstrike: a bomber sweeps the field and blows up everything on it ----------
  const airstrike = () => {
    if (!S.strike || S.phase !== "play" || S.over || S.paused || S.supply) return;
    S.strike = false; S.bomber = { t: 0 }; hud(); sfx.growl();
    setTimeout(() => { if (stopped) return;
      sfx.boom(); S.shake = 0.8; S.flash = 0.7; o.buzz?.([100, 40, 120]);
      for (const a of S.aliens) { if (a.dead) continue; const q = project(a); S.fx.push({ boom: true, x: q.x, y: q.y - q.h * 0.4, t: 0, life: 0.7, r: Math.max(30, q.h * 0.7) }); burst(q, 16, "#ffb347");
        if (a.type === "mother" || a.type === "titan") { a.hp -= 5; if (a.hp <= 0) { a.hp = 1; damage(a); } else a.hitFlash = 0.3; } else { a.hp = 1; damage(a); } }
      pop("AIRSTRIKE!", W / 2, H * 0.32, "#ffb347", 0.08); hud();
    }, 650);
  };
  $("#bd-strike").onclick = airstrike;

  // ---------- 📦 supply drop: shoot the crate before it lands, then get 3 in a row in 30s ----------
  const dropCrate = () => { S.crate = { x: W * (0.28 + Math.random() * 0.44), t: 0, sway: Math.random() * 6 }; S.dropped = true; pop("📦 SUPPLY DROP! Shoot it!", W / 2, H * 0.12, "#ffd84a", 0.05); sfx.perk(); };
  const crateAt = () => { const c = S.crate, k = Math.min(1, c.t / SUPPLY_FALL), gy = horizon() + (wallTop() - horizon()) * 0.5;
    return { x: c.x + Math.sin(c.t * 1.6 + c.sway) * W * 0.04, y: -H * 0.12 + (gy + H * 0.12) * k, r: Math.max(20, H * 0.07) }; };
  const openSupply = () => {
    const p = crateAt(); S.crate = null; burst({ x: p.x, y: p.y + p.r, h: p.r * 2, p: 0.6 }, 18, "#ffd84a"); sfx.perk();
    S.supply = { i: 0, end: performance.now() + SUPPLY_TIME * 1000, lock: false };
    $("#bd-supply").hidden = false; $("#bd-pause").disabled = true; supplyQ();
    S.supplyTick = setInterval(() => { if (!S.supply) return; const l = Math.max(0, S.supply.end - performance.now());
      $("#bds-time").textContent = Math.ceil(l / 1000); $("#bds-bar").style.width = (l / (SUPPLY_TIME * 10)) + "%"; if (l <= 0) supplyDone(false, "Out of time"); }, 100);
  };
  const supplyQ = () => {
    const sp = S.supply; if (!sp) return; const q = (sp.q = (o.quickQ || o.nextQ)());
    $("#bds-dots").innerHTML = [0, 1, 2].map((i) => `<i class="${i < sp.i ? "on" : ""}"></i>`).join("");
    $("#bds-q").innerHTML = q.html;
    $("#bds-opts").innerHTML = q.opts.map((t2, i) => `<button type="button" class="bd-opt" data-i="${i}">${String(t2).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</button>`).join("");
    root.querySelectorAll("#bds-opts .bd-opt").forEach((b) => (b.onclick = () => {
      if (sp.lock) return; const ok = q.opts[+b.dataset.i] === q.ans; o.onAnswer(q, ok); S.answered++;
      if (ok) { S.right++; b.classList.add("ok"); sp.i++; sfx.reload(); if (sp.i >= 3) return supplyDone(true); sp.lock = true; setTimeout(() => { sp.lock = false; supplyQ(); }, 250); }
      else { b.classList.add("no"); root.querySelectorAll("#bds-opts .bd-opt").forEach((x) => { if (q.opts[+x.dataset.i] === q.ans) x.classList.add("ok"); }); supplyDone(false, "Wrong answer"); }
    }));
  };
  const supplyDone = (won, why) => {
    const sp = S.supply; if (!sp || sp.done) return; sp.done = true; sp.lock = true; clearInterval(S.supplyTick);
    $("#bds-dots").innerHTML = [0, 1, 2].map((i) => `<i class="${i < sp.i ? "on" : ""}"></i>`).join("");
    $("#bds-q").innerHTML = won ? `<div class="bds-win">🎉 +${SUPPLY_AMMO} AMMO</div>` : `<div class="bds-lose">${why}. The crate was empty.</div>`;
    if (won) { S.ammo = Math.min(MAX_AMMO + SUPPLY_AMMO, S.ammo + SUPPLY_AMMO); sfx.perk(); o.buzz?.([20, 40, 20, 40, 60]); } else sfx.jam();
    setTimeout(() => { if (stopped) return; S.supply = null; $("#bd-supply").hidden = true; $("#bd-pause").disabled = false; last = performance.now(); hud(); if (won) pop(`+${SUPPLY_AMMO} AMMO`, W * 0.6, H * 0.7, "#7dff8a", 0.07); }, won ? 1100 : 1600);
  };

  // ---------- shooting ----------
  // hit boxes come from where each alien was actually drawn (running, crouching or mid-leap)
  const hitTest = (px, py) => {
    let best = null;
    for (const a of S.aliens) { if (a.dead || !a.box || (a.em ?? 1) < 1) continue; const b = a.box, pad = 10 + b.w * 0.05;
      if (px > b.x0 - pad && px < b.x1 + pad && py > b.y0 - pad && py < b.y1 + pad) if (!best || (a.leap || 0) > (best.leap || 0) || a.z < best.z) best = a; }
    return best;
  };
  const rayHit = (ang) => { const m = muzzle(); let best = null, bd = 1e9;
    for (let s = 0; s < 1400; s += 12) { const x = m.x + Math.cos(ang) * s, y = m.y + Math.sin(ang) * s; if (y < horizon() - 20 || x < 0 || x > W) break; const a = hitTest(x, y); if (a && s < bd) { best = a; bd = s; break; } }
    return { a: best, end: best ? null : { x: m.x + Math.cos(ang) * 1400, y: m.y + Math.sin(ang) * 1400 } }; };
  const pop = (text, x, y, col = "#ffd84a", size = 0.055) => S.fx.push({ text, x, y, t: 0, life: 0.9, col, size, multi: /KILL/.test(text) });
  const damage = (a, py) => {
    a.hp -= 1; a.hitFlash = 0.15; const q = project(a); burst(q, 7, "#9cff7a");
    if (a.hp <= 0) {
      a.dead = 0.001; S.kills++; S.waveKills++; burst(q, 22, "#5df04a"); sfx.kill(); o.buzz?.([15]);
      if (a.leap) pop("MID-AIR!", W / 2, H * 0.42, "#7dd3ff");
      if (a.type === "mother") { S.banner = { text: "MOTHER DOWN", sub: "+5 ammo", t: 1.8, small: true }; S.ammo = Math.min(MAX_AMMO, S.ammo + 5); S.shake = 0.5; sfx.boom(); }
      if (a.type === "titan") { S.banner = { text: "TITAN DOWN!", sub: "+10 ammo · +1 HP", t: 2, small: true }; S.ammo = Math.min(MAX_AMMO + 10, S.ammo + 10); if (S.hp < MAXHP) S.hp++; S.shake = 0.9; S.flash = 0.5; sfx.boom(); o.buzz?.([100, 50, 150]);
        for (let i = 0; i < 4; i++) S.fx.push({ boom: true, x: q.x + (Math.random() - 0.5) * q.h * 0.5, y: q.y - q.h * (0.2 + Math.random() * 0.6), t: -i * 0.12, life: 0.8, r: q.h * 0.45 }); }
      if (a.type === "splitter") { pop("SPLIT!", q.x, q.y - q.h, "#c69bff", 0.05);
        for (const d of [-0.2, 0.2]) S.aliens.push({ type: "spawnling", z: a.z, lane: Math.max(-0.9, Math.min(0.9, a.lane + d)), hp: 1, max: 1, frame: Math.random() * 14, seed: Math.random() * 9, atk: 0, hitFlash: 0, dead: 0 }); }
      S.multi = S.t - (S.lastKill || -9) < 0.7 ? (S.multi || 1) + 1 : 1; S.lastKill = S.t;
      if (S.multi >= 2) S.fx = S.fx.filter((x) => !x.multi);
      if (S.multi >= 2) pop(S.multi === 2 ? "DOUBLE KILL" : S.multi === 3 ? "TRIPLE KILL" : "MULTI KILL!", W / 2, H * 0.3, "#ffd84a", 0.07);
      hud(); if (S.waveKills >= WAVE_KILLS(S.wave)) waveClear();
    } else { sfx.hit();
      if (a.type === "titan" && !a.summoned && a.hp <= a.max / 2) { a.summoned = true; pop("THE TITAN CALLS FOR HELP!", W / 2, H * 0.2, "#ff8a5a", 0.05); sfx.growl();
        for (const l of [-0.6, 0.6]) S.aliens.push({ type: "runner", z: 1, ox: wreck.x + (Math.random() - 0.5) * 0.08, lane: l, hp: 1, max: 1, frame: 0, seed: Math.random() * 9, atk: 0, hitFlash: 0, dead: 0 }); } }
  };
  const fire = (px, py) => {
    if (S.phase !== "play" || S.over || S.paused) return;
    S.aim = { x: px / W, y: py / H };
    if (S.ammo <= 0) { sfx.empty(); const am = $("#bd-ammo"); am.classList.remove("shake"); void am.offsetWidth; am.classList.add("shake"); const t = $("#bd-term"); t.classList.remove("nudge"); void t.offsetWidth; t.classList.add("nudge"); return; }
    S.ammo--; S.recoil = 1; sfx.shot(); o.buzz?.([8]); S.shot1 = true;
    if (S.crate) { const c = crateAt(); if (Math.hypot(px - c.x, py - (c.y + c.r * 0.4)) < c.r * 1.5) { const m0 = muzzle(); S.tracers.push({ x1: m0.x, y1: m0.y, x2: px, y2: py, t: 0 }); hud(); return openSupply(); } }
    py = Math.min(py, wallTop() - 8); S.aim = { x: px / W, y: py / H }; S.aimLock = S.t + 0.18; // the barrel stays on the shot
    const c = cannon(), m = muzzle(), base = Math.atan2(py - m.y, px - m.x);
    const angs = S.spread > 0 ? [base - 0.11, base, base + 0.11] : [base];
    if (S.spread > 0) S.spread--;
    S.fx.push({ flash: true, x: m.x, y: m.y, t: 0, life: 0.08 });
    for (const ang of angs) {
      // the middle bullet goes exactly where you tapped
      let a = ang === base ? hitTest(px, py) : null, end = { x: px, y: py };
      if (!a) { const r = rayHit(ang); a = r.a; if (!a && ang !== base) end = r.end; }
      if (a) { const b = a.box, hy = ang === base ? py : b.y0 + (b.y1 - b.y0) * 0.45; end = { x: ang === base ? px : (b.x0 + b.x1) / 2, y: hy }; damage(a, hy); }
      else if (ang === base) S.fx.push({ x: px, y: py, vx: 0, vy: 0, life: 0.25, t: 0, col: "#ffd27a", r: 3, dust: true });
      // keep the beam on screen (a miss off to the side just runs to the edge)
      const k = Math.min(1, ...[end.x < 0 ? (0 - m.x) / (end.x - m.x) : 1, end.x > W ? (W - m.x) / (end.x - m.x) : 1, end.y < 0 ? (0 - m.y) / (end.y - m.y) : 1]);
      S.tracers.push({ x1: m.x, y1: m.y, x2: m.x + (end.x - m.x) * k, y2: m.y + (end.y - m.y) * k, t: 0 });
    }
    hud(); void c;
  };
  const onTap = (e) => { const r = cv.getBoundingClientRect(); fire(e.clientX - r.left, e.clientY - r.top); };
  cv.addEventListener("pointerdown", (e) => { e.preventDefault(); onTap(e); });
  cv.addEventListener("pointermove", (e) => { if (S.phase !== "play" || S.t < (S.aimLock || 0)) return; const r = cv.getBoundingClientRect(); S.aim = { x: (e.clientX - r.left) / W, y: (e.clientY - r.top) / H }; });

  // ---------- HUD ----------
  function hud() {
    $("#bd-wave").textContent = S.wave; $("#bd-kills").textContent = S.kills;
    $("#bd-hp").innerHTML = Array.from({ length: MAXHP }, (_, i) => `<i class="${i < S.hp ? "on" : ""}"></i>`).join("");
    $("#bd-an").textContent = S.ammo; $("#bd-bul").innerHTML = "▮".repeat(Math.min(S.ammo, 10)) + (S.ammo > 10 ? "+" : "");
    $("#bd-ammo").classList.toggle("empty", S.ammo === 0);
    $("#bd-streak").innerHTML = S.spread > 0 ? `💥 Spread x${S.spread}` : S.streak >= 2 ? `🔥 ${S.streak} in a row${S.streak < 10 && !S.strike ? ` · ${10 - S.streak} to ✈` : ""}` : "";
    $("#bd-strike").hidden = !S.strike;
  }

  // ---------- ammo terminal (questions) ----------
  const showQ = () => {
    if (S.over) return;
    S.q = o.nextQ();
    $("#bd-q").innerHTML = S.q.html; $("#bd-q").classList.toggle("long", !!S.q.long);
    $("#bd-opts").innerHTML = S.q.opts.map((t, i) => `<button type="button" class="bd-opt" data-i="${i}">${t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])}</button>`).join("");
    root.querySelectorAll("#bd-opts .bd-opt").forEach((b) => (b.onclick = () => answer(+b.dataset.i, b)));
  };
  const answer = (i, btn) => {
    if (S.phase !== "play" || S.over || S.paused || S.supply || performance.now() < S.jamUntil) return;
    const q = S.q, ok = q.opts[i] === q.ans; S.answered++;
    o.onAnswer(q, ok);
    const term = $("#bd-term");
    if (ok) {
      S.right++; S.streak++; const bonus = Math.min(4, S.streak - 1), got = RELOAD + bonus; S.ammo = Math.min(MAX_AMMO, S.ammo + got); sfx.reload(); o.buzz?.([10, 30, 10]);
      btn.classList.add("ok"); term.classList.remove("good", "bad"); void term.offsetWidth; term.classList.add("good");
      S.fx.push({ text: `+${got} AMMO${bonus ? " 🔥" : ""}`, x: W * 0.6, y: H * 0.78, t: 0, life: 0.9, col: "#7dff8a" });
      if (S.streak % 10 === 0 && !S.strike) { S.strike = true; S.banner = { text: "✈ AIRSTRIKE READY", sub: "Tap the button whenever you want", t: 2, small: true }; sfx.perk(); }
      else if (S.streak % 5 === 0) { if (S.hp < MAXHP) S.hp++; S.slowUntil = S.t + 3; S.banner = { text: "BUNKER REPAIRED", sub: "+1 HP · aliens slowed", t: 1.6, small: true }; sfx.perk(); }
      else if (S.streak % 3 === 0) { S.spread = 3; S.banner = { text: "SPREAD SHOT", sub: "Next 3 shots fire 3 bullets", t: 1.4, small: true }; sfx.perk(); }
      hud(); setTimeout(showQ, 180);
    } else {
      S.streak = 0; sfx.jam(); o.buzz?.([40, 40, 40]);
      btn.classList.add("no"); root.querySelectorAll("#bd-opts .bd-opt").forEach((b) => { b.disabled = true; if (q.opts[+b.dataset.i] === q.ans) b.classList.add("ok"); });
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
    const q = project(a), T = TYPES[a.type];
    let key = T.sheet || "run", f = Math.floor(a.frame) % SHEETS[key].frames, scale = 1, lift = 0;
    if (a.dead && T.sheet) { ctx.save(); ctx.globalAlpha = Math.max(0, 1 - a.dead * 0.8); ctx.translate(q.x, q.y); ctx.rotate(-Math.min(1.3, a.dead * 1.4)); ctx.translate(-q.x, -q.y); drawSheet(key, a.type, f, q); ctx.restore(); return; }
    const emerging = !a.dead && (a.em ?? 1) < 1, sideways = !a.dead && !emerging && (a.side ?? 1) < 1, low = sideways || !a.dead && a.crouch == null && a.leap == null && (a.crawl || emerging);
    if (a.dead && a.crawl) { ctx.save(); ctx.globalAlpha = Math.max(0, 1 - a.dead * 1.1); drawSheet("crawl", a.type, Math.floor(a.frame) % 16, { ...q, h: q.h * Math.max(0.5, 1 - a.dead * 0.5) }); ctx.restore(); return; } // a crawler just flattens out and fades
    if (sideways) { key = "side"; f = Math.floor(a.frame) % SHEETS.side.frames; }
    else if (low) { key = "crawl"; f = Math.floor(a.frame) % SHEETS.crawl.frames; if (emerging) lift = -(1 - a.em) * q.h * 0.55; } // crawling (or still crawling up out of the ground)
    else if (a.dead) { key = "die"; f = Math.min(15, 2 + Math.floor(a.dead * 13)); }
    else if (a.crouch != null) { key = "jump"; f = Math.min(5, Math.floor(a.crouch / CROUCH * 6)); }
    else if (a.leap != null) { const k = a.leap / LEAP; key = "jump"; f = 6 + Math.min(4, Math.floor(k * 5)); scale = 1 + k * k * 1.6; lift = Math.sin(Math.min(1, k * 1.2) * Math.PI * 0.5) * H * 0.42; }
    const w0 = q.h * 0.55 * scale;
    ctx.save();
    if (a.dead) ctx.globalAlpha = Math.max(0, 1 - Math.max(0, a.dead - 1.05) * 3);
    else if ((a.em ?? 1) < 1) { ctx.globalAlpha = 0.15 + a.em * 0.6; ctx.fillStyle = `rgba(140,255,110,${0.35 * (1 - a.em)})`; ctx.beginPath(); ctx.ellipse(q.x, q.y, w0 * 0.7, w0 * 0.18, 0, 0, 7); ctx.fill(); }
    if (!a.leap) { ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.beginPath(); ctx.ellipse(q.x, q.y, w0 * 0.55, w0 * 0.1, 0, 0, 7); ctx.fill(); }
    if (emerging) { ctx.beginPath(); ctx.rect(0, 0, W, q.y + 1); ctx.clip(); } // rising up out of the dirt
    if (sideways && a.ox > a.sx) { ctx.translate(q.x, 0); ctx.scale(-1, 1); ctx.translate(-q.x, 0); } // sprite faces left; flip when heading right
    const r = drawSheet(key, a.type, f, q, scale, lift);
    if (a.hitFlash > 0) { ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = a.hitFlash * 4; drawSheet(key, a.type, f, q, scale, lift); }
    ctx.restore();
    // hit box: the body (not the empty corners of the frame)
    const bw = q.h * (sideways ? 1.15 : low ? 0.8 : 0.62) * scale, top = q.y - lift - q.h * scale * (low ? 0.58 : a.crouch != null ? 0.85 : 1); // crawlers are low and wide
    a.box = { x0: q.x - bw / 2, x1: q.x + bw / 2, y0: top, y1: q.y - lift, w: bw }; void r;
    if ((a.max || T.hp) > 1 && !a.dead) { const hb = Math.max(26, bw * (T.boss ? 0.9 : 0.7)), by = top - 10, th = T.boss ? 8 : 5; ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fillRect(q.x - hb / 2 - 1, by - 1, hb + 2, th + 2); ctx.fillStyle = T.boss ? "#ffb347" : a.type === "mother" ? "#ff3fa0" : a.type === "splitter" ? "#b388ff" : "#ff5a4a"; ctx.fillRect(q.x - hb / 2, by, hb * (a.hp / (a.max || T.hp)), th);
      if (T.boss) { ctx.fillStyle = "#fff"; ctx.font = `800 ${Math.max(10, Math.round(H * 0.03))}px system-ui,sans-serif`; ctx.textAlign = "center"; ctx.fillText("TITAN", q.x, by - 4); } }
  };
  const drawCrate = (c) => {
    const r = c.r; ctx.save();
    // parachute
    ctx.fillStyle = "#e9e2d0"; ctx.beginPath(); ctx.arc(c.x, c.y - r * 1.9, r * 1.4, Math.PI, 0); ctx.fill();
    ctx.fillStyle = "#c94a3a"; for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(c.x, c.y - r * 1.9); ctx.arc(c.x, c.y - r * 1.9, r * 1.4, Math.PI + i * Math.PI / 4, Math.PI + i * Math.PI / 4 + Math.PI / 8); ctx.fill(); }
    ctx.strokeStyle = "rgba(240,235,220,.8)"; ctx.lineWidth = 1.2; for (const dx of [-1.3, -0.5, 0.5, 1.3]) { ctx.beginPath(); ctx.moveTo(c.x + dx * r, c.y - r * 1.9); ctx.lineTo(c.x + dx * 0.4 * r, c.y - r * 0.5); ctx.stroke(); }
    // crate
    ctx.fillStyle = "#8a6a3a"; ctx.fillRect(c.x - r * 0.75, c.y - r * 0.5, r * 1.5, r * 1.3); ctx.strokeStyle = "#5a4322"; ctx.lineWidth = 2; ctx.strokeRect(c.x - r * 0.75, c.y - r * 0.5, r * 1.5, r * 1.3);
    // big bullseye
    const pulse = 1 + Math.sin(S.t * 8) * 0.06;
    for (const [k, col] of [[1, "#e23b2e"], [0.72, "#fff"], [0.45, "#e23b2e"], [0.2, "#fff"]]) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(c.x, c.y + r * 0.15, r * 0.62 * k * pulse, 0, 7); ctx.fill(); }
    ctx.restore();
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
    ctx.save(); ctx.lineCap = "round"; ctx.globalCompositeOperation = "lighter";
    for (const t of S.tracers) {
      t.t += dt; const k = Math.max(0, 1 - t.t / 0.14);
      for (const [w, col] of [[9, `rgba(255,170,60,${0.25 * k})`], [4, `rgba(255,220,130,${0.7 * k})`], [1.6, `rgba(255,255,240,${k})`]]) { ctx.strokeStyle = col; ctx.lineWidth = w * (0.6 + k * 0.4); ctx.beginPath(); ctx.moveTo(t.x1, t.y1); ctx.lineTo(t.x2, t.y2); ctx.stroke(); }
      ctx.fillStyle = `rgba(255,240,190,${k})`; ctx.beginPath(); ctx.arc(t.x2, t.y2, 5 * k + 1, 0, 7); ctx.fill();
    }
    ctx.restore();
    S.tracers = S.tracers.filter((t) => t.t < 0.14);
    for (const p of S.fx) {
      p.t += dt; const k = 1 - p.t / p.life; if (k <= 0) continue;
      if (p.boom) { const rr = p.r * (0.6 + p.t / p.life); const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rr); g.addColorStop(0, `rgba(255,250,210,${k})`); g.addColorStop(0.4, `rgba(255,150,40,${k * 0.9})`); g.addColorStop(1, "rgba(120,40,10,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, 7); ctx.fill(); continue; }
      if (p.flash) { const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 46); g.addColorStop(0, `rgba(255,250,200,${k})`); g.addColorStop(1, "rgba(255,160,40,0)"); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 46, 0, 7); ctx.fill(); continue; }
      if (p.text) { ctx.save(); ctx.globalAlpha = k; ctx.fillStyle = p.col; ctx.strokeStyle = "rgba(0,0,0,.6)"; ctx.lineWidth = 4; ctx.font = `900 ${Math.round(H * (p.size || 0.06))}px system-ui,sans-serif`; ctx.textAlign = "center"; ctx.strokeText(p.text, p.x, p.y - p.t * 40); ctx.textAlign = "center"; ctx.fillText(p.text, p.x, p.y - p.t * 40); ctx.restore(); continue; }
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
      const k = t / 1.5, sx = W * (1.1 - k * 0.6), sy = -H * 0.1 + (hz - -H * 0.1) * k;
      for (let i = 0; i < 14; i++) { const j = i / 14; ctx.fillStyle = `rgba(255,${140 + i * 6},40,${0.6 * (1 - j)})`; ctx.beginPath(); ctx.arc(sx + j * W * 0.18, sy - j * H * 0.25, (12 - i * 0.6) * (H / 300), 0, 7); ctx.fill(); }
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(-0.9); ctx.fillStyle = "#6c7380"; ctx.beginPath(); ctx.ellipse(0, 0, H * 0.06, H * 0.02, 0, 0, 7); ctx.fill(); ctx.restore();
    } else {
      if (!intro.boom) { intro.boom = true; S.shake = 0.6; S.flash = 1; sfx.boom(); o.buzz?.([80, 40, 120]); for (let i = 0; i < 40; i++) S.fx.push({ x: W * wreck.x, y: hz, vx: (Math.random() - 0.5) * 300, vy: -Math.random() * 260, life: 1 + Math.random(), t: 0, col: Math.random() < 0.5 ? "#ff9a3a" : "#ffd36a", r: 2 + Math.random() * 3 }); }
      drawWreck(Math.min(1, (t - 1.5) * 3), 1.4);
      if (t > 2.1) { // a parasite crawls out of the wreck and comes for you
        if (!intro.alien) intro.alien = { type: "walker", z: 1, lane: 0, hp: 1, frame: 0, seed: 1, atk: 0, hitFlash: 0, dead: 0 };
        const a = intro.alien; if (t < 3.6) { a.z = Math.max(0.78, a.z - dt * 0.12); a.frame += dt * 14; } drawAlien(a);
      }
    }
    const rise = Math.max(0, Math.min(1, (t - 3.4) / 0.7)); S.reveal = rise;
    if (t > 3.4) { S.aim = { x: 0.5 + Math.sin(t * 2.2) * 0.25, y: 0.42 }; }
    if (t > 3.7) { ctx.save(); ctx.textAlign = "center"; ctx.globalAlpha = Math.min(1, (t - 3.7) * 3); ctx.fillStyle = "rgba(0,0,0,.5)"; ctx.fillRect(0, H * 0.06, W, H * 0.16); ctx.fillStyle = t > 4.9 ? "#7dff8a" : "#ffd84a"; ctx.font = `900 ${Math.round(H * 0.08)}px system-ui,sans-serif`; ctx.fillText(t > 4.9 ? "GO!" : "HOLD THE BUNKER", W / 2, H * 0.15); ctx.fillStyle = "#fff"; ctx.font = `600 ${Math.round(H * 0.035)}px system-ui,sans-serif`; ctx.fillText(t > 4.9 ? `${ACT === "TAP" ? "Tap" : "Click"} to shoot · answer to reload` : "They're coming…", W / 2, H * 0.2); ctx.restore(); }
    if (t > 5.4) startPlay();
  };
  const startPlay = () => {
    if (S.phase === "play") return;
    S.phase = "play"; S.reveal = 1; S.hintT = 0; $("#bd-skip").style.display = "none"; $("#bd-term").classList.remove("off");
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
    if (S.paused || S.supply) { last = now; raf = requestAnimationFrame(loop); return; } // frozen: nothing moves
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
        S.waveT = (S.waveT || 0) + dt;
        if (!S.dropped && !S.crate && S.waveT > (S.dropAt ||= 10 + Math.random() * 14)) dropCrate();
        const alive = S.aliens.filter((a) => !a.dead).length;
        if (S.stampede && S.waveT > S.stampede) { S.stampede = 0; S.banner = { text: "⚠ STAMPEDE", sub: "Here they come!", t: 1.6, small: true }; sfx.growl();
          for (let i = 0; i < 5; i++) setTimeout(() => { if (!stopped && !S.over) S.aliens.push({ type: "runner", z: 1, ox: wreck.x + (Math.random() - 0.5) * 0.08, lane: -0.8 + i * 0.4, hp: 1, max: 1, frame: Math.random() * 14, seed: Math.random() * 9, atk: 0, hitFlash: 0, dead: 0 }); }, i * 380); }
        if (S.nextSpawn <= 0 && alive < Math.min(13, 4 + S.wave)) { spawn(); S.nextSpawn = spawnGap() * (0.75 + Math.random() * 0.5); }
      }
      for (const a of S.aliens) {
        const T = TYPES[a.type];
        if (a.dead) { a.dead += dt; continue; }
        a.hitFlash = Math.max(0, a.hitFlash - dt);
        if (a.em != null && a.em < 1) { if (a.em === 0) { burst(project(a), 10, "#8fe36a"); a.em = 0.001; } a.em = Math.min(1, a.em + dt / 0.9); } // still coming out of the ground: can't be shot yet
        const stopZ = T.boss ? 0.2 : 0; // the Titan stops a little way out so you can still see all of it
        if ((a.em ?? 1) < 1) a.frame += dt * 22 * slow; // crawling up out of the ship
        else if ((a.side ?? 1) < 1) { a.side = Math.min(1, a.side + (dt * slow) / a.sdur); a.frame += dt * 22 * slow; } // crawling off to the side
        else if (a.z > stopZ) { a.z = Math.max(stopZ, a.z - (dt / T.travel) * speedMul() * slow * read); a.frame += dt * 16 * T.anim * slow; }
        else if (!S.over && T.boss) { a.frame += dt * 10 * slow; a.atk += dt * slow;
          if (a.atk >= 2.2) { a.atk = 0; S.hp = Math.max(0, S.hp - 1); S.hurt = 1; S.shake = 0.7; sfx.boom(); o.buzz?.([90, 40, 90]); hud(); pop("POUND!", W / 2, H * 0.5, "#ff8a5a", 0.06);
            if (S.hp <= 0) { S.over = true; S.banner = { text: "BUNKER OVERRUN", sub: `Wave ${S.wave} · ${S.kills} kills`, t: 2.2 }; end(); } } }
        else if (!S.over) { // at the wall: it crouches, then leaps over the sandbags at your Maniac (your last chance to shoot it)
          if (a.crouch == null && a.leap == null) { a.crouch = 0; sfx.growl(); }
          if (a.crouch != null) { a.crouch += dt * slow; if (a.crouch >= CROUCH) { a.crouch = null; a.leap = 0; } }
          else { a.leap += dt * slow; if (a.leap >= LEAP) {
            const dmg = TYPES[a.type].dmg || 1; S.hp = Math.max(0, S.hp - dmg); S.hurt = 1; S.shake = 0.5; S.claw = 1; sfx.hurt(); o.buzz?.([80, 30, 60]);
            a.dead = 99; a.gone = true; hud(); // it got over the wall
            if (S.hp <= 0) { S.over = true; S.banner = { text: "BUNKER OVERRUN", sub: `Wave ${S.wave} · ${S.kills} kills`, t: 2.2 }; end(); } } }
        }
      }
      S.aliens = S.aliens.filter((a) => !a.dead || a.dead < 1.45);
      [...S.aliens].filter((a) => a.leap == null).sort((a, b) => b.z - a.z).forEach(drawAlien);
      drawBunker(1);
      S.aliens.filter((a) => a.leap != null && !a.dead).forEach(drawAlien); // leaping over the sandbags, in front of everything
      if (S.crate) { S.crate.t += dt; const c = crateAt();
        if (S.crate.t >= SUPPLY_FALL) { burst({ x: c.x, y: c.y + c.r, h: c.r * 2, p: 0.5 }, 10, "#9b8a6a"); pop("Supply lost", c.x, c.y, "#c9b8a0", 0.04); S.crate = null; }
        else drawCrate(c); }
      if (S.bomber) { S.bomber.t += dt; const k = S.bomber.t / 1.3, bx = -W * 0.2 + W * 1.4 * k, by = H * 0.12;
        ctx.save(); ctx.fillStyle = "#2b3138"; ctx.translate(bx, by); ctx.beginPath(); ctx.ellipse(0, 0, W * 0.11, H * 0.025, 0, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-W * 0.02, 0); ctx.lineTo(W * 0.03, -H * 0.09); ctx.lineTo(W * 0.06, -H * 0.09); ctx.lineTo(W * 0.04, 0); ctx.lineTo(W * 0.06, H * 0.09); ctx.lineTo(W * 0.03, H * 0.09); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-W * 0.11, 0); ctx.lineTo(-W * 0.14, -H * 0.04); ctx.lineTo(-W * 0.12, 0); ctx.fill(); ctx.restore();
        if (S.bomber.t > 1.3) S.bomber = null; }
      if (S.t < S.slowUntil) { ctx.fillStyle = "rgba(90,160,255,.12)"; ctx.fillRect(0, 0, W, H); }
    }
    drawFx(dt);
    S.recoil = Math.max(0, S.recoil - dt * 6);
    if (S.claw > 0) { S.claw -= dt * 1.4; ctx.save(); ctx.strokeStyle = `rgba(200,20,30,${Math.max(0, S.claw) * 0.85})`; ctx.lineWidth = Math.max(6, W * 0.022); ctx.lineCap = "round";
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(W * (0.3 + i * 0.13), H * 0.15); ctx.lineTo(W * (0.42 + i * 0.13), H * 0.75); ctx.stroke(); } ctx.restore(); }
    if (S.hurt > 0) { S.hurt -= dt * 1.6; const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.2, W / 2, H / 2, H * 0.9); g.addColorStop(0, "rgba(255,0,0,0)"); g.addColorStop(1, `rgba(255,0,0,${0.5 * Math.max(0, S.hurt)})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
    if (S.flash > 0) { S.flash -= dt * 2; ctx.fillStyle = `rgba(255,240,200,${Math.max(0, S.flash)})`; ctx.fillRect(0, 0, W, H); }
    // first game moments: a blinking "TAP/CLICK TO AIM & SHOOT" until you fire your first shot
    if (S.phase === "play" && !S.shot1 && !S.over) {
      S.hintT = (S.hintT || 0) + dt; const on = Math.floor(S.hintT * 2.5) % 2 === 0;
      if (on) { ctx.save(); ctx.textAlign = "center";
        const y = H * 0.56, fs = Math.round(Math.min(W * 0.06, H * 0.06));
        ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.beginPath(); ctx.roundRect(W * 0.08, y - fs * 1.35, W * 0.84, fs * 2.5, 14); ctx.fill();
        ctx.fillStyle = "#ffd84a"; ctx.font = `900 ${fs}px system-ui,sans-serif`; ctx.fillText(`${ACT === "TAP" ? "👆" : "🖱️"} ${ACT} TO AIM & SHOOT`, W / 2, y);
        ctx.fillStyle = "#fff"; ctx.font = `600 ${Math.round(fs * 0.55)}px system-ui,sans-serif`; ctx.fillText(`${ACT === "TAP" ? "Tap" : "Click"} right on the aliens to kill them`, W / 2, y + fs * 0.85);
        // a little crosshair over the closest alien
        const tgt = S.aliens.filter((a) => !a.dead && a.box).sort((a, b) => a.z - b.z)[0];
        if (tgt) { const cx = (tgt.box.x0 + tgt.box.x1) / 2, cy = tgt.box.y0 + (tgt.box.y1 - tgt.box.y0) * 0.45, r = Math.max(12, (tgt.box.x1 - tgt.box.x0) * 0.4);
          ctx.strokeStyle = "#ff5a4a"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.moveTo(cx - r * 1.4, cy); ctx.lineTo(cx - r * 0.5, cy); ctx.moveTo(cx + r * 0.5, cy); ctx.lineTo(cx + r * 1.4, cy); ctx.moveTo(cx, cy - r * 1.4); ctx.lineTo(cx, cy - r * 0.5); ctx.moveTo(cx, cy + r * 0.5); ctx.lineTo(cx, cy + r * 1.4); ctx.stroke(); }
        ctx.restore(); }
    }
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
  const onTurn = () => { if (sideways?.matches) pause(true); };
  sideways?.addEventListener?.("change", onTurn);
  try { if (localStorage.getItem("sm-bd-debug")) window.__bd = { S, dropCrate, crateAt, hud, waveClear }; } catch {} // test hook only
  function stop() { clearInterval(S.supplyTick); if (stopped) return; document.removeEventListener("visibilitychange", onVis); sideways?.removeEventListener?.("change", onTurn); try { RO?.disconnect(); } catch {} stopped = true; cancelAnimationFrame(raf); window.removeEventListener("resize", resize); try { if (AC && AC.state !== "closed") AC.close().catch(() => {}); } catch {} }
  return stop;
}
