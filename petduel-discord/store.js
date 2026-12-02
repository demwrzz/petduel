'use strict';

/* Tiny JSON data store kept on the Railway volume (/app/data) with a safe fallback.
   Everything the bot owns lives here: player accounts + inventories, the catalog,
   open games, giveaways, deposit/withdraw sessions. No external site, no database. */

const fs = require('fs');
const path = require('path');

const DIR = (() => {
  for (const d of ['/app/data', path.join(__dirname, 'data')]) {
    try { fs.mkdirSync(d, { recursive: true }); fs.accessSync(d, fs.constants.W_OK); return d; } catch { /* next */ }
  }
  return __dirname;
})();
const FILE = path.join(DIR, 'petduel.json');
const TMP = FILE + '.tmp';

const BLANK = () => ({
  users: {},            // discordId -> { id, name, robloxName, inventory:[item], totalBet, totalWon, totalLost, games, wins, badges:{} }
  catalog: [],          // { id, name, image, value, age:'normal'|'neon'|'mega', fly, ride }
  matches: {},          // id -> coinflip
  jackpot: null,        // current round
  jpHistory: [],
  giveaways: {},        // id -> giveaway
  depositSessions: {},  // robloxKey -> { userId, expiresAt }
  withdrawals: [],      // { id, userId, robloxName, items, status, ... }
  settings: { channels: {}, dealNo: 0 },
  savedAt: 0
});

let S = BLANK();

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    S = Object.assign(BLANK(), raw);
    S.settings = Object.assign({ channels: {}, dealNo: 0 }, raw.settings || {});
  } catch { S = BLANK(); }
  return S;
}

let dirty = false, timer = null;
function markDirty() { dirty = true; if (!timer) timer = setTimeout(flush, 800); }
function flush() {
  timer = null;
  if (!dirty) return;
  dirty = false;
  S.savedAt = Date.now();
  try { fs.writeFileSync(TMP, JSON.stringify(S)); fs.renameSync(TMP, FILE); }
  catch (e) { console.warn('[store] save failed:', e.message); }
}
setInterval(flush, 15000);
process.on('SIGTERM', flush); process.on('SIGINT', () => { flush(); process.exit(0); });

const data = () => S;

/* ---- helpers ---- */
const now = () => Date.now();
const rid = (n = 10) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
const round2 = n => Math.round(Number(n || 0) * 100) / 100;

function user(id, name) {
  let u = S.users[id];
  if (!u) {
    u = S.users[id] = { id, name: name || id, robloxName: '', inventory: [], totalBet: 0, totalWon: 0, totalLost: 0, games: 0, wins: 0, badges: {}, createdAt: now() };
    markDirty();
  }
  if (name && u.name !== name) { u.name = name; markDirty(); }
  return u;
}
const valueOf = items => round2((items || []).reduce((t, i) => t + Number(i.value || 0), 0));
const newItem = c => ({ uid: rid(12), catalogId: c.id, name: c.name, image: c.image, value: c.value, age: c.age || 'normal', fly: Boolean(c.fly), ride: Boolean(c.ride) });

module.exports = { load, data, markDirty, flush, now, rid, round2, user, valueOf, newItem, DIR, FILE };
