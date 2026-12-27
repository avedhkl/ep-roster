// Roster maker console
const A = { month: null, ov: null, roster: null, codes: [], tab: 'requests', bot: [], poll: null };
const SHIFT_LABEL = { AM_R1: 'AM Resus 1', AM_R2: 'AM Resus 2', AM_ISO12: 'AM Iso 1&2', AM_ISO3: 'AM Iso 3/Obs', FC: 'AM First Call',
  PM_R1: 'PM Resus 1', PM_R2: 'PM Resus 2', PM_ISO12: 'PM Iso 1&2', SC: 'PM Second Call', N: 'Night', OH: 'Office hour',
  WEDAY: 'Weekend First Call', OC: 'Weekend Second Call' };
const WD_SHIFTS = ['AM_R1', 'AM_R2', 'AM_ISO12', 'AM_ISO3', 'FC', 'PM_R1', 'PM_R2', 'PM_ISO12', 'SC', 'N', 'OH'];
const WE_SHIFTS = ['WEDAY', 'OC'];

boot();

async function boot() {
  const u = Store.user;
  if (!Store.token || !u || !u.admin) { $('#gate').classList.remove('hidden'); return; }
  $('#who').textContent = 'Dr ' + u.name;
  $('#app').classList.remove('hidden');
  $$('#tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#prevM').onclick = () => load(shiftMonth(A.month, -1));
  $('#nextM').onclick = () => load(shiftMonth(A.month, 1));
  $('#saveMonth').onclick = () => busy($('#saveMonth'), saveMonth);
  $('#genBtn').onclick = () => busy($('#genBtn'), generate);
  $('#phFill').onclick = () => {
    const cur = $('#phIn').value.split(/[,\s]+/).filter(Boolean).map(Number);
    $('#phIn').value = [...new Set(cur.concat(klHolidays(A.month).map(h => h.d)))].sort((a, b) => a - b).join(', ');
    toast('Added. Press Save to keep them.');
  };
  $('#pdfBtn').onclick = () => window.open('print.html?month=' + encodeURIComponent(A.month), '_blank');
  $('#xlsBtn').onclick = () => busy($('#xlsBtn'), async () => { const f = await exportRosterXlsx(A.month); toast('Downloaded ' + f, 4000); });
  $('#finalRosterBtn').onclick = () => $('#finalRosterFile').click();
  $('#finalRosterFile').onchange = () => busy($('#finalRosterBtn'), uploadFinalRoster);
  $('#reviewBtn').onclick = () => busy($('#reviewBtn'), review);
  $('#pubBtn').onclick = () => busy($('#pubBtn'), publish);
  $('#eBtn').onclick = () => busy($('#eBtn'), quickEdit);
  $('#eDay').onchange = fillShiftSelect;
  $('#botForm').onsubmit = e => { e.preventDefault(); sendBot(); };
  $('#botIn').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendBot(); } });
  $('#botClear').onclick = () => { A.bot = []; saveBot(); renderBot(); };
  $('#addStaff').onclick = () => busy($('#addStaff'), addStaff);
  $('#addGroup').onclick = addGroup;
  $('#applyCfgJson').onclick = applyCfgJson;
  $('#saveCfg').onclick = () => busy($('#saveCfg'), saveCfg);
  $('#ceClose').onclick = () => $('#cellEd').classList.add('hidden');
  $('#cellEd').onclick = e => { if (e.target.id === 'cellEd') $('#cellEd').classList.add('hidden'); };
  $('#preGen').onclick = () => { showTab('roster'); $('#genBtn').click(); };
  $('#importLoadTabs').onclick = () => busy($('#importLoadTabs'), loadImportTabs);
  $('#importGo').onclick = () => busy($('#importGo'), runImport);
  try { A.bot = JSON.parse(sessionStorage.getItem('epr_bot') || '[]'); } catch (e) { A.bot = []; }
  try { const c = await api('getConfig'); A.cfg = c.config; $('#importSheetUrl').value = c.import_sheet_id || ''; } catch (e) { }
  await load(null);
}

function showTab(t) {
  A.tab = t;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  ['requests', 'month', 'pre', 'roster', 'bot', 'staff'].forEach(x => $('#tab-' + x).classList.toggle('hidden', x !== t));
  if (t === 'roster') loadRoster();
  if (t === 'staff') loadStaff();
  if (t === 'bot') renderBot();
  if (t === 'pre') renderPre();
}

async function load(month) {
  A.ov = await api('adminOverview', { month });
  A.month = A.ov.meta.month; A.codes = A.ov.codes;
  $('#monthTitle').textContent = 'Roster for ' + monthLabel(A.month);
  renderRequests(); renderMonth(); loadQuestions();
  if (A.tab === 'pre') renderPre();
  if (A.tab === 'roster') loadRoster();
  if (A.tab === 'staff') loadStaff();
}

// ---------- Requests ----------
function kindOf(code) { return (A.codes.find(c => c.code === code) || {}).kind || 'wish'; }

function renderRequests() {
  const ov = A.ov, active = ov.staff.filter(s => s.active && !s.away);
  const sub = active.filter(s => s.submitted), not = active.filter(s => !s.submitted);
  const m = ov.meta;
  $('#subSummary').innerHTML = `<div class="row"><div class="grow"><b>${sub.length} of ${active.length}</b> EPs have submitted requests.
    Deadline ${new Date(m.deadline).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${m.deadline_passed ? '<span class="stat-bad">(passed)</span>' : ''}.
    ${m.open ? '' : '<span class="stat-bad">Requests closed.</span>'}</div></div>
    ${not.length ? `<p class="muted">Not submitted: ${not.map(s => esc(s.name)).join(', ')}</p>` : ''}
    ${Object.keys(m.away).length ? `<p class="muted">Not in department: ${Object.keys(m.away).map(n => esc(n) + ' (' + esc(m.away[n]) + ')').join(', ')}</p>` : ''}`;
  let h = '<table class="matrix"><thead><tr><th class="name">EP</th><th>Grp</th>';
  m.days.forEach(d => { h += `<th class="${d.weekend || d.ph ? 'we' : ''}">${d.day}<br><span class="muted">${d.dow[0]}${d.ph ? '*' : ''}</span></th>`; });
  h += '<th>Note</th></tr></thead><tbody>';
  ov.staff.filter(s => s.active).forEach(s => {
    const r = (ov.requests[s.name] || {}).days || {};
    h += `<tr><td class="name">${esc(s.name)}${s.away ? ' <span class="muted">(away)</span>' : ''}</td><td>${esc(s.group)}</td>`;
    m.days.forEach(d => {
      const v = r[d.day];
      h += `<td class="${d.weekend || d.ph ? 'we' : ''}" data-n="${esc(s.name)}" data-d="${d.day}" title="${v ? esc(v.code + (v.note ? ': ' + v.note : '')) : ''}">${v ? `<span class="chip k-${kindOf(v.code)}">${esc(v.code)}</span>` : ''}</td>`;
    });
    h += `<td class="left" style="min-width:160px">${esc((ov.requests[s.name] || {}).note || '')}</td></tr>`;
  });
  $('#matrix').innerHTML = h + '</tbody></table>';
  $$('#matrix td[data-d]').forEach(td => td.onclick = () => editRequestFor(td.dataset.n, Number(td.dataset.d)));
}

async function editRequestFor(name, day) {
  const days = Object.assign({}, ((A.ov.requests[name] || {}).days) || {});
  const cur = days[day];
  const code = prompt(`${name}, day ${day}\nCode (${A.codes.map(c => c.code).join(', ')}), blank to clear:`, cur ? cur.code : '');
  if (code === null) return;
  if (!code.trim()) delete days[day];
  else {
    const note = prompt('Note (optional, required for LV and CRS):', cur ? cur.note : '') || '';
    days[day] = { code: code.trim().toUpperCase(), note };
  }
  try {
    await api('saveRequestsFor', { month: A.month, name, days, note: (A.ov.requests[name] || {}).note || '' });
    toast('Saved'); await load(A.month);
  } catch (e) { toast(e.message, 4000); }
}

// ---------- Import from old sheet ----------
async function loadImportTabs() {
  const sheetId = $('#importSheetUrl').value.trim();
  if (!sheetId) return toast('Paste the sheet URL or ID first');
  const r = await api('importSheetTabs', { sheetId });
  $('#importTab').innerHTML = r.tabs.map(t => `<option>${esc(t)}</option>`).join('');
  $('#importTab').disabled = false; $('#importGo').disabled = false;
  toast('Loaded ' + r.tabs.length + ' tabs — pick the one for ' + monthLabel(A.month));
}

async function runImport() {
  const sheetId = $('#importSheetUrl').value.trim(), tabName = $('#importTab').value;
  if (!sheetId || !tabName) return toast('Load tabs and pick one first');
  if (!confirm(`Import requests for ${monthLabel(A.month)} from "${tabName}"? Simple codes are read directly; free text goes through the AI reader. A full month can take 1–3 minutes.`)) return;
  const r = await api('importFromSheet', { month: A.month, sheetId, tabName, overwrite: $('#importOverwrite').checked });
  renderImportResult(r);
  await load(A.month);
}

function renderImportResult(r) {
  const parts = [`<b>${r.imported.length}</b> imported`];
  if (r.skipped_existing.length) parts.push(`<b>${r.skipped_existing.length}</b> already submitted (skipped)`);
  if (r.skipped_no_match.length) parts.push(`<b>${r.skipped_no_match.length}</b> no matching EP`);
  if (r.errors.length) parts.push(`<b>${r.errors.length}</b> errors`);
  if ((r.remaining || []).length) parts.push(`<b>${r.remaining.length}</b> not done yet`);
  let h = `<p>${parts.join(', ')}.</p>`;
  if (r.imported.length) h += `<p class="muted">Imported: ${r.imported.map(x => esc(x.name) + ' (' + x.days + ' days)').join(', ')}</p>`;
  if ((r.remaining || []).length) h += `<div class="banner warn">Stopped before the time limit. Press <b>Import</b> again to finish: ${r.remaining.map(esc).join(', ')}</div>`;
  if ((r.matched || []).length) h += `<p class="muted">Names matched: ${r.matched.map(esc).join(', ')}</p>`;
  if (r.skipped_no_match.length) h += `<p class="muted">No matching active EP for: ${r.skipped_no_match.map(esc).join(', ')}. Add them in Staff &amp; rules, or rename them in the sheet.</p>`;
  if (r.skipped_existing.length) h += `<p class="muted">Already submitted here, left alone (tick "overwrite" above to replace): ${r.skipped_existing.map(esc).join(', ')}</p>`;
  if (r.errors.length) h += '<ul>' + r.errors.map(e => `<li class="stat-bad">${esc(e.name)}: ${esc(e.error)}</li>`).join('') + '</ul>';
  if (r.questions.length) h += '<p><b>Worth checking:</b></p><ul>' + r.questions.map(q => `<li>${esc(q.name)} — ${q.questions.map(esc).join('; ')}</li>`).join('') + '</ul>';
  $('#importResult').innerHTML = h;
}

// ---------- Month setup ----------
function renderMonth() {
  const m = A.ov.meta;
  $('#phIn').value = m.public_holidays.join(', ');
  const kl = klHolidays(A.month), missing = kl.filter(h => !m.public_holidays.includes(h.d));
  $('#phHint').textContent = kl.length ? 'KL public holidays this month: ' + klHolidayText(kl) + (kl.some(h => h.name.endsWith('*')) ? '. * = date may still change.' : '')
    : (Object.keys(KL_HOLIDAYS).some(k => k.startsWith(A.month.slice(0, 4))) ? 'No KL public holidays this month.' : 'No KL holiday list for this year yet: type the dates in.');
  $('#phFill').classList.toggle('hidden', !missing.length);
  if (!m.public_holidays.length && missing.length) {
    $('#phIn').value = kl.map(h => h.d).join(', ');
    $('#phHint').textContent += ' Filled in for you — press Save.';
  }
  $('#dlIn').value = m.deadline.slice(0, 10);
  $('#openIn').checked = m.open;
  $('#awayList').innerHTML = A.ov.staff.filter(s => s.active).map(s => `
    <div class="row" style="margin:4px 0"><label class="row" style="margin:0;width:170px;color:var(--ink)"><input type="checkbox" data-away="${esc(s.name)}" style="width:auto" ${m.away[s.name] ? 'checked' : ''}> ${esc(s.name)}</label>
    <input class="grow" data-reason="${esc(s.name)}" value="${esc(m.away[s.name] || '')}" placeholder="reason" style="width:auto"></div>`).join('');
}

async function saveMonth() {
  const away = {};
  $$('[data-away]').forEach(cb => { if (cb.checked) away[cb.dataset.away] = $(`[data-reason="${CSS.escape(cb.dataset.away)}"]`).value || 'away'; });
  const ph = $('#phIn').value.split(/[,\s]+/).filter(Boolean).map(Number).filter(n => n >= 1 && n <= 31);
  await api('saveMonth', { month: A.month, fields: { public_holidays: ph, deadline: $('#dlIn').value, open: $('#openIn').checked, away } });
  toast('Month setup saved'); await load(A.month);
}

// ---------- Roster ----------
async function loadRoster() {
  const r = await api('getRoster', { month: A.month });
  A.roster = r;
  const m = r.meta;
  const st = m.status || 'not generated';
  $('#rStatus').innerHTML = `<b>${esc(st)}</b> ${m.status_detail ? '— ' + esc(m.status_detail) : ''}`;
  clearInterval(A.poll);
  if (st === 'generating') A.poll = setInterval(async () => {
    const mi = await api('monthInfo', { month: A.month });
    if (mi.status !== 'generating') { clearInterval(A.poll); toast('Roster run finished: ' + mi.status_detail, 4000); loadRoster(); }
  }, 10000);
  $('#pdfBtn').classList.toggle('hidden', !r.roster);
  $('#xlsBtn').classList.toggle('hidden', !r.roster);
  if (!r.roster) { $('#rosterArea').classList.add('hidden'); $('#rFacts').innerHTML = ''; return; }
  $('#rosterArea').classList.remove('hidden');
  const res = r.roster.result, wants = res.wants || [];
  const met = wants.filter(w => w.met).length;
  $('#rFacts').innerHTML = `<span class="pill">Version ${r.roster.version}</span><span class="pill">${esc(r.roster.status)}</span>
    <span class="pill">Wishes met ${met}/${wants.length}</span><span class="pill">${(r.roster.edits || []).length} manual edits</span>
    <span class="pill" style="${r.errors.length ? 'background:#fde8e6;color:#8a1c15' : ''}">${r.errors.length} rule errors</span>`;
  $('#errCard').innerHTML = r.errors.length ? `<h2>Rule errors</h2><ul>${r.errors.map(e => `<li class="stat-bad">${esc(e)}</li>`).join('')}</ul>` : '<span class="muted">No hard-rule errors.</span>';
  renderReview(r.roster.review);
  renderGrid();
  renderStats(r.stats);
  const un = wants.filter(w => !w.met);
  $('#unmet').innerHTML = un.length ? '<ul>' + un.map(w => `<li>${esc(w.name)} — day ${w.day}: ${esc(w.code)} ${w.text && w.text !== w.code ? '(' + esc(w.text) + ')' : ''}</li>`).join('') + '</ul>' : '<span class="muted">All wishes met.</span>';
  // quick edit selects
  $('#eDay').innerHTML = m.days.map(d => `<option value="${d.day}">${d.dow} ${d.day}${d.ph ? ' PH' : ''}</option>`).join('');
  $('#eName').innerHTML = r.staff.map(s => `<option>${esc(s.name)}</option>`).join('');
  fillShiftSelect();
  $('#pubBtn').disabled = r.roster.status === 'published';
  $('#pubBtn').textContent = r.roster.published ? 'Publish again' : 'Publish roster';
}

function fillShiftSelect() {
  const d = Number($('#eDay').value || 1), di = A.roster.meta.days[d - 1];
  const list = (di.weekend || di.ph) ? WE_SHIFTS : WD_SHIFTS;
  $('#eShift').innerHTML = '<option value="">— nothing (off) —</option>' + list.map(s => `<option value="${s}">${SHIFT_LABEL[s]}</option>`).join('');
}

function reviewFlags(review) {
  const flags = {};
  if (!review) return flags;
  const assign = A.roster.roster.result.assign, extras = A.roster.roster.result.extras || {};
  (review.points || []).forEach(p => (p.days || []).forEach(d => (p.people || []).forEach(n => {
    const di = A.roster.meta.days[d - 1]; if (!di) return;
    const t = (assign[String(d)] || []).find(x => x[1] === n);
    let col = t ? (t[0] === 'WEDAY' ? 'FC' : t[0]) : null;
    if (!col && (extras[d] || {}).post && extras[d].post.includes(n)) col = 'post';
    if (!col) col = 'leave';
    flags[d + '|' + col] = (flags[d + '|' + col] ? flags[d + '|' + col] + '\n' : '') + p.type + ': ' + p.text;
  })));
  return flags;
}

function renderGrid() {
  const r = A.roster;
  $('#rosterGrid').innerHTML = renderRosterTable(r.meta, r.roster.result.assign, r.roster.result.extras, { flags: reviewFlags(r.roster.review) });
}

// ---------- upload a hand-finalized roster (from the Export Excel file, edited) ----------
function xlCellText(cell) {
  const v = cell.value;
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (v.richText) return v.richText.map(t => t.text).join('');
  if (v.text != null) return String(v.text);
  return String(v);
}

function matchStaffName(raw) {
  const name = raw.trim();
  if (!name) return null;
  const staff = (A.ov.staff || []).filter(s => s.active);
  const exact = staff.find(s => s.name === name);
  if (exact) return exact.name;
  const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const n = norm(name);
  const fuzzy = staff.find(s => norm(s.name) === n);
  return fuzzy ? fuzzy.name : null;
}

function parseFinalRosterFile(ws, meta) {
  const H2 = 6, assign = {}, activities = {}, leave = {}, unmatched = new Set();
  const actCol = XL.cols.findIndex(c => c.x === 'activities'), leaveCol = XL.cols.findIndex(c => c.x === 'leave');
  meta.days.forEach(di => {
    const d = di.day, we = di.weekend || di.ph, row = ws.getRow(H2 + d), lst = [];
    XL.cols.forEach((c, i) => {
      if (!c.k || c.k === 'DATE' || c.k === 'DAY') return;
      const want = we && c.alt ? c.alt : c.k;
      const raw = xlCellText(row.getCell(i + 1)).trim();
      if (!raw) return;
      raw.split(',').forEach(tok => {
        tok = tok.trim();
        if (!tok) return;
        const name = matchStaffName(tok);
        if (name) lst.push([want, name]); else unmatched.add(tok);
      });
    });
    assign[String(d)] = lst;
    // Other Activities / Annual Leave: take her text as-is, including a cell she left blank
    // on purpose, instead of recomputing it from requests - these two columns are hers now.
    activities[String(d)] = xlCellText(row.getCell(actCol + 1)).trim();
    leave[String(d)] = xlCellText(row.getCell(leaveCol + 1)).trim();
  });
  return { assign, activities, leave, unmatched: [...unmatched] };
}

async function uploadFinalRoster() {
  const file = $('#finalRosterFile').files[0];
  $('#finalRosterFile').value = '';
  if (!file) return;
  try {
    await loadExcelJS();
    const buf = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet('Roster');
    if (!ws) throw new Error('No "Roster" sheet found in that file \u2014 upload the file from "Export Excel", edited, not a different file.');
    const meta = A.roster ? A.roster.meta : (await api('getRoster', { month: A.month })).meta;
    const { assign, activities, leave, unmatched } = parseFinalRosterFile(ws, meta);
    if (unmatched.length && !confirm(`These names in the file don't match any active EP and will be left out:\n${unmatched.join(', ')}\n\nContinue anyway?`)) return;
    const total = Object.values(assign).reduce((a, l) => a + l.length, 0);
    if (!confirm(`Upload this as the finalized roster for ${monthLabel(A.month)} (${total} shifts read from the file)? It replaces the current draft and publishes immediately \u2014 EPs will see it right away, including your Other Activities/Leave columns exactly as typed in the file.`)) return;
    await api('uploadRoster', { month: A.month, assign, activities, leave });
    toast('Finalized roster published');
    await loadRoster();
  } catch (e) { toast(e.message, 5000); }
}

function renderReview(rv) {
  if (!rv) { $('#review').innerHTML = 'No review yet. Ask Claude to review this draft before publishing.'; return; }
  const stale = rv.version !== A.roster.roster.version || (A.roster.roster.edits || []).length;
  $('#review').innerHTML = `${stale ? '<div class="banner warn">The roster changed after this review. Ask again for an up-to-date review.</div>' : ''}
    <ul>${(rv.summary || []).map(s => `<li>${esc(s)}</li>`).join('')}</ul>
    <ol class="points">${(rv.points || []).map(p => `<li><span class="t">${esc(p.type)}</span>${esc(p.text)}</li>`).join('')}</ol>`;
}

function renderStats(stats) {
  const cfg = (A.cfg || {}).groups;
  let h = '<table><thead><tr><th>EP</th><th>Group</th><th>Night</th><th>Fri night</th><th>Wkend 2nd call</th><th>Wkend 1st call</th><th>Total calls</th><th>PM</th><th>AM</th><th>Office hr</th></tr></thead><tbody>';
  stats.forEach(s => {
    h += `<tr><td>${esc(s.name)}</td><td class="num">${esc(s.group)}</td><td class="num">${s.night}</td><td class="num">${s.fri_night}</td><td class="num">${s.oc}</td><td class="num">${s.weday}</td><td class="num"><b>${s.calls}</b></td><td class="num">${s.pm}</td><td class="num">${s.am}</td><td class="num">${s.oh}</td></tr>`;
  });
  $('#stats').innerHTML = h + '</tbody></table>';
}

async function generate() {
  const m = A.ov && A.ov.meta, missing = m ? klHolidays(A.month).filter(h => !m.public_holidays.includes(h.d)) : [];
  if (missing.length) {
    if (confirm('These KL public holidays are not marked as PH for this month:\n' + klHolidayText(missing) +
      '\n\nOK = mark them as PH, then generate.\nCancel = generate without them.')) {
      await api('saveMonth', { month: A.month, fields: { public_holidays: [...new Set(m.public_holidays.concat(missing.map(h => h.d)))].sort((a, b) => a - b) } });
      await load(A.month); showTab('roster');
    }
  }
  if (A.roster && A.roster.roster && !confirm('Generate a new draft? It replaces the current draft' + ($('#keepEdits').checked ? ' (your manual edits are kept as locks).' : '.'))) return;
  await api('generate', { month: A.month, keepEditsAsLocks: $('#keepEdits').checked });
  toast('Started. The draft appears here in 1–3 minutes.', 4000);
  await loadRoster();
}

async function review() {
  await api('aiReview', { month: A.month });
  await loadRoster(); toast('Review ready');
}

async function publish() {
  if (A.roster.errors.length && !confirm(`There are ${A.roster.errors.length} rule errors. Publish anyway?`)) return;
  if (!confirm('Publish this roster to all EPs and write it to the Google Sheet?')) return;
  const r = await api('publish', { month: A.month });
  toast('Published'); await loadRoster();
  if (r.url) window.open(r.url, '_blank');
}

async function quickEdit() {
  const ch = [{ day: Number($('#eDay').value), name: $('#eName').value, shift: $('#eShift').value || null }];
  const r = await api('editRoster', { month: A.month, changes: ch, reason: $('#eReason').value || 'quick edit' });
  toast(r.errors.length > r.errors_before ? `Saved, but rule errors went from ${r.errors_before} to ${r.errors.length}` : 'Saved', 4000);
  await loadRoster();
}

// ---------- Bot ----------
const SUGG = ['Which wishes were not met and why?', 'Show total calls for the gazette group', 'Swap Aida\'s night on the 11th with Jessica',
  'Rathini balik dari UK 20hb, boleh masukkan dia?', 'Make Liana able to do weekend on-call too', 'Lock Chan off on 31st and re-run'];

function saveBot() { try { sessionStorage.setItem('epr_bot', JSON.stringify(A.bot)); } catch (e) { } }

function renderBot() {
  $('#sugg').innerHTML = SUGG.map(s => `<span class="pill" style="cursor:pointer">${esc(s)}</span>`).join('');
  $$('#sugg .pill').forEach(p => p.onclick = () => { $('#botIn').value = p.textContent; $('#botIn').focus(); });
  const log = $('#log');
  const items = [];
  A.bot.forEach(m => {
    if (m.role === 'user' && typeof m.content === 'string') items.push(`<div class="msg user">${esc(m.content)}</div>`);
    if (m.role === 'assistant') {
      const txt = (m.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
      const tools = (m.content || []).filter(c => c.type === 'tool_use').map(c => c.name);
      if (txt || tools.length) items.push(`<div class="msg ai">${esc(txt)}${tools.length ? `<div class="acts">used: ${tools.map(esc).join(', ')}</div>` : ''}</div>`);
    }
  });
  log.innerHTML = items.join('') || '<p class="muted">Start by asking a question about this month\'s roster.</p>';
  log.scrollTop = log.scrollHeight;
}

async function sendBot() {
  const text = $('#botIn').value.trim();
  if (!text) return;
  $('#botIn').value = '';
  A.bot.push({ role: 'user', content: text });
  renderBot();
  $('#log').insertAdjacentHTML('beforeend', '<div class="msg ai" id="thinking">Working on it…</div>');
  $('#botBtn').disabled = true;
  try {
    const r = await api('botChat', { month: A.month, messages: A.bot });
    A.bot = r.messages; saveBot(); renderBot();
    if ((r.actions || []).some(a => !['get_rules', 'get_requests', 'get_roster', 'get_stats', 'list_overrides'].includes(a.tool) && !a.error)) {
      A.ov = await api('adminOverview', { month: A.month }); renderRequests(); renderMonth();
    }
  } catch (e) {
    A.bot.pop(); renderBot(); toast(e.message, 5000); $('#botIn').value = text;
  } finally { $('#botBtn').disabled = false; }
}

// ---------- Staff & rules ----------
async function loadStaff() {
  const r = await api('getConfig');
  A.cfg = r.config;
  const groups = Object.keys(r.config.groups);
  let h = '<table><thead><tr><th>Name</th><th>Group</th><th>Active</th><th>Roster maker</th><th>PM max / month</th><th>Weekend 1st call</th><th>Posts only</th><th>Note</th><th>PIN (hidden)</th></tr></thead><tbody>';
  r.staff.forEach(s => {
    h += `<tr data-name="${esc(s.name)}"><td>${esc(s.name)}</td>
      <td><select data-f="group">${groups.map(g => `<option ${g === s.group ? 'selected' : ''}>${g}</option>`).join('')}</select></td>
      <td class="num"><input type="checkbox" data-f="active" ${s.active ? 'checked' : ''} style="width:auto"></td>
      <td class="num"><input type="checkbox" data-f="admin" ${s.admin ? 'checked' : ''} style="width:auto"></td>
      <td><input data-f="pm_max_month" value="${s.pm_max_month ?? ''}" style="width:60px" placeholder="—"></td>
      <td><select data-f="can_weday"><option value="" ${s.can_weday === null ? 'selected' : ''}>group default</option><option value="true" ${s.can_weday === true ? 'selected' : ''}>yes</option><option value="false" ${s.can_weday === false ? 'selected' : ''}>no</option></select></td>
      <td><input data-f="posts_only" value="${esc((s.posts_only || []).join(','))}" style="width:110px" placeholder="all posts"></td>
      <td><input data-f="note" value="${esc(s.note)}" style="min-width:160px"></td>
      <td>${s.pin_set ? '••••' : '<span class="stat-bad">none</span>'} <button data-reset style="padding:2px 6px;font-size:11px">Set PIN</button></td></tr>`;
  });
  $('#staffTbl').innerHTML = h + '</tbody></table>';
  $$('#staffTbl [data-f]').forEach(el => el.onchange = async () => {
    const name = el.closest('tr').dataset.name, f = el.dataset.f;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (f === 'pm_max_month') v = v === '' ? null : Number(v);
    if (f === 'can_weday') v = v === '' ? null : v === 'true';
    if (f === 'posts_only') v = v.split(/[,\s]+/).filter(Boolean);
    try { await api('saveStaff', { staff: { name, [f]: v } }); toast('Saved ' + name); } catch (e) { toast(e.message, 4000); }
  });
  $$('#staffTbl [data-reset]').forEach(b => b.onclick = async () => {
    const name = b.closest('tr').dataset.name;
    const want = prompt(`New PIN for ${name} (4–20 characters, must NOT start with 0).\nLeave blank for a random 4-digit PIN.`, '');
    if (want === null) return;
    if (/^0/.test(want.trim())) { toast('PIN cannot start with 0. Please choose another.', 4000); return; }
    try {
      const r = await api('setPin', { name, pin: want });
      alert(`${r.name}'s new PIN is:  ${r.pin}\n\nPass it on now; it is not shown again. They can change it with the "Change PIN" button after logging in.`);
      loadStaff();
    } catch (e) { toast(e.message, 4000); }
  });
  renderRulesForm();
}

async function addStaff() {
  const name = $('#newName').value.trim();
  if (!name) return toast('Type a name');
  const r = await api('saveStaff', { add: true, staff: { name, group: $('#newGroup').value } });
  $('#newName').value = ''; loadStaff();
  alert(`Added ${name}. Their PIN is:  ${r.new_pin}\n\nPass it on now; it is not shown again.`);
}

// ---------- Rules form (edits A.cfg in place; JSON advanced box is just another way to load into it) ----------
const COV_ROWS = [
  ['AM total', ['weekday_am_total']], ['AM Resus 1', ['weekday_am', 'R1']], ['AM Resus 2', ['weekday_am', 'R2']],
  ['AM Iso 1 & 2', ['weekday_am', 'ISO12']], ['AM Iso 3 / Obs / Decont', ['weekday_am', 'ISO3']], ['AM First Call', ['weekday_am', 'FC']],
  ['PM total', ['weekday_pm_total']], ['PM Resus 1', ['weekday_pm', 'R1']], ['PM Resus 2', ['weekday_pm', 'R2']],
  ['PM Iso 1 & 2', ['weekday_pm', 'ISO12']], ['PM Second Call', ['weekday_pm', 'SC']],
  ['Night', ['night']], ['Weekend/PH first call', ['weekend_day']], ['Weekend/PH second call', ['weekend_oncall']]
];

function getPath(o, path) { return path.reduce((x, k) => (x || {})[k], o); }
function setPath(o, path, v) { let x = o; for (let i = 0; i < path.length - 1; i++) x = x[path[i]] = x[path[i]] || {}; x[path[path.length - 1]] = v; }

function syncJson() { $('#cfgJson').value = JSON.stringify(A.cfg, null, 2); }

function rangeInputs(dataAttr, pathKey, val, width) {
  return `<input type="number" min="0" data-${dataAttr}="${pathKey}.0" value="${val[0]}" style="width:${width}px;display:inline-block">
    – <input type="number" min="0" data-${dataAttr}="${pathKey}.1" value="${val[1]}" style="width:${width}px;display:inline-block">`;
}

function renderRulesForm() {
  const cfg = A.cfg;
  $('#covTbl').innerHTML = '<table><thead><tr><th>Shift</th><th>Range</th></tr></thead><tbody>' +
    COV_ROWS.map(([label, path]) => `<tr><td>${esc(label)}</td><td class="num">${rangeInputs('cov', path.join('.'), getPath(cfg.coverage, path), 40)}</td></tr>`).join('') +
    '</tbody></table>';
  $$('#covTbl [data-cov]').forEach(el => el.onchange = () => {
    const [pathStr, idx] = [el.dataset.cov.slice(0, el.dataset.cov.lastIndexOf('.')), Number(el.dataset.cov.slice(el.dataset.cov.lastIndexOf('.') + 1))];
    const path = pathStr.split('.'), v = getPath(cfg.coverage, path).slice();
    v[idx] = Math.max(0, Number(el.value) || 0);
    setPath(cfg.coverage, path, v);
    syncJson();
  });
  $('#pmSoft').value = cfg.pm_per_week_max_nonconsultant;
  $('#pmHard').value = cfg.pm_per_week_hard_max;
  $('#pmSoft').onchange = () => { cfg.pm_per_week_max_nonconsultant = Math.max(0, Number($('#pmSoft').value) || 0); syncJson(); };
  $('#pmHard').onchange = () => { cfg.pm_per_week_hard_max = Math.max(0, Number($('#pmHard').value) || 0); syncJson(); };
  renderGroupsTable();
  syncJson();
}

function renderGroupsTable() {
  const cfg = A.cfg, G = cfg.groups;
  let h = '<table><thead><tr><th>Group</th><th>Label</th><th>Nights</th><th>Weekend 1st call</th><th>Weekend 2nd call</th><th>Total calls</th><th>Friday rule</th><th></th></tr></thead><tbody>';
  Object.keys(G).forEach(g => {
    const x = G[g];
    const friMode = x.fri_night_required ? 'required' : x.fri_night_cuts_weekend ? 'cuts' : 'none';
    h += `<tr data-group="${esc(g)}">
      <td><b>${esc(g)}</b></td>
      <td><input data-gf="label" value="${esc(x.label || '')}" style="min-width:140px"></td>
      <td class="num"><span class="row" style="margin:0;justify-content:center;flex-wrap:nowrap">
        <label style="margin:0;font-size:11px;display:flex;align-items:center;gap:2px"><input type="checkbox" data-gf="can_night" ${x.can_night ? 'checked' : ''} style="width:auto">can</label>
        <span style="display:${x.night ? 'inline' : 'none'}">${rangeInputs('gf', 'night', x.night || [0, 0], 36)}</span>
        <label style="margin:0;font-size:11px;display:flex;align-items:center;gap:2px"><input type="checkbox" data-gf-has="night" ${x.night ? 'checked' : ''} style="width:auto">quota</label>
      </span></td>
      <td class="num">${groupFlagRangeCell(g, x, 'can_weday', 'weekend_day')}</td>
      <td class="num">${groupFlagRangeCell(g, x, 'can_oc', 'weekend_oncall')}</td>
      <td class="num"><span class="row" style="margin:0;justify-content:center;flex-wrap:nowrap">
        <span style="display:${x.calls_total ? 'inline' : 'none'}">${rangeInputs('gf', 'calls_total', x.calls_total || [0, 0], 36)}</span>
        <label style="margin:0;font-size:11px;display:flex;align-items:center;gap:2px"><input type="checkbox" data-gf-has="calls_total" ${x.calls_total ? 'checked' : ''} style="width:auto">quota</label>
      </span></td>
      <td><select data-gf="fri_mode" style="width:auto;display:inline-block">
          <option value="none" ${friMode === 'none' ? 'selected' : ''}>—</option>
          <option value="cuts" ${friMode === 'cuts' ? 'selected' : ''}>Fri night → only 1 weekend call</option>
          <option value="required" ${friMode === 'required' ? 'selected' : ''}>Must do N Fri nights</option>
        </select>
        <input type="number" min="1" data-gf="fri_night_required" value="${x.fri_night_required || 1}" style="width:46px;display:${friMode === 'required' ? 'inline-block' : 'none'}"></td>
      <td><button data-rmgroup style="padding:2px 6px;font-size:11px">remove</button></td>
    </tr>`;
  });
  $('#groupsTbl').innerHTML = h + '</tbody></table>';
  wireGroupInputs();
}

/** A range tied 1:1 to an ability flag (weekend_day<->can_weday, weekend_oncall<->can_oc): the key only
    exists in config when the flag is on, matching how the solver reads them (apps-script/solver both
    check "key in g" AND the flag). */
function groupFlagRangeCell(g, x, flagKey, rangeKey) {
  const on = !!x[flagKey];
  return `<label class="row" style="margin:0;justify-content:center;flex-wrap:nowrap">
    <input type="checkbox" data-gf="${flagKey}" ${on ? 'checked' : ''} style="width:auto">
    <span data-range-wrap="${rangeKey}" style="display:${on ? 'inline' : 'none'}">${rangeInputs('gf', rangeKey, x[rangeKey] || [0, 0], 36)}</span>
  </label>`;
}

function wireGroupInputs() {
  $$('#groupsTbl tr[data-group]').forEach(tr => {
    const g = tr.dataset.group, x = A.cfg.groups[g];
    $$('input[data-gf], select[data-gf]', tr).forEach(el => el.onchange = () => {
      const f = el.dataset.gf;
      if (f === 'label') { x.label = el.value; syncJson(); return; }
      if (f === 'can_night') { x.can_night = el.checked; syncJson(); return; }
      if (f === 'can_weday' || f === 'can_oc') {
        x[f] = el.checked;
        const rangeKey = f === 'can_weday' ? 'weekend_day' : 'weekend_oncall';
        if (el.checked) x[rangeKey] = x[rangeKey] || [0, 0]; else delete x[rangeKey];
        renderGroupsTable(); syncJson(); return;
      }
      if (f === 'fri_mode') {
        if (el.value === 'none') { delete x.fri_night_required; delete x.fri_night_cuts_weekend; }
        else if (el.value === 'cuts') { delete x.fri_night_required; x.fri_night_cuts_weekend = true; }
        else { delete x.fri_night_cuts_weekend; x.fri_night_required = x.fri_night_required || 1; }
        renderGroupsTable(); syncJson(); return;
      }
      if (f === 'fri_night_required') { x.fri_night_required = Math.max(1, Number(el.value) || 1); syncJson(); return; }
      if (f.includes('.')) {
        const [rangeKey, idxS] = [f.slice(0, f.lastIndexOf('.')), Number(f.slice(f.lastIndexOf('.') + 1))];
        const v = (x[rangeKey] || [0, 0]).slice();
        v[Number(idxS)] = Math.max(0, Number(el.value) || 0);
        x[rangeKey] = v;
        syncJson();
      }
    });
    ['night', 'calls_total'].forEach(key => {
      const hasEl = $(`input[data-gf-has="${key}"]`, tr);
      if (!hasEl) return;
      hasEl.onchange = () => {
        if (hasEl.checked) { x[key] = x[key] || [0, 0]; toast('Quota added at 0–0 — set real numbers below before saving', 4000); }
        else delete x[key];
        renderGroupsTable(); syncJson();
      };
    });
    const rm = $('[data-rmgroup]', tr);
    if (rm) rm.onclick = () => {
      const inUse = (A.ov && A.ov.staff || []).some(s => s.group === g);
      if (inUse) return toast('Cannot remove group ' + g + ': some staff are still assigned to it.', 4000);
      if (!confirm('Remove group ' + g + '? This only takes effect after you click Save rules.')) return;
      delete A.cfg.groups[g];
      renderGroupsTable(); syncJson();
    };
  });
}

function addGroup() {
  const key = $('#newGroupKey').value.trim();
  if (!key) return toast('Type a group key, e.g. D');
  if (A.cfg.groups[key]) return toast('Group ' + key + ' already exists');
  A.cfg.groups[key] = { label: '', can_night: false, can_oc: false, can_weday: false, calls_total: [0, 0] };
  $('#newGroupKey').value = '';
  renderGroupsTable(); syncJson();
  toast('Added group ' + key + ' — set its quotas, then Save rules');
}

function applyCfgJson() {
  let cfg;
  try { cfg = JSON.parse($('#cfgJson').value); } catch (e) { return toast('That is not valid JSON'); }
  if (!cfg.coverage || !cfg.groups) return toast('Config must have coverage and groups');
  A.cfg = cfg;
  renderRulesForm();
  toast('Applied — review the form above, then Save rules');
}

async function saveCfg() {
  await api('saveConfig', { config: A.cfg, reason: 'edited in console' });
  toast('Rules saved'); loadStaff();
}


// ---------- Questions from the AI reader ----------
async function loadQuestions() {
  if (!A.ov || !A.ov.open_questions) { $('#qCard').classList.add('hidden'); return; }
  const qs = await api('listQuestions', { month: A.month });
  $('#qCard').classList.toggle('hidden', !qs.length);
  $('#qCount').textContent = qs.length + ' open';
  $('#qList').innerHTML = qs.map((q, i) => {
    const src = Object.keys(q.source).sort((a, b) => a - b).map(d => {
      const c = q.current[d];
      return `<div>Day ${d}: “${esc(q.source[d])}” → ${c ? `<span class="chip k-${kindOf(c.code)}">${esc(c.code)}</span> ${esc(c.note || '')}` : '<i>nothing</i>'}</div>`;
    }).join('');
    return `<div class="qitem" data-i="${i}"><b>${esc(q.name)}</b>
      <div class="src">${src}</div>
      ${q.questions.map(x => `<div class="q">❓ ${esc(x)}</div>`).join('')}
      <div class="row" style="margin-top:6px"><input class="grow" data-ans placeholder="Your answer, e.g. faculty for TLSM, keep him off those days" style="width:auto">
      <button class="primary" data-apply>Apply answer</button><button data-keep>Keep as is</button></div>
      <div class="muted" data-res></div></div>`;
  }).join('');
  $$('#qList .qitem').forEach(el => {
    const q = qs[Number(el.dataset.i)];
    $('[data-apply]', el).onclick = () => busy($('[data-apply]', el), async () => {
      const r = await api('answerQuestion', { month: A.month, name: q.name, answer: $('[data-ans]', el).value });
      toast(q.name + ': ' + (r.changed.length ? r.changed.length + ' day(s) updated' : 'no change needed'), 4000);
      A.ov = await api('adminOverview', { month: A.month }); renderRequests(); loadQuestions();
    });
    $('[data-keep]', el).onclick = () => busy($('[data-keep]', el), async () => {
      await api('dismissQuestion', { month: A.month, name: q.name });
      A.ov.open_questions--; loadQuestions();
    });
  });
}

// ---------- Pre-roster ----------
const FIX_LABEL = { N: 'Night', AM: 'AM (any post)', PM: 'PM (any post)', OH: 'Office hour', WEDAY: 'Weekend 1st call', OC: 'Weekend 2nd call 4pm–8am' };
const FIX_SHORT = { N: 'N', AM: 'AM', PM: 'PM', OH: 'OH', WEDAY: '1st', OC: '2nd' };

function preData() {
  const ov = A.ov, m = ov.meta;
  const staff = ov.staff.filter(s => s.active && !s.away);
  const fix = {};
  (ov.overrides || []).forEach(o => { fix[o.name + '|' + o.day] = o.kind === 'forbid' && !o.shift ? 'OFF' : (o.kind === 'lock' ? o.shift : null); });
  return { m, staff, fix };
}

async function renderPre() {
  if (!A.cfg) { try { A.cfg = (await api('getConfig')).config; } catch (e) { } }
  const { m, staff, fix } = preData(), cov = (A.cfg || {}).coverage || {};
  const req = n => ((A.ov.requests[n] || {}).days) || {};
  // per-day counts
  const cnt = {};
  m.days.forEach(d => {
    const we = d.weekend || d.ph, c = { want: 0, fixN: 0, fix1: 0, fix2: 0, away: 0 };
    staff.forEach(s => {
      const r = req(s.name)[d.day], f = fix[s.name + '|' + d.day];
      if (r && (r.code === 'ON' || r.code === 'OC')) c.want++;
      if (f === 'N') c.fixN++; if (f === 'WEDAY') c.fix1++; if (f === 'OC') c.fix2++;
      if (f === 'OFF' || (!f && r && ['AL', 'CG', 'MC', 'LV', 'CRS', 'POST'].includes(r.code))) c.away++;
    });
    c.maxCall = we ? ((cov.weekend_oncall || [2, 3])[1] + (cov.weekend_day || [2, 3])[1]) : (cov.night || [2, 3])[1];
    c.needDay = we ? (cov.weekend_day || [2])[0] + (cov.weekend_oncall || [2])[0] : (cov.weekday_am_total || [6])[0] + (cov.weekday_pm_total || [4])[0] + (cov.night || [2])[0];
    c.avail = staff.length - c.away;
    cnt[d.day] = c;
  });
  const wcls = d => (d.weekend || d.ph) ? 'we' : '';
  let h = '<table class="matrix pre"><thead><tr><th class="name">EP</th>';
  m.days.forEach(d => { h += `<th class="${wcls(d)}">${d.day}<br><span class="muted">${d.dow[0]}${d.ph ? '*' : ''}</span></th>`; });
  h += '</tr></thead><tbody>';
  const sumRow = (label, fn) => {
    h += `<tr class="sum"><td class="name">${label}</td>`;
    m.days.forEach(d => { const [txt, bad] = fn(cnt[d.day], d); h += `<td class="${bad ? 'clash' : ''}" title="${bad ? 'Over the limit for this day' : ''}">${txt}</td>`; });
    h += '</tr>';
  };
  sumRow('Asked night / on-call', (c) => [c.want || '', c.want > c.maxCall]);
  sumRow('Fixed calls', (c, d) => { const n = (d.weekend || d.ph) ? c.fix1 + c.fix2 : c.fixN; return [n || '', (d.weekend || d.ph) ? (c.fix1 > (cov.weekend_day || [0, 3])[1] || c.fix2 > (cov.weekend_oncall || [0, 3])[1]) : c.fixN > (cov.night || [0, 3])[1]]; });
  sumRow('Away / off', (c) => [c.away || '', c.avail < c.needDay + 2]);
  staff.forEach(s => {
    h += `<tr><td class="name">${esc(s.name)} <span class="muted">${esc(s.group)}</span></td>`;
    m.days.forEach(d => {
      const f = fix[s.name + '|' + d.day], r = req(s.name)[d.day];
      let v = '';
      if (f === 'OFF') v = '<span class="lock off">OFF</span>';
      else if (f) v = `<span class="lock">${FIX_SHORT[f] || f}</span>`;
      else if (r) v = `<span class="chip k-${kindOf(r.code)}">${esc(r.code)}</span>`;
      h += `<td class="${wcls(d)}" data-n="${esc(s.name)}" data-d="${d.day}" title="${r ? esc(r.code + (r.note ? ': ' + r.note : '')) : ''}">${v}</td>`;
    });
    h += '</tr>';
  });
  $('#preGrid').innerHTML = h + '</tbody></table>';
  $$('#preGrid td[data-d]').forEach(td => td.onclick = () => openCell(td.dataset.n, Number(td.dataset.d)));
  const nFix = Object.values(fix).filter(Boolean).length;
  const clashes = $$('#preGrid td.clash').length;
  $('#preFacts').innerHTML = `${nFix} fixed cell(s). ${clashes ? `<span class="stat-bad">${clashes} day(s) over the limit</span> — the generator cannot give everyone what they asked on those days.` : 'No days over the limit.'}`;
}

function openCell(name, day) {
  const { m, fix } = preData(), di = m.days[day - 1], we = di.weekend || di.ph;
  const r = (((A.ov.requests[name] || {}).days) || {})[day], f = fix[name + '|' + day];
  $('#ceTitle').textContent = `${name} · ${di.dow} ${day}${di.ph ? ' (PH)' : ''}`;
  $('#ceReq').innerHTML = (r ? `Request: <span class="chip k-${kindOf(r.code)}">${esc(r.code)}</span> ${esc(r.note || '')}` : 'No request this day.') +
    (f ? `<br>Fixed now: <b>${f === 'OFF' ? 'off' : esc(FIX_LABEL[f] || f)}</b>` : '');
  const opts = we ? ['WEDAY', 'OC'] : ['N', 'AM', 'PM', 'OH'];
  $('#ceShifts').innerHTML = opts.map(k => `<button data-k="${k}" class="${f === k ? 'sel' : ''}"><span class="lock">${FIX_SHORT[k]}</span><span>${FIX_LABEL[k]}</span></button>`).join('');
  const set = (kind, shift, reason) => busy($('#ceClear'), async () => {
    const out = await api('setOverride', { month: A.month, name, day, kind, shift, reason });
    A.ov.overrides = out.overrides; $('#cellEd').classList.add('hidden'); renderPre();
  });
  $$('#ceShifts button').forEach(b => b.onclick = () => set('lock', b.dataset.k));
  $('#ceOff').onclick = () => {
    const reason = (prompt(`Why is ${name} off day ${day}? (optional \u2014 e.g. "course", "meeting". Shows on the roster as "Other activities". Leave blank for a plain day off.)`, '') || '').trim();
    set('off', null, reason);
  };
  $('#ceClear').onclick = () => set('clear', null);
  $('#ceEditReq').onclick = async () => { $('#cellEd').classList.add('hidden'); await editRequestFor(name, day); renderPre(); };
  $('#cellEd').classList.remove('hidden');
}
