'use strict';
// Admin additions, release 1.4 (loaded after admin-extra.js): gift card withdrawals, gift card providers, provider tests and call log.
(function () {
  const q = (s) => document.querySelector(s);
  const qa = (s) => Array.from(document.querySelectorAll(s));
  const fail = (e) => alert(e.message || 'Failed');
  const inp = (id, label, v = '', extra = '') => `<label>${label}</label><input id="${id}" value="${esc(v)}" ${extra}>`;
  const chk = (id, on, text) => `<label class="row" style="gap:8px"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} style="width:auto"> <span>${text}</span></label>`;
  const add = (group, items) => { const g = MENU.find((m) => m[0] === group); if (g) g[1].push(...items); else MENU.push([group, items]); };
  add('FINANCE', [['giftwd', 'Gift Card Withdrawals'], ['gcproviders', 'Gift Card Providers']]);

  // ---- settings + product mapping + requests ----
  V.giftwd = async (arg) => {
    const st = arg || '';
    const [s, prods, provs, list] = await Promise.all([api('/giftwd/settings'), api('/giftwd/products'), api('/gc-providers'), api('/giftwd' + (st ? `?status=${st}` : ''))]);
    window.__gwp = provs;
    const tabs = ['', 'pending', 'processing', 'completed', 'rejected', 'refunded'].map((x) => `<a href="#/giftwd${x ? '/' + x : ''}" class="${st === x ? 'active' : ''}" style="margin-right:12px">${x ? x[0].toUpperCase() + x.slice(1) : 'All'}</a>`).join('');
    return `<h1>Gift card withdrawals</h1>
    <form id="gws" class="card"><h2>Settings</h2>${chk('gwe', s.enabled, 'Gift card withdrawal enabled')}
      ${inp('gwmin', 'Minimum amount (card value)', s.min, 'type="number" step="0.01" min="1"')}${inp('gwmax', 'Maximum amount (card value)', s.max, 'type="number" step="0.01" min="1"')}
      <label>Processing mode</label><select id="gwm"><option value="manual" ${s.mode === 'manual' ? 'selected' : ''}>Manual (admin enters codes)</option><option value="automatic" ${s.mode === 'automatic' ? 'selected' : ''}>Automatic (through the provider set on each gift card)</option></select>
      ${inp('gwff', 'Processing fee, flat amount', s.fee_flat, 'type="number" step="0.01" min="0"')}${inp('gwfp', 'Processing fee, percent', s.fee_percent, 'type="number" step="0.01" min="0" max="50"')}
      <div id="gwerr" class="err"></div><button>Save settings</button></form>
    <div class="card"><h2>Gift cards available for withdrawal</h2><p><small>Brands and denominations come from Finance &gt; Gift Cards. Choose which ones users can withdraw to, and which provider fulfils them. Without a provider the request is handled manually.</small></p>`
      + table(['Brand', 'Name', 'Value', 'Active', 'Withdrawable', 'Provider', 'Provider SKU', ''], prods.map((p) => `<tr><td>${esc(p.brand)}</td><td>${esc(p.name)}</td><td>${money(p.price)}</td><td>${p.active}</td>
        <td><input type="checkbox" class="pw" data-id="${p.id}" ${p.for_withdrawal ? 'checked' : ''} style="width:auto"></td>
        <td><select class="pp" data-id="${p.id}"><option value="">Manual</option>${provs.map((x) => `<option value="${x.id}" ${p.provider_id === x.id ? 'selected' : ''}>${esc(x.name)}${x.enabled ? '' : ' (off)'}</option>`).join('')}</select></td>
        <td><input class="ps" data-id="${p.id}" value="${esc(p.provider_sku || '')}" style="min-width:110px"></td><td><button class="sec pv" data-id="${p.id}">Save</button></td></tr>`)) + `</div>
    <h2>Requests</h2><p>${tabs}</p>`
      + table(['Order ID', 'User', 'Gift card', 'Qty', 'Value', 'Fee', 'Mode', 'Status', 'Date', 'Actions'], list.map((w) => `<tr><td><span class="mono">${esc(w.code)}</span></td><td>${esc(w.email)}</td><td>${esc(w.card_name)}</td><td>${w.quantity}</td><td>${money(w.value)}</td><td>${money(w.fee)}</td><td>${esc(w.mode)}${w.provider_name ? `<br><small>${esc(w.provider_name)}</small>` : ''}</td>
        <td>${badge(w.status)}${w.provider_state && w.status !== 'completed' ? `<br><small>provider: ${esc(w.provider_state)}${w.attempts ? ` (${w.attempts} attempt${w.attempts > 1 ? 's' : ''})` : ''}</small>` : ''}${w.error ? `<br><small>${esc(w.error)}</small>` : ''}${w.rejection_reason ? `<br><small>${esc(w.rejection_reason)}</small>` : ''}</td><td>${new Date(w.created_at).toLocaleString()}</td>
        <td class="row">${['pending', 'processing'].includes(w.status) && w.provider_state !== 'inflight' ? `${w.status === 'pending' ? `<button class="sec ga" data-a="processing" data-id="${w.id}">Processing</button>` : ''}<button class="ga" data-a="complete" data-id="${w.id}" data-q="${w.quantity}" data-u="${w.provider_state || ''}">Enter code</button>${w.mode === 'automatic' && w.provider_name ? `<button class="sec ga" data-a="provider" data-id="${w.id}" data-u="${w.provider_state || ''}">Send to provider</button>` : ''}<button class="danger ga" data-a="reject" data-id="${w.id}">Reject</button><button class="danger ga" data-a="refund" data-id="${w.id}">Refund</button>` : '-'}</td></tr>`));
  };
  V.giftwd.bind = () => {
    q('#gws').onsubmit = async (e) => { e.preventDefault(); try { await api('/giftwd/settings', { method: 'PUT', body: { enabled: q('#gwe').checked, min: q('#gwmin').value, max: q('#gwmax').value, mode: q('#gwm').value, fee_flat: q('#gwff').value, fee_percent: q('#gwfp').value } }); alert('Saved'); route(); } catch (x) { q('#gwerr').textContent = x.message; } };
    qa('.pv').forEach((b) => b.onclick = async () => { const id = b.dataset.id; try { await api('/giftwd/products/' + id, { method: 'PUT', body: { for_withdrawal: q(`.pw[data-id="${id}"]`).checked, provider_id: q(`.pp[data-id="${id}"]`).value || null, provider_sku: q(`.ps[data-id="${id}"]`).value } }); alert('Saved'); } catch (x) { fail(x); } });
    qa('.ga').forEach((b) => b.onclick = async () => {
      const a = b.dataset.a; const body = {};
      if (a === 'complete') {
        if (b.dataset.u === 'unknown' && !confirm('The provider did not answer earlier, so a card may already have been issued. Check with the provider first. Continue?')) return;
        const c = prompt(`Enter ${b.dataset.q} gift card code(s), one per line as CODE or CODE|PIN. Use ; between codes if your browser has one input line. Never type account passwords or OTPs.`); if (!c) return; body.codes = c.replace(/;/g, '\n');
      } else if (a === 'provider') { if (b.dataset.u === 'unknown' && !confirm('The earlier call timed out. Retrying uses the same reference so a correct provider will not issue twice, but confirm that in the provider docs. Continue?')) return; }
      else if (a === 'reject' || a === 'refund') { const r = prompt(a === 'reject' ? 'Reason for rejecting (shown to the user)' : 'Reason for the refund (shown to the user)'); if (!r) return; body.reason = r; }
      try { await api(`/giftwd/${b.dataset.id}/${a}`, { method: 'POST', body }); route(); } catch (x) { fail(x); }
    });
  };

  // ---- gift card providers ----
  const AUTH = [['header', 'Custom header (name + prefix)'], ['bearer', 'Bearer token'], ['basic', 'Basic (key stored as user:password)'], ['query', 'Query parameter'], ['none', 'No authentication']];
  const provForm = (p = {}) => { const c = p.config || {}; const k = p.id || 'new';
    return `<form class="card gp" data-id="${p.id || ''}"><h2>${p.id ? esc(p.name) : 'Add a gift card provider'}</h2>${inp(`n-${k}`, 'Provider name', p.name || '')}${inp(`u-${k}`, 'Base URL (https://... from the provider documentation)', p.base_url || '')}
    <label>API key ${p.has_key ? '(saved, leave blank to keep)' : ''}</label><input type="password" id="k-${k}" autocomplete="off">
    <label>Authentication method</label><select id="at-${k}">${AUTH.map(([v, l]) => `<option value="${v}" ${(c.auth_type || 'header') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    ${inp(`ah-${k}`, 'Header name (custom header only)', c.auth_header || 'Authorization')}${inp(`ap-${k}`, 'Header value prefix (custom header only)', c.auth_prefix ?? 'Bearer ')}${inp(`qp-${k}`, 'Query parameter name (query only)', c.query_param || 'api_key')}
    ${inp(`pp-${k}`, 'Purchase endpoint path', (c.paths || {}).purchase || '', 'placeholder="/orders"')}${inp(`pt-${k}`, 'Connection test path (optional, GET)', (c.paths || {}).test || '')}
    ${inp(`mc-${k}`, 'Response field holding the codes (dot path)', (c.map || {}).codes || 'codes')}${inp(`mr-${k}`, 'Response field for provider reference (dot path)', (c.map || {}).ref || 'reference')}${inp(`ms-${k}`, 'Response field confirming success (optional, dot path)', (c.map || {}).success || '')}
    ${inp(`to-${k}`, 'Timeout (ms)', c.timeout_ms || 15000, 'type="number" min="1000" max="60000"')}${inp(`rt-${k}`, 'Retries on failure (0-2)', c.retries || 0, 'type="number" min="0" max="2"')}${chk(`rs-${k}`, c.retry_safe, 'Provider ignores duplicate references (needed for retries)')}
    ${chk(`en-${k}`, p.enabled, 'Enabled')}<div class="err" id="e-${k}"></div><div class="row"><button>Save</button>${p.id ? `<button type="button" class="sec gtest" data-id="${p.id}">Test connection</button><button type="button" class="danger gdel" data-id="${p.id}">Delete</button>` : ''}</div></form>`; };
  V.gcproviders = async () => {
    const [list, log] = await Promise.all([api('/gc-providers'), api('/provider-log')]);
    return `<h1>Gift card providers</h1><p>Add every supplier you work with. Use only what the provider's own documentation says: base URL, endpoint path, authentication and the response field that holds the codes. Credentials are stored encrypted and are never shown again. Request body sent: {sku, quantity, reference}. A gift card is marked completed only after a valid provider response.</p>
    ${list.map(provForm).join('')}${provForm()}<h2>Provider call log</h2><p><small>Outcome only. No keys, codes or PINs are recorded.</small></p>`
      + table(['Time', 'Kind', 'Operation', 'Reference', 'Outcome', 'HTTP', 'ms', 'Error'], log.map((l) => `<tr><td>${new Date(l.created_at).toLocaleString()}</td><td>${esc(l.provider_kind)}</td><td>${esc(l.op)}</td><td>${esc(l.reference || '')}</td><td>${badge(l.outcome === 'ok' ? 'completed' : 'rejected')} ${esc(l.outcome)}</td><td>${l.http_status || ''}</td><td>${l.duration_ms ?? ''}</td><td>${esc(l.error || '')}</td></tr>`));
  };
  V.gcproviders.bind = () => {
    qa('form.gp').forEach((f) => { const k = f.dataset.id || 'new'; const g = (x) => q(`#${x}-${k}`);
      f.onsubmit = async (e) => { e.preventDefault();
        const config = { auth_type: g('at').value, auth_header: g('ah').value, auth_prefix: g('ap').value, query_param: g('qp').value, paths: { purchase: g('pp').value, ...(g('pt').value ? { test: g('pt').value } : {}) }, map: { codes: g('mc').value, ref: g('mr').value, success: g('ms').value }, timeout_ms: g('to').value, retries: g('rt').value, retry_safe: g('rs').checked };
        const body = { name: g('n').value, base_url: g('u').value, api_key: g('k').value || undefined, enabled: g('en').checked, config };
        try { await api(f.dataset.id ? '/gc-providers/' + f.dataset.id : '/gc-providers', { method: f.dataset.id ? 'PUT' : 'POST', body }); alert('Saved'); route(); } catch (x) { g('e').textContent = x.message; } }; });
    qa('.gtest').forEach((b) => b.onclick = async () => { b.disabled = true; try { const r = await api(`/gc-providers/${b.dataset.id}/test`, { method: 'POST' }); alert(`${r.ok ? 'OK' : 'Problem'}: ${r.message}${r.http_status ? ` (HTTP ${r.http_status}, ${r.ms} ms)` : ''}`); route(); } catch (x) { fail(x); } b.disabled = false; });
    qa('.gdel').forEach((b) => b.onclick = async () => { if (!confirm('Delete this provider? Gift cards using it switch to manual.')) return; try { await api('/gc-providers/' + b.dataset.id, { method: 'DELETE' }); route(); } catch (x) { fail(x); } });
  };

  // ---- connection test buttons on the existing single-provider page (payout, UPI name check, legacy gift card supplier) ----
  { const _pb = V.providers && V.providers.bind;
    if (_pb) V.providers.bind = function () {
      _pb.apply(this, arguments);
      qa('form.pv').forEach((f) => { const k = f.dataset.k; const row = f.querySelector('.row'); if (!row || row.querySelector('.ptest')) return;
        const b = document.createElement('button'); b.type = 'button'; b.className = 'sec ptest'; b.textContent = 'Test connection';
        b.onclick = async () => { b.disabled = true; try { const r = await api('/provider-test/' + k, { method: 'POST' }); alert(`${r.ok ? 'OK' : 'Problem'}: ${r.message}${r.http_status ? ` (HTTP ${r.http_status}, ${r.ms} ms)` : ''}`); } catch (x) { fail(x); } b.disabled = false; };
        row.appendChild(b); });
    };
  }
})();
