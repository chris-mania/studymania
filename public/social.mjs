// Friends, messages, gifts and duels: rules shared by the app and the server.

// Preset messages (no free typing, so nobody gets anything mean). {pet} = the friend's Maniac's name.
export const MSGS = [
  "Good luck studying today! 📚", "Hope you have a great day ☀️", "I love {pet}'s fit 🔥", "{pet} is looking so cute today 🥹",
  "You got this! 💪", "Proud of you for showing up 🙌", "Don't break that streak! 🔥", "Study buddies forever 🤝",
  "Crush that exam 💯", "Take a break and drink some water 💧", "Let's gooo, nice work today 🎉", "Come study with me! 👀",
  "Ready for a duel? ⚔️", "{pet} and my Maniac are besties 💛", "You're smarter than you think 🧠", "Sending good vibes ✨",
  "GG on that duel 🤝", "You're on fire this week 🔥", "Hope your exam goes great 🍀", "Give {pet} a hug for me 🫂",
  "Rematch? 😤", "Thank you for the gift! 🎁", "Happy holidays! 🎄", "Sleep well, study tomorrow 🌙",
];
export const msgText = (i, petName) => String(MSGS[i] || "").replace(/\{pet\}/g, petName || "your Maniac");
export const msgNeedsPet = (i) => String(MSGS[i] || "").includes("{pet}");

export const FRIEND_MAX = 30;           // friends per person
export const FRIEND_SHARE = 0.05;       // friends get 5% bonus of the coins you earn (you still keep 100%)
export const MSG_PER_DAY = 10;          // messages to one friend per day
export const DUEL = { N: 10, SECS: 8, DAYS: 3, WIN: 100, LOSE: 25, TIE: 60, MAX: 10 * 150 };
// Duel score for one answer: 100 for right, plus up to 50 for speed. Wrong = 0.
export const duelPoints = (ok, msLeft) => (ok ? 100 + Math.round(50 * Math.max(0, Math.min(1, msLeft / (DUEL.SECS * 1000)))) : 0);
