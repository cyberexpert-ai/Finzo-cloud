'use strict';
const { Telegraf, Markup } = require('telegraf');
const config = require('../../config');
const db = require('../../backend/db');
const common = require('../common');
const listings = require('../../backend/services/listings');
const wallet = require('../../backend/services/wallet');
const referrals = require('../../backend/services/referrals');
const support = require('../../backend/services/support');
const bulk = require('../../backend/services/bulk');
const { esc } = require('../../backend/services/telegram');
const mediaSvc = require('../../backend/services/media');

// In-memory conversation state (single instance). For multi-instance deploys move this to Redis.
const state = new Map();

const MAIN = Markup.keyboard([
  ['Sell Services', 'My Listings'], ['My Services', 'Balance'], ['Payout', 'My Referrals'],
  ['Notifications', 'Support'], ['Tutorials', 'Profile'], ['Settings', 'Open Website'],
]).resize();

const fmtListing = (l) => `<b>${esc(l.listing_code)}</b> · ${esc(l.service_name)}${l.contact_email ? " · " + esc(l.contact_email) : ""}\nStatus: ${esc(l.status)} · ${l.price}${l.rejection_reason ? `\nReason: ${esc(l.rejection_reason)}` : ''}`;

function createBot() {
  const bot = new Telegraf(config.bots.sellerToken);

  // gate: linked + not banned + channel membership
  async function gate(ctx, next) {
    if (!ctx.from) return;
    const text = ctx.message && ctx.message.text;
    if (text && (text.startsWith('/start') || text.startsWith('/link'))) return next();
    if (ctx.callbackQuery && ctx.callbackQuery.data === 'verify_membership') return next();
    const u = await common.linkedUser(ctx);
    if (!u) return ctx.reply('Please link your FINZO CLOUD account first. Log in on the website, open Profile → Connected Telegram Account, generate a code, then send /link CODE here.', Markup.inlineKeyboard([[Markup.button.url('Open Website', config.websiteUrl)]]));
    if (u.status !== 'active') return ctx.reply(`Your account is ${u.status}. Contact support.`);
    const m = await common.checkMembership(ctx);
    if (!m.ok) {
      const rows = m.missing.map((c) => [Markup.button.url(`Join ${c.title}`, c.url)]);
      rows.push([Markup.button.callback('Verify Membership', 'verify_membership')]);
      return ctx.reply('Please join the required channel(s), then tap Verify Membership.' + (m.errors.length ? '\n(Some channels could not be checked: make sure the bot is an admin there.)' : ''), Markup.inlineKeyboard(rows));
    }
    ctx.state.user = u; return next();
  }

  bot.start(async (ctx) => {
    const payload = (ctx.startPayload || '').trim();
    if (payload.startsWith('ref_')) state.set(`ref:${ctx.from.id}`, payload.slice(4));
    const u = await common.linkedUser(ctx);
    if (u) return ctx.reply(`${await db.getSetting('bot_welcome_message', 'Welcome to FINZO CLOUD.')}\nWelcome back, ${u.full_name}.`, MAIN);
    await ctx.reply('Welcome to FINZO CLOUD. To use the bot, link your website account: log in at the website → Profile → Connected Telegram Account → generate a code, then send /link CODE here.', Markup.inlineKeyboard([[Markup.button.url('Open Website', config.websiteUrl + (state.get(`ref:${ctx.from.id}`) ? `/#/register?ref=${state.get(`ref:${ctx.from.id}`)}` : ''))]]));
  });
  bot.command('link', async (ctx) => {
    const r = await common.linkWithCode(ctx, ctx.message.text.split(/\s+/)[1]);
    if (!r.ok) return ctx.reply(r.error);
    return ctx.reply('Account linked.', MAIN);
  });
  bot.use(gate);

  bot.action('verify_membership', async (ctx) => {
    await ctx.answerCbQuery();
    const m = await common.checkMembership(ctx);
    if (m.ok) return ctx.reply('Membership verified.', MAIN);
    return ctx.reply('Still missing: ' + m.missing.map((c) => c.title).join(', '));
  });

  // ---------- Sell ----------
  bot.hears('Sell Services', (ctx) => ctx.reply('How do you want to sell?', Markup.inlineKeyboard([
    [Markup.button.callback('Sell Through Bot (single)', 'sell_single')],
    [Markup.button.callback('Bulk Submission (text)', 'sell_bulk')],
    [Markup.button.url('Sell Through Website', config.websiteUrl + '/#/sell')],
  ])));

  bot.action('sell_single', async (ctx) => {
    await ctx.answerCbQuery();
    const cats = (await db.query('SELECT category_code, category_name, base_price FROM pricing_rules WHERE active AND (active_from IS NULL OR active_from<=now()) AND (active_until IS NULL OR active_until>=now()) ORDER BY category_name')).rows;
    const ex = await db.getSetting('example_instructions', '');
    const examples = (await db.query(`SELECT title, body, media_url, media_path, media_type FROM tutorials WHERE kind='example' AND published ORDER BY created_at`)).rows;
    state.set(ctx.from.id, { step: 'category', data: {} });
    await ctx.reply(`<b>Example & instructions</b>\n${esc(ex)}`, { parse_mode: 'HTML' });
    for (const e of examples) {
      const caption = `${e.title}\n${e.body || ''}`.slice(0, 1000);
      try {
        if (e.media_path) await ctx.replyWithPhoto({ source: mediaSvc.fileFor(e.media_path) }, { caption });
        else await ctx.reply(`${caption}${e.media_url ? `\n${e.media_url}` : ''}`);
      } catch (err) { await ctx.reply(caption); }
    }
    if (!cats.length) return ctx.reply('No categories are open for submission right now.');
    await ctx.reply('Choose a service category:', Markup.inlineKeyboard(cats.map((c) => [Markup.button.callback(`${c.category_name} (from ${c.base_price})`, `cat:${c.category_code}`)])));
  });

  bot.action(/^cat:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const s = state.get(ctx.from.id); if (!s) return;
    s.data.category = ctx.match[1]; s.step = 'photo';
    await ctx.reply('Step 1: send ONE screenshot (as a photo). Do not include passwords, keys or OTPs.');
  });

  bot.on('photo', async (ctx) => {
    const s = state.get(ctx.from.id);
    if (!s || s.step !== 'photo') return ctx.reply('Start with Sell Services first.');
    if (ctx.message.media_group_id) return ctx.reply('Only ONE screenshot is allowed. Please send a single photo.');
    const p = ctx.message.photo[ctx.message.photo.length - 1];
    const link = await ctx.telegram.getFileLink(p.file_id);
    const buf = Buffer.from(await (await fetch(link.href)).arrayBuffer());
    try { listings.validateScreenshot(buf, 'image/jpeg', Number(await db.getSetting('max_screenshot_mb', 5))); } catch (e) { return ctx.reply(e.message); }
    s.data.screenshot = { buffer: buf, mime: 'image/jpeg' }; s.step = 'email';
    await ctx.reply('Step 2: enter your own email address.');
  });

  bot.action('surname_video', async (ctx) => {
    await ctx.answerCbQuery();
    const t = (await db.query(`SELECT title,body,media_url,media_path FROM tutorials WHERE kind='surname_video' AND published ORDER BY created_at DESC LIMIT 1`)).rows[0];
    if (!t || (!t.media_path && !t.media_url)) return ctx.reply('The surname tutorial video is not available yet.');
    const caption = [t.title, t.body].filter(Boolean).join('\n').slice(0, 1000);
    try {
      if (t.media_path) await ctx.replyWithVideo({ source: mediaSvc.fileFor(t.media_path) }, { caption });
      else await ctx.reply(`${caption}\n${t.media_url}`);
    } catch (e) { await ctx.reply(`The video could not be sent here. Watch it on the website: ${config.websiteUrl}/#/sell`); }
  });

  const SURNAME_KB = Markup.inlineKeyboard([[Markup.button.callback('How to Find Your Surname?', 'surname_video')]]);

  bot.on('text', async (ctx, next) => {
    const s = state.get(ctx.from.id);
    const text = ctx.message.text.trim();
    if (!s) return next();
    if (s.step === 'email') {
      if (!bulk.EMAIL_RE.test(text)) return ctx.reply('That does not look like a valid email address. Try again.');
      s.data.email = text.toLowerCase(); s.step = 'first_name';
      return ctx.reply('Step 3: enter your own first name.');
    }
    if (s.step === 'first_name') {
      if (!bulk.NAME_RE.test(text)) return ctx.reply('Please enter a valid first name (letters only).');
      s.data.firstName = text; s.step = 'surname';
      return ctx.reply('Step 4: enter your own surname. Not sure where to find it? Watch the short video, or just type your surname.', SURNAME_KB);
    }
    if (s.step === 'surname') {
      if (!bulk.NAME_RE.test(text)) return ctx.reply('Please enter a valid surname (letters only).', SURNAME_KB);
      s.data.surname = text; s.step = 'date';
      return ctx.reply('Step 5: service creation date (YYYY-MM-DD) or send "skip".');
    }
    if (s.step === 'date') {
      s.data.date = /^skip$/i.test(text) ? null : text;
      const q = await listings.quote(s.data.category, s.data.date);
      if (!q.eligible) { s.step = 'date'; return ctx.reply(`Not eligible: ${q.reason}. Send another date or "skip".`); }
      s.data.price = q.price; s.step = 'confirm';
      const rules = (q.snapshot.eligibility_rules || []).map((r) => `• ${esc(r)}`).join('\n') || 'None';
      return ctx.reply(`<b>Preview</b>\nCategory: ${esc(s.data.category)}\nEmail: ${esc(s.data.email)}\nFirst name: ${esc(s.data.firstName)}\nSurname: ${esc(s.data.surname)}\nDate: ${esc(s.data.date || 'n/a')}\nScreenshot: attached\nEligibility rules:\n${rules}\nPrice: <b>${q.price}</b>`, {
        parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('Confirm Submission', 'sell_confirm')], [Markup.button.callback('Edit', 'sell_single'), Markup.button.callback('Cancel', 'sell_cancel')]]),
      });
    }
    if (s.step === 'bulk') {
      const existing = new Set((await db.query(`SELECT fingerprint FROM listings WHERE status<>'rejected'`)).rows.map((r) => r.fingerprint));
      const v = bulk.validateRows(bulk.parseRows(text), await listings.activeRules(), existing);
      s.bulk = v;
      const bad = v.invalid.slice(0, 5).map((r) => `row ${r.row}: ${r.errors.join(', ')}`).join('\n');
      return ctx.reply(`Valid: ${v.summary.valid} · Invalid: ${v.summary.invalid}${bad ? `\n${bad}` : ''}`, v.valid.length ? Markup.inlineKeyboard([[Markup.button.callback(`Submit ${v.valid.length} valid`, 'bulk_confirm'), Markup.button.callback('Cancel', 'sell_cancel')]]) : undefined);
    }
    return next();
  });

  bot.action('sell_cancel', async (ctx) => { await ctx.answerCbQuery(); state.delete(ctx.from.id); ctx.reply('Cancelled.', MAIN); });
  bot.action('sell_confirm', async (ctx) => {
    await ctx.answerCbQuery(); const s = state.get(ctx.from.id);
    if (!s || s.step !== 'confirm') return;
    state.delete(ctx.from.id); // prevents double submission on repeated taps
    try {
      const l = await listings.createListing(ctx.state.user.id, { categoryCode: s.data.category, email: s.data.email, firstName: s.data.firstName, surname: s.data.surname, serviceDate: s.data.date, screenshot: s.data.screenshot, source: 'bot' });
      await ctx.reply(`Submitted: <b>${l.listing_code}</b> — pending review.`, { parse_mode: 'HTML', ...MAIN });
    } catch (e) { await ctx.reply(`Could not submit: ${e.message}`, MAIN); }
  });
  bot.action('sell_bulk', async (ctx) => {
    await ctx.answerCbQuery(); state.set(ctx.from.id, { step: 'bulk' });
    const cats = (await db.query('SELECT category_code FROM pricing_rules WHERE active')).rows.map((r) => r.category_code).join(', ');
    ctx.reply(`Send rows, one per line:\ncategory_code,email,first_name,surname,YYYY-MM-DD(optional),description(optional)\n\nCategories: ${cats}\nA CSV template is available on the website (Bulk Submission).`);
  });
  bot.action('bulk_confirm', async (ctx) => {
    await ctx.answerCbQuery(); const s = state.get(ctx.from.id); if (!s || !s.bulk) return;
    state.delete(ctx.from.id);
    const r = await listings.bulkCreate(ctx.state.user.id, s.bulk.valid, require('crypto').randomUUID());
    ctx.reply(`Created ${r.created.length}, failed ${r.failed.length}.`, MAIN);
  });

  // ---------- Listings ----------
  async function showListings(ctx, status, page = 1) {
    const r = await listings.listForUser(ctx.state.user.id, { status, page, pageSize: 5 });
    if (!r.rows.length) return ctx.reply('No listings yet.');
    const nav = [];
    if (page > 1) nav.push(Markup.button.callback('Prev', `lst:${status || 'all'}:${page - 1}`));
    if (page * 5 < r.total) nav.push(Markup.button.callback('Next', `lst:${status || 'all'}:${page + 1}`));
    return ctx.reply(r.rows.map(fmtListing).join('\n\n'), { parse_mode: 'HTML', ...Markup.inlineKeyboard([
      [Markup.button.callback('All', 'lst:all:1'), Markup.button.callback('Pending', 'lst:pending:1'), Markup.button.callback('Approved', 'lst:approved:1')],
      [Markup.button.callback('Rejected', 'lst:rejected:1'), Markup.button.callback('Paid', 'lst:paid:1')], nav]) });
  }
  bot.hears(['My Listings', 'My Services'], (ctx) => showListings(ctx));
  bot.action(/^lst:(\w+):(\d+)$/, async (ctx) => { await ctx.answerCbQuery(); await showListings(ctx, ctx.match[1] === 'all' ? null : ctx.match[1], Number(ctx.match[2])); });

  // ---------- Wallet / payout ----------
  bot.hears('Balance', async (ctx) => {
    const w = await wallet.getWallet(ctx.state.user.id);
    ctx.reply(`<b>Wallet</b>\nAvailable: ${w.available}\nHold: ${w.hold}\nWithdrawn: ${w.withdrawn}\nPending withdrawals: ${w.pending_withdrawals}\nLifetime: ${w.lifetime}`, { parse_mode: 'HTML' });
  });
  bot.hears('Payout', async (ctx) => {
    const accts = (await db.query('SELECT id,masked FROM bank_accounts WHERE user_id=$1', [ctx.state.user.id])).rows;
    const min = await db.getSetting('min_withdrawal'); const fee = await db.getSetting('withdrawal_fee');
    if (!accts.length) return ctx.reply('Add a bank/UPI payout account on the website (Payout page) first.', Markup.inlineKeyboard([[Markup.button.url('Open Payout page', config.websiteUrl + '/#/payout')]]));
    ctx.reply(`Choose payout account. Minimum ${min}, fee ${fee}.`, Markup.inlineKeyboard(accts.map((a) => [Markup.button.callback(a.masked, `wd:${a.id}`)])));
  });
  bot.action(/^wd:(.+)$/, async (ctx) => { await ctx.answerCbQuery(); state.set(ctx.from.id, { step: 'wd_amount', acct: ctx.match[1] }); ctx.reply('Enter the amount to withdraw:'); });
  bot.on('text', async (ctx, next) => {
    const s = state.get(ctx.from.id);
    if (!s || s.step !== 'wd_amount') return next();
    state.delete(ctx.from.id);
    try {
      const w = await wallet.requestWithdrawal(ctx.state.user.id, s.acct, ctx.message.text, `bot:${ctx.from.id}:${ctx.message.message_id}`);
      ctx.reply(`Withdrawal ${w.withdrawal_code} requested.`);
    } catch (e) { ctx.reply(e.message); }
  });

  // ---------- Referrals / notifications / support / misc ----------
  bot.hears('My Referrals', async (ctx) => {
    const s = await referrals.stats(ctx.state.user.id);
    const link = config.bots.sellerUsername ? `https://t.me/${config.bots.sellerUsername}?start=ref_${s.code}` : `${config.websiteUrl}/#/register?ref=${s.code}`;
    ctx.reply(`Referrals: ${s.total} (qualified ${s.qualified})\nRewards paid: ${s.paid_rewards}\nLink: ${link}`);
  });
  bot.hears('Notifications', async (ctx) => {
    const r = (await db.query('SELECT title,body,created_at FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 8', [ctx.state.user.id])).rows;
    ctx.reply(r.length ? r.map((n) => `<b>${esc(n.title)}</b>\n${esc(n.body || '')}`).join('\n\n') : 'No notifications.', { parse_mode: 'HTML' });
    await db.query('UPDATE notifications SET read=true WHERE user_id=$1', [ctx.state.user.id]);
  });
  bot.hears('Support', (ctx) => ctx.reply('Support runs in our support bot, using the same account.', config.bots.supportUsername ? Markup.inlineKeyboard([[Markup.button.url('Open Support Bot', `https://t.me/${config.bots.supportUsername}`)]]) : undefined));
  bot.hears('Tutorials', async (ctx) => {
    const r = (await db.query(`SELECT t.title,t.body,t.media_url,c.name FROM tutorials t LEFT JOIN tutorial_categories c ON c.id=t.category_id WHERE t.published AND t.kind='tutorial' ORDER BY c.sort_order LIMIT 15`)).rows;
    ctx.reply(r.length ? r.map((t) => `<b>${esc(t.name || '')}: ${esc(t.title)}</b>\n${esc((t.body || '').slice(0, 300))}${t.media_url ? `\n${esc(t.media_url)}` : ''}`).join('\n\n') : 'No tutorials yet.', { parse_mode: 'HTML' });
  });
  bot.hears('Profile', (ctx) => ctx.reply(`Name: ${ctx.state.user.full_name}\nEmail: ${ctx.state.user.email}`));
  bot.hears('Settings', async (ctx) => {
    const p = (await db.query('SELECT website,telegram,email FROM notification_preferences WHERE user_id=$1', [ctx.state.user.id])).rows[0];
    ctx.reply('Notification settings (tap to toggle):', Markup.inlineKeyboard([[Markup.button.callback(`Telegram: ${p.telegram ? 'ON' : 'OFF'}`, 'tog:telegram')], [Markup.button.callback(`Email: ${p.email ? 'ON' : 'OFF'}`, 'tog:email')], [Markup.button.callback(`Website: ${p.website ? 'ON' : 'OFF'}`, 'tog:website')]]));
  });
  bot.action(/^tog:(telegram|email|website)$/, async (ctx) => {
    const col = ctx.match[1]; // whitelisted by regex
    await db.query(`UPDATE notification_preferences SET ${col}=NOT ${col} WHERE user_id=$1`, [ctx.state.user.id]);
    await ctx.answerCbQuery('Updated');
  });
  bot.hears('Open Website', (ctx) => ctx.reply('FINZO CLOUD website / Mini App:', Markup.inlineKeyboard([[Markup.button.webApp('Open Mini App', config.websiteUrl)]])));

  bot.catch((e, ctx) => { console.error('[seller]', e); ctx.reply('Something went wrong. Please try again.').catch(() => {}); });
  return bot;
}

function start(app) {
  const bot = createBot();
  let handle = null;
  common.launch(bot, 'seller', app, config.bots.sellerToken).then((h) => { handle = h; }).catch((e) => console.error('[seller] launch failed', e.message));
  return { stop: async (sig) => handle && handle.stop(sig) };
}
module.exports = { createBot, start };
