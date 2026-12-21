'use strict';
// Feature flags (website sections AND bot commands share the same keys) and GST maths.
const db = require('../db');

const FEATURE_DEFAULTS = {
  sell: true, bulk: true, mylistings: true, balance: true, payout: true, withdrawals: true, giftcards: true,
  referrals: true, notifications: true, support: true, livechat: true, tutorials: true, profile: true, settings: true, website: true,
};
const FEATURE_LABELS = {
  sell: 'Sell services', bulk: 'Bulk submission', mylistings: 'My listings / services', balance: 'Balance / wallet', payout: 'Payout accounts',
  withdrawals: 'Withdrawals', giftcards: 'Gift cards', referrals: 'Referrals', notifications: 'Notifications', support: 'Support tickets',
  livechat: 'Live chat', tutorials: 'Tutorials', profile: 'Profile', settings: 'Settings', website: 'Open website button',
};

async function getFeatures() {
  const saved = await db.getSetting('features', {});
  return { ...FEATURE_DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
}
async function isEnabled(key) { return (await getFeatures())[key] !== false; }

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
/** GST is a percentage taken from the amount (withdrawals) or added on top (gift cards); both use the same rounding. */
function gstOf(amount, percent) {
  const p = Number(percent);
  if (!(p > 0) || !(Number(amount) > 0)) return 0;
  return round2((Number(amount) * p) / 100);
}
async function gstSettings() {
  return {
    percent: Number(await db.getSetting('gst_percent', 0)) || 0,
    onWithdrawal: (await db.getSetting('gst_on_withdrawal', true)) !== false,
    onGiftCard: (await db.getSetting('gst_on_giftcard', true)) !== false,
  };
}

module.exports = { FEATURE_DEFAULTS, FEATURE_LABELS, getFeatures, isEnabled, gstOf, gstSettings, round2 };
