'use strict';

/* =====================================================================
   URL Checker — a simple Discord bot.
   `.kontrol <url>`  ->  tells whether the URL is free (not found / unreachable)
   or taken (live / responds). One on-demand request per command. No automation.
   ===================================================================== */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const { Client, GatewayIntentBits, Events, EmbedBuilder } = require('discord.js');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const TOKEN = (process.env.DISCORD_TOKEN || '').trim();
const ONLY_GUILD = (process.env.GUILD_ID || '').trim();
const PORT = Number(process.env.PORT || 3000);
const PREFIXES = Array.isArray(CONFIG.prefixes) && CONFIG.prefixes.length ? CONFIG.prefixes : ['.', '!'];
const CMD = (CONFIG.command || 'kontrol').toLowerCase();
const COLOR = parseInt(String(CONFIG.color || '#4da3ff').replace('#', ''), 16);
const TIMEOUT = Number(CONFIG.timeoutMs) || 10000;
const BRAND = CONFIG.brand || 'URL Checker';

if (!TOKEN) { console.error('DISCORD_TOKEN missing in .env'); process.exit(1); }

/* tiny web responder so the hosting platform is happy; it does nothing else */
http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('URL Checker bot is running.'); }).listen(PORT, () => console.log(`  web ping on :${PORT}`));

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
const embed = (title, desc, color = COLOR) => new EmbedBuilder().setColor(color).setFooter({ text: BRAND }).setTimestamp().setTitle(title || null).setDescription(desc || null);

function normalizeUrl(raw) {
  let s = String(raw || '').trim().replace(/^<|>$/g, '');
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { const u = new URL(s); if (!u.hostname.includes('.')) return null; return u.toString(); }
  catch { return null; }
}

/* one request, follow redirects, report what we found */
async function checkUrl(url) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    let res;
    try { res = await fetch(url, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (URLChecker)' } }); }
    catch (e) {
      /* a GET that throws usually means the host does not resolve / refuses -> treat as free-ish */
      clearTimeout(timer);
      const reason = e.name === 'AbortError' ? 'timed out' : (e.cause && e.cause.code) || e.message;
      return { url, ok: false, free: true, status: 0, ms: Date.now() - started, note: `could not connect (${reason})` };
    }
    clearTimeout(timer);
    const ms = Date.now() - started;
    const status = res.status;
    const finalUrl = res.url || url;
    if (status === 404 || status === 410) return { url, finalUrl, ok: false, free: true, status, ms, note: 'not found' };
    if (status >= 200 && status < 400) return { url, finalUrl, ok: true, free: false, status, ms, note: 'responds' };
    /* other 4xx/5xx: it exists but errored -> taken, just not healthy */
    return { url, finalUrl, ok: true, free: false, status, ms, note: `responded ${status}` };
  } catch (e) {
    clearTimeout(timer);
    return { url, ok: false, free: true, status: 0, ms: Date.now() - started, note: e.message };
  }
}

client.on(Events.MessageCreate, async msg => {
  if (!msg.guild || msg.author.bot) return;
  if (ONLY_GUILD && msg.guild.id !== ONLY_GUILD) return;
  const pfx = PREFIXES.find(p => msg.content.startsWith(p));
  if (!pfx) return;
  const [cmd, ...rest] = msg.content.slice(pfx.length).trim().split(/\s+/);
  const name = (cmd || '').toLowerCase();
  if (name !== CMD && name !== 'check' && name !== 'url') return;

  if (name === 'help' || !rest.length) { /* fallthrough handled below when no url */ }
  const url = normalizeUrl(rest.join(' '));
  if (!url) return msg.reply({ embeds: [embed('How to use', `\`${pfx}${CMD} <url>\`\nExample: \`${pfx}${CMD} example.com\``)] });

  const thinking = await msg.reply({ embeds: [embed('⏳ Checking…', `\`${url}\``)] }).catch(() => null);
  const r = await checkUrl(url);
  const color = r.free ? 0x2bd38a : 0xff5968;
  const head = r.free ? '🟢 FREE / not taken' : '🔴 TAKEN / in use';
  const lines = [
    `**URL:** \`${r.url}\``,
    r.finalUrl && r.finalUrl !== r.url ? `**Redirects to:** \`${r.finalUrl}\`` : '',
    `**Status:** ${r.status || '—'} · ${r.note}`,
    `**Response:** ${r.ms} ms`
  ].filter(Boolean);
  const e = embed(head, lines.join('\n'), color);
  if (thinking) thinking.edit({ embeds: [e] }).catch(() => msg.channel.send({ embeds: [e] }));
  else msg.channel.send({ embeds: [e] });
});

client.once(Events.ClientReady, c => {
  console.log(`\n  Logged in as ${c.user.tag} — ${BRAND}\n`);
  c.user.setPresence({ activities: [{ name: `${PREFIXES[0]}${CMD} <url>`, type: 3 }], status: 'online' });
});
client.login(TOKEN).catch(e => { console.error('login failed:', e.message); process.exit(1); });
