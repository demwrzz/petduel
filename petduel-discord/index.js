'use strict';

/* =====================================================================
   PetDuel — fully Discord-based Adopt Me games bot (no website).
   Button panels for Coinflip, Jackpot, Giveaways, Deposit/Withdraw and Wallet.
   Automatic deposits/withdrawals through the in-game bot (api.js).
   Data lives on the Railway volume (store.js). Cards are animated (render.js).
   ===================================================================== */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  Client, GatewayIntentBits, Partials, PermissionFlagsBits, ChannelType, Events,
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder,
  TextInputBuilder, TextInputStyle, AttachmentBuilder
} = require('discord.js');

const store = require('./store');
const { data, markDirty, now, rid, round2, valueOf, newItem } = store;
const render = require('./render');
const api = require('./api');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const TOKEN = (process.env.DISCORD_TOKEN || '').trim();
const ONLY_GUILD = (process.env.GUILD_ID || '').trim();
const BOT_SECRET = (process.env.BOT_SECRET || '').trim();
const PORT = Number(process.env.PORT || 3000);
const P = (process.env.PREFIX || CONFIG.prefix || '!').trim() || '!';
const COLOR = parseInt(String(CONFIG.color || '#00efa0').replace('#', ''), 16);
const BRAND = CONFIG.brand || 'PetDuel';
const RANGE = Number(CONFIG.joinRange) || 0.10;
const TAX = Math.max(0, Number(CONFIG.taxPercent) || 0) / 100;
if (!TOKEN) { console.error('DISCORD_TOKEN missing'); process.exit(1); }
if (!BOT_SECRET) console.warn('BOT_SECRET missing — the in-game bot API will reject everything until it is set.');

store.load();
/* seed the catalog on first boot */
if (!data().catalog.length && Array.isArray(CONFIG.seedCatalog)) {
  for (const c of CONFIG.seedCatalog) data().catalog.push({ id: rid(8), name: c.name, age: c.age || 'normal', fly: Boolean(c.fly), ride: Boolean(c.ride), value: Number(c.value) || 0, image: c.image || adoptImage(c.name) });
  markDirty();
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers],
  partials: [Partials.Channel]
});

/* ---------------- helpers ---------------- */
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const fmt = render.fmt;
const embed = (title, desc) => new EmbedBuilder().setColor(COLOR).setFooter({ text: `${BRAND} · ${CONFIG.subtitle || ''}`.trim() }).setTimestamp().setTitle(title || null).setDescription(desc || null);
const EPH = 64;
const isStaff = m => Boolean(m) && (m.permissions.has(PermissionFlagsBits.ManageGuild) || m.permissions.has(PermissionFlagsBits.Administrator) || m.id === m.guild.ownerId || m.roles.cache.some(r => (CONFIG.staffRoleNames || []).some(n => norm(n) === norm(r.name))));
function adoptImage(name) { return `https://amvgg.com/items/${encodeURIComponent(String(name || '').trim())}.webp`; }
function acc(interaction) { const u = store.user(interaction.user.id, interaction.user.globalName || interaction.user.username); u.avatar = interaction.user.displayAvatarURL({ extension: 'png', size: 128 }); return u; }
const petLabel = i => `${i.age === 'mega' ? 'Mega ' : i.age === 'neon' ? 'Neon ' : ''}${i.name}${i.fly ? ' F' : ''}${i.ride ? ' R' : ''}`;
const cardUser = u => ({ name: u.name, avatar: u.avatar || null });
function channelOf(guild, which) {
  const id = (data().settings.channels || {})[which];
  if (id) { const c = guild.channels.cache.get(id); if (c) return c; }
  const name = (CONFIG.channelNames || {})[which];
  return guild.channels.cache.find(c => c.type === ChannelType.GuildText && norm(c.name) === norm(name)) || null;
}
async function postLog(guild, text) { const ch = channelOf(guild, 'logs'); if (ch) ch.send({ embeds: [embed(null, text)] }).catch(() => {}); }

/* a multi select of a player's pets (top 25 by value) */
function petSelect(u, customId, { placeholder = 'Choose your pets', max = CONFIG.maxItems } = {}) {
  const opts = [...u.inventory].sort((a, b) => b.value - a.value).slice(0, 25)
    .map(i => ({ label: petLabel(i).slice(0, 100), description: `${fmt(i.value)} value`, value: i.uid }));
  if (!opts.length) return null;
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).setMinValues(1).setMaxValues(Math.min(max, opts.length)).addOptions(opts));
}
const ownedItems = (u, uids) => uids.map(id => u.inventory.find(i => i.uid === id)).filter(Boolean);
function takeItems(u, uids) { const out = []; for (const id of uids) { const k = u.inventory.findIndex(i => i.uid === id); if (k >= 0) out.push(u.inventory.splice(k, 1)[0]); } markDirty(); return out; }

/* pending ephemeral selections: key `${action}:${userId}` */
const pending = new Map();

/* ======================= PANELS ======================= */
async function panelPayload(kind, buttons) {
  const e = embed(null, null);
  let files;
  try { files = [new AttachmentBuilder(await render.panel(kind, CONFIG), { name: 'panel.png' })]; e.setImage('attachment://panel.png'); }
  catch { e.setTitle(kind.toUpperCase()); }
  return { embeds: [e], components: [new ActionRowBuilder().addComponents(buttons)], ...(files ? { files } : {}) };
}
const PANELS = {
  coinflip: () => panelPayload('coinflip', [new ButtonBuilder().setCustomId('cf_create').setLabel('Create Coinflip').setEmoji('🪙').setStyle(ButtonStyle.Success)]),
  jackpot: () => panelPayload('jackpot', [new ButtonBuilder().setCustomId('jp_join').setLabel('Join Jackpot').setEmoji('💣').setStyle(ButtonStyle.Primary)]),
  giveaways: () => panelPayload('giveaways', [new ButtonBuilder().setCustomId('gw_create').setLabel('Create Giveaway (staff)').setEmoji('🎁').setStyle(ButtonStyle.Secondary)]),
  deposit: () => panelPayload('deposit', [
    new ButtonBuilder().setCustomId('dep_start').setLabel('Deposit').setEmoji('📥').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('wd_start').setLabel('Withdraw').setEmoji('📤').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('wallet').setLabel('My Wallet').setEmoji('🎒').setStyle(ButtonStyle.Secondary)])
};

/* ======================= SETUP ======================= */
async function setup(guild, by) {
  const keep = new Set();
  const mk = async (name, type, parent, overwrites) => { const c = await guild.channels.create({ name, type, parent, permissionOverwrites: overwrites }); keep.add(c.id); return c; };
  const cat = await mk(CONFIG.infoCategory || 'PETDUEL', ChannelType.GuildCategory);
  const everyone = guild.roles.everyone.id;
  const readOnly = [{ id: everyone, deny: [PermissionFlagsBits.SendMessages] }];
  const chans = {};
  for (const [which, name] of Object.entries(CONFIG.channelNames)) {
    const ov = which === 'logs'
      ? [{ id: everyone, deny: [PermissionFlagsBits.ViewChannel] }]
      : readOnly;
    chans[which] = await mk(name, ChannelType.GuildText, cat.id, ov);
  }
  data().settings.channels = Object.fromEntries(Object.entries(chans).map(([k, c]) => [k, c.id]));
  markDirty();
  await chans.coinflip.send(await PANELS.coinflip()).catch(() => {});
  await chans.jackpot.send(await PANELS.jackpot()).catch(() => {});
  await chans.giveaways.send(await PANELS.giveaways()).catch(() => {});
  await chans.deposit.send(await PANELS.deposit()).catch(() => {});
  await chans.wins.send({ embeds: [embed('🏆 Wins', 'Coinflip, jackpot and giveaway winners show up here.')] }).catch(() => {});
  await chans.logs.send({ embeds: [embed('📒 Logs', `Set up by ${by}.`)] }).catch(() => {});
  return chans;
}

/* ======================= DEPOSIT / WITHDRAW ======================= */
async function onDeposit(u, credited, unmatched) {
  const guild = client.guilds.cache.find(g => g.members.cache.has(u.id)) || client.guilds.cache.first();
  if (credited.length) { u.games = u.games; markDirty(); }
  const ch = guild && channelOf(guild, 'deposit');
  const payload = { content: `<@${u.id}>`, embeds: [embed('📥 Deposit received', `${credited.length} pet(s) added · **${fmt(valueOf(credited))} value**${unmatched.length ? `\nNot in catalog (not added): ${unmatched.join(', ')}` : ''}`)] };
  try { payload.files = [new AttachmentBuilder(await render.receipt({ type: 'deposit', user: cardUser(u), value: valueOf(credited), count: credited.length, pets: credited }), { name: 'deposit.png' })]; payload.embeds[0].setImage('attachment://deposit.png'); } catch { /* text */ }
  if (ch) ch.send(payload).catch(() => {});
  client.users.send(u.id, payload).catch(() => {});
}
async function onWithdraw(w, delivered, back) {
  const u = data().users[w.userId]; if (!u) return;
  if (back.length) { u.inventory.push(...back); markDirty(); }
  const guild = client.guilds.cache.find(g => g.members.cache.has(u.id)) || client.guilds.cache.first();
  const ch = guild && channelOf(guild, 'deposit');
  const payload = { content: `<@${u.id}>`, embeds: [embed('📤 Withdraw complete', `${delivered.length} pet(s) sent · **${fmt(valueOf(delivered))} value**${back.length ? `\n${back.length} not handed over, returned to your inventory.` : ''}`)] };
  try { payload.files = [new AttachmentBuilder(await render.receipt({ type: 'withdraw', user: cardUser(u), value: valueOf(delivered), count: delivered.length, pets: delivered }), { name: 'withdraw.png' })]; payload.embeds[0].setImage('attachment://withdraw.png'); } catch { /* text */ }
  if (ch) ch.send(payload).catch(() => {});
  client.users.send(u.id, payload).catch(() => {});
}
/* expire old withdraw sessions (15 min) and return pets */
setInterval(() => {
  const S = data(); let changed = false;
  for (const w of S.withdrawals || []) {
    if (w.status !== 'pending' || w.expiresAt > now()) continue;
    if (w.botSeenAt && now() - w.botSeenAt < 3 * 60 * 1000) continue;
    w.status = 'expired'; const u = S.users[w.userId]; if (u) { u.inventory.push(...w.items); client.users.send(u.id, { embeds: [embed('Withdraw cancelled', 'No trade in 15 minutes — your pets are back in your inventory.')] }).catch(() => {}); }
    changed = true;
  }
  if (changed) markDirty();
}, 30000);

/* ======================= COINFLIP ======================= */
async function runCoinflip(match, channel) {
  const S = data();
  const host = S.users[match.hostId], opp = S.users[match.oppId];
  if (!host || !opp) return;
  const seed = rid(32);
  const roll = parseInt(crypto.createHmac('sha256', seed).update(match.id).digest('hex').slice(0, 8), 16) / 0x100000000;
  match.winnerSide = roll < 0.5 ? 'dog' : 'cat';
  const hostWon = match.winnerSide === match.hostSide;
  const winner = hostWon ? host : opp, loser = hostWon ? opp : host;
  const loserStake = hostWon ? match.oppValue : match.hostValue;
  const pot = [...match.hostItems, ...match.oppItems];
  let tax = [];
  if (TAX > 0) { const want = (match.hostValue + match.oppValue) * TAX; let acc2 = 0; for (const it of [...pot].sort((a, b) => a.value - b.value)) { if (acc2 >= want) break; tax.push(it); acc2 += it.value; } }
  const taxIds = new Set(tax.map(i => i.uid));
  winner.inventory.push(...pot.filter(i => !taxIds.has(i.uid)));
  winner.games++; loser.games++; winner.wins++;
  winner.totalBet += hostWon ? match.hostValue : match.oppValue; loser.totalBet += loserStake;
  winner.totalWon += loserStake; loser.totalLost += loserStake;
  delete S.matches[match.id]; markDirty();
  const data2 = { host: cardUser(host), opp: cardUser(opp), hostSide: match.hostSide, winnerSide: match.winnerSide, hostWon, hostValue: match.hostValue, oppValue: match.oppValue, pot: match.hostValue + match.oppValue, pets: pot, count: pot.length };
  const e = embed(null, `**${winner.name}** won **${fmt(loserStake)} value** from ${loser.name}!`);
  try { const gif = await render.coinflip(data2); const file = new AttachmentBuilder(gif, { name: 'flip.gif' }); e.setImage('attachment://flip.gif'); await channel.send({ content: `<@${winner.id}> vs <@${loser.id}>`, embeds: [e], files: [file] }); }
  catch { await channel.send({ embeds: [e] }); }
  const wins = channelOf(channel.guild, 'wins'); if (wins && wins.id !== channel.id) wins.send({ embeds: [embed('🪙 Coinflip', `**${winner.name}** won ${fmt(loserStake)} value vs ${loser.name}`)] }).catch(() => {});
}

/* ======================= JACKPOT ======================= */
function jpRound() { const S = data(); if (!S.jackpot) S.jackpot = { id: rid(8), entries: [], state: 'waiting', total: 0, endsAt: 0 }; return S.jackpot; }
async function rollJackpot(channel) {
  const S = data(); const j = S.jackpot; if (!j || j.state !== 'countdown') return;
  const seed = rid(32); const roll = parseInt(crypto.createHmac('sha256', seed).update(j.id).digest('hex').slice(0, 8), 16) / 0x100000000;
  const ticket = roll * j.total; let acc2 = 0, win = j.entries[j.entries.length - 1];
  for (const e of j.entries) { acc2 += e.value; if (ticket <= acc2) { win = e; break; } }
  const winner = S.users[win.userId]; const allItems = j.entries.flatMap(e => e.items);
  let tax = []; if (TAX > 0) { const want = j.total * TAX; let a = 0; for (const it of [...allItems].sort((x, y) => x.value - y.value)) { if (a >= want) break; tax.push(it); a += it.value; } }
  const taxIds = new Set(tax.map(i => i.uid));
  if (winner) { winner.inventory.push(...allItems.filter(i => !taxIds.has(i.uid))); winner.wins++; }
  for (const e of j.entries) { const u = S.users[e.userId]; if (!u) continue; u.games++; u.totalBet += e.value; if (e === win) u.totalWon += j.total - e.value; else u.totalLost += e.value; }
  S.jpHistory.unshift({ id: j.id, total: j.total, winner: winner ? winner.name : '', at: now(), seed }); S.jpHistory = S.jpHistory.slice(0, 50);
  const reel = []; const pool = j.entries.map(e => S.users[e.userId]).filter(Boolean);
  for (let i = 0; i < Math.max(12, pool.length); i++) reel.push(cardUser(pool[crypto.randomInt(pool.length)]));
  reel[Math.max(0, reel.length - 5)] = cardUser(winner);
  S.jackpot = null; markDirty();
  const e = embed(null, `**${winner ? winner.name : 'Nobody'}** won the **${fmt(j.total)} value** jackpot!`);
  try { const gif = await render.jackpot({ total: j.total, winner: cardUser(winner), reel }); e.setImage('attachment://jp.gif'); await channel.send({ content: winner ? `<@${winner.id}>` : '', embeds: [e], files: [new AttachmentBuilder(gif, { name: 'jp.gif' })] }); }
  catch { await channel.send({ embeds: [e] }); }
  const wins = channelOf(channel.guild, 'wins'); if (wins && wins.id !== channel.id && winner) wins.send({ embeds: [embed('💣 Jackpot', `**${winner.name}** won ${fmt(j.total)} value`)] }).catch(() => {});
  /* refresh the panel so it shows an empty pot */
  channel.send(await PANELS.jackpot()).catch(() => {});
}

/* ======================= GIVEAWAYS ======================= */
setInterval(() => { const S = data(); for (const g of Object.values(S.giveaways || {})) if (g.endsAt <= now()) endGiveaway(g.id); }, 3000);
async function endGiveaway(id) {
  const S = data(); const g = S.giveaways[id]; if (!g) return; delete S.giveaways[id]; markDirty();
  const guild = client.guilds.cache.get(g.guildId) || client.guilds.cache.first();
  const ch = guild && (guild.channels.cache.get(g.channelId) || channelOf(guild, 'giveaways'));
  const host = S.users[g.hostId];
  const eligible = g.entrants.filter(uid => S.users[uid]);
  if (!eligible.length) { if (host) host.inventory.push(...g.items); markDirty(); if (ch) ch.send({ embeds: [embed('Giveaway ended', 'No entrants — pets returned to the host.')] }).catch(() => {}); return; }
  const winnerId = eligible[crypto.randomInt(eligible.length)]; const winner = S.users[winnerId];
  winner.inventory.push(...g.items); winner.wins++; markDirty();
  const reel = []; const pool = eligible.map(uid => S.users[uid]).filter(Boolean);
  if (!ch) return;
  const e = embed(null, `<@${winnerId}> won **${fmt(valueOf(g.items))} value** in pets!`);
  try { const gif = await render.giveaway({ winner: cardUser(winner), host: host ? host.name : 'Staff', entrants: eligible.length, value: valueOf(g.items), pets: g.items, count: g.items.length }); e.setImage('attachment://gw.gif'); await ch.send({ content: `<@${winnerId}>`, embeds: [e], files: [new AttachmentBuilder(gif, { name: 'gw.gif' })] }); }
  catch { await ch.send({ embeds: [e] }); }
}
function giveawayMessage(g) {
  const left = Math.max(0, Math.ceil((g.endsAt - now()) / 1000));
  const e = embed(`🎁 Giveaway · ${fmt(valueOf(g.items))} value`, `${g.items.map(petLabel).join(', ')}\n\nPress **Join** to enter · ends <t:${Math.floor(g.endsAt / 1000)}:R>\n**${g.entrants.length}** ${g.entrants.length === 1 ? 'entry' : 'entries'}`);
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gw_join:${g.id}`).setLabel('Join').setEmoji('🎉').setStyle(ButtonStyle.Success));
  return { embeds: [e], components: [row] };
}

/* ======================= INTERACTIONS ======================= */
client.on(Events.InteractionCreate, async interaction => {
  try {
    if (ONLY_GUILD && interaction.guildId && interaction.guildId !== ONLY_GUILD) return;

    /* ----- buttons ----- */
    if (interaction.isButton()) {
      const [action, arg] = interaction.customId.split(':');
      const u = acc(interaction);

      if (action === 'wallet') {
        if (!u.inventory.length) return interaction.reply({ embeds: [embed('🎒 Your wallet', 'Your inventory is empty. Deposit pets to get started!')], flags: EPH });
        const payload = { embeds: [embed(null, `**${u.inventory.length}** pets · **${fmt(valueOf(u.inventory))} value**`)], flags: EPH };
        try { payload.files = [new AttachmentBuilder(await render.inventory({ name: u.name + "'s wallet", items: u.inventory, value: valueOf(u.inventory) }), { name: 'wallet.png' })]; payload.embeds[0].setImage('attachment://wallet.png'); } catch { /* text */ }
        return interaction.reply(payload);
      }

      if (action === 'dep_start') {
        const modal = new ModalBuilder().setCustomId('dep_modal').setTitle('Deposit pets');
        modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('roblox').setLabel('Your Roblox username').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(30)));
        return interaction.showModal(modal);
      }

      if (action === 'wd_start') {
        if (api.pendingWithdraw(u.id)) return interaction.reply({ embeds: [embed('Withdraw pending', 'You already have a withdrawal waiting — trade the bot or wait for it to expire.')], flags: EPH });
        if (!u.robloxName) return interaction.reply({ embeds: [embed('Set your Roblox name first', 'Press **Deposit** once and enter your Roblox username, then try withdrawing.')], flags: EPH });
        const row = petSelect(u, 'wd_pick', { placeholder: 'Pick pets to withdraw' });
        if (!row) return interaction.reply({ embeds: [embed('Nothing to withdraw', 'Your inventory is empty.')], flags: EPH });
        return interaction.reply({ embeds: [embed('Withdraw', 'Choose the pets you want to take out.')], components: [row], flags: EPH });
      }

      if (action === 'cf_create') {
        const row = petSelect(u, 'cf_pick', { placeholder: 'Pick your pets for the coinflip' });
        if (!row) return interaction.reply({ embeds: [embed('No pets', 'Deposit pets first.')], flags: EPH });
        return interaction.reply({ embeds: [embed('Create Coinflip', 'Pick the pets you want to bet.')], components: [row], flags: EPH });
      }
      if (action === 'cf_side') {
        const sel = pending.get(`cf:${u.id}`);
        if (!sel) return interaction.reply({ content: 'Start again with Create Coinflip.', flags: EPH });
        const items = ownedItems(u, [...sel.uids]); if (!items.length) return interaction.update({ embeds: [embed('Those pets are gone', 'Try again.')], components: [] });
        const taken = takeItems(u, items.map(i => i.uid));
        const match = { id: rid(8), hostId: u.id, hostName: u.name, hostSide: arg, hostItems: taken, hostValue: valueOf(taken), oppId: null, oppItems: [], oppValue: 0, createdAt: now() };
        data().matches[match.id] = match; markDirty();
        pending.delete(`cf:${u.id}`);
        const [low, high] = [match.hostValue * (1 - RANGE), match.hostValue * (1 + RANGE)];
        const e = embed(`🪙 Coinflip · ${fmt(match.hostValue)} value`, `**${u.name}** (${arg === 'dog' ? '🐾 Paw' : '🐱 Cat'}) · ${taken.length} pet(s)\n${taken.map(petLabel).join(', ')}\n\nJoin with **${fmt(low)} – ${fmt(high)}** value`);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`cf_join:${match.id}`).setLabel('Join').setEmoji('🪙').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`cf_cancel:${match.id}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary));
        await interaction.update({ embeds: [embed('Coinflip created!', 'Posted in the channel.')], components: [] });
        return interaction.channel.send({ content: `<@${u.id}> created a coinflip`, embeds: [e], components: [row] });
      }
      if (action === 'cf_cancel') {
        const m = data().matches[arg]; if (!m) return interaction.reply({ content: 'Already gone.', flags: EPH });
        if (m.hostId !== u.id && !isStaff(interaction.member)) return interaction.reply({ content: 'Only the host or staff can cancel.', flags: EPH });
        const host = data().users[m.hostId]; if (host) host.inventory.push(...m.hostItems); delete data().matches[arg]; markDirty();
        return interaction.update({ embeds: [embed('Coinflip cancelled', 'Pets returned to the host.')], components: [] });
      }
      if (action === 'cf_join') {
        const m = data().matches[arg]; if (!m || m.oppId) return interaction.reply({ content: 'This coinflip is no longer available.', flags: EPH });
        if (m.hostId === u.id) return interaction.reply({ content: 'You cannot join your own coinflip.', flags: EPH });
        pending.set(`cfj:${u.id}`, { matchId: arg });
        const row = petSelect(u, 'cf_jpick', { placeholder: `Pick pets worth ${fmt(m.hostValue * (1 - RANGE))}–${fmt(m.hostValue * (1 + RANGE))}` });
        if (!row) return interaction.reply({ content: 'You have no pets.', flags: EPH });
        return interaction.reply({ embeds: [embed('Join coinflip', `Pick pets worth **${fmt(m.hostValue * (1 - RANGE))} – ${fmt(m.hostValue * (1 + RANGE))}** value.`)], components: [row], flags: EPH });
      }

      if (action === 'jp_join') {
        const row = petSelect(u, 'jp_pick', { placeholder: 'Pick pets to throw in the jackpot' });
        if (!row) return interaction.reply({ content: 'Deposit pets first.', flags: EPH });
        return interaction.reply({ embeds: [embed('Join jackpot', 'Pick the pets you want to add.')], components: [row], flags: EPH });
      }

      if (action === 'gw_create') {
        if (!isStaff(interaction.member)) return interaction.reply({ content: 'Only staff can create giveaways.', flags: EPH });
        const row = petSelect(u, 'gw_pick', { placeholder: 'Pick pets to give away (from your inventory)' });
        if (!row) return interaction.reply({ content: 'You have no pets to give away.', flags: EPH });
        return interaction.reply({ embeds: [embed('Create giveaway', 'Pick the pets to give away, then enter the duration.')], components: [row], flags: EPH });
      }
      if (action === 'gw_join') {
        const g = data().giveaways[arg]; if (!g) return interaction.reply({ content: 'This giveaway has ended.', flags: EPH });
        if (g.entrants.includes(u.id)) return interaction.reply({ content: "You're already in! Good luck 🍀", flags: EPH });
        g.entrants.push(u.id); markDirty();
        interaction.message.edit(giveawayMessage(g)).catch(() => {});
        return interaction.reply({ content: "You're in! Good luck 🍀", flags: EPH });
      }
      return;
    }

    /* ----- select menus ----- */
    if (interaction.isStringSelectMenu()) {
      const u = acc(interaction);
      const id = interaction.customId;

      if (id === 'cf_pick') {
        pending.set(`cf:${u.id}`, { uids: new Set(interaction.values) });
        const val = valueOf(ownedItems(u, interaction.values));
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('cf_side:dog').setLabel('Paw').setEmoji('🐾').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId('cf_side:cat').setLabel('Cat').setEmoji('🐱').setStyle(ButtonStyle.Success));
        return interaction.update({ embeds: [embed('Pick your side', `Betting **${fmt(val)} value** (${interaction.values.length} pets). Choose your coin:`)], components: [row] });
      }
      if (id === 'cf_jpick') {
        const sel = pending.get(`cfj:${u.id}`); if (!sel) return interaction.update({ embeds: [embed('Expired', 'Try joining again.')], components: [] });
        const m = data().matches[sel.matchId]; if (!m || m.oppId) return interaction.update({ embeds: [embed('Gone', 'This coinflip is no longer available.')], components: [] });
        const items = ownedItems(u, interaction.values); const val = valueOf(items);
        const [low, high] = [m.hostValue * (1 - RANGE), m.hostValue * (1 + RANGE)];
        if (val < low - 0.001 || val > high + 0.001) return interaction.update({ embeds: [embed('Out of range', `Your pick is **${fmt(val)}**. Join with **${fmt(low)} – ${fmt(high)}** value.`)], components: [petSelect(u, 'cf_jpick', { placeholder: 'Try again' })].filter(Boolean) });
        const taken = takeItems(u, items.map(i => i.uid));
        m.oppId = u.id; m.oppName = u.name; m.oppItems = taken; m.oppValue = val; markDirty(); pending.delete(`cfj:${u.id}`);
        await interaction.update({ embeds: [embed('Joined!', 'Flipping…')], components: [] });
        return runCoinflip(m, interaction.channel);
      }
      if (id === 'jp_pick') {
        const items = ownedItems(u, interaction.values); if (!items.length) return interaction.update({ content: 'Those pets are gone.', embeds: [], components: [] });
        const taken = takeItems(u, items.map(i => i.uid));
        const j = jpRound(); let entry = j.entries.find(e => e.userId === u.id);
        if (entry) { entry.items.push(...taken); entry.value = valueOf(entry.items); } else j.entries.push({ userId: u.id, name: u.name, items: taken, value: valueOf(taken) });
        j.total = round2(j.entries.reduce((t, e) => t + e.value, 0)); markDirty();
        await interaction.update({ embeds: [embed('Joined the jackpot!', `You added **${fmt(valueOf(taken))} value**. Pot is now **${fmt(j.total)}** with ${j.entries.length} player(s).`)], components: [] });
        const ch = channelOf(interaction.guild, 'jackpot') || interaction.channel;
        if (j.entries.length >= 2 && j.state === 'waiting') { j.state = 'countdown'; j.endsAt = now() + (CONFIG.jackpotCountdownMs || 30000); markDirty(); ch.send({ embeds: [embed('💣 Jackpot starting!', `Rolling <t:${Math.floor(j.endsAt / 1000)}:R> · pot **${fmt(j.total)} value**. Join now!`)] }).catch(() => {}); setTimeout(() => rollJackpot(ch), (CONFIG.jackpotCountdownMs || 30000)); }
        return;
      }
      if (id === 'wd_pick') {
        if (api.pendingWithdraw(u.id)) return interaction.update({ content: 'You already have a withdrawal pending.', embeds: [], components: [] });
        const items = ownedItems(u, interaction.values); if (!items.length) return interaction.update({ content: 'Those pets are gone.', embeds: [], components: [] });
        const taken = takeItems(u, items.map(i => i.uid));
        const w = { id: 'wd-' + rid(10), userId: u.id, robloxName: u.robloxName, items: taken, status: 'pending', ts: now(), expiresAt: now() + 15 * 60 * 1000 };
        data().withdrawals.unshift(w); data().withdrawals = data().withdrawals.slice(0, 2000); markDirty();
        return interaction.update({ embeds: [embed('📤 Withdraw ready', `Join **${CONFIG.botName}** in Adopt Me and send it a trade. It will put your ${taken.length} pet(s) in the trade — just accept.\n${CONFIG.botJoinLink}\n\nTrading as **${u.robloxName}** · worth **${fmt(valueOf(taken))} value**`)], components: [] });
      }
      if (id === 'gw_pick') {
        if (!isStaff(interaction.member)) return interaction.update({ content: 'Staff only.', embeds: [], components: [] });
        pending.set(`gw:${u.id}`, { uids: new Set(interaction.values) });
        const modal = new ModalBuilder().setCustomId('gw_modal').setTitle('Giveaway duration');
        modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('mins').setLabel('Duration in minutes').setStyle(TextInputStyle.Short).setRequired(true).setValue('5')));
        return interaction.showModal(modal);
      }
      return;
    }

    /* ----- modals ----- */
    if (interaction.isModalSubmit()) {
      const u = acc(interaction);
      if (interaction.customId === 'dep_modal') {
        const rbx = interaction.fields.getTextInputValue('roblox').trim();
        if (!/^[A-Za-z0-9_]{3,20}$/.test(rbx)) return interaction.reply({ content: 'That is not a valid Roblox username.', flags: EPH });
        u.robloxName = rbx; markDirty(); api.openDeposit(rbx, u.id);
        return interaction.reply({ embeds: [embed('📥 Deposit ready', `Join **${CONFIG.botName}** in Adopt Me and send it a trade with the pets you want to deposit.\n${CONFIG.botJoinLink}\n\n${CONFIG.foodNote || ''}\nYour pets appear here automatically once the trade is done. Trading as **${rbx}**.`)], flags: EPH });
      }
      if (interaction.customId === 'gw_modal') {
        const sel = pending.get(`gw:${u.id}`); if (!sel) return interaction.reply({ content: 'Start again.', flags: EPH });
        const mins = Math.max(1, Math.min(1440, Math.floor(Number(interaction.fields.getTextInputValue('mins')) || 5)));
        const items = ownedItems(u, [...sel.uids]); if (!items.length) return interaction.reply({ content: 'Those pets are gone.', flags: EPH });
        const taken = takeItems(u, items.map(i => i.uid)); pending.delete(`gw:${u.id}`);
        const ch = channelOf(interaction.guild, 'giveaways') || interaction.channel;
        const g = { id: rid(8), hostId: u.id, guildId: interaction.guildId, channelId: ch.id, items: taken, entrants: [], endsAt: now() + mins * 60000 };
        data().giveaways[g.id] = g; markDirty();
        await interaction.reply({ embeds: [embed('Giveaway started', `Posted in ${ch}.`)], flags: EPH });
        return ch.send(giveawayMessage(g));
      }
      return;
    }
  } catch (error) {
    console.warn('interaction error:', error.message);
    if (interaction.isRepliable && interaction.isRepliable() && !interaction.replied && !interaction.deferred) interaction.reply({ content: 'Something went wrong.', flags: EPH }).catch(() => {});
  }
});

/* ======================= PREFIX COMMANDS (admin) ======================= */
client.on(Events.MessageCreate, async msg => {
  if (!msg.guild || msg.author.bot || !msg.content.startsWith(P)) return;
  if (ONLY_GUILD && msg.guild.id !== ONLY_GUILD) return;
  const [cmd, ...args] = msg.content.slice(P.length).trim().split(/\s+/);
  const name = (cmd || '').toLowerCase();
  const staff = isStaff(msg.member);

  if (name === 'setup') { if (!staff) return; await msg.reply('Setting up channels…').catch(() => {}); try { await setup(msg.guild, msg.author.tag); await msg.channel.send({ embeds: [embed('✅ Setup done', 'Channels and panels are ready.')] }); } catch (e) { msg.channel.send({ embeds: [embed('Setup failed', `${e.message}. Give me Administrator and move my role up.`)] }); } return; }
  if (name === 'panel') { if (!staff) return; const which = (args[0] || '').toLowerCase(); if (!PANELS[which]) return msg.reply('Usage: `!panel coinflip|jackpot|giveaways|deposit`'); await msg.channel.send(await PANELS[which]()); msg.delete().catch(() => {}); return; }
  if (name === 'addpet') { if (!staff) return; const m = msg.content.match(/^\S+\s+"([^"]+)"\s+(\d+)(?:\s+(normal|neon|mega))?(?:\s+(f|r|fr|none))?/i); if (!m) return msg.reply('Usage: `!addpet "Shadow Dragon" 390000 neon fr`'); const pot = (m[4] || '').toLowerCase(); const c = { id: rid(8), name: m[1], value: Number(m[2]), age: (m[3] || 'normal').toLowerCase(), fly: pot === 'f' || pot === 'fr', ride: pot === 'r' || pot === 'fr', image: adoptImage(m[1]) }; data().catalog.push(c); markDirty(); return msg.reply({ embeds: [embed('Pet added', `${petLabel(c)} — ${fmt(c.value)} value`)] }); }
  if (name === 'give') { if (!staff) return; const target = msg.mentions.users.first(); const cm = msg.content.match(/"([^"]+)"/); if (!target || !cm) return msg.reply('Usage: `!give @user "Shadow Dragon"`'); const c = data().catalog.find(x => x.name.toLowerCase() === cm[1].toLowerCase()); if (!c) return msg.reply('Not in catalog.'); const u = store.user(target.id, target.username); u.inventory.push(newItem(c)); markDirty(); return msg.reply(`Gave ${c.name} to ${target}.`); }
  if (name === 'gizle' || name === 'goster' || name === 'hide' || name === 'show') {
    if (!staff) return;
    const hide = name === 'gizle' || name === 'hide';
    const chans = data().settings.channels || {};
    const ids = Object.values(chans);
    /* include the category the channels live under */
    const first = msg.guild.channels.cache.get(ids[0]);
    if (first && first.parentId) ids.push(first.parentId);
    if (!ids.length) return msg.reply('No PetDuel channels found. Run `' + P + 'setup` first.');
    let n = 0, fail = 0;
    const everyone = msg.guild.roles.everyone.id;
    for (const [which, id] of [...Object.entries(chans), ['_cat', first && first.parentId]]) {
      if (!id) continue;
      const ch = msg.guild.channels.cache.get(id);
      if (!ch) continue;
      try {
        /* the logs channel stays hidden either way */
        const view = hide ? false : (which === 'logs' ? false : null);
        await ch.permissionOverwrites.edit(everyone, { ViewChannel: view });
        n++;
      } catch { fail++; }
    }
    return msg.reply({ embeds: [embed(hide ? '🙈 Channels hidden' : '👁️ Channels visible', `${n} channel(s) ${hide ? 'hidden from' : 'shown to'} everyone${fail ? `, ${fail} failed (check my role/permissions)` : ''}.${hide ? `\nBring them back with \`${P}goster\`.` : ''}`)] });
  }

  if (name === 'help') return msg.reply({ embeds: [embed(`${BRAND} admin`, `\`${P}setup\` · \`${P}gizle\` / \`${P}goster\` · \`${P}panel <kind>\` · \`${P}addpet "Name" value age fr\` · \`${P}give @user "Name"\``)] });
});

/* ======================= START ======================= */
client.once(Events.ClientReady, c => {
  console.log(`\n  Logged in as ${c.user.tag} — ${BRAND}\n`);
  c.user.setPresence({ activities: [{ name: 'Adopt Me games · press the buttons', type: 0 }], status: 'online' });
});
if (BOT_SECRET) api.start({ port: PORT, secret: BOT_SECRET, onDeposit, onWithdraw, log: t => { const g = client.guilds.cache.first(); if (g) postLog(g, '`' + t + '`'); } });
else { const express = require('express'); const a = express(); a.get('*', (req, res) => res.send('ok')); a.listen(PORT, () => console.log(`  API stub on :${PORT} (set BOT_SECRET to enable deposits)`)); }
client.login(TOKEN).catch(e => { console.error('login failed:', e.message); process.exit(1); });
