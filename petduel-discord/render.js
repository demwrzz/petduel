'use strict';

/* Animated GIF cards + static panel banners for the PetDuel Discord bot.
   Drawn with @napi-rs/canvas, encoded with gifenc. Every export returns a Buffer or throws;
   callers fall back to a plain embed on failure. */

const path = require('path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');

GlobalFonts.registerFromPath(path.join(__dirname, 'fonts', 'InterDisplay-Black.otf'), 'PDBlack');
GlobalFonts.registerFromPath(path.join(__dirname, 'fonts', 'InterDisplay-Bold.otf'), 'PDBold');

const GREEN = '#00efa0', BLUE = '#4da3ff', GOLD = '#ffd166', RED = '#ff5968', ORANGE = '#ff9f43';

const fmt = n => {
  const v = Number(n || 0), a = Math.abs(v);
  for (const [d, u] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= d) return +(v / d).toFixed(2) + u;
  return String(Math.round(v));
};

/* image cache */
const cache = new Map();
async function img(url) {
  if (!url || !/^https?:\/\//.test(url)) return null;
  if (cache.has(url)) return cache.get(url);
  let out = null;
  try { const r = await fetch(url, { signal: AbortSignal.timeout(7000), headers: { 'User-Agent': 'PetDuelBot/1.0' } }); if (r.ok) out = await loadImage(Buffer.from(await r.arrayBuffer())); } catch { out = null; }
  if (cache.size > 400) cache.delete(cache.keys().next().value);
  cache.set(url, out);
  return out;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function bg(ctx, W, H, t = 0) {
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#12161e'); g.addColorStop(1, '#0a0d12');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const blob = (x, y, r, c, a) => { const rg = ctx.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, c.replace('A', a)); rg.addColorStop(1, c.replace('A', 0)); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); };
  blob(W * 0.15 + Math.sin(t) * 8, H * 0.1, W * 0.5, 'rgba(0,239,160,A)', 0.22);
  blob(W * 0.9, H * 1.0, W * 0.45, 'rgba(77,163,255,A)', 0.16);
  ctx.fillStyle = GREEN; ctx.fillRect(0, H - 4, W, 4);
}
function text(ctx, s, x, y, { size = 20, font = 'PDBlack', color = '#fff', align = 'left', max } = {}) {
  ctx.font = `${size}px ${font}`; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  let v = String(s ?? ''); if (max) while (v.length > 1 && ctx.measureText(v).width > max) v = v.slice(0, -2) + '…';
  ctx.fillStyle = color; ctx.fillText(v, x, y); return ctx.measureText(v).width;
}
function grad(ctx, s, x, y, size, align = 'center', cols = ['#fff', '#d9fff1', GREEN]) {
  ctx.font = `${size}px PDBlack`; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  const w = ctx.measureText(s).width, x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  const g = ctx.createLinearGradient(x0, 0, x0 + w, 0); cols.forEach((c, i) => g.addColorStop(i / (cols.length - 1), c));
  ctx.save(); ctx.shadowColor = 'rgba(0,239,160,.5)'; ctx.shadowBlur = 16; ctx.fillStyle = g; ctx.fillText(s, x, y); ctx.restore();
}
function avatar(ctx, image, name, x, y, r, { ring = null, glow = 0, dim = false } = {}) {
  ctx.save(); if (dim) ctx.globalAlpha = 0.35;
  if (glow) { ctx.shadowColor = ring || GREEN; ctx.shadowBlur = glow; }
  ctx.beginPath(); ctx.arc(x, y, r + (ring ? 4 : 0), 0, Math.PI * 2); ctx.fillStyle = ring || '#232733'; ctx.fill(); ctx.shadowBlur = 0;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.closePath(); ctx.fillStyle = '#232733'; ctx.fill(); ctx.clip();
  if (image) ctx.drawImage(image, x - r, y - r, r * 2, r * 2);
  else text(ctx, String(name || '?').charAt(0).toUpperCase(), x, y + r * 0.36, { size: r, align: 'center', color: '#cfd2db' });
  ctx.restore();
}
function tile(ctx, image, x, y, s) {
  ctx.save(); rr(ctx, x, y, s, s, s * 0.22); ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.1)'; ctx.lineWidth = 1.5; ctx.stroke();
  if (image) { rr(ctx, x + 3, y + 3, s - 6, s - 6, s * 0.18); ctx.clip(); ctx.drawImage(image, x + 3, y + 3, s - 6, s - 6); } ctx.restore();
}
function petsRow(ctx, pics, count, cx, y, s, gap = 8) {
  const shown = pics.slice(0, 5), more = count - shown.length;
  const w = shown.length * s + (shown.length - 1) * gap + (more > 0 ? gap + 44 : 0);
  let x = cx - w / 2; for (const p of shown) { tile(ctx, p, x, y, s); x += s + gap; }
  if (more > 0) text(ctx, `+${more}`, x + 4, y + s / 2 + 7, { size: 20, color: '#9aa0ad' });
}
/* the flip coin: dog = orange, cat = green, squashed while spinning */
function coin(ctx, cx, cy, r, side, sx = 1) {
  sx = Math.max(.06, Math.abs(sx)); ctx.save(); ctx.translate(cx, cy); ctx.scale(sx, 1);
  const dog = side === 'dog';
  const g = ctx.createRadialGradient(-r * .3, -r * .35, r * .1, 0, 0, r);
  g.addColorStop(0, dog ? '#ffd29a' : '#8bffd8'); g.addColorStop(1, dog ? '#e0700f' : '#009463');
  ctx.shadowColor = dog ? 'rgba(255,159,67,.7)' : 'rgba(0,239,160,.7)'; ctx.shadowBlur = 22;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill(); ctx.shadowBlur = 0;
  ctx.lineWidth = r * .1; ctx.strokeStyle = dog ? '#fff1d6' : '#e6fff5'; ctx.beginPath(); ctx.arc(0, 0, r * .74, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#fff';
  if (dog) { ctx.beginPath(); ctx.ellipse(0, r * .14, r * .26, r * .21, 0, 0, Math.PI * 2); ctx.fill(); for (const [x, y] of [[-.3, -.12], [-.11, -.3], [.11, -.3], [.3, -.12]]) { ctx.beginPath(); ctx.ellipse(x * r, y * r, r * .1, r * .12, 0, 0, Math.PI * 2); ctx.fill(); } }
  else { ctx.beginPath(); ctx.moveTo(-r * .38, -r * .05); ctx.lineTo(-r * .3, -r * .42); ctx.lineTo(-r * .08, -r * .2); ctx.lineTo(r * .08, -r * .2); ctx.lineTo(r * .3, -r * .42); ctx.lineTo(r * .38, -r * .05); ctx.quadraticCurveTo(r * .38, r * .34, 0, r * .36); ctx.quadraticCurveTo(-r * .38, r * .34, -r * .38, -r * .05); ctx.fill(); ctx.fillStyle = '#009463'; ctx.beginPath(); ctx.arc(-r * .13, r * .02, r * .05, 0, Math.PI * 2); ctx.arc(r * .13, r * .02, r * .05, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}
function encodeGif(frames, W, H, { repeat = 0 } = {}) {
  const pick = [0, Math.floor(frames.length / 2), frames.length - 1].slice(0, Math.min(3, frames.length));
  const sample = new Uint8ClampedArray(W * H * 4 * pick.length);
  pick.forEach((fi, k) => sample.set(frames[fi].data, k * W * H * 4));
  const palette = quantize(sample, 256); const gif = GIFEncoder();
  frames.forEach((f, i) => gif.writeFrame(applyPalette(f.data, palette), W, H, { palette: i === 0 ? palette : undefined, delay: f.delay, repeat: i === 0 ? repeat : undefined }));
  gif.finish(); return Buffer.from(gif.bytes());
}

/* ===================== COINFLIP RESULT (animated) ===================== */
async function coinflip(d) {
  const W = 640, H = 340;
  const [ha, oa, ...pets] = await Promise.all([img(d.host.avatar), img(d.opp.avatar), ...d.pets.map(p => img(p.image))]);
  const c = createCanvas(W, H), ctx = c.getContext('2d'); const frames = []; const SPIN = 26, END = 16;
  for (let f = 0; f < SPIN + END; f++) {
    const done = f >= SPIN, t = done ? 1 : f / SPIN; bg(ctx, W, H, f * .15);
    text(ctx, 'COINFLIP', W / 2, 34, { size: 14, align: 'center', color: '#8bffd8' });
    grad(ctx, fmt(d.pot) + ' value', W / 2, 76, 34);
    const hd = done && !d.hostWon, od = done && d.hostWon, pulse = done ? 12 + Math.sin((f - SPIN) * .8) * 7 : 0;
    avatar(ctx, ha, d.host.name, 128, 166, 52, { ring: done && d.hostWon ? GOLD : (d.hostSide === 'dog' ? ORANGE : GREEN), glow: done && d.hostWon ? 24 + pulse : 0, dim: hd });
    avatar(ctx, oa, d.opp.name, W - 128, 166, 52, { ring: done && !d.hostWon ? GOLD : (d.hostSide === 'dog' ? GREEN : ORANGE), glow: done && !d.hostWon ? 24 + pulse : 0, dim: od });
    text(ctx, d.host.name, 128, 242, { size: 17, align: 'center', max: 200, color: hd ? '#6f7380' : '#fff' });
    text(ctx, fmt(d.hostValue), 128, 264, { size: 14, align: 'center', font: 'PDBold', color: hd ? '#6f7380' : '#9aa0ad' });
    text(ctx, d.opp.name, W - 128, 242, { size: 17, align: 'center', max: 200, color: od ? '#6f7380' : '#fff' });
    text(ctx, fmt(d.oppValue), W - 128, 264, { size: 14, align: 'center', font: 'PDBold', color: od ? '#6f7380' : '#9aa0ad' });
    const ang = 7 * (1 - Math.pow(1 - t, 3)) * Math.PI * 2;
    const face = done ? d.winnerSide : (Math.cos(ang) >= 0 ? d.winnerSide : (d.winnerSide === 'dog' ? 'cat' : 'dog'));
    const lift = done ? 0 : Math.sin(t * Math.PI) * 24;
    coin(ctx, W / 2, 166 - lift, 44, face, done ? 1 : Math.cos(ang));
    if (!done) text(ctx, 'VS', W / 2, 232, { size: 20, align: 'center', color: 'rgba(255,255,255,.35)' });
    else grad(ctx, (d.hostWon ? d.host.name : d.opp.name) + ' WINS', W / 2, 244, 22, 'center', ['#fff', GOLD, GREEN]);
    petsRow(ctx, pets, d.count, W / 2, 282, 42);
    frames.push({ data: ctx.getImageData(0, 0, W, H).data, delay: done ? (f === SPIN + END - 1 ? 5000 : 90) : 45 });
  }
  return encodeGif(frames, W, H, { repeat: -1 });
}

/* ===================== JACKPOT WINNER (animated spinner) ===================== */
async function jackpot(d) {
  const W = 680, H = 340;
  const reel = d.reel; const avs = await Promise.all(reel.map(u => img(u.avatar)));
  const c = createCanvas(W, H), ctx = c.getContext('2d'); const frames = []; const N = 30, stop = Math.max(0, reel.length - 5);
  const tileW = 96, gap = 10;
  for (let f = 0; f < N + 10; f++) {
    const done = f >= N, t = Math.min(1, f / N); bg(ctx, W, H, t * 3);
    text(ctx, 'JACKPOT', W / 2, 36, { size: 15, align: 'center', color: '#8bffd8' });
    grad(ctx, fmt(d.total) + ' pot', W / 2, 78, 36);
    const prog = 1 - Math.pow(1 - t, 3);
    const center = (stop + 0.5) * (tileW + gap);
    const offset = W / 2 - center * prog - (tileW + gap) * 0 ;
    ctx.save(); rr(ctx, 40, 120, W - 80, 120, 16); ctx.clip();
    ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(40, 120, W - 80, 120);
    for (let i = 0; i < reel.length; i++) {
      const x = 40 + offset + i * (tileW + gap), y = 140;
      if (x > -tileW && x < W) {
        const win = done && i === stop;
        rr(ctx, x, y, tileW, 80, 12); ctx.fillStyle = win ? 'rgba(0,239,160,.25)' : 'rgba(255,255,255,.06)'; ctx.fill();
        if (win) { ctx.strokeStyle = GOLD; ctx.lineWidth = 3; ctx.stroke(); }
        avatar(ctx, avs[i], reel[i].name, x + tileW / 2, y + 30, 22, { ring: win ? GOLD : null });
        text(ctx, reel[i].name, x + tileW / 2, y + 70, { size: 11, align: 'center', font: 'PDBold', color: '#d9d3f2', max: tileW - 6 });
      }
    }
    ctx.restore();
    ctx.fillStyle = GOLD; ctx.fillRect(W / 2 - 1.5, 116, 3, 128);
    if (done) grad(ctx, d.winner.name + ' won!', W / 2, 296, 24, 'center', ['#fff', GOLD, GREEN]);
    else text(ctx, `${reel.length} players`, W / 2, 296, { size: 15, align: 'center', color: '#9aa0ad' });
    frames.push({ data: ctx.getImageData(0, 0, W, H).data, delay: done ? (f === N + 9 ? 5000 : 120) : 70 });
  }
  return encodeGif(frames, W, H, { repeat: 0 });
}

/* ===================== GIVEAWAY WINNER (animated) ===================== */
async function giveaway(d) {
  const W = 640, H = 300;
  const [wa, ...pets] = await Promise.all([img(d.winner.avatar), ...d.pets.map(p => img(p.image))]);
  const c = createCanvas(W, H), ctx = c.getContext('2d'); const colors = [GREEN, BLUE, GOLD, RED, '#b26bff', '#fff'];
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bits = Array.from({ length: 70 }, () => ({ x: rnd() * W, y: rnd() * H, s: 4 + rnd() * 6, v: 1 + rnd() * 2, r: rnd() * 6, c: colors[Math.floor(rnd() * colors.length)] }));
  const frames = [], N = 28;
  for (let f = 0; f < N; f++) {
    const t = f / N; bg(ctx, W, H, t * 6);
    const bob = Math.sin(t * Math.PI * 2) * 6;
    if (pets[0]) { ctx.save(); ctx.shadowColor = 'rgba(0,239,160,.7)'; ctx.shadowBlur = 28; tile(ctx, pets[0], 95, 86 + bob, 130); ctx.restore(); }
    if (d.count > 1) text(ctx, `+${d.count - 1} more`, 160, 258, { size: 14, align: 'center', color: '#9aa0ad' });
    text(ctx, 'GIVEAWAY WINNER', 330, 70, { size: 16, color: '#8bffd8' });
    avatar(ctx, wa, d.winner.name, 356, 126, 30, { ring: GOLD, glow: 16 + Math.sin(t * Math.PI * 4) * 6 });
    text(ctx, d.winner.name, 398, 136, { size: 26, max: 210 });
    grad(ctx, fmt(d.value) + ' value', 330, 206, 40, 'left', ['#fff', GOLD, GREEN]);
    text(ctx, `${d.host}'s giveaway · ${d.entrants} ${d.entrants === 1 ? 'entry' : 'entries'}`, 330, 240, { size: 14, font: 'PDBold', color: '#9aa0ad', max: 290 });
    for (const b of bits) { const y = (b.y + t * H * b.v) % (H + 20) - 10; ctx.save(); ctx.translate(b.x + Math.sin((t + b.r) * 6) * 6, y); ctx.rotate(b.r + t * 6); ctx.fillStyle = b.c; ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2); ctx.restore(); }
    frames.push({ data: ctx.getImageData(0, 0, W, H).data, delay: 70 });
  }
  return encodeGif(frames, W, H, { repeat: 0 });
}

/* ===================== DEPOSIT / WITHDRAW RECEIPT (static) ===================== */
async function receipt(d) {
  const W = 620, H = 260; const [ua, ...pets] = await Promise.all([img(d.user.avatar), ...d.pets.map(p => img(p.image))]);
  const c = createCanvas(W, H), ctx = c.getContext('2d'); bg(ctx, W, H);
  const inB = d.type === 'deposit';
  text(ctx, (inB ? 'DEPOSIT' : 'WITHDRAW') + ' COMPLETE', W / 2, 40, { size: 16, align: 'center', color: '#8bffd8' });
  avatar(ctx, ua, d.user.name, 70, 96, 34, { ring: GREEN, glow: 14 });
  text(ctx, d.user.name, 118, 90, { size: 22, max: 280 });
  grad(ctx, (inB ? '+' : '-') + fmt(d.value) + ' value', 118, 124, 30, 'left', inB ? ['#fff', GREEN] : ['#fff', ORANGE]);
  text(ctx, `${d.count} pet${d.count === 1 ? '' : 's'}`, 120, 148, { size: 15, font: 'PDBold', color: '#9aa0ad' });
  petsRow(ctx, pets, d.count, W / 2, 182, 52);
  return c.encode('png');
}

/* ===================== INVENTORY (static) ===================== */
async function inventory(d) {
  const W = 640, H = Math.min(520, 150 + Math.ceil(Math.min(d.items.length, 18) / 6) * 86);
  const pics = await Promise.all(d.items.slice(0, 18).map(p => img(p.image)));
  const c = createCanvas(W, H), ctx = c.getContext('2d'); bg(ctx, W, H);
  text(ctx, (d.name || 'Inventory').toUpperCase(), 30, 46, { size: 20 });
  text(ctx, `${d.items.length} pet${d.items.length === 1 ? '' : 's'}`, 30, 70, { size: 14, font: 'PDBold', color: '#9aa0ad' });
  grad(ctx, fmt(d.value) + ' value', W - 30, 54, 30, 'right', ['#fff', GREEN]);
  const s = 78, gap = 12; let x = 30, y = 96, col = 0;
  d.items.slice(0, 18).forEach((p, i) => {
    tile(ctx, pics[i], x, y, s);
    text(ctx, fmt(p.value), x + s / 2, y + s + 14, { size: 11, align: 'center', font: 'PDBold', color: '#9aa0ad', max: s });
    col++; x += s + gap + 14; if (col >= 6) { col = 0; x = 30; y += s + 28; }
  });
  if (d.items.length > 18) text(ctx, `+${d.items.length - 18} more`, W / 2, H - 16, { size: 13, align: 'center', color: '#9aa0ad' });
  return c.encode('png');
}

/* ===================== PANEL BANNERS (static) ===================== */
async function panel(kind, cfg) {
  const W = 1000, H = 300; const c = createCanvas(W, H), ctx = c.getContext('2d'); bg(ctx, W, H);
  const info = {
    coinflip: ['COINFLIP', '1v1 duels — bet your pets, pick a side, winner takes the pot', ORANGE],
    jackpot: ['JACKPOT', 'Everyone throws pets in — the bigger your share, the bigger your chance', '#b26bff'],
    giveaways: ['GIVEAWAYS', 'Free pets! Press Join to enter. Winner drawn live', GOLD],
    deposit: ['DEPOSIT & WITHDRAW', 'Add your Adopt Me pets or take them out — handled by our in-game bot', GREEN],
    wallet: ['YOUR WALLET', 'Check your balance and inventory', BLUE]
  }[kind] || ['PETDUEL', '', GREEN];
  text(ctx, (cfg.brand || 'PetDuel').toUpperCase(), 64, 92, { size: 20, color: '#8bffd8' });
  grad(ctx, info[0], 60, 170, 76, 'left', ['#fff', '#d9fff1', info[2]]);
  text(ctx, info[1], 66, 212, { size: 20, font: 'PDBold', color: '#bcc4d2', max: W - 120 });
  text(ctx, (cfg.subtitle || 'Adopt Me Games') + ' · press the buttons below', 66, 246, { size: 16, font: 'PDBold', color: '#8d909a' });
  return c.encode('png');
}

module.exports = { coinflip, jackpot, giveaway, receipt, inventory, panel, fmt };
