// Friends, messages, gifts and duels: rules shared by the app and the server.

// Preset messages (no free typing, so nobody gets anything mean). {pet} = the friend's Maniac's name.
export const MSGS = [
  "Good luck studying today! 📚", "Hope you have a great day ☀️", "I love {pet}'s fit 🔥", "{pet} is looking so cute today 🥹",
  "You got this! 💪", "Proud of you for showing up 🙌", "Don't break that streak! 🔥", "Study buddies forever 🤝",
  "Crush that exam 💯", "Take a break and drink some water 💧", "Let's gooo, nice work today 🎉", "Come study with me! 👀",
  "Ready for a duel? ⚔️", "{pet} and my Maniac are besties 💛", "You're smarter than you think 🧠", "Sending good vibes ✨",
  "GG on that duel 🤝", "You're on fire this week 🔥", "Hope your exam goes great 🍀", "Give {pet} a hug for me 🫂",
  "Rematch? 😤", "Thank you for the gift! 🎁", "Happy holidays! 🎄", "Sleep well, study tomorrow 🌙",
  "Aww, thank you! 💛",
];
export const THANKS = MSGS.indexOf("Aww, thank you! 💛"), THANKS_GIFT = MSGS.indexOf("Thank you for the gift! 🎁");
export const msgText = (i, petName) => String(MSGS[i] || "").replace(/\{pet\}/g, petName || "your Maniac");
export const msgNeedsPet = (i) => String(MSGS[i] || "").includes("{pet}");

export const FRIEND_MAX = 30;           // friends per person
export const FRIEND_SHARE = 0.05;       // friends get 5% bonus of the coins you earn (you still keep 100%)
export const MSG_PER_DAY = 10;          // messages to one friend per day
export const DUEL = { N: 10, SECS: 8, DAYS: 3, WIN: 100, LOSE: 25, TIE: 60, MAX: 10 * 150 };
// Duel score for one answer: 100 for right, plus up to 50 for speed. Wrong = 0.
export const duelPoints = (ok, msLeft) => (ok ? 100 + Math.round(50 * Math.max(0, Math.min(1, msLeft / (DUEL.SECS * 1000)))) : 0);

// ---------- Custom messages: a strict word filter ----------
// Allowed mild words: damn, hell, suck, crap (and their forms). Everything below is blocked, including
// disguised spellings: f*ck, fuuuck, f.u.c.k, f u c k, fvck, phuck, sh1t, $hit, b!tch, @ss, Cyrillic look-alikes.
// No links, emails or phone numbers either (keeps strangers and spam out).
export const MSG_MAX = 60, MSG_WORDS = 10; // short and sweet
// Blocked anywhere inside a word (these never show up inside normal words).
const ANY = [
  "fuck", "fuk", "fuq", "fck", "fcuk", "fukk", "phuck", "phuk", "fvck", "motherf", "mutherf", "mofo", "lmfao", "stfu", "gtfo", "wtf",
  "shit", "shyt", "bitch", "biatch", "bytch", "cunt", "twat", "whore", "slut", "skank", "bastard", "douche", "jizz",
  "asshole", "dumbass", "jackass", "smartass", "fatass", "badass", "kissass", "dipshit", "bullshit", "horseshit",
  "nigg", "nigga", "niggu", "faggot", "fagg", "tranny", "wetback", "dickhead", "cocksuck", "motherfuck",
  "blowjob", "handjob", "dildo", "porn", "pussy", "titty", "titties", "orgasm", "nudes", "sexting", "cumshot",
  "killyourself", "killurself", "killyoself", "unaliveyourself", "neckyourself", "hangyourself", "slityourwrists",
];
// Blocked only as whole words (with normal endings), so class, pass, assignment, cocktail, peacock,
// cumulative, grape, title, Dickens, hoedown, Scunthorpe-style words still work.
const WHOLE = [
  "ass", "arse", "dick", "cock", "tit", "tits", "boob", "boobs", "cum", "piss", "prick", "hoe", "thot", "fag", "dyke", "spic", "chink",
  "kike", "gook", "coon", "beaner", "rape", "raped", "rapist", "raping", "nazi", "kys", "mf", "fk", "fu", "fml", "sex", "sexy", "nude",
  "penis", "vagina", "testicle", "bollocks", "bugger", "slag", "niga", "nibba", "retard", "kms", "sht", "horny", "wank", "boner",
];
const SUFFIX = "(?:s|es|ed|ing|er|ers|y|ies|in|hole|holes|head|heads|face|wipe|hat|bag|wad|ass)?";
const LEET = { "0": "o", "1": "i", "!": "i", "|": "i", "3": "e", "€": "e", "4": "a", "@": "a", "5": "s", "$": "s", "7": "t", "+": "t", "8": "b", "9": "g", "6": "g", "(": "c", "¢": "c", "<": "c", "#": "h", "v": "u" };
const HOMO = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y", "х": "x", "к": "k", "і": "i", "ѕ": "s", "ԁ": "d", "ԛ": "q", "ս": "u", "ν": "v", "ο": "o", "α": "a", "τ": "t" };
const WILD = "[*#%?_.\\-]"; // a symbol standing in for a letter: f*ck, sh#t, b%tch
const SEP = "[^a-z\\s]*";    // dots, dashes etc. between letters: f.u.c.k
const lettersRx = (w, sep) => w.split("").map((ch, i) => `(?:${ch}+${i ? "" : ""}|${i ? WILD : "(?!)"})`).join(sep);
const RX_ANY = ANY.map((w) => new RegExp(lettersRx(w, SEP)));
const RX_SPACED = ANY.concat(WHOLE.filter((w) => w.length >= 3)).map((w) => new RegExp("(?<![a-z])" + w.split("").map((ch) => ch + "+").join("[^a-z]+") + "(?![a-z])")); // f u c k
const RX_WHOLE = WHOLE.map((w) => new RegExp(`(?<![a-z])(?:${lettersRx(w, SEP)})${SUFFIX}(?![a-z])`));
function variants(text) {
  let t = String(text || "").normalize("NFKD").replace(/[̀-ͯ​-‏⁠﻿]/g, "").toLowerCase();
  t = t.replace(/./g, (c) => HOMO[c] || c);
  const leet = (s, one) => s.replace(/[0-9!|€@$+(¢<#]/g, (c, i) => (c === "1" ? one : LEET[c] || c));
  const vu = (s) => s.replace(/v/g, "u");
  const out = new Set();
  for (const one of ["i", "l"]) { const a = leet(t, one); out.add(a); out.add(vu(a)); }
  out.add(t);
  return [...out];
}
// Returns null if the message is OK, or a short reason if not.
export function checkMessage(text) {
  const raw = String(text || "").trim();
  if (raw.length < 2) return "Write a little more.";
  if (raw.length > MSG_MAX) return `Keep it under ${MSG_MAX} characters.`;
  if (raw.split(/\s+/).filter(Boolean).length > MSG_WORDS) return `Keep it to ${MSG_WORDS} words or less.`;
  if (/https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|ly|co|me|app|tv|xyz|link|tk)\b/i.test(raw)) return "No links in messages.";
  if (/\S+@\S+\.\S+/.test(raw)) return "No email addresses in messages.";
  if ((raw.match(/\d/g) || []).length >= 7) return "No phone numbers in messages.";
  for (const v of variants(raw)) {
    const squash = v.replace(/[^a-z]/g, ""); // everything glued together: "k y s", "kill your self"
    if (RX_ANY.some((r) => r.test(v)) || RX_SPACED.some((r) => r.test(v)) || RX_WHOLE.some((r) => r.test(v))
      || /(killyourself|killurself|killyoself|unaliveyourself|neckyourself|hangyourself)/.test(squash))
      return "Let's keep it friendly. That message has a word that isn't allowed.";
  }
  return null;
}
