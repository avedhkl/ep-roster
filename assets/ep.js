// EP request page
const S = { month: null, meta: null, codes: [], days: {}, note: '', dirty: false, pickDay: null, pickCode: null };
const KIND = c => (S.codes.find(x => x.code === c) || {}).kind || 'wish';

init();

async function init() {
  if (!Store.token) return showLogin();
  showApp();
  try { await loadMonth(null); } catch (e) { toast(e.message, 4000); }   // an expired login reloads to the login screen
}

async function showLogin() {
  $('#loginView').classList.remove('hidden');
  const fill = names => { const keep = $('#name').value; $('#name').innerHTML = '<option value="">Select your name</option>' + names.map(n => `<option>${esc(n)}</option>`).join(''); if (keep) $('#name').value = keep; };
  try { const c = JSON.parse(localStorage.getItem('epr_names') || 'null'); if (c) fill(c); } catch (e) { }
  try {
    const names = await api('staffNames');
    try { localStorage.setItem('epr_names', JSON.stringify(names)); } catch (e) { }
    fill(names);
  } catch (e) { if ($('#name').options.length < 3) $('#name').innerHTML = '<option value="">Cannot load names</option>'; toast(e.message, 5000); }
  $('#loginBtn').onclick = () => busy($('#loginBtn'), async () => {
    const r = await api('login', { name: $('#name').value, pin: $('#pin').value });
    Store.token = r.token; Store.user = r;
    location.reload();
  });
  $('#pin').addEventListener('keydown', e => { if (e.key === 'Enter') $('#loginBtn').click(); });
}

function showApp() {
  const u = Store.user || {};
  $('#who').textContent = u.name ? 'Dr ' + u.name : '';
  $('#logout').classList.remove('hidden');
  if (u.admin) $('#adminLink').classList.remove('hidden');
  $('#logout').onclick = () => { Store.token = ''; Store.user = null; location.reload(); };
  $('#pinBtn').classList.remove('hidden');
  $('#pinBtn').onclick = () => { ['#pinOld', '#pinNew', '#pinNew2'].forEach(x => { $(x).value = ''; }); $('#pinDlg').classList.remove('hidden'); $('#pinOld').focus(); };
  $('#pinClose').onclick = () => $('#pinDlg').classList.add('hidden');
  $('#pinDlg').onclick = e => { if (e.target.id === 'pinDlg') $('#pinDlg').classList.add('hidden'); };
  $('#pinSave').onclick = () => busy($('#pinSave'), async () => {
    const a = $('#pinNew').value, b = $('#pinNew2').value;
    if (a !== b) throw new Error('The two new PINs do not match');
    if (a.trim().length < 4) throw new Error('PIN must be at least 4 characters');
    if (/^0/.test(a.trim())) throw new Error('PIN cannot start with 0. Please choose another PIN.');
    const r = await api('changeMyPin', { oldPin: $('#pinOld').value, newPin: a });
    Store.token = r.token;
    $('#pinDlg').classList.add('hidden');
    toast('PIN changed');
  });
  $('#reqView').classList.remove('hidden');
  $$('.tabs button').forEach(b => b.onclick = () => {
    $$('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    $('#tab-req').classList.toggle('hidden', b.dataset.tab !== 'req');
    $('#tab-ros').classList.toggle('hidden', b.dataset.tab !== 'ros');
    if (b.dataset.tab === 'ros') loadMyRoster();
  });
  $('#prevM').onclick = () => changeMonth(-1);
  $('#nextM').onclick = () => changeMonth(1);
  $('#saveBtn').onclick = () => busy($('#saveBtn'), save);
  $('#aiBtn').onclick = () => busy($('#aiBtn'), aiFill);
  $('#genNote').oninput = () => { S.dirty = true; };
  $('#pickClose').onclick = closePicker;
  $('#pickOk').onclick = setPicked;
  $('#pickClear').onclick = () => { delete S.days[S.pickDay]; S.dirty = true; closePicker(); renderCal(); };
  $('#picker').onclick = e => { if (e.target.id === 'picker') closePicker(); };
  window.addEventListener('beforeunload', e => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
}

async function changeMonth(delta) {
  if (S.dirty && !confirm('You have unsaved changes. Leave this month without saving?')) return;
  await loadMonth(shiftMonth(S.month, delta));
}

async function loadMonth(month) {
  const [meta, mine] = await Promise.all([api('monthInfo', { month }), api('myRequests', { month })]);
  S.meta = meta; S.month = meta.month; S.codes = meta.codes; S.days = mine.days || {}; S.note = mine.note || ''; S.dirty = false;
  $('#monthTitle').textContent = 'Requests for ' + monthLabel(S.month);
  const dl = new Date(meta.deadline);
  const closed = meta.deadline_passed || !meta.open;
  const b = $('#deadline');
  b.className = 'banner ' + (closed ? 'bad' : 'info');
  b.textContent = closed
    ? `Requests for ${monthLabel(S.month)} are closed. Contact the roster maker for changes.`
    : `Submit by ${dl.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, 11:59 pm. You can edit until then.`;
  if (Store.user && Store.user.admin && closed) b.textContent += ' (You can still edit as roster maker.)';
  const lock = closed && !(Store.user && Store.user.admin);
  $('#saveBtn').disabled = lock; $('#aiBtn').disabled = lock;
  $('#genNote').value = S.note;
  $('#savedAt').textContent = mine.updated ? 'Last saved ' + new Date(mine.updated).toLocaleString('en-GB') : 'Not submitted yet';
  S.locked = lock;
  renderCal();
}

function renderCal() {
  const m = S.meta;
  let h = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('');
  const first = new Date(m.year, m.mon - 1, 1).getDay(); // 0 Sun
  const lead = (first + 6) % 7;
  for (let i = 0; i < lead; i++) h += '<div class="blank"></div>';
  m.days.forEach(di => {
    const r = S.days[di.day];
    const cls = ['day', di.weekend ? 'we' : '', di.ph ? 'ph' : ''].join(' ');
    const counts = (m.wish_counts || {})[di.day];
    const countsTxt = counts ? Object.keys(counts).map(c => `${c}×${counts[c]}`).join(' ') : '';
    h += `<button class="${cls}" data-day="${di.day}" ${S.locked ? 'disabled' : ''}>
      <span class="n">${di.day}${di.ph ? ' <span class="ph-tag">PH</span>' : ''}</span>
      ${r ? `<span class="chip k-${KIND(r.code)}">${esc(r.code)}</span>${r.note ? `<span class="note">${esc(r.note)}</span>` : ''}` : ''}
      ${countsTxt ? `<span class="counts" title="Others already asked: ${esc(countsTxt)}">${esc(countsTxt)}</span>` : ''}
    </button>`;
  });
  $('#cal').innerHTML = h;
  $$('#cal .day').forEach(el => el.onclick = () => openPicker(Number(el.dataset.day)));
}

function openPicker(day) {
  S.pickDay = day;
  const di = S.meta.days[day - 1], cur = S.days[day] || {};
  S.pickCode = cur.code || null;
  $('#pickTitle').textContent = `${di.dow} ${day} ${monthLabel(S.month)}${di.ph ? ' (public holiday)' : ''}`;
  $('#codeBtns').innerHTML = S.codes.map(c =>
    `<button data-code="${c.code}" class="${c.code === S.pickCode ? 'sel' : ''}"><span class="chip k-${c.kind}">${c.code}</span><span>${esc(c.label)}</span></button>`).join('');
  $$('#codeBtns button').forEach(b => b.onclick = () => {
    S.pickCode = b.dataset.code;
    $$('#codeBtns button').forEach(x => x.classList.toggle('sel', x === b));
    updNote();
  });
  $('#pickNote').value = cur.note || '';
  updNote();
  $('#picker').classList.remove('hidden');
}
function updNote() {
  const c = S.codes.find(x => x.code === S.pickCode);
  $('#noteWrap').style.display = S.pickCode ? '' : 'none';
  $('#pickNote').placeholder = c && c.needsNote ? 'Required: what / where' : 'Optional note';
}
function closePicker() { $('#picker').classList.add('hidden'); }
function setPicked() {
  if (!S.pickCode) return toast('Choose a code first');
  const c = S.codes.find(x => x.code === S.pickCode), note = $('#pickNote').value.trim();
  if (c.needsNote && !note) return toast('Please write a short note for ' + c.label);
  S.days[S.pickDay] = { code: S.pickCode, note };
  S.dirty = true; closePicker(); renderCal();
}

async function save() {
  S.note = $('#genNote').value;
  const r = await api('saveMyRequests', { month: S.month, days: S.days, note: S.note });
  S.dirty = false;
  $('#savedAt').textContent = 'Saved ' + new Date().toLocaleString('en-GB') + ` (${r.saved} days)`;
  toast('Requests saved');
}

async function aiFill() {
  const text = $('#aiText').value.trim();
  if (!text) return toast('Type your request first');
  const r = await api('aiParseRequest', { month: S.month, text });
  let n = 0;
  (r.days || []).forEach(d => { S.days[d.day] = { code: d.code, note: d.note || '' }; n++; });
  S.dirty = true; renderCal();
  const qs = r.questions || [];
  $('#aiQs').classList.toggle('hidden', !qs.length);
  $('#aiQs').innerHTML = qs.length ? '<b>Please check:</b><br>' + qs.map(esc).join('<br>') : '';
  toast(n ? `${n} day(s) filled. Check the calendar, then press Save.` : 'No days found in the text', 4000);
}

async function loadMyRoster() {
  const r = await api('publishedRoster', { month: S.month });
  $('#rosTitle').textContent = 'Roster for ' + monthLabel(S.month);
  if (!r.published) { $('#rosBody').innerHTML = '<p class="muted">Not published yet.</p>'; return; }
  const me = Store.user.name;
  const mine = [];
  Object.keys(r.assign).forEach(d => r.assign[d].forEach(t => { if (t[1] === me) mine.push([Number(d), t[0]]); }));
  mine.sort((a, b) => a[0] - b[0]);
  const LBL = { AM_R1: 'AM Resus 1', AM_R2: 'AM Resus 2', AM_ISO12: 'AM Iso 1&2', AM_ISO3: 'AM Iso 3/Obs', FC: 'AM First Call', PM_R1: 'PM Resus 1', PM_R2: 'PM Resus 2', PM_ISO12: 'PM Iso 1&2', SC: 'PM Second Call', N: 'Night', OH: 'Office hour', WEDAY: 'Weekend First Call', OC: 'Weekend Second Call 4pm–8am' };
  const list = mine.map(([d, s]) => `<li><b>${r.meta.days[d - 1].dow} ${d}</b> — ${esc(LBL[s] || s)}</li>`).join('');
  const when = r.published_at ? `<p class="muted">Published ${new Date(r.published_at).toLocaleString('en-GB')}${r.changed_since ? ' · the roster maker is preparing changes' : ''}</p>` : '';
  $('#rosBody').innerHTML = when + `<h3 style="font-size:15px">My shifts</h3><ul>${list || '<li>No shifts</li>'}</ul>
    <h3 style="font-size:15px">Full roster</h3><div class="tbl-wrap">${renderRosterTable(r.meta, r.assign, r.extras, { me })}</div>`;
}
