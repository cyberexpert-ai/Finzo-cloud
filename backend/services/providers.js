'use strict';
// Admin-configured external providers (gift card supplier, automatic payout, UPI name lookup).
// The admin supplies the base URL, endpoint paths and API key. The key is stored encrypted and is never returned by the API.
// There is no built-in provider: each supplier has its own API, so paths and JSON field names are configurable.
const dns = require('dns').promises;
const net = require('net');
const db = require('../db');
const { encrypt, decrypt } = require('./crypto');
const KINDS = ['giftcard', 'payout', 'upi_verify'];
const allowPrivate = () => process.env.ALLOW_PRIVATE_PROVIDER_HOSTS === 'true';

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === '::1' || x === '::' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || x.startsWith('::ffff:127.') || x.startsWith('::ffff:10.') || x.startsWith('::ffff:192.168.');
}
async function assertSafeUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error('Provider URL is not valid'); }
  if (u.protocol !== 'https:' && !(allowPrivate() && u.protocol === 'http:')) throw new Error('Provider URL must start with https://');
  if (u.username || u.password) throw new Error('Provider URL must not contain credentials');
  if (!allowPrivate()) {
    const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('Provider host is not allowed');
  }
  return u;
}
const getPath = (obj, p) => (p ? String(p).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj) : undefined);

async function getConfig(kind) {
  if (!KINDS.includes(kind)) throw new Error('Unknown provider kind');
  const r = (await db.query('SELECT * FROM provider_configs WHERE kind=$1', [kind])).rows[0];
  return r || { kind, name: 'custom', base_url: '', encrypted_key: null, config: {}, enabled: false };
}
async function publicConfig(kind) {
  const c = await getConfig(kind);
  return { kind, name: c.name, base_url: c.base_url, enabled: c.enabled, has_key: Boolean(c.encrypted_key), config: c.config || {} };
}
async function isEnabled(kind) { const c = await getConfig(kind); return Boolean(c.enabled && c.base_url); }

async function saveConfig(kind, { name, base_url, api_key, config, enabled }) {
  const cur = await getConfig(kind);
  const url = String(base_url ?? cur.base_url ?? '').trim().replace(/\/+$/, '');
  if (url) await assertSafeUrl(url);
  const cfg = config && typeof config === 'object' ? config : cur.config || {};
  const clean = {
    paths: Object.fromEntries(Object.entries(cfg.paths || {}).filter(([, v]) => /^\/[\w\-./{}]*$/.test(String(v))).slice(0, 10)),
    auth_header: /^[A-Za-z0-9-]{1,40}$/.test(cfg.auth_header || '') ? cfg.auth_header : 'Authorization',
    auth_prefix: typeof cfg.auth_prefix === 'string' ? cfg.auth_prefix.slice(0, 20) : 'Bearer ',
    map: Object.fromEntries(Object.entries(cfg.map || {}).filter(([, v]) => /^[\w.\-]{0,60}$/.test(String(v))).slice(0, 12)),
  };
  const enc = api_key ? encrypt({ k: String(api_key) }) : cur.encrypted_key;
  if (enabled && (!url || !enc)) throw new Error('Set the URL and API key before enabling');
  await db.query(`INSERT INTO provider_configs(kind,name,base_url,encrypted_key,config,enabled,updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())
    ON CONFLICT (kind) DO UPDATE SET name=$2, base_url=$3, encrypted_key=$4, config=$5, enabled=$6, updated_at=now()`,
  [kind, String(name || cur.name || 'custom').slice(0, 40), url, enc, clean, Boolean(enabled)]);
  return publicConfig(kind);
}

/** POST JSON to the configured endpoint for `op`; returns the parsed JSON response. */
async function callJson(kind, op, payload) {
  const c = await getConfig(kind);
  if (!c.enabled || !c.base_url) throw new Error('Provider is not enabled');
  const p = (c.config.paths || {})[op];
  if (!p) throw new Error(`Provider path for "${op}" is not set`);
  const key = c.encrypted_key ? decrypt(c.encrypted_key).k : '';
  const full = `${c.base_url}${p}`;
  await assertSafeUrl(full);
  const res = await fetch(full, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', [c.config.auth_header || 'Authorization']: `${c.config.auth_prefix ?? 'Bearer '}${key}` },
    body: JSON.stringify(payload),
  });
  const text = (await res.text()).slice(0, 200000);
  let json; try { json = JSON.parse(text); } catch { json = null; }
  if (!res.ok) throw new Error(`Provider responded ${res.status}`);
  if (!json || typeof json !== 'object') throw new Error('Provider returned a non-JSON response');
  return json;
}
const mapped = (c, json, key, fallback) => getPath(json, (c.config.map || {})[key] || fallback);

module.exports = { KINDS, getConfig, publicConfig, saveConfig, isEnabled, callJson, mapped, getPath, assertSafeUrl, isPrivateIp };
