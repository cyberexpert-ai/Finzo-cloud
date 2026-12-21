'use strict';
// Admin additions (loaded after admin.js): branding, GST, feature switches, sounds, listing fields, gift cards, banners, legal pages, exports, bot status.
(function () {
  const q = (s) => document.querySelector(s);
  const qa = (s) => Array.from(document.querySelectorAll(s));
  const fd = (o) => { const f = new FormData(); Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null) f.append(k, v); }); return f; };
  const chk = (id, on) => `<label class="row" style="gap:8px"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} style="width:auto"> <span>`;
  const fail = (e) => alert(e.message || 'Failed');
  let SITE = 'FINZO CLOUD';

  // ---- menu ----
  const add = (group, items) => { const g = MENU.find((m) => m[0] === group); if (g) g[1].push(...items); else MENU.push([group, items]); };
  add('SETTINGS', [['brandset', 'Branding, GST & Switches'], ['sounds', 'Website Sounds'], ['botstatus', 'Bot and Service Status']]);
  add('LISTINGS', [['fields', 'Listing Fields']]);
  add('FINANCE', [['giftcards', 'Gift Cards'], ['giftorders', 'Gift Card Orders']]);
  add('CONTENT', [['legal', 'Legal Pages']]);
  fetch('/api/public/config').then((r) => r.json()).then((c) => { if (c.brand && c.brand.name) SITE = c.brand.name; document.title = `${SITE} Admin`; }).catch(() => {});
  const _shell = shell; shell = function (a, h) { return _shell(a, h).replace('FINZO CLOUD Admin', `${esc(SITE)} Admin`); }; // eslint-disable-line no-global-assign

  // ---- branding / GST / switches ----
  V.brandset = async () => {
    const s = await api('/app-settings'); const st = s.status; const asset = (k, label) => `<div class="card"><b>${label}</b><div>${s.assets[k] ? `<img src="${esc(s.assets[k])}" height="48" alt="">` : '<span>Using the built-in default</span>'}</div><div class="row"><input type="file" class="bf" data-k="${k}" accept="image/*"><button class="sec bu" data-k="${k}">Upload</button>${s.assets[k] ? `<button class="danger br" data-k="${k}">Remove</button>` : ''}</div></div>`;
    return `<h1>Branding, GST and switches</h1>
    <form id="f" class="card"><h2>Name</h2><label>Site name (shown on the website, Seller Bot, Support Bot and in every message)</label><input id="sn" value="${esc(s.site_name)}" maxlength="40">
    <label>Company name used in channel announcements (leave blank to use the site name; "Team" is added automatically)</label><input id="cn" value="${esc(s.company_name)}" maxlength="40">
    <h2>GST</h2><label>GST percent</label><input id="gp" type="number" step="0.01" min="0" max="100" value="${s.gst_percent}">
    ${chk('gw', s.gst_on_withdrawal)}Deduct GST from withdrawals</span></label>${chk('gg', s.gst_on_giftcard)}Add GST to gift card purchases</span></label>
    <h2>Withdrawal methods</h2>${['bank', 'upi'].map((m) => `${chk('pm-' + m, s.supported_payment_methods.includes(m))}${m.toUpperCase()}</span></label>`).join('')}
    <h2>Channels (via the notifier bot)</h2><label>Withdrawal announcement channel (chat id like -1001234567890 or @name)</label><input id="wc" value="${esc(s.withdrawal_channel_id)}">
    <label>New-signup private admin channel</label><input id="sc" value="${esc(s.signup_channel_id)}">${chk('ap', s.channel_attach_proof)}Allow screenshot when marking paid (screenshot is never posted to the channel)</span></label>
    <h2>Features and commands (website and both bots)</h2><div class="grid">${Object.entries(s.feature_labels).map(([k, l]) => `<div class="card">${chk('ft-' + k, s.features[k] !== false)}${esc(l)}</span></label></div>`).join('')}</div>
    <div id="err" class="err"></div><button>Save settings</button></form>
    <h2>Logo, favicon and share image</h2><div class="grid">${asset('logo', 'Logo')}${asset('favicon', 'Favicon')}${asset('og_image', 'Share image (social preview)')}</div>
    <div class="card"><h2>Service status</h2><p>Notifier bot token: <b>${st.notifier_bot ? 'set' : 'missing'}</b> · Firebase web config: <b>${st.firebase_web ? 'set' : 'missing'}</b> · Firebase admin key: <b>${st.firebase_admin ? 'set' : 'missing'}</b> · Gift card provider: <b>${esc(st.giftcard_provider)}</b></p>
    <p>Uploads are stored on the server disk. On a free Render plan the disk is wiped on each restart or deploy, so re-upload them or add a persistent disk.</p></div>`;
  };
  V.brandset.bind = () => {
    q('#f').onsubmit = async (e) => {
      e.preventDefault();
      const features = {}; qa('[id^="ft-"]').forEach((i) => { features[i.id.slice(3)] = i.checked; });
      try {
        await api('/app-settings', { method: 'PUT', body: { site_name: q('#sn').value, company_name: q('#cn').value, gst_percent: q('#gp').value, gst_on_withdrawal: q('#gw').checked, gst_on_giftcard: q('#gg').checked, channel_attach_proof: q('#ap').checked, supported_payment_methods: ['bank', 'upi'].filter((m) => q('#pm-' + m).checked), withdrawal_channel_id: q('#wc').value, signup_channel_id: q('#sc').value, features } });
        alert('Saved. The new name appears everywhere within a minute.'); route();
      } catch (x) { q('#err').textContent = x.message; }
    };
    qa('.bu').forEach((b) => b.onclick = async () => { const f = q(`.bf[data-k="${b.dataset.k}"]`).files[0]; if (!f) return alert('Choose a file first'); try { await api('/branding/' + b.dataset.k, { method: 'POST', body: fd({ file: f }) }); route(); } catch (x) { fail(x); } });
    qa('.br').forEach((b) => b.onclick = async () => { try { await api('/branding/' + b.dataset.k, { method: 'DELETE' }); route(); } catch (x) { fail(x); } });
  };

  // ---- sounds ----
  V.sounds = async () => {
    const s = await api('/app-settings');
    return `<h1>Website sounds</h1><p>Upload an mp3, ogg or wav (max 2 MB is recommended) for each event. Events without a file stay silent.</p>` + table(['Event', 'Current', 'Upload', ''], Object.entries(s.sound_events).map(([k, l]) => `<tr><td>${esc(l)}</td><td>${s.sounds[k] ? `<audio controls src="${esc(s.sounds[k])}" style="height:32px"></audio>` : 'None'}</td><td><input type="file" class="sf" data-k="${k}" accept="audio/*"></td><td class="row"><button class="sec su" data-k="${k}">Upload</button>${s.sounds[k] ? `<button class="danger sr" data-k="${k}">Remove</button>` : ''}</td></tr>`));
  };
  V.sounds.bind = () => {
    qa('.su').forEach((b) => b.onclick = async () => { const f = q(`.sf[data-k="${b.dataset.k}"]`).files[0]; if (!f) return alert('Choose a file first'); try { await api('/sounds/' + b.dataset.k, { method: 'POST', body: fd({ file: f }) }); route(); } catch (x) { fail(x); } });
    qa('.sr').forEach((b) => b.onclick = async () => { try { await api('/sounds/' + b.dataset.k, { method: 'DELETE' }); route(); } catch (x) { fail(x); } });
  };

  // ---- listing fields ----
  V.fields = async () => {
    const r = await api('/listing-fields');
    return `<h1>Listing fields</h1><p>These are the fields of the sell form on the website and in the Seller Bot. Built-in fields can be renamed, reordered, made optional or disabled; you can add your own.</p>
    <form id="f" class="card"><h2>Add a field</h2><label>Label</label><input id="fl" required maxlength="80"><label>Type</label><select id="ft"><option>text</option><option>textarea</option><option>email</option><option>date</option><option>number</option><option>select</option></select>
    <label>Dropdown options (one per line, only for the dropdown type)</label><textarea id="fo" rows="3"></textarea><label>Placeholder</label><input id="fp"><label>Help text</label><input id="fh"><label>Order</label><input id="fs" type="number" value="100">${chk('fr', true)}Required</span></label><div id="err" class="err"></div><button>Add field</button></form>`
      + table(['Order', 'Key', 'Label', 'Type', 'Required', 'Enabled', ''], r.map((x) => `<tr><td><input type="number" class="fi" data-id="${x.id}" data-f="sort_order" value="${x.sort_order}" style="width:70px"></td><td>${esc(x.field_key)}${x.system ? ' (built-in)' : ''}</td><td><input class="fi" data-id="${x.id}" data-f="label" value="${esc(x.label)}"></td><td>${esc(x.field_type)}</td><td><input type="checkbox" class="fi" data-id="${x.id}" data-f="required" ${x.required ? 'checked' : ''} style="width:auto"></td><td><input type="checkbox" class="fi" data-id="${x.id}" data-f="enabled" ${x.enabled ? 'checked' : ''} style="width:auto"></td><td class="row"><button class="sec fsv" data-id="${x.id}" data-p='${esc(JSON.stringify(x))}'>Save</button>${x.system ? '' : `<button class="danger fdl" data-id="${x.id}">Delete</button>`}</td></tr>`));
  };
  V.fields.bind = () => {
    q('#f').onsubmit = async (e) => { e.preventDefault(); try { await api('/listing-fields', { method: 'POST', body: { label: q('#fl').value, field_type: q('#ft').value, options: q('#fo').value, placeholder: q('#fp').value, help_text: q('#fh').value, sort_order: q('#fs').value, required: q('#fr').checked } }); route(); } catch (x) { q('#err').textContent = x.message; } };
    qa('.fsv').forEach((b) => b.onclick = async () => {
      const x = JSON.parse(b.dataset.p); const g = (f) => q(`.fi[data-id="${x.id}"][data-f="${f}"]`);
      try { await api('/listing-fields', { method: 'POST', body: { ...x, options: (x.options || []).join('\n'), label: g('label').value, sort_order: g('sort_order').value, required: g('required').checked, enabled: g('enabled').checked } }); route(); } catch (y) { fail(y); }
    });
    qa('.fdl').forEach((b) => b.onclick = async () => { if (!confirm('Delete this field?')) return; try { await api('/listing-fields/' + b.dataset.id, { method: 'DELETE' }); route(); } catch (x) { fail(x); } });
  };

  // ---- gift cards ----
  V.giftcards = async () => {
    const r = await api('/gift-cards');
    return `<h1>Gift cards</h1><p>Cards users can buy with their balance. GST is added on top of the price. Stock blank means unlimited. Without a gift card provider set up, orders are delivered manually from "Gift Card Orders".</p>
    <form id="f" class="card"><label>Brand</label><input id="gb" required><label>Name (for example "Amazon 500")</label><input id="gn" required><label>Description</label><input id="gd"><label>Price</label><input id="gpz" type="number" step="0.01" min="1" required>
    <label>Stock (blank = unlimited)</label><input id="gs" type="number" min="0"><label>Max per order</label><input id="gm" type="number" value="10"><label>Provider SKU (optional)</label><input id="gk"><label>Image</label><input id="gi" type="file" accept="image/*">${chk('ga', true)}Active</span></label><div id="err" class="err"></div><button>Add gift card</button></form>`
      + table(['Brand', 'Name', 'Price', 'Stock', 'Active', ''], r.map((x) => `<tr><td>${esc(x.brand)}</td><td>${esc(x.name)}</td><td>${money(x.price)}</td><td>${x.stock ?? 'unlimited'}</td><td>${x.active}</td><td class="row"><button class="sec gt" data-id="${x.id}" data-p='${esc(JSON.stringify(x))}'>${x.active ? 'Disable' : 'Enable'}</button><button class="danger gx" data-id="${x.id}">Delete</button></td></tr>`));
  };
  V.giftcards.bind = () => {
    q('#f').onsubmit = async (e) => { e.preventDefault(); try { await api('/gift-cards', { method: 'POST', body: fd({ brand: q('#gb').value, name: q('#gn').value, description: q('#gd').value, price: q('#gpz').value, stock: q('#gs').value, max_per_order: q('#gm').value, provider_sku: q('#gk').value, active: q('#ga').checked, image: q('#gi').files[0] }) }); route(); } catch (x) { q('#err').textContent = x.message; } };
    qa('.gt').forEach((b) => b.onclick = async () => { const x = JSON.parse(b.dataset.p); try { await api('/gift-cards', { method: 'POST', body: fd({ id: x.id, brand: x.brand, name: x.name, description: x.description || '', price: x.price, stock: x.stock ?? '', max_per_order: x.max_per_order, provider_sku: x.provider_sku || '', sort_order: x.sort_order, active: !x.active }) }); route(); } catch (y) { fail(y); } });
    qa('.gx').forEach((b) => b.onclick = async () => { if (!confirm('Delete this gift card?')) return; try { await api('/gift-cards/' + b.dataset.id, { method: 'DELETE' }); route(); } catch (x) { fail(x); } });
  };
  V.giftorders = async () => {
    const r = await api('/gift-card-orders');
    return '<h1>Gift card orders</h1>' + table(['Order', 'User', 'Card', 'Qty', 'Total (with GST)', 'Status', 'Date', ''], r.map((o) => `<tr><td>${esc(o.order_code)}</td><td>${esc(o.email)}</td><td>${esc(o.card_name)}</td><td>${o.quantity}</td><td>${money(o.total)}</td><td>${badge(o.status)}${o.error ? `<br><small>${esc(o.error)}</small>` : ''}</td><td>${new Date(o.created_at).toLocaleString()}</td><td class="row">${['pending', 'processing', 'failed'].includes(o.status) ? `<button class="sec of" data-id="${o.id}" data-q="${o.quantity}">Deliver codes</button><button class="danger orf" data-id="${o.id}">Refund</button>` : ''}</td></tr>`));
  };
  V.giftorders.bind = () => {
    qa('.of').forEach((b) => b.onclick = async () => { const codes = prompt(`Paste ${b.dataset.q} gift card code(s), one per line. Codes come from your gift card supplier. Use a single line separated by commas if your browser does not allow new lines.`); if (!codes) return; try { await api(`/gift-card-orders/${b.dataset.id}/fulfil`, { method: 'POST', body: { codes: codes.replace(/,/g, '\n') } }); route(); } catch (x) { fail(x); } });
    qa('.orf').forEach((b) => b.onclick = async () => { const reason = prompt('Refund reason'); if (!reason) return; try { await api(`/gift-card-orders/${b.dataset.id}/refund`, { method: 'POST', body: { reason } }); route(); } catch (x) { fail(x); } });
  };

  // ---- banners v2 ----
  V.banners = async () => {
    const r = await api('/banners');
    return `<h1>Announcement banners</h1><p>A banner opens as a popup once each time someone opens the website fresh. Save it as a draft, preview it, then publish.</p>
    <form id="f" class="card"><label>Title</label><input id="bt" required><label>Text (optional)</label><textarea id="bb" rows="3"></textarea><label>Image (optional)</label><input id="bi" type="file" accept="image/*"><label>Voice or audio (optional)</label><input id="ba" type="file" accept="audio/*">
    <label>Button text (optional)</label><input id="bbt"><label>Button link (https://... or /path, optional)</label><input id="bl"><label>Popup length in seconds (5 to 600)</label><input id="bs" type="number" value="60">${chk('bk', true)}Users can skip</span></label>
    <label>Show from (YYYY-MM-DD, optional)</label><input id="bf"><label>Show until (YYYY-MM-DD, optional)</label><input id="bu"><div id="err" class="err"></div><button>Save as draft</button></form>`
      + table(['Title', 'Status', 'Window', ''], r.map((x) => `<tr><td>${esc(x.title)}</td><td>${badge(x.status)}</td><td>${esc((x.starts_at || '').slice(0, 10))} to ${esc((x.ends_at || '').slice(0, 10))}</td><td class="row"><button class="sec bp" data-p='${esc(JSON.stringify(x))}'>Preview</button>${x.status === 'published' ? `<button class="sec bun" data-id="${x.id}">Unpublish</button>` : `<button class="bpub" data-id="${x.id}">Publish</button>`}<button class="danger bd" data-id="${x.id}">Delete</button></td></tr>`));
  };
  V.banners.bind = () => {
    q('#f').onsubmit = async (e) => { e.preventDefault(); try { await api('/banners', { method: 'POST', body: fd({ title: q('#bt').value, body: q('#bb').value, image: q('#bi').files[0], audio: q('#ba').files[0], button_text: q('#bbt').value, link_url: q('#bl').value, popup_seconds: q('#bs').value, skippable: q('#bk').checked, starts_at: q('#bf').value, ends_at: q('#bu').value }) }); route(); } catch (x) { q('#err').textContent = x.message; } };
    qa('.bp').forEach((b) => b.onclick = () => { const x = JSON.parse(b.dataset.p); previewBanner({ title: x.title, body: x.body, link_url: x.link_url, button_text: x.button_text, image_url: x.image_url, audio_url: x.audio_url, seconds: x.popup_seconds, skippable: x.skippable }); });
    qa('.bpub').forEach((b) => b.onclick = async () => { try { await api(`/banners/${b.dataset.id}/publish`, { method: 'POST' }); route(); } catch (x) { fail(x); } });
    qa('.bun').forEach((b) => b.onclick = async () => { try { await api(`/banners/${b.dataset.id}/unpublish`, { method: 'POST' }); route(); } catch (x) { fail(x); } });
    qa('.bd').forEach((b) => b.onclick = async () => { if (!confirm('Delete this banner?')) return; try { await api('/banners/' + b.dataset.id, { method: 'DELETE' }); route(); } catch (x) { fail(x); } });
  };
  function previewBanner(b) {
    const el = document.createElement('div'); el.style.cssText = 'position:fixed;inset:0;background:#000a;z-index:999;display:flex;align-items:center;justify-content:center;padding:16px';
    const link = b.link_url && (/^https?:\/\//i.test(b.link_url) || b.link_url.startsWith('/')) ? b.link_url : null;
    el.innerHTML = `<div class="card" style="max-width:460px;width:100%;max-height:92vh;overflow:auto;padding:0"><p style="margin:0;padding:8px 14px;background:#fef3c7;color:#92400e">Preview only (${b.seconds || 60}s popup${b.skippable === false ? ', not skippable' : ''})</p>${b.image_url ? `<img src="${esc(b.image_url)}" style="width:100%;max-height:240px;object-fit:cover" alt="">` : ''}<div style="padding:16px"><h2>${esc(b.title)}</h2>${b.body ? `<p>${esc(b.body).replace(/\n/g, '<br>')}</p>` : ''}${b.audio_url ? `<audio controls src="${esc(b.audio_url)}"></audio>` : ''}<div class="row">${link ? `<a class="btn" href="${esc(link)}" target="_blank" rel="noopener">${esc(b.button_text || 'Open')}</a>` : ''}<button class="sec" id="pvc">Close preview</button></div></div></div>`;
    document.body.appendChild(el); el.querySelector('#pvc').onclick = () => el.remove();
  }

  // ---- legal pages ----
  V.legal = async () => {
    const r = await api('/legal-pages');
    return `<h1>Legal pages</h1><p>Shown at /legal on the website. Template text is provided; have it reviewed by a lawyer before launch. The site name is filled in automatically.</p>` + table(['Order', 'Page', 'Published', ''], r.map((x) => `<tr><td>${x.sort_order}</td><td>${esc(x.title)}<br><small>/legal/${esc(x.slug)}</small></td><td>${x.published}</td><td class="row"><button class="sec le" data-p='${esc(JSON.stringify(x))}'>Edit</button><a class="btn sec" target="_blank" href="/legal/${esc(x.slug)}">View</a></td></tr>`))
      + '<div class="card"><button id="ln">Add a new page</button></div><div id="ed"></div>';
  };
  V.legal.bind = () => {
    const open = (x) => {
      q('#ed').innerHTML = `<form id="lf" class="card"><h2>${x.slug ? 'Edit page' : 'New page'}</h2><label>Slug (a-z, 0-9, dashes)</label><input id="ls" value="${esc(x.slug || '')}" ${x.slug ? 'readonly' : ''} required><label>Title</label><input id="lt" value="${esc(x.title || '')}" required><label>Summary</label><input id="lm" value="${esc(x.summary || '')}">
      <label>Text (blank line = new paragraph; a line starting with "## " is a heading; lines starting with "- " are list items)</label><textarea id="lb" rows="14">${esc(x.body || '')}</textarea><label>Order</label><input id="lo" type="number" value="${x.sort_order ?? 100}">${chk('lp', x.published !== false)}Published</span></label><div id="err" class="err"></div><div class="row"><button>Save page</button>${x.slug ? '<button type="button" class="danger" id="ldel">Delete page</button>' : ''}</div></form>`;
      q('#ed').scrollIntoView();
      q('#lf').onsubmit = async (e) => { e.preventDefault(); try { await api('/legal-pages/' + q('#ls').value, { method: 'PUT', body: { title: q('#lt').value, summary: q('#lm').value, body: q('#lb').value, sort_order: q('#lo').value, published: q('#lp').checked } }); route(); } catch (y) { q('#err').textContent = y.message; } };
      const d = q('#ldel'); if (d) d.onclick = async () => { if (!confirm('Delete this page?')) return; try { await api('/legal-pages/' + x.slug, { method: 'DELETE' }); route(); } catch (y) { fail(y); } };
    };
    qa('.le').forEach((b) => b.onclick = () => open(JSON.parse(b.dataset.p)));
    q('#ln').onclick = () => open({});
  };

  // ---- full CSV exports ----
  V.exports = async () => `<h1>Export CSV</h1><div class="card"><h2>Complete exports</h2><p>Optional date range (YYYY-MM-DD) applies to listings, withdrawals and gift card orders.</p><label>From</label><input id="xf"><label>To</label><input id="xt"><label>Listing status (optional)</label><select id="xs"><option value="">All</option><option>pending</option><option>under_review</option><option>approved</option><option>rejected</option><option>paid</option></select>
    <div class="row">${['listings', 'withdrawals', 'giftcards', 'users'].map((w) => `<button class="sec xb" data-w="${w}">${w}</button>`).join('')}</div></div><div class="card"><h2>Payments (original export)</h2><a class="btn" href="/api/admin/export/payments">Payments</a></div>`;
  V.exports.bind = () => qa('.xb').forEach((b) => b.onclick = () => { const p = new URLSearchParams(); if (q('#xf').value) p.set('from', q('#xf').value); if (q('#xt').value) p.set('to', q('#xt').value); if (b.dataset.w === 'listings' && q('#xs').value) p.set('status', q('#xs').value); location.href = `/api/admin/export-full/${b.dataset.w}?${p}`; });

  // ---- bot / service status ----
  V.botstatus = async () => {
    const [s, p] = await Promise.all([api('/bot-status'), api('/presence').catch(() => ({ online: false }))]);
    const row = (b) => `<tr><td>${esc(b.name)}</td><td>${b.configured ? 'token set' : '<b>token missing</b>'}</td><td>${esc(b.username || '')}</td><td>${esc(b.error || b.mode || '')}</td><td>${esc(b.webhook_url || '')}</td><td>${b.pending ?? ''}</td><td>${esc(b.last_error || '')}</td></tr>`;
    return `<h1>Bot and service status</h1><p>Website URL used for links and webhooks: <b>${esc(s.website_url || 'not set')}</b> (it must be the exact https address of this site). Admin chat status: <b>${p.online ? 'online' : 'offline (users get an automatic offline reply and you answer later)'}</b></p>`
      + table(['Bot', 'Token', 'Username', 'Mode / error', 'Webhook', 'Pending', 'Last Telegram error'], [s.seller, s.support, s.notifier].filter(Boolean).map(row));
  };

  // ---- withdrawals: optional payment screenshot when marking paid ----
  V.withdrawals.bind = () => {
    qa('.rv').forEach((b) => b.onclick = async () => { try { const d = await api('/bank-accounts/' + b.dataset.id + '/reveal'); alert(Object.entries(d).map(([k, v]) => `${k}: ${v}`).join('\n')); } catch (e) { fail(e); } });
    qa('.wd').forEach((b) => b.onclick = async () => {
      const a = b.dataset.a; const id = b.dataset.id;
      if (a === 'paid') {
        const m = document.createElement('div'); m.style.cssText = 'position:fixed;inset:0;background:#000a;z-index:999;display:flex;align-items:center;justify-content:center;padding:16px';
        m.innerHTML = '<form class="card" style="max-width:420px;width:100%"><h2>Mark as paid</h2><label>Verified payment reference</label><input id="pr" required><label>Payment screenshot (optional, visible only to the user)</label><input id="pf" type="file" accept="image/*"><div id="err" class="err"></div><div class="row"><button>Confirm paid</button><button type="button" class="sec" id="px">Cancel</button></div></form>';
        document.body.appendChild(m); m.querySelector('#px').onclick = () => m.remove();
        m.querySelector('form').onsubmit = async (e) => { e.preventDefault(); try { await api(`/withdrawals/${id}/paid`, { method: 'POST', body: fd({ reference: m.querySelector('#pr').value, proof: m.querySelector('#pf').files[0] }) }); m.remove(); route(); } catch (x) { m.querySelector('#err').textContent = x.message; } };
        return;
      }
      const body = {}; if (a === 'reject') { body.reason = prompt('Rejection reason'); if (!body.reason) return; }
      try { await api(`/withdrawals/${id}/${a}`, { method: 'POST', body }); route(); } catch (e) { fail(e); }
    });
  };
})();
