'use strict';
// Server-rendered entry pages: landing (/), the app shell (/app) and legal pages (/legal/*). The configured site name is injected everywhere.
const fs = require('fs');
const path = require('path');
const router = require('express').Router();
const db = require('../db');
const brand = require('../services/brand');
const { renderBody, escHtml } = require('../services/legalPages');

const PUB = path.join(__dirname, '..', '..', 'frontend', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function inject(html) {
  const b = await brand.get();
  return brand.apply(html, b.name).replace(/\{\{LOGO\}\}/g, b.logo).replace(/\{\{FAVICON\}\}/g, b.favicon).replace(/\{\{NAME\}\}/g, escHtml(b.name)).replace(/\{\{OG\}\}/g, b.ogImage);
}

router.get('/', wrap(async (_req, res) => { res.set('Cache-Control', 'no-cache').type('html').send(await inject(read('landing.html'))); }));
router.get('/app', wrap(async (_req, res) => { res.set('Cache-Control', 'no-cache').type('html').send(await inject(read('index.html'))); }));

const shell = (title, inner, b) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(title)} · ${escHtml(b.name)}</title><link rel="icon" href="${escHtml(b.favicon)}"><link rel="stylesheet" href="/css/landing.css"><link rel="stylesheet" href="/css/legal.css"></head>
<body class="legal"><header class="lg-top"><a class="lg-brand" href="/"><img src="${escHtml(b.logo)}" width="28" height="28" alt="">${escHtml(b.name)}</a><nav><a href="/legal">All policies</a><a href="/app#/login" class="lg-btn">Login</a></nav></header>
<main class="lg-main">${inner}</main><footer class="lg-foot">© ${new Date().getFullYear()} ${escHtml(b.name)} · <a href="/">Home</a> · <a href="/legal">Legal</a></footer></body></html>`;

router.get('/legal', wrap(async (_req, res) => {
  const b = await brand.get();
  const rows = (await db.query('SELECT slug,title,summary FROM legal_pages WHERE published ORDER BY sort_order')).rows;
  res.type('html').send(shell('Legal and policies', `<h1>Legal and policies</h1><p class="lead">Everything that governs how ${escHtml(b.name)} works.</p><div class="lg-grid">${rows.map((r) => `<a class="lg-card" href="/legal/${escHtml(r.slug)}"><b>${escHtml(r.title)}</b><span>${escHtml(String(r.summary || '').replace(/\{\{SITE\}\}/g, b.name))}</span></a>`).join('')}</div>`, b));
}));
router.get('/legal/:slug', wrap(async (req, res) => {
  const b = await brand.get();
  const p = (await db.query('SELECT slug,title,body,updated_at FROM legal_pages WHERE slug=$1 AND published', [req.params.slug])).rows[0];
  if (!p) return res.status(404).type('html').send(shell('Not found', '<h1>Page not found</h1><p><a href="/legal">See all policies</a></p>', b));
  res.type('html').send(shell(p.title, `<article><h1>${escHtml(p.title)}</h1><p class="meta">Last updated ${new Date(p.updated_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</p>${renderBody(p.body, b.name)}</article>`, b));
}));
router.get('/robots.txt', (_req, res) => res.type('text/plain').send('User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api\n'));

module.exports = router;
