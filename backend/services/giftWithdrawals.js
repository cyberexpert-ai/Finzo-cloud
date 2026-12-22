'use strict';
// Gift card as a withdrawal method. Funds move available -> hold on request, hold -> withdrawn on completion, hold -> available on reject/refund.
// Every state change is a guarded UPDATE inside one transaction with the wallet row locked, so a request can be paid or refunded exactly once.
// A gift card is "completed" ONLY after the admin typed the codes in (manual) or the provider returned a valid response (automatic).
const db = require('../db');
const wallet = require('./wallet');
const ids = require('./ids');
const providers = require('./providers');
const { encrypt, decrypt } = require('./crypto');
const { notify } = require('./notify');
const { AppError } = wallet;

const DEFAULTS = { enabled: false, min: 100, max: 10000, mode: 'manual', fee_flat: 0, fee_percent: 0 };
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

async function getSettings() {
  const s = { ...DEFAULTS, ...(await db.getSetting('giftcard_withdrawal', {})) };
  return { enabled: Boolean(s.enabled), min: Number(s.min), max: Number(s.max), mode: s.mode === 'automatic' ? 'automatic' : 'manual', fee_flat: Number(s.fee_flat) || 0, fee_percent: Number(s.fee_percent) || 0 };
}
async function saveSettings(b) {
  const min = Number(b.min); const max = Number(b.max); const flat = Number(b.fee_flat || 0); const pct = Number(b.fee_percent || 0);
  if (!(min > 0) || !(max >= min)) throw new AppError('Maximum must be greater than or equal to minimum, and minimum above 0');
  if (flat < 0 || pct < 0 || pct > 50) throw new AppError('Invalid processing fee');
  const v = { enabled: b.enabled === true || b.enabled === 'true', min, max, mode: b.mode === 'automatic' ? 'automatic' : 'manual', fee_flat: flat, fee_percent: pct };
  await db.setSetting('giftcard_withdrawal', v);
  return getSettings();
}
const feeOf = (value, s) => r2(s.fee_flat + (value * s.fee_percent) / 100);

async function options(userId) {
  const s = await getSettings();
  const bal = Number((await db.query('SELECT available FROM wallets WHERE user_id=$1', [userId])).rows[0]?.available || 0);
  const rows = (await db.query(`SELECT id,brand,name,description,price,stock,max_per_order,image_path FROM gift_cards WHERE active AND for_withdrawal AND price>=$1 AND price<=$2 AND (stock IS NULL OR stock>0) ORDER BY sort_order, brand, price`, [s.min, s.max])).rows;
  return { enabled: s.enabled, min: s.min, max: s.max, mode: s.mode, fee_flat: s.fee_flat, fee_percent: s.fee_percent, balance: bal,
    products: rows.map((c) => ({ id: c.id, brand: c.brand, name: c.name, description: c.description, value: Number(c.price), max_per_order: c.max_per_order, image_url: c.image_path ? `/media/${c.image_path}` : null })) };
}

async function quote(productId, qty) {
  const s = await getSettings();
  const p = (await db.query('SELECT * FROM gift_cards WHERE id=$1 AND active AND for_withdrawal', [productId])).rows[0];
  if (!p) throw new AppError('This gift card is not available', 404);
  const q = Number(qty);
  if (!Number.isInteger(q) || q < 1) throw new AppError('Quantity must be a whole number of at least 1');
  if (q > p.max_per_order) throw new AppError(`You can request at most ${p.max_per_order} at a time`);
  const value = r2(Number(p.price) * q);
  if (value < s.min) throw new AppError(`Minimum gift card withdrawal is ${s.min}`);
  if (value > s.max) throw new AppError(`Maximum gift card withdrawal is ${s.max}`);
  const fee = feeOf(value, s);
  return { settings: s, product: p, quantity: q, unit_value: Number(p.price), value, fee, total: r2(value + fee) };
}

async function request(userId, productId, qty, idempotencyKey) {
  const q = await quote(productId, qty);
  if (!q.settings.enabled) throw new AppError('Gift card withdrawal is currently disabled');
  const provider = q.product.provider_id ? await providers.gcGet(q.product.provider_id) : null;
  const auto = q.settings.mode === 'automatic' && provider && provider.enabled;
  const row = await db.tx(async (c) => {
    if (idempotencyKey) {
      const dup = (await c.query('SELECT * FROM gift_withdrawals WHERE user_id=$1 AND idempotency_key=$2', [userId, idempotencyKey])).rows[0];
      if (dup) return { ...dup, duplicate: true };
    }
    const w = await wallet.lockWallet(c, userId);
    if (Number(w.available) < q.total) throw new AppError('Insufficient available balance');
    if (q.product.stock !== null) {
      const st = await c.query('UPDATE gift_cards SET stock=stock-$2, updated_at=now() WHERE id=$1 AND stock>=$2 RETURNING id', [q.product.id, q.quantity]);
      if (!st.rowCount) throw new AppError('Not enough stock');
    }
    const code = ids.mixedId(10);
    const ins = (await c.query(
      `INSERT INTO gift_withdrawals(withdrawal_code,user_id,gift_card_id,provider_id,card_name,quantity,unit_value,value,fee,total,mode,idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [code, userId, q.product.id, auto ? provider.id : null, `${q.product.brand} ${q.product.name}`, q.quantity, q.unit_value, q.value, q.fee, q.total, auto ? 'automatic' : 'manual', idempotencyKey || null])).rows[0];
    await c.query('UPDATE wallets SET available=available-$2, hold=hold+$2, updated_at=now() WHERE user_id=$1', [userId, q.total]);
    await wallet.recordTxn(c, { userId, type: 'giftwd_hold', amount: q.total, reference: code, idempotencyKey: `gwhold:${ins.id}` });
    await notify(userId, 'giftwd_requested', 'Gift card withdrawal requested', `${code}: ${ins.card_name} x${ins.quantity}. ${q.total} was reserved (card value ${q.value}, fee ${q.fee}).`, { dedupeKey: `gw-req:${ins.id}`, q: c });
    return ins;
  });
  if (row.duplicate) return publicRow(row, false);
  if (row.mode === 'automatic') { try { return publicRow(await attemptProvider(row.id, null), false); } catch { /* failure is recorded on the row; admin decides */ } }
  return publicRow((await db.query('SELECT * FROM gift_withdrawals WHERE id=$1', [row.id])).rows[0], false);
}

/** Pull {code, pin} items out of a provider response and validate them strictly. */
function parseItems(cfgRow, json, quantity) {
  const map = (cfgRow.config || {}).map || {};
  const okField = map.success; // optional: admin names the boolean field that confirms success
  if (okField) { const v = providers.getPath(json, okField); if (!(v === true || v === 'true' || v === 1 || v === 'success' || v === 'SUCCESS')) throw new providers.ProviderError('Provider did not confirm success', { status: 200 }); }
  const raw = providers.getPath(json, map.codes || 'codes');
  if (!Array.isArray(raw) || raw.length !== quantity) throw new providers.ProviderError('Provider response did not contain the expected gift card codes', { status: 200 });
  const items = raw.map((x) => (x && typeof x === 'object' ? { code: String(x.code ?? x.number ?? '').trim(), pin: String(x.pin ?? '').trim() } : { code: String(x ?? '').trim(), pin: '' }));
  if (items.some((i) => !i.code || i.code.length > 200 || i.pin.length > 100)) throw new providers.ProviderError('Provider returned an invalid gift card code', { status: 200 });
  const ref = providers.getPath(json, map.ref || 'reference');
  return { items, ref: ref ? String(ref).slice(0, 120) : null };
}

/** Call the provider once for this request. Safe to call again for failed/unknown attempts: the reference (withdrawal code) is the idempotency key. */
async function attemptProvider(id, adminId) {
  const claimed = (await db.query(
    `UPDATE gift_withdrawals SET provider_state='inflight', attempts=attempts+1, status='processing', processed_by=COALESCE($2,processed_by), updated_at=now()
     WHERE id=$1 AND status IN ('pending','processing') AND (provider_state IS NULL OR provider_state IN ('failed','unknown')) AND provider_id IS NOT NULL RETURNING *`, [id, adminId])).rows[0];
  if (!claimed) throw new AppError('This request cannot be sent to the provider now', 409);
  const prov = await providers.gcGet(claimed.provider_id);
  const sku = claimed.gift_card_id ? (await db.query('SELECT provider_sku FROM gift_cards WHERE id=$1', [claimed.gift_card_id])).rows[0]?.provider_sku : null;
  let parsed;
  try {
    if (!prov || !prov.enabled) throw new providers.ProviderError('Provider is disabled');
    const json = await providers.requestJson(prov, 'purchase', { sku, quantity: claimed.quantity, reference: claimed.withdrawal_code },
      { kind: 'giftcard', providerId: prov.id, reference: claimed.withdrawal_code, withdrawalId: claimed.id });
    parsed = parseItems(prov, json, claimed.quantity);
  } catch (e) {
    const unknown = e.outcome === 'timeout';
    await db.query(`UPDATE gift_withdrawals SET provider_state=$2, error=$3, status=$4, updated_at=now() WHERE id=$1 AND status='processing'`,
      [claimed.id, unknown ? 'unknown' : 'failed', String(e.message).slice(0, 300), unknown ? 'processing' : 'pending']);
    throw new AppError(unknown ? 'The provider did not answer in time. Check with the provider before retrying.' : `Provider error: ${e.message}`, 502);
  }
  return complete(claimed.id, parsed.items, { adminId, ref: parsed.ref, state: 'ok' });
}

/** Mark completed. Used by manual entry and by confirmed provider success. Exactly once. */
async function complete(id, items, { adminId = null, ref = null, state = null } = {}) {
  return db.tx(async (c) => {
    const w = (await c.query('SELECT * FROM gift_withdrawals WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!w) throw new AppError('Request not found', 404);
    if (!['pending', 'processing'].includes(w.status)) throw new AppError(`Request is already ${w.status}`, 409);
    if (w.provider_state === 'inflight' && state !== 'ok') throw new AppError('A provider call is in progress for this request', 409);
    if (!Array.isArray(items) || items.length !== w.quantity) throw new AppError(`Expected ${w.quantity} gift card code(s)`);
    await wallet.lockWallet(c, w.user_id);
    await c.query(`UPDATE gift_withdrawals SET status='completed', provider_state=COALESCE($5,provider_state), codes_encrypted=$2, provider_ref=COALESCE($3,provider_ref), error=NULL, processed_by=COALESCE($4,processed_by), completed_at=now(), updated_at=now() WHERE id=$1`,
      [w.id, encrypt({ items }), ref, adminId, state]);
    await c.query('UPDATE wallets SET hold=hold-$2, withdrawn=withdrawn+$2, updated_at=now() WHERE user_id=$1', [w.user_id, w.total]);
    await wallet.recordTxn(c, { userId: w.user_id, type: 'giftwd_paid', amount: w.total, reference: w.withdrawal_code, idempotencyKey: `gwpaid:${w.id}` });
    await notify(w.user_id, 'giftwd_completed', 'Gift card ready', `${w.withdrawal_code}: your ${w.card_name} is ready. Open Gift Card Withdrawal to view the code.`, { dedupeKey: `gw-done:${w.id}`, q: c });
    return (await c.query('SELECT * FROM gift_withdrawals WHERE id=$1', [w.id])).rows[0];
  });
}

/** Release the reserved balance exactly once. finalStatus: 'rejected' | 'refunded'. */
async function release(id, finalStatus, { adminId, reason }) {
  if (!reason || !String(reason).trim()) throw new AppError('A reason is required');
  return db.tx(async (c) => {
    const w = (await c.query('SELECT * FROM gift_withdrawals WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!w) throw new AppError('Request not found', 404);
    if (!['pending', 'processing'].includes(w.status)) throw new AppError(`Request is already ${w.status}`, 409);
    if (w.provider_state === 'inflight') throw new AppError('A provider call is in progress for this request', 409);
    await wallet.lockWallet(c, w.user_id);
    await c.query(`UPDATE gift_withdrawals SET status=$2, rejection_reason=$3, processed_by=$4, updated_at=now() WHERE id=$1`, [w.id, finalStatus, String(reason).slice(0, 300), adminId]);
    await c.query('UPDATE wallets SET hold=hold-$2, available=available+$2, updated_at=now() WHERE user_id=$1', [w.user_id, w.total]);
    await wallet.recordTxn(c, { userId: w.user_id, type: 'giftwd_release', amount: w.total, reference: w.withdrawal_code, idempotencyKey: `gwrel:${w.id}` });
    if (w.gift_card_id) await c.query('UPDATE gift_cards SET stock = CASE WHEN stock IS NULL THEN NULL ELSE stock+$2 END WHERE id=$1', [w.gift_card_id, w.quantity]);
    await notify(w.user_id, 'giftwd_released', finalStatus === 'rejected' ? 'Gift card withdrawal rejected' : 'Gift card withdrawal refunded', `${w.withdrawal_code}: ${w.total} was returned to your balance. Reason: ${String(reason).slice(0, 300)}`, { dedupeKey: `gw-rel:${w.id}`, q: c });
    return (await c.query('SELECT * FROM gift_withdrawals WHERE id=$1', [w.id])).rows[0];
  });
}

/** Admin actions: processing | complete (manual codes) | provider (send to provider / retry) | reject | refund */
async function adminAction(id, action, { adminId, reason, codes }) {
  if (action === 'processing') {
    const r = await db.query(`UPDATE gift_withdrawals SET status='processing', processed_by=$2, updated_at=now() WHERE id=$1 AND status='pending' RETURNING *`, [id, adminId]);
    if (!r.rowCount) throw new AppError('Only pending requests can be set to processing', 409);
    return r.rows[0];
  }
  if (action === 'complete') return complete(id, parseManual(codes), { adminId });
  if (action === 'provider') return attemptProvider(id, adminId);
  if (action === 'reject') return release(id, 'rejected', { adminId, reason });
  if (action === 'refund') return release(id, 'refunded', { adminId, reason });
  throw new AppError('Unknown action');
}
/** codes: array of {code,pin} or text lines "CODE" / "CODE|PIN". */
function parseManual(codes) {
  const arr = Array.isArray(codes) ? codes : String(codes || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [code, pin] = l.split('|'); return { code, pin }; });
  const items = arr.map((x) => ({ code: String(x.code || '').trim(), pin: String(x.pin || '').trim() }));
  if (!items.length || items.some((i) => !i.code || i.code.length > 200 || i.pin.length > 100)) throw new AppError('Enter every gift card code (one per line, optional PIN as CODE|PIN)');
  return items;
}

function publicRow(w, withCodes) {
  const o = { id: w.id, code: w.withdrawal_code, card_name: w.card_name, quantity: w.quantity, value: Number(w.value), fee: Number(w.fee), total: Number(w.total), status: w.status, mode: w.mode, rejection_reason: w.rejection_reason || null, created_at: w.created_at, completed_at: w.completed_at };
  if (withCodes && w.status === 'completed' && w.codes_encrypted) o.items = decrypt(w.codes_encrypted).items;
  return o;
}
async function listForUser(userId) {
  return (await db.query('SELECT * FROM gift_withdrawals WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100', [userId])).rows.map((w) => publicRow(w, true));
}
/** Admin list: never includes codes or PINs. */
async function listForAdmin(status) {
  const ok = ['pending', 'processing', 'completed', 'rejected', 'refunded'].includes(status);
  const rows = (await db.query(`SELECT g.*, u.email, p.name AS provider_name FROM gift_withdrawals g JOIN users u ON u.id=g.user_id LEFT JOIN gift_card_providers p ON p.id=g.provider_id ${ok ? 'WHERE g.status=$1' : ''} ORDER BY g.created_at DESC LIMIT 300`, ok ? [status] : [])).rows;
  return rows.map((g) => ({ ...publicRow(g, false), email: g.email, provider_name: g.provider_name, provider_state: g.provider_state, attempts: g.attempts, error: g.error, provider_ref: g.provider_ref }));
}

module.exports = { getSettings, saveSettings, options, quote, request, adminAction, listForUser, listForAdmin, attemptProvider, complete, release, parseItems, parseManual, feeOf };
