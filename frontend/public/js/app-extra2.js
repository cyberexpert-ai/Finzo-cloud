'use strict';
// Release 1.2 additions (loaded after app-extra.js): giveaways, prizes, leaderboard, profile photo, success/failure animation. No emojis on the website.
(function () {
  const dur = (s) => { s = Math.max(0, s | 0); const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };
  const dt = (d) => new Date(d).toLocaleString();

  // ---- success / failure animation overlay ----
  window.flash = (type, text) => {
    const ok = type === 'success';
    const el = document.createElement('div'); el.className = 'flash';
    el.innerHTML = `<div class="flash-card ${ok ? 'ok' : 'bad'}"><svg viewBox="0 0 52 52" width="84" height="84" aria-hidden="true"><circle class="fc" cx="26" cy="26" r="24" fill="none" stroke-width="3"/>${ok ? '<path class="fm" fill="none" stroke-width="4" stroke-linecap="round" d="M14 27l8 8 16-17"/>' : '<path class="fm" fill="none" stroke-width="4" stroke-linecap="round" d="M17 17l18 18M35 17L17 35"/>'}</svg><p>${esc(text || (ok ? 'Done' : 'Something went wrong'))}</p>${ok ? Array.from({ length: 14 }, (_, i) => `<i class="cf" style="--a:${i * 26}deg;--d:${(i % 4) * 0.05}s"></i>`).join('') : ''}</div>`;
    document.body.appendChild(el); setTimeout(() => el.remove(), 1700);
  };

  // ---- giveaways ----
  const pct = (g) => (g.my_progress && g.target ? Math.min(100, Math.round((g.my_progress.score / g.target) * 100)) : 0);
  P.giveaways = async () => {
    const list = await api('/giveaways');
    const card = (g) => `<div class="card gw">${g.image_url ? `<img src="${esc(g.image_url)}" alt="" loading="lazy">` : ''}<div><span class="badge ${g.status === 'active' ? 'approved' : 'pending'}">${esc(g.period)}</span> ${g.status === 'ended' ? badge('ended') : ''}
      <h2>${esc(g.title)}</h2><p>Prize: <b>${esc(g.prize_title)}</b> &middot; ${g.winners_count} winner${g.winners_count > 1 ? 's' : ''}</p><p><small>${esc(g.criteria_label)}${g.criteria === 'leaderboard' ? '' : `: ${g.target}`}${g.status === 'active' ? ` &middot; ends in ${dur(g.seconds_left)}` : ''}</small></p>
      ${g.status === 'active' && g.my_progress ? `<progress value="${pct(g)}" max="100" style="width:100%"></progress><p><small>Your progress: ${g.my_progress.score}${g.criteria === 'leaderboard' ? '' : ` / ${g.target}`}${g.my_progress.rank ? ` &middot; rank ${g.my_progress.rank}` : ''}</small></p>` : ''}
      <a class="btn" href="#/giveaway/${esc(g.code)}">Details</a></div></div>`;
    return `<h1>Giveaways</h1><div class="row"><a class="btn sec" href="#/prizes">My prizes</a><a class="btn sec" href="/winners" target="_blank" rel="noopener">Winners wall</a></div>${list.map(card).join('') || '<div class="card">No giveaways are running right now. Check back soon.</div>'}`;
  };
  P.giveaway = async (code) => {
    const g = await api('/giveaways/' + encodeURIComponent(code));
    const mine = g.my_progress;
    return `<a href="#/giveaways">Back to giveaways</a><div class="card gw">${g.image_url ? `<img src="${esc(g.image_url)}" alt="">` : ''}<div><h1>${esc(g.title)}</h1><p>${esc(g.description || '')}</p>
      <div class="kv"><span>Prize</span><span>${esc(g.prize_title)}</span></div>${g.prize_description ? `<p>${esc(g.prize_description)}</p>` : ''}<div class="kv"><span>How to win</span><span>${esc(g.criteria_label)}${g.criteria === 'leaderboard' ? '' : `: ${g.target}`}</span></div>
      <div class="kv"><span>Winners</span><span>${g.winners_count}</span></div><div class="kv"><span>Period</span><span>${dt(g.starts_at)} to ${dt(g.ends_at)}</span></div>
      ${mine ? `<h2>Your progress</h2><progress value="${g.criteria === 'leaderboard' ? (mine.rank ? 100 : 0) : Math.min(100, Math.round((mine.score / g.target) * 100))}" max="100" style="width:100%"></progress><p>Score ${mine.score}${mine.rank ? ` &middot; rank ${mine.rank}` : ''}</p>` : ''}</div></div>
      ${g.leaderboard.length ? `<h2>Top ${g.leaderboard.length}</h2>${tbl(['Rank', 'Name', 'Score'], g.leaderboard.map((r) => `<tr><td>${r.rank}</td><td>${esc(r.name)}</td><td>${r.score}</td></tr>`))}` : ''}
      ${g.winners.length ? `<h2>Winners</h2>${tbl(['Position', 'Name'], g.winners.map((r) => `<tr><td>${r.position}</td><td>${esc(r.name)}</td></tr>`))}` : ''}`;
  };

  // ---- my prizes ----
  const STATUS = { awaiting_details: 'Waiting for your details', details_submitted: 'Details sent, waiting for review', accepted: 'Accepted', rejected: 'Needs your attention', shipped: 'Sent to you', received: 'Received' };
  P.prizes = async () => {
    const list = await api('/my-prizes');
    window.__prizes = list;
    const open = (p) => ['awaiting_details', 'details_submitted', 'rejected'].includes(p.status);
    return `<h1>My prizes</h1>${list.map((p) => `<div class="card gw">${p.image_url ? `<img src="${esc(p.image_url)}" alt="">` : ''}<div><h2>${esc(p.prize_title)}</h2><p>${esc(p.title)}${p.position ? ` &middot; position ${p.position}` : ''}</p><p>${badge(p.status)} ${esc(STATUS[p.status] || '')}</p>
      ${p.reject_reason ? `<p class="err">${esc(p.reject_reason)}</p>` : ''}
      ${open(p) ? `<form class="pz" data-c="${esc(p.code)}">${(p.winner_fields || []).map((f) => `<label>${esc(f.label)}</label>${f.type === 'textarea' ? `<textarea name="${esc(f.key)}" rows="3" maxlength="500">${esc((p.details || {})[f.key] || '')}</textarea>` : `<input name="${esc(f.key)}" type="${f.type === 'email' ? 'email' : 'text'}" maxlength="500" value="${esc((p.details || {})[f.key] || '')}">`}`).join('')}
        ${p.require_photo || p.has_photo ? `<label>Photo ${p.require_photo ? '(required)' : '(optional)'}${p.has_photo ? ' - one is already uploaded; choose another to replace it' : ''}</label><input type="file" name="photo" accept="image/png,image/jpeg,image/webp">${p.has_photo ? `<p><a href="/api/my-prizes/${esc(p.code)}/photo" target="_blank" rel="noopener">View uploaded photo</a></p>` : ''}` : ''}
        <div class="err pe"></div><div class="row"><button>${p.status === 'awaiting_details' ? 'Submit details' : 'Update details'}</button><button type="button" class="danger pdec" data-c="${esc(p.code)}">Decline prize</button></div></form>` : ''}
      ${p.status === 'shipped' ? `<button class="prec" data-c="${esc(p.code)}">I received it</button> <button class="danger pdec" data-c="${esc(p.code)}">Decline prize</button>` : ''}
      ${p.admin_note && !/^\s*User declined/.test(p.admin_note) ? `<p><small>Note from the team: ${esc(p.admin_note)}</small></p>` : ''}</div></div>`).join('') || '<div class="card">You have no prizes yet. Join a giveaway to win one.</div>'}`;
  };
  P.prizes.bind = () => {
    document.querySelectorAll('form.pz').forEach((f) => { f.onsubmit = async (e) => {
      e.preventDefault(); const details = {}; new FormData(f).forEach((v, k) => { if (k !== 'photo') details[k] = v; });
      const fd = new FormData(); fd.append('details', JSON.stringify(details)); const ph = f.querySelector('input[type=file]'); if (ph && ph.files[0]) fd.append('photo', ph.files[0]);
      try { await api('/my-prizes/' + f.dataset.c, { method: 'POST', body: fd }); window.flash('success', 'Details saved'); route(); } catch (x) { f.querySelector('.pe').textContent = x.message; window.flash('error', 'Not saved'); }
    }; });
    document.querySelectorAll('.pdec').forEach((b) => { b.onclick = async () => { const reason = prompt('Why are you declining this prize?'); if (!reason) return; try { await api(`/my-prizes/${b.dataset.c}/decline`, { method: 'POST', body: { reason } }); route(); } catch (x) { alert(x.message); } }; });
    document.querySelectorAll('.prec').forEach((b) => { b.onclick = async () => { try { await api(`/my-prizes/${b.dataset.c}/received`, { method: 'POST' }); window.flash('success', 'Thank you'); route(); } catch (x) { alert(x.message); } }; });
  };

  // ---- leaderboard (overall) ----
  P.leaderboard = async (_a, q) => {
    const period = (q && q.get('period')) || 'week'; const r = await api('/leaderboard?period=' + encodeURIComponent(period));
    const tabs = [['day', 'Today'], ['week', 'This week'], ['month', 'This month'], ['all', 'All time']];
    return `<h1>Leaderboard</h1><div class="row">${tabs.map(([k, l]) => `<a class="btn ${k === r.period ? '' : 'sec'}" href="#/leaderboard?period=${k}">${l}</a>`).join('')}</div>
      <div class="card">${r.mine ? `Your position: <b>#${r.mine.rank}</b> &middot; ${r.mine.listings} approved &middot; ${money(r.mine.earned)}` : 'You are not on the leaderboard for this period yet. Get a listing approved to join.'}</div>
      ${tbl(['Rank', 'Name', 'Approved listings', 'Earned'], r.rows.map((x) => `<tr class="${r.mine && x.rank === r.mine.rank ? 'me' : ''}"><td>${x.rank}</td><td>${esc(x.name)}</td><td>${x.listings}</td><td>${money(x.earned)}</td></tr>`))}`;
  };

  // ---- profile with photo ----
  P.profile = async () => {
    const p = await api('/profile');
    return `<h1>My profile</h1><div class="card prof"><div class="avatar">${p.has_avatar ? `<img src="/api/profile/avatar?t=${Date.now()}" alt="Your photo">` : `<span>${esc((p.full_name || '?')[0].toUpperCase())}</span>`}</div>
      <div><b>${esc(p.full_name)}</b><br><small>${esc(p.email)} ${p.email_verified ? '(verified)' : '(not verified)'}</small><br><small>Member since ${date(p.created_at)} &middot; ${p.listings_approved} of ${p.listings_total} listings approved</small></div></div>
      <form id="pf" class="card"><h2>Photo</h2><input type="file" id="pph" accept="image/png,image/jpeg,image/webp"><div id="perr" class="err"></div><button>Upload photo</button></form>
      <form id="f" class="card"><h2>Details</h2>${field('fullName', 'Full name', 'text', `value="${esc(p.full_name)}" required maxlength=80`)}${field('phone', 'Phone (optional)', 'tel', `value="${esc(p.phone || '')}" maxlength=20`)}<div id="err" class="err"></div><button>Save</button></form>`;
  };
  P.profile.bind = () => {
    $('#f').onsubmit = async (e) => { e.preventDefault(); try { await api('/profile', { method: 'POST', body: { full_name: val('fullName'), phone: val('phone') } }); S.user.full_name = val('fullName'); window.flash('success', 'Profile saved'); route(); } catch (x) { $('#err').textContent = x.message; } };
    $('#pf').onsubmit = async (e) => { e.preventDefault(); const f = $('#pph').files[0]; if (!f) { $('#perr').textContent = 'Choose a photo'; return; } const fd = new FormData(); fd.append('photo', f); try { await api('/profile/avatar', { method: 'POST', body: fd }); window.flash('success', 'Photo updated'); route(); } catch (x) { $('#perr').textContent = x.message; } };
  };
})();
