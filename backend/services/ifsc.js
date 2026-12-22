'use strict';
// Optional IFSC directory lookup (public Razorpay IFSC API). Best effort: if the directory is unreachable we fall back to the format check only.
async function lookup(ifsc) {
  const code = String(ifsc || '').trim().toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) return { valid: false, reason: 'Invalid IFSC format' };
  if (process.env.IFSC_LOOKUP === 'off' || typeof fetch !== 'function') return { valid: true, checked: false };
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(`https://ifsc.razorpay.com/${encodeURIComponent(code)}`, { signal: ctl.signal });
    clearTimeout(t);
    if (res.status === 404) return { valid: false, reason: 'IFSC code not found' };
    if (!res.ok) return { valid: true, checked: false };
    const j = await res.json();
    return { valid: true, checked: true, bank: j.BANK || null, branch: j.BRANCH || null, city: j.CITY || null };
  } catch (_) { return { valid: true, checked: false }; }
}
module.exports = { lookup };
