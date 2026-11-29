// Friends: requests (by friend code or from the leaderboard), preset messages, gifting outfits,
// a 5% coin bonus for friends, and duels. Every action between two people needs them to be friends,
// and a friendship only starts when the other person accepts.
import { sendPush } from "./webpush.js";
import { item, owns, inSeason, stageOf } from "../public/pet.mjs";
import { MSGS, msgText, checkMessage, FRIEND_MAX, FRIEND_SHARE, MSG_PER_DAY, DUEL } from "../public/social.mjs";

const CODE_ABC = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
// Everything a Maniac already has: bought or gifted, plus whatever it's wearing (its born hairstyle too).
const hasItems = (pet) => (pet ? [...new Set([...(pet.owned || []), pet.hair, ...Object.values(pet.wear || {})].filter(Boolean))] : []);
const pair = (x, y) => (x < y ? [x, y] : [y, x]);
const now = () => Date.now();

async function pushUser(env, userId, msg) {
  const subs = (await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?").bind(userId).all()).results;
  for (const s of subs) {
    try {
      const r = await sendPush(env, s, { tag: "social", url: "/#/friends", ...msg });
      if (r.result === "gone") await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(s.endpoint).run();
    } catch {}
  }
}
async function friendship(env, me, other) {
  const [a, b] = pair(me, other);
  return env.DB.prepare("SELECT * FROM friends WHERE a = ? AND b = ?").bind(a, b).first();
}
const areFriends = async (env, me, other) => (await friendship(env, me, other))?.status === "accepted";
async function friendIds(env, me) {
  return (await env.DB.prepare("SELECT CASE WHEN a = ? THEN b ELSE a END AS id FROM friends WHERE (a = ? OR b = ?) AND status = 'accepted'").bind(me, me, me).all()).results.map((r) => r.id);
}
async function ensureCode(env, user) {
  if (user.friend_code) return user.friend_code;
  for (let i = 0; i < 8; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => CODE_ABC[n % CODE_ABC.length]).join("");
    try { await env.DB.prepare("UPDATE users SET friend_code = ? WHERE id = ? AND friend_code IS NULL").bind(code, user.id).run(); } catch { continue; }
    const row = await env.DB.prepare("SELECT friend_code FROM users WHERE id = ?").bind(user.id).first();
    if (row?.friend_code) return row.friend_code;
  }
  return null;
}

// Called from /study: every friend gets 5% of the coins you just earned, on top (you keep all of yours).
export async function shareCoins(env, user, xp, day) {
  const bonus = Math.floor(xp * FRIEND_SHARE);
  if (bonus <= 0) return [];
  const ids = await friendIds(env, user.id);
  return ids.flatMap((id) => [
    env.DB.prepare("UPDATE users SET points = COALESCE(points, 0) + ? WHERE id = ?").bind(bonus, id),
    env.DB.prepare("INSERT INTO friend_coins (to_id, from_id, day, coins) VALUES (?, ?, ?, ?) ON CONFLICT(to_id, from_id, day) DO UPDATE SET coins = coins + excluded.coins").bind(id, user.id, day, bonus),
  ]);
}
export const SOCIAL_TABLES_DELETE = (id) => [
  ["DELETE FROM friends WHERE a = ? OR b = ?", id, id], ["DELETE FROM social_msgs WHERE to_id = ? OR from_id = ?", id, id],
  ["DELETE FROM duels WHERE to_id = ? OR from_id = ?", id, id], ["DELETE FROM friend_coins WHERE to_id = ? OR from_id = ?", id, id],
];

export async function social(path, method, req, env, user, day, h) {
  const { json, err, readBody, parsePet, petLook } = h;
  const petName = (u) => { const p = parsePet(u?.pet); return p && stageOf(p.days).id !== "egg" ? p.name || null : null; };
  const who = (u) => ({ id: u.id, username: u.username, pet: petLook(u.pet) });
  const getU = (id) => env.DB.prepare("SELECT id, username, pet, points FROM users WHERE id = ?").bind(id).first();
  const mustFriend = async (id) => (id && id !== user.id && (await areFriends(env, user.id, id)) ? await getU(id) : null);

  if (path === "/social" && method === "GET") {
    const code = await ensureCode(env, user);
    await env.DB.prepare("UPDATE duels SET status = 'expired' WHERE status = 'open' AND expires < ? AND (from_id = ? OR to_id = ?)").bind(now(), user.id, user.id).run();
    const rows = (await env.DB.prepare(
      `SELECT f.status, f.requester, f.created, u.id, u.username, u.pet FROM friends f JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END
       WHERE f.a = ? OR f.b = ? ORDER BY f.created DESC`).bind(user.id, user.id, user.id).all()).results;
    const duels = (await env.DB.prepare("SELECT * FROM duels WHERE from_id = ? OR to_id = ? ORDER BY created DESC LIMIT 300").bind(user.id, user.id).all()).results;
    const rec = {};
    for (const d of duels) if (d.status === "done") {
      const other = d.from_id === user.id ? d.to_id : d.from_id, r = (rec[other] ||= { w: 0, l: 0, t: 0 });
      if (!d.winner) r.t++; else if (d.winner === user.id) r.w++; else r.l++;
    }
    const coinsRows = (await env.DB.prepare("SELECT from_id, coins FROM friend_coins WHERE to_id = ? AND day = ?").bind(user.id, day).all()).results;
    const coinsBy = Object.fromEntries(coinsRows.map((r) => [r.from_id, r.coins]));
    const friends = rows.filter((r) => r.status === "accepted").map((r) => ({ ...who(r), pet_name: petName(r), has: hasItems(parsePet(r.pet)), since: r.created, record: rec[r.id] || { w: 0, l: 0, t: 0 }, coins_today: coinsBy[r.id] || 0 }));
    const names = Object.fromEntries(rows.map((r) => [r.id, r]));
    const mine = petName(user);
    const msgs = (await env.DB.prepare(
      `SELECT m.*, u.username, u.pet FROM social_msgs m JOIN users u ON u.id = m.from_id WHERE m.to_id = ? AND m.seen = 0 ORDER BY m.created LIMIT 20`).bind(user.id).all()).results
      .map((m) => ({ id: m.id, kind: m.kind, from: who({ id: m.from_id, username: m.username, pet: m.pet }), text: m.kind === "msg" ? (m.text != null ? m.text : msgText(m.msg, mine)) : "", item: m.item, created: m.created }));
    const dv = (d) => {
      const mineSent = d.from_id === user.id, other = names[mineSent ? d.to_id : d.from_id];
      return { id: d.id, sent: mineSent, other: other ? who(other) : { id: null, username: "someone", pet: null }, status: d.status, expires: d.expires,
        my_score: mineSent ? d.from_score : d.to_score, their_score: mineSent ? d.to_score : d.from_score, my_right: mineSent ? d.from_right : d.to_right, their_right: mineSent ? d.to_right : d.from_right,
        result: d.status !== "done" ? null : !d.winner ? "tie" : d.winner === user.id ? "win" : "loss" };
    };
    return json({
      code, has_push: !!(await env.DB.prepare("SELECT 1 FROM push_subs WHERE user_id = ? LIMIT 1").bind(user.id).first()),
      friends, incoming: rows.filter((r) => r.status === "pending" && r.requester !== user.id).map(who),
      outgoing: rows.filter((r) => r.status === "pending" && r.requester === user.id).map(who),
      messages: msgs, coins_today: coinsRows.reduce((a, r) => a + r.coins, 0),
      duels: {
        incoming: duels.filter((d) => d.to_id === user.id && d.status === "open").map(dv),
        waiting: duels.filter((d) => d.from_id === user.id && d.status === "open").map(dv),
        results: duels.filter((d) => d.status !== "open" && ((d.from_id === user.id && !d.from_seen) || (d.to_id === user.id && !d.to_seen))).slice(0, 10).map(dv),
      },
    });
  }

  if (path === "/friends/request" && method === "POST") {
    const b = await readBody(req);
    if (!user.username) return err("Pick a username first (Settings), so friends can find you.");
    const code = String(b.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    const uname = String(b.username || "").trim().replace(/^@/, "").toLowerCase().slice(0, 40);
    const t = code ? await env.DB.prepare("SELECT id, username FROM users WHERE friend_code = ?").bind(code).first()
      : uname ? await env.DB.prepare("SELECT id, username FROM users WHERE username = ?").bind(uname).first() : null;
    if (!t) return err(code ? "No one has that friend code. Check it and try again." : "Couldn't find that person.", 404);
    if (t.id === user.id) return err("That's you! Send your code to a friend instead.");
    const f = await friendship(env, user.id, t.id);
    if (f?.status === "accepted") return err(`You're already friends with @${t.username}.`);
    if (f && f.requester === user.id) return err(`Already asked. Waiting for @${t.username} to say yes.`);
    const count = (await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE (a = ? OR b = ?) AND status = 'accepted'").bind(user.id, user.id).first()).n;
    if (count >= FRIEND_MAX) return err(`You can have up to ${FRIEND_MAX} friends.`);
    const [a, bb] = pair(user.id, t.id);
    if (f) { // they already asked you: this accepts it
      await env.DB.prepare("UPDATE friends SET status = 'accepted' WHERE a = ? AND b = ?").bind(a, bb).run();
      await pushUser(env, t.id, { title: `🤝 You and @${user.username} are friends now`, body: "Send a message or a duel!" });
      return json({ ok: true, friends: true, username: t.username });
    }
    const pending = (await env.DB.prepare("SELECT COUNT(*) AS n FROM friends WHERE requester = ? AND status = 'pending'").bind(user.id).first()).n;
    if (pending >= 20) return err("You have lots of requests waiting. Give people a little time to answer.");
    await env.DB.prepare("INSERT INTO friends (a, b, requester, status, created) VALUES (?, ?, ?, 'pending', ?)").bind(a, bb, user.id, now()).run();
    await pushUser(env, t.id, { title: `👋 @${user.username} wants to be friends`, body: "Open Study Mania to accept or decline." });
    return json({ ok: true, friends: false, username: t.username });
  }

  if (path === "/friends/respond" && method === "POST") {
    const b = await readBody(req), other = String(b.id || "");
    const f = await friendship(env, user.id, other);
    if (!f || f.status !== "pending" || f.requester === user.id) return err("That request isn't there anymore.", 404);
    const [a, bb] = pair(user.id, other);
    if (b.accept) {
      await env.DB.prepare("UPDATE friends SET status = 'accepted' WHERE a = ? AND b = ?").bind(a, bb).run();
      await pushUser(env, other, { title: `🤝 @${user.username} accepted your friend request`, body: "You're friends now. Send a message or a duel!" });
    } else await env.DB.prepare("DELETE FROM friends WHERE a = ? AND b = ?").bind(a, bb).run(); // quietly: no "declined" notice
    return json({ ok: true });
  }

  if (path === "/friends/remove" && method === "POST") {
    const b = await readBody(req), other = String(b.id || ""), [a, bb] = pair(user.id, other);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM friends WHERE a = ? AND b = ?").bind(a, bb),
      env.DB.prepare("UPDATE duels SET status = 'expired' WHERE status = 'open' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))").bind(user.id, other, other, user.id),
    ]);
    return json({ ok: true });
  }

  if (path === "/friends/message" && method === "POST") {
    const b = await readBody(req), f = await mustFriend(String(b.to || ""));
    if (!f) return err("You can only message friends.", 403);
    // Either a preset (msg = its number) or your own words (text), checked by the same filter the app uses.
    const own = b.text != null ? String(b.text).replace(/\s+/g, " ").trim() : null;
    const i = own == null ? parseInt(b.msg, 10) : null;
    if (own != null) { const bad = checkMessage(own); if (bad) return err(bad); }
    else if (!(i >= 0 && i < MSGS.length)) return err("Pick a message from the list.");
    const sent = (await env.DB.prepare("SELECT COUNT(*) AS n FROM social_msgs WHERE from_id = ? AND to_id = ? AND kind = 'msg' AND created > ?").bind(user.id, f.id, now() - 864e5).first()).n;
    if (sent >= MSG_PER_DAY) return err(`That's ${MSG_PER_DAY} messages to @${f.username} today. Send more tomorrow!`);
    await env.DB.prepare("INSERT INTO social_msgs (id, to_id, from_id, kind, msg, text, created) VALUES (?, ?, ?, 'msg', ?, ?, ?)").bind(crypto.randomUUID(), f.id, user.id, i, own, now()).run();
    await pushUser(env, f.id, { title: `💌 @${user.username}`, body: own ?? msgText(i, petName(f)) });
    return json({ ok: true });
  }

  if (path === "/friends/gift" && method === "POST") {
    const b = await readBody(req), f = await mustFriend(String(b.to || ""));
    if (!f) return err("You can only send gifts to friends.", 403);
    const it = item(String(b.item || ""));
    if (!it || it.price <= 0 || it.slot === "freeze") return err("That can't be gifted.");
    if (!inSeason(it, day)) return err("That one's only in the shop during its holiday.");
    const pet = parsePet(f.pet);
    if (!pet) return err(`@${f.username} needs to claim their egg first.`);
    if (owns(pet, 0, it.id) || hasItems(pet).includes(it.id)) return err(`@${f.username} already has that. Pick something else!`);
    if ((user.points || 0) < it.price) return err("Not enough coins yet.");
    pet.owned.push(it.id);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET points = points - ? WHERE id = ? AND points >= ?").bind(it.price, user.id, it.price),
      env.DB.prepare("UPDATE users SET pet = ? WHERE id = ?").bind(JSON.stringify(pet), f.id),
      env.DB.prepare("INSERT INTO social_msgs (id, to_id, from_id, kind, item, created) VALUES (?, ?, ?, 'gift', ?, ?)").bind(crypto.randomUUID(), f.id, user.id, it.id, now()),
    ]);
    await pushUser(env, f.id, { title: `🎁 @${user.username} sent you a gift`, body: `${it.name}! It's in your locker now.` });
    return json({ ok: true });
  }

  if (path === "/social/seen" && method === "POST") {
    const b = await readBody(req), ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 30).map(String);
    if (ids.length) await env.DB.prepare(`UPDATE social_msgs SET seen = 1 WHERE to_id = ? AND id IN (${ids.map(() => "?").join(",")})`).bind(user.id, ...ids).run();
    return json({ ok: true });
  }

  // ---------- duels: each of you answers your own 10 hardest words, fastest + most right wins ----------
  const score = (b) => ({ s: Math.max(0, Math.min(DUEL.MAX, parseInt(b.score, 10) || 0)), r: Math.max(0, Math.min(DUEL.N, parseInt(b.right, 10) || 0)) });
  if (path === "/duel/send" && method === "POST") {
    const b = await readBody(req), f = await mustFriend(String(b.to || ""));
    if (!f) return err("You can only duel friends.", 403);
    if (await env.DB.prepare("SELECT 1 FROM duels WHERE from_id = ? AND to_id = ? AND status = 'open' AND expires > ?").bind(user.id, f.id, now()).first())
      return err(`You already have a duel waiting for @${f.username}.`);
    const { s, r } = score(b);
    await env.DB.prepare("INSERT INTO duels (id, from_id, to_id, created, expires, status, from_score, from_right) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)")
      .bind(crypto.randomUUID(), user.id, f.id, now(), now() + DUEL.DAYS * 864e5, s, r).run();
    await pushUser(env, f.id, { title: `⚔️ @${user.username} challenged you to a duel!`, body: `Beat their score in the next ${DUEL.DAYS} days.` });
    return json({ ok: true });
  }
  if (path === "/duel/play" && method === "POST") {
    const b = await readBody(req);
    const d = await env.DB.prepare("SELECT * FROM duels WHERE id = ? AND to_id = ?").bind(String(b.id || ""), user.id).first();
    if (!d || d.status !== "open" || d.expires < now()) return err("That duel ended. Send them a new one!", 404);
    const { s, r } = score(b);
    const winner = s > d.from_score ? user.id : s < d.from_score ? d.from_id : null;
    const coins = (id) => (!winner ? DUEL.TIE : winner === id ? DUEL.WIN : DUEL.LOSE);
    await env.DB.batch([
      env.DB.prepare("UPDATE duels SET status = 'done', to_score = ?, to_right = ?, winner = ?, to_seen = 1 WHERE id = ? AND status = 'open'").bind(s, r, winner, d.id),
      env.DB.prepare("UPDATE users SET points = COALESCE(points, 0) + ? WHERE id = ?").bind(coins(user.id), user.id),
      env.DB.prepare("UPDATE users SET points = COALESCE(points, 0) + ? WHERE id = ?").bind(coins(d.from_id), d.from_id),
    ]);
    const res = !winner ? "It's a tie" : winner === d.from_id ? "You won" : "You lost";
    await pushUser(env, d.from_id, { title: `⚔️ Duel with @${user.username}: ${res}!`, body: `${d.from_score} vs ${s}. +${coins(d.from_id)} coins.` });
    return json({ ok: true, result: !winner ? "tie" : winner === user.id ? "win" : "loss", my_score: s, their_score: d.from_score, coins: coins(user.id) });
  }
  if (path === "/duel/decline" && method === "POST") {
    const b = await readBody(req);
    await env.DB.prepare("UPDATE duels SET status = 'declined', to_seen = 1 WHERE id = ? AND to_id = ? AND status = 'open'").bind(String(b.id || ""), user.id).run();
    return json({ ok: true });
  }
  if (path === "/duel/seen" && method === "POST") {
    const b = await readBody(req), id = String(b.id || "");
    await env.DB.batch([
      env.DB.prepare("UPDATE duels SET from_seen = 1 WHERE id = ? AND from_id = ?").bind(id, user.id),
      env.DB.prepare("UPDATE duels SET to_seen = 1 WHERE id = ? AND to_id = ?").bind(id, user.id),
    ]);
    return json({ ok: true });
  }
  return null;
}
