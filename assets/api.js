// Shared API client. API_URL comes from assets/config.js
const Store = {
  get token() { try { return localStorage.getItem('epr_token') || ''; } catch (e) { return Store._t || ''; } },
  set token(v) { try { v ? localStorage.setItem('epr_token', v) : localStorage.removeItem('epr_token'); } catch (e) { Store._t = v; } },
  get user() { try { return JSON.parse(localStorage.getItem('epr_user') || 'null'); } catch (e) { return Store._u || null; } },
  set user(v) { try { v ? localStorage.setItem('epr_user', JSON.stringify(v)) : localStorage.removeItem('epr_user'); } catch (e) { Store._u = v; } }
};

async function api(action, body = {}) {
  const payload = Object.assign({ action, token: Store.token }, body);
  let res;
  try {
    // text/plain avoids a CORS preflight, which Apps Script cannot answer
    res = await fetch(window.API_URL, { method: 'POST', body: JSON.stringify(payload), headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
  } catch (e) {
    throw new Error('Cannot reach the roster server. Check your connection.');
  }
  const out = await res.json();
  if (!out.ok) {
    if (out.auth === false) { Store.token = ''; Store.user = null; setTimeout(() => location.reload(), 1200); }
    throw new Error(out.error || 'Something went wrong');
  }
  return out.data;
}

function toast(msg, ms = 2600) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function $(sel, root = document) { return root.querySelector(sel); }
function $$(sel, root = document) { return [...root.querySelectorAll(sel)]; }

function monthLabel(m) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}
function shiftMonth(m, delta) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(y, mo - 1 + delta, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

async function busy(btn, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Please wait…';
  try { return await fn(); } catch (e) { toast(e.message, 4000); console.warn(e); } finally { btn.disabled = false; btn.textContent = old; }
}

// Roster grid shared by EP "My roster" and the console
const ROSTER_COLS = [
  { k: 'AM_R1', h: 'Resus 1', cls: 'r1', grp: '8 AM – 4 PM' }, { k: 'AM_R2', h: 'Resus 2', cls: 'r2' },
  { k: 'AM_ISO12', h: 'Iso 1 & 2', cls: 'iso' }, { k: 'AM_ISO3', h: 'Iso 3 / Obs', cls: 'iso3' },
  { k: 'FC', alt: 'WEDAY', h: 'First Call', cls: 'fc' },
  { k: 'PM_R1', h: 'Resus 1 / Iso 3', cls: 'r1', grp: '2 PM – 10 PM' }, { k: 'PM_R2', h: 'Resus 2', cls: 'r2' },
  { k: 'PM_ISO12', h: 'Iso 1 & 2', cls: 'iso' }, { k: 'SC', h: 'Second Call', cls: 'fc' },
  { k: 'OC', h: '2nd Call Weekend 4PM–8AM', cls: 'fc' }, { k: 'N', h: 'Night 10PM–10AM', cls: 'night' },
  { x: 'post', h: 'Post call', cls: 'hb' }, { x: 'vvip', h: 'Standby VVIP', cls: 'hb' }, { k: 'OH', h: 'Office hour', cls: 'hb' },
  { x: 'activities', h: 'Other activities', cls: 'hb', left: true }, { x: 'leave', h: 'Leave', cls: 'hb', left: true }
];

function renderRosterTable(meta, assign, extras, opts = {}) {
  const me = opts.me, flags = opts.flags || {};
  const hi = n => (me && n === me) ? `<span class="me">${esc(n)}</span>` : esc(n);
  let h = '<table class="roster"><thead><tr><th class="hb">Date</th><th class="hb">Day</th>';
  ROSTER_COLS.forEach(c => { h += `<th class="${c.cls}">${esc(c.h)}</th>`; });
  h += '</tr></thead><tbody>';
  meta.days.forEach(di => {
    const d = di.day, we = di.weekend || di.ph, lst = assign[String(d)] || [], e = (extras || {})[d] || {};
    h += `<tr class="${we ? 'we' : ''}" data-day="${d}"><td>${d}</td><td>${di.dow}${di.ph ? ' (PH)' : ''}</td>`;
    ROSTER_COLS.forEach(c => {
      let v = '', cls = c.left ? 'left' : '';
      if (c.k) {
        const want = we && c.alt ? c.alt : c.k;
        v = lst.filter(t => t[0] === want).map(t => hi(t[1])).join(', ');
        if (c.k === 'OC' && !we) cls += ' grey';
      } else if (c.x === 'post') v = (e.post || []).map(hi).join(', ');
      else if (c.x === 'vvip') { v = hi(e.vvip || ''); cls += ' vvip'; }
      else v = (e[c.x] || []).map(hi).join(c.x === 'activities' ? '; ' : ', ');
      if (flags[d + '|' + (c.k || c.x)]) cls += ' flag';
      h += `<td class="${cls}" data-col="${c.k || c.x}" title="${esc(flags[d + '|' + (c.k || c.x)] || '')}">${v}</td>`;
    });
    h += '</tr>';
  });
  return h + '</tbody></table>';
}
