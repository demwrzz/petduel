'use strict';

/* HTTP API for the in-game Adopt Me bot (Lua). Same shape as the old site:
   GET  /api/bot/verify-player/:robloxUsername   -> { allowed, mode, sessionId?, items? }
   POST /api/bot/confirm-deposit  { tradeId, robloxUsername, items:[{name,neon,mega,fly,ride}] }
   POST /api/bot/confirm-withdraw { sessionId, robloxUsername, items? }
   Every bot route needs header  x-bot-secret = BOT_SECRET.
   Game actions (credit inventory, finish withdraw) are delegated to the handlers passed in. */

const express = require('express');
const { data, markDirty, now, newItem, valueOf, round2 } = require('./store');

const DEPOSIT_MS = 10 * 60 * 1000;
const key = n => String(n || '').trim().toLowerCase();
const nameKey = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
const catKey = (n, age, fly, ride) => `${nameKey(n)}|${age}|${fly ? 1 : 0}|${ride ? 1 : 0}`;

const doneTrades = new Set();

function start({ port, secret, onDeposit, onWithdraw, log }) {
  const app = express();
  app.use(express.json({ limit: '256kb' }));
  app.set('trust proxy', true);

  app.get('/', (req, res) => res.send('PetDuel bot API'));
  app.get('/health', (req, res) => res.json({ ok: true }));

  const guard = (req, res, next) => {
    if (String(req.get('x-bot-secret') || '').trim() !== secret) return res.status(403).json({ error: 'bad secret' });
    next();
  };

  app.get('/api/bot/verify-player/:robloxUsername', guard, (req, res) => {
    const S = data(); const k = key(req.params.robloxUsername);
    /* a pending withdrawal comes first */
    const w = (S.withdrawals || []).find(x => x.status === 'pending' && key(x.robloxName) === k && x.expiresAt > now());
    if (w) {
      w.botSeenAt = now(); markDirty();
      log && log(`verify "${req.params.robloxUsername}" -> withdraw ${w.id}`);
      return res.json({ allowed: true, mode: 'withdraw', sessionId: w.id, items: w.items.map(botItem) });
    }
    const sess = (S.depositSessions || {})[k];
    const u = sess && S.users[sess.userId];
    const ok = sess && sess.expiresAt > now() && u;
    log && log(`verify "${req.params.robloxUsername}" -> ${ok ? 'deposit' : 'denied'}`);
    res.json(ok ? { allowed: true, mode: 'deposit' } : { allowed: false });
  });

  app.post('/api/bot/confirm-deposit', guard, (req, res) => {
    const S = data();
    const tradeId = String(req.body.tradeId || '').trim();
    const name = String(req.body.robloxUsername || '').trim();
    const rows = Array.isArray(req.body.items) ? req.body.items : null;
    if (!tradeId || !name || !rows) return res.status(400).json({ success: false, error: 'tradeId, robloxUsername, items required' });
    if (doneTrades.has(tradeId)) return res.status(409).json({ success: false, error: 'already processed' });
    const k = key(name); const sess = (S.depositSessions || {})[k];
    if (!sess || sess.expiresAt + 5 * 60 * 1000 < now()) return res.status(403).json({ success: false, error: 'no active deposit session' });
    const u = S.users[sess.userId];
    if (!u) return res.status(404).json({ success: false, error: 'player not found' });

    const idx = new Map(S.catalog.map(c => [catKey(c.name, c.age || 'normal', c.fly, c.ride), c]));
    const credited = [], unmatched = [];
    for (const r of rows) {
      const itemName = String((r && r.name) || '').trim();
      const age = r && r.mega ? 'mega' : r && r.neon ? 'neon' : 'normal';
      const fly = Boolean(r && r.fly), ride = Boolean(r && r.ride);
      const label = `${age === 'mega' ? 'Mega ' : age === 'neon' ? 'Neon ' : ''}${itemName}${fly ? ' F' : ''}${ride ? ' R' : ''}`;
      if (!itemName || ['slot', 'partneroffer'].includes(nameKey(itemName).replace(/ /g, ''))) { unmatched.push(label); continue; }
      const c = idx.get(catKey(itemName, age, fly, ride));
      if (!c) { unmatched.push(label); continue; }
      const it = newItem(c); u.inventory.push(it); credited.push(it);
    }
    doneTrades.add(tradeId);
    sess.expiresAt = now() + DEPOSIT_MS;
    markDirty();
    onDeposit && onDeposit(u, credited, unmatched).catch(() => {});
    log && log(`confirm-deposit "${name}" -> ${credited.length} added${unmatched.length ? `, skipped: ${unmatched.join(', ')}` : ''}`);
    res.json({ success: true, credited: credited.length, total: valueOf(credited), unmatched });
  });

  app.post('/api/bot/confirm-withdraw', guard, (req, res) => {
    const S = data();
    const sessionId = String(req.body.sessionId || '').trim();
    const name = String(req.body.robloxUsername || '').trim();
    const rows = Array.isArray(req.body.items) ? req.body.items : null;
    const w = (S.withdrawals || []).find(x => x.id === sessionId);
    if (!w) return res.status(404).json({ success: false, error: 'unknown session' });
    if (w.status !== 'pending') return res.status(409).json({ success: false, error: `already ${w.status}` });
    if (key(name) !== key(w.robloxName)) return res.status(403).json({ success: false, error: 'name mismatch' });
    let delivered = w.items, back = [];
    if (rows && rows.length) {
      const given = new Map();
      for (const r of rows) { const kk = catKey(r && r.name, r && r.mega ? 'mega' : r && r.neon ? 'neon' : 'normal', r && r.fly, r && r.ride); given.set(kk, (given.get(kk) || 0) + 1); }
      delivered = []; back = [];
      for (const it of w.items) { const kk = catKey(it.name, it.age, it.fly, it.ride); if ((given.get(kk) || 0) > 0) { given.set(kk, given.get(kk) - 1); delivered.push(it); } else back.push(it); }
    }
    w.status = 'completed'; w.doneAt = now(); w.items = delivered; w.returned = back;
    markDirty();
    onWithdraw && onWithdraw(w, delivered, back).catch(() => {});
    log && log(`confirm-withdraw ${sessionId} -> ${delivered.length} given${back.length ? `, ${back.length} returned` : ''}`);
    res.json({ success: true, delivered: delivered.length, returned: back.length });
  });

  const server = app.listen(port, '0.0.0.0', () => console.log(`  API on :${port}`));
  return server;
}

/* a pet described for the in-game bot */
function botItem(i) {
  return { name: i.name, neon: i.age === 'neon', mega: i.age === 'mega', fly: Boolean(i.fly), ride: Boolean(i.ride) };
}
/* open / renew a deposit session for a Roblox name */
function openDeposit(robloxName, userId) {
  const S = data(); S.depositSessions[key(robloxName)] = { userId, robloxUsername: robloxName, startedAt: now(), expiresAt: now() + DEPOSIT_MS }; markDirty();
}
const pendingWithdraw = userId => (data().withdrawals || []).find(w => w.userId === userId && w.status === 'pending') || null;

module.exports = { start, openDeposit, pendingWithdraw, botItem, DEPOSIT_MS, catKey };
