'use strict';
const { Telegraf, Markup } = require('telegraf');
const config = require('../../config');
const db = require('../../backend/db');
const common = require('../common');
const support = require('../../backend/services/support');
const { esc } = require('../../backend/services/telegram');

const state = new Map();
const MAIN = Markup.keyboard([
  ['My Tickets', 'Create Support Ticket'], ['My Listings', 'Payment Issues'], ['Withdrawal Issues', 'Account Issues'],
  ['Transaction History', 'Contact Admin'], ['Help Center', 'Back to Main Menu'],
]).resize();
const CAT_LABEL = { listing: 'Listing Problem', payment: 'Payment Problem', withdrawal: 'Withdrawal Problem', account: 'Account Problem', technical: 'Technical Problem', other: 'Other' };

function createBot() {
  const bot = new Telegraf(config.bots.supportToken);

  bot.start(async (ctx) => {
    const u = await common.linkedUser(ctx);
    if (!u) return ctx.reply('Link your account first: website → Profile → Connected Telegram Account → generate code, then /link CODE here.');
    ctx.reply(`${await db.getSetting('support_welcome_message', 'Welcome to FINZO CLOUD Support.')}\nSupport for ${u.full_name}. Choose an option:`, MAIN);
  });
  bot.command('link', async (ctx) => {
    const r = await common.linkWithCode(ctx, ctx.message.text.split(/\s+/)[1]);
    ctx.reply(r.ok ? 'Account linked.' : r.error, r.ok ? MAIN : undefined);
  });
  bot.use(async (ctx, next) => {
    const u = ctx.from && await common.linkedUser(ctx);
    if (!u) return ctx.reply('Please /start and link your account first.');
    if (u.status === 'banned') return ctx.reply('Account banned.');
    ctx.state.user = u; return next();
  });

  async function ticketList(ctx) {
    const t = await support.listTickets(ctx.state.user.id);
    if (!t.length) return ctx.reply('You have no tickets.');
    ctx.reply('Your tickets:', Markup.inlineKeyboard(t.slice(0, 10).map((x) => [Markup.button.callback(`${x.ticket_code} · ${x.status}${Number(x.unread) ? ` · ${x.unread} new` : ''}`, `tk:${x.ticket_code}`)])));
  }
  bot.hears('My Tickets', ticketList);

  bot.action(/^tk:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const t = await support.getTicket(ctx.state.user.id, ctx.match[1]);
    if (!t) return ctx.reply('Ticket not found.');
    const msgs = t.messages.slice(-8).map((m) => `${m.sender === 'admin' ? 'Support' : 'You'}: ${esc(m.body)}`).join('\n\n');
    ctx.reply(`<b>${t.ticket_code}</b> · ${t.status}\n${esc(t.subject)}\n\n${msgs}`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('Reply', `rp:${t.ticket_code}`)]]) });
  });
  bot.action(/^rp:(\w+)$/, async (ctx) => { await ctx.answerCbQuery(); state.set(ctx.from.id, { step: 'reply', code: ctx.match[1] }); ctx.reply('Type your reply:'); });

  // Create ticket: category -> subject -> message. Related listing/withdrawal attached automatically when started from those menus.
  const startCreate = (ctx, category = null, extra = {}) => {
    state.set(ctx.from.id, { step: category ? 'subject' : 'category', category, ...extra });
    if (category) return ctx.reply('Enter a short subject:');
    ctx.reply('Choose a category:', Markup.inlineKeyboard(Object.entries(CAT_LABEL).map(([k, v]) => [Markup.button.callback(v, `cc:${k}`)])));
  };
  bot.hears(['Create Support Ticket', 'Contact Admin'], (ctx) => startCreate(ctx));
  bot.action(/^cc:(\w+)$/, async (ctx) => { await ctx.answerCbQuery(); const s = state.get(ctx.from.id) || {}; state.set(ctx.from.id, { ...s, step: 'subject', category: ctx.match[1] }); ctx.reply('Enter a short subject:'); });

  bot.hears('My Listings', async (ctx) => {
    const c = await support.context(ctx.state.user.id);
    const all = (await db.query('SELECT id,listing_code,status,price FROM listings WHERE user_id=$1 ORDER BY created_at DESC LIMIT 5', [ctx.state.user.id])).rows;
    let out = '<b>Your latest listings</b>\n' + (all.map((l) => `${l.listing_code} · ${l.status} · ${l.price}`).join('\n') || 'None');
    if (c.rejected.length) out += '\n\n<b>Rejected</b>\n' + c.rejected.map((l) => `${l.listing_code}\nReason: ${esc(l.rejection_reason)}\nSubmitted: ${l.created_at.toISOString().slice(0, 10)} · Status: ${l.status}`).join('\n\n');
    await ctx.reply(out, { parse_mode: 'HTML', ...(c.rejected.length ? Markup.inlineKeyboard(c.rejected.map((l) => [Markup.button.callback(`Appeal ${l.listing_code}`, `appeal:${l.id}`)])) : {}) });
  });
  bot.action(/^appeal:(.+)$/, async (ctx) => { await ctx.answerCbQuery(); startCreate(ctx, 'listing', { listingId: ctx.match[1], subject: 'Listing appeal' }); state.get(ctx.from.id).step = 'body'; ctx.reply('Explain why this listing should be reviewed again:'); });

  bot.hears('Payment Issues', async (ctx) => {
    const c = await support.context(ctx.state.user.id);
    const txt = c.payments.length ? c.payments.map((p) => `Txn ${p.txn_code} · ${p.listing_code || '-'}\nAmount ${p.amount} · ${p.status}${p.reference ? ` · Ref ${esc(p.reference)}` : ''}\n${p.created_at.toISOString().slice(0, 10)}`).join('\n\n') : 'No payments yet.';
    ctx.reply(`<b>Recent payments</b>\n${txt}`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('Report a payment problem', 'cc:payment')]]) });
  });
  bot.hears('Withdrawal Issues', async (ctx) => {
    const c = await support.context(ctx.state.user.id);
    const txt = c.withdrawals.length ? c.withdrawals.map((w) => `${w.withdrawal_code} · ${w.amount} · ${w.status}\n${w.status === 'rejected' ? `Reason: ${esc(w.rejection_reason)}` : ''}${w.status === 'paid' ? `Paid to ${esc(w.masked)} (${esc(w.holder_name)}) · Ref ${esc(w.payment_reference)}` : ''}`.trim()).join('\n\n') : 'No withdrawals yet.';
    ctx.reply(`<b>Recent withdrawals</b>\n${txt}`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([[Markup.button.callback('Report a withdrawal problem', 'cc:withdrawal')]]) });
  });
  bot.hears('Account Issues', (ctx) => startCreate(ctx, 'account'));
  bot.hears('Transaction History', async (ctx) => {
    const r = (await db.query('SELECT txn_code,type,amount,created_at FROM transactions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 10', [ctx.state.user.id])).rows;
    ctx.reply(r.length ? r.map((t) => `${t.txn_code} · ${t.type} · ${t.amount} · ${t.created_at.toISOString().slice(0, 10)}`).join('\n') : 'No transactions.');
  });
  bot.hears('Help Center', async (ctx) => {
    const r = (await db.query(`SELECT title,body FROM tutorials WHERE kind='help' AND published ORDER BY created_at LIMIT 10`)).rows;
    ctx.reply(r.length ? r.map((h) => `<b>${esc(h.title)}</b>\n${esc((h.body || '').slice(0, 400))}`).join('\n\n') : 'Help articles coming soon.', { parse_mode: 'HTML' });
  });
  bot.hears('Back to Main Menu', (ctx) => ctx.reply('Main menu', MAIN));

  bot.on('text', async (ctx) => {
    const s = state.get(ctx.from.id);
    const text = ctx.message.text.trim();
    if (!s) return ctx.reply('Choose an option from the menu.', MAIN);
    try {
      if (s.step === 'reply') { state.delete(ctx.from.id); await support.userReply(ctx.state.user.id, s.code, text, 'telegram'); return ctx.reply('Reply sent.'); }
      if (s.step === 'subject') { s.subject = text; s.step = 'body'; return ctx.reply('Describe your problem:'); }
      if (s.step === 'body') {
        state.delete(ctx.from.id);
        const t = await support.createTicket(ctx.state.user.id, { category: s.category || 'other', subject: s.subject || 'Support request', body: text, listingId: s.listingId, source: 'telegram' });
        return ctx.reply(`Ticket ${t.ticket_code} created. It is also visible on the website.`, MAIN);
      }
    } catch (e) { state.delete(ctx.from.id); return ctx.reply(e.message); }
  });

  bot.catch((e, ctx) => { console.error('[support]', e); ctx.reply('Something went wrong.').catch(() => {}); });
  return bot;
}

function start(app) {
  const bot = createBot();
  let handle = null;
  common.launch(bot, 'support', app, config.bots.supportToken).then((h) => { handle = h; }).catch((e) => console.error('[support] launch failed', e.message));
  return { stop: async (sig) => handle && handle.stop(sig) };
}
module.exports = { createBot, start };
