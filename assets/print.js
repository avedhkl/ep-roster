// Print view: the HKL EP roster PDF layout (page 1 roster, page 2 counts). Open as print.html?month=YYYY-MM
const DEFAULT_PRINT = {
  notes: [
    'All referrals external 8 AM - 3 PM will be received by first call and after 3 PM till 10 PM by second call EP',
    'Referrals after 10PM and during weekend are to the EP R1',
    'All passing over AM shift will be done at 3pm',
    'EP first and second call responsible to manage department during capacity surge'
  ],
  signatures: [
    { name: 'Dr Zuhailah Abd Ghani.', title: 'Pakar Perunding Perubatan Kecemasan' },
    { name: 'Datuk Dr Alzamani Bin Mohammad Idrose @Ghouse', title: 'Ketua Jabatan Kecemasan & Trauma' }
  ]
};

// page 1 columns, widths in mm (total 283)
const COLS = [
  { h: 'Date/Day', w: 11, span: 2 },
  { k: 'AM_R1', g: '8 AM - 4 PM', h: 'Resus 1, Decont', cls: 'r1', w: 11 },
  { k: 'AM_R2', h: 'Resus 2', cls: 'r2', w: 11 },
  { k: 'AM_ISO12', h: 'Reccu 1 &amp; Reccu 2', cls: 'g', w: 11 },
  { k: 'AM_ISO3', h: 'Reccu 3, Yellow Observation,', cls: 'c', w: 11 },
  { k: 'FC', alt: 'WEDAY', h: '<u>FIRST CALL</u><br>Yellow, Yellow Ext, Green', cls: 'y', w: 15 },
  { k: 'PM_R1', g: '2 PM - 10 PM', h: 'Resus 1, Decont', cls: 'r1', w: 11 },
  { k: 'PM_R2', h: 'Resus 2', cls: 'r2', w: 11 },
  { k: 'PM_ISO12', h: 'Reccu 1 &amp; Reccu 2', cls: 'g', w: 11 },
  { k: 'SC', h: '<u>SECOND CALL</u><br>Yellow, Ext, Obs &amp; Green', cls: 'y', w: 13 },
  { k: 'OC', g: '4 PM - 8 AM', h: 'SECOND CALL (WEEKEND)', cls: 'y', w: 14, greyWeekday: true },
  { k: 'N', g: '10 PM - 10 AM', h: 'NIGHT', cls: 'n', w: 13 },
  { x: 'post', h: 'Post Call &amp; Post Night', w: 14 },
  { x: 'vvip', h: 'Standby VVIP (if any)', w: 9 },
  { x: 'ra', h: 'Regional Anesthesia', w: 8 },
  { k: 'OH', h: 'Office Hour/Medical Standby/MCI Medical Commander', w: 30, left: true },
  { x: 'activities', h: 'Other Activities', w: 0, left: true }, // takes the rest
  { x: 'leave', h: 'Annual Leave', w: 28, left: true }
];

const AM = ['AM_R1', 'AM_R2', 'AM_ISO12', 'AM_ISO3', 'FC'], PM = ['PM_R1', 'PM_R2', 'PM_ISO12', 'SC'];

(async function main() {
  const month = new URLSearchParams(location.search).get('month');
  try {
    if (!Store.token) throw new Error('Please log in first (open the console, then Export PDF again).');
    if (!month) throw new Error('No month given.');
    const [r, c] = await Promise.all([api('getRoster', { month }), api('getConfig')]);
    if (!r.roster || !r.roster.result) throw new Error('There is no roster for ' + monthLabel(month) + ' yet. Generate one first.');
    render(r, c.config, c.staff);
  } catch (e) {
    $('#err').style.display = ''; $('#err').textContent = e.message; $('#barTitle').textContent = 'Cannot prepare the roster';
  }
})();

function render(r, cfg, staffAll) {
  const meta = r.meta, res = r.roster.result, assign = res.assign, extras = res.extras || {};
  const order = r.staff.map(s => s.name);
  const pr = Object.assign({}, DEFAULT_PRINT, cfg.print || {});
  const MON = new Date(meta.year, meta.mon - 1, 1).toLocaleDateString('en-GB', { month: 'long' }).toUpperCase();
  document.title = `Roster_EP_${new Date(meta.year, meta.mon - 1, 1).toLocaleDateString('en-GB', { month: 'long' })}_${meta.year}`;
  $('#t1').textContent = `EMERGENCY PHYSICIAN ${MON} ${meta.year} ROSTER`;
  const published = r.roster.status === 'published';
  $('#draft').textContent = published ? '' : `DRAFT · version ${r.roster.version}`;
  $('#barTitle').textContent = `Roster ${monthLabel(meta.month)} · ${published ? 'published' : 'draft v' + r.roster.version}`;
  $('#barNote').textContent = r.errors && r.errors.length ? `${r.errors.length} rule error(s) in this version` : '';

  // ---- page 1 ----
  const fixedW = COLS.reduce((a, c) => a + c.w, 0);
  COLS.find(c => c.x === 'activities').w = Math.max(30, 283 - fixedW);
  const pct = mm => (mm / 283 * 100).toFixed(3) + '%';
  let h = '<colgroup>' + COLS.map((c, i) => i === 0 ? `<col style="width:${pct(4.5)}"><col style="width:${pct(c.w - 4.5)}">` : `<col style="width:${pct(c.w)}">`).join('') + '</colgroup>';
  // group header row
  h += '<thead><tr><th colspan="2" rowspan="2">Date/Day</th>';
  for (let i = 1; i < COLS.length; i++) {
    const c = COLS[i];
    if (c.g) {
      let span = 1; while (COLS[i + span] && COLS[i + span].k && !COLS[i + span].g) span++;
      if (c.k === 'OC' || c.k === 'N') span = 1;
      h += `<th colspan="${span}">${c.g}</th>`; i += span - 1;
    } else h += `<th rowspan="2">${c.h}</th>`;
  }
  h += '</tr><tr>' + COLS.filter(c => c.k && c.k !== 'OH').map(c => `<th class="${c.cls || ''}">${c.h}</th>`).join('') + '</tr></thead><tbody>';
  const sortNames = ns => ns.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  meta.days.forEach(di => {
    const d = di.day, we = di.weekend || di.ph, lst = assign[String(d)] || [], e = extras[d] || {};
    h += `<tr class="${we ? 'we' : ''}"><td class="d">${d}</td><td class="d">${di.dow}</td>`;
    COLS.slice(1).forEach(c => {
      let v = '', cls = c.left ? 'left' : '';
      if (c.k) {
        const want = we && c.alt ? c.alt : c.k;
        v = sortNames(lst.filter(t => t[0] === want).map(t => t[1])).join(', ');
        if (c.greyWeekday && !we) cls += ' grey';
        if (c.k === 'OH' && v) v += '.';
      } else if (c.x === 'post') v = (e.post || []).join(', ');
      else if (c.x === 'vvip') v = e.vvip || '';
      else if (c.x === 'activities') v = groupActivities(e.activities || []);
      else if (c.x === 'leave') v = (e.leave || []).join(', ');
      h += `<td class="${cls}">${esc(v)}</td>`;
    });
    h += '</tr>';
  });
  $('#ros').innerHTML = h + '</tbody>';
  $('#notes').innerHTML = (pr.notes || []).map(n => `<div>${esc(n)}</div>`).join('');
  $('#sigs').innerHTML = (pr.signatures || []).map(s => `<div class="s"><div class="line">……………………………………</div>${esc(s.name)}<br>${esc(s.title)}</div>`).join('');

  // ---- page 2 counts ----
  const groups = cfg.groups || {}, prules = cfg.post_rules || {};
  const S = {}; (staffAll || []).forEach(s => { S[s.name] = s; });
  const nd = meta.ndays, isWe = d => { const x = meta.days[d - 1]; return x.weekend || x.ph; };
  const friNight = d => !isWe(d) && (d < nd ? isWe(d + 1) : new Date(meta.year, meta.mon - 1, d + 1).getDay() === 6);
  const duty = {};
  Object.keys(assign).forEach(d => assign[d].forEach(([s, p]) => { (duty[p] = duty[p] || {})[Number(d)] = s; }));
  const reqs = r.requests || {};
  const cols2 = [
    { h: 'Second call Weekend / PH', f: x => x.OC, bg: '#BDD7EE', na: s => !g(s).can_oc },
    { h: 'Night Shift (- Friday)', f: x => x.N - x.FRI, bg: '#0070C0', fg: '#fff', na: s => !g(s).can_night },
    { h: 'Friday / pre PH Night Shift', f: x => x.FRI, bg: '#0070C0', fg: '#fff', na: s => !g(s).can_night },
    { h: 'First Call Weekend / PH', f: x => x.WEDAY, bg: '#00B050', na: s => !(S[s] && S[s].can_weday != null ? S[s].can_weday : g(s).can_weday) },
    { h: 'First Call Weekday', f: x => x.FC, bg: '#92D050', na: s => postBlocked(s, 'FC') },
    { h: 'AM Resus 1', f: x => x.AM_R1, hb: '#FF0000', bg: '#FFFF00' },
    { h: 'AM Resus 2', f: x => x.AM_R2, hb: '#FDA117', bg: '#FFFF00' },
    { h: 'AM Iso 1 &amp; Iso 2', f: x => x.AM_ISO12, hb: '#62FF24', bg: '#FFFF00' },
    { h: 'AM Iso 3 &amp; Yellow Obs', f: x => x.AM_ISO3, hb: '#00B0F0', bg: '#FFFF00' },
    { h: 'PM Resus 1 &amp; Iso 3', f: x => x.PM_R1, hb: '#FF0000', bg: '#F4B6B6' },
    { h: 'PM Resus 2', f: x => x.PM_R2, hb: '#FDA117', bg: '#F4B6B6' },
    { h: 'PM Iso 1 &amp; Iso 2', f: x => x.PM_ISO12, hb: '#62FF24', bg: '#F4B6B6' },
    { h: 'Second call ( Weekday )', f: x => x.SC, bg: '#BDD7EE', na: s => postBlocked(s, 'SC') },
    { h: 'AM', f: x => x.AMT, hb: '#FFFF00', bg: '#FFFF00' },
    { h: 'PM', f: x => x.PMT, hb: '#F4B6B6', bg: '#E6999A' },
    { h: 'AL', f: x => x.AL, hb: '#FFC000', bg: '#FFC000' },
    { h: 'Office Hour', f: x => x.OH, hb: '#5B9BD5', bg: '#FFC000' }
  ];
  function g(s) { return groups[(S[s] || {}).group] || {}; }
  function postBlocked(s, post) { const p = prules[post]; return p ? (!p.groups.includes((S[s] || {}).group) || (p.exclude || []).includes(s)) : false; }
  let t = '<colgroup><col style="width:7mm"><col style="width:22mm">' + cols2.map(c => `<col style="width:${c.h.length > 14 ? 13 : 11}mm">`).join('') + '</colgroup>';
  t += '<thead><tr><th style="background:#FFE699">NO</th><th>EP</th>' + cols2.map(c => `<th style="${c.hb ? 'background:' + c.hb : ''}">${c.h}</th>`).join('') + '</tr></thead><tbody>';
  order.forEach((name, i) => {
    const dd = duty[name] || {}, x = { OC: 0, N: 0, FRI: 0, WEDAY: 0, FC: 0, AM_R1: 0, AM_R2: 0, AM_ISO12: 0, AM_ISO3: 0, PM_R1: 0, PM_R2: 0, PM_ISO12: 0, SC: 0, OH: 0, AMT: 0, PMT: 0, AL: 0 };
    Object.keys(dd).forEach(d => {
      const s = dd[d]; x[s] = (x[s] || 0) + 1;
      if (s === 'N' && friNight(Number(d))) x.FRI++;
      if (AM.includes(s)) x.AMT++; if (PM.includes(s)) x.PMT++;
    });
    Object.values(reqs[name] || {}).forEach(v => { if (v && v.code === 'AL') x.AL++; });
    const grp = (S[name] || {}).group || '';
    const nameBg = grp === 'A' || grp === 'B' ? '#F8CBAD' : '#FFE699';
    t += `<tr><td style="background:#FFE699">${i + 1}</td><td class="name" style="background:${nameBg}">${esc(name)}</td>`;
    cols2.forEach(c => {
      const na = c.na && c.na(name), v = c.f(x);
      t += na ? `<td class="na">${v}</td>` : `<td style="background:${c.bg};${c.fg ? 'color:' + c.fg : ''}">${v}</td>`;
    });
    t += '</tr>';
  });
  $('#sum').innerHTML = t + '</tbody>';
  const away = meta.away || {};
  $('#side').innerHTML = Object.keys(away).length
    ? `<table><tr><td class="h" colspan="2">Not rostered this month</td></tr>${Object.keys(away).map(n => `<tr><td class="v">${esc(n)}</td><td class="v">${esc(away[n])}</td></tr>`).join('')}</table>` : '';

  fitPages();
  $('#printBtn').disabled = false;
  $('#printBtn').onclick = () => window.print();
  window.addEventListener('resize', fitPages);
  if (new URLSearchParams(location.search).get('auto') !== '0') setTimeout(() => window.print(), 600);
}

/** "TLSM HKL: Ibrahim; TLSM HKL: Shamila" -> "TLSM HKL : Ibrahim, Shamila." like the HKL roster. */
function groupActivities(items) {
  const by = {}, ord = [];
  items.forEach(it => {
    const i = it.indexOf(': '); if (i < 0) return;
    const who = it.slice(0, i), what = it.slice(i + 2).trim();
    if (!by[what]) { by[what] = []; ord.push(what); }
    by[what].push(who);
  });
  return ord.map(w => `${w} : ${by[w].join(', ')}.`).join(' ');
}

/** Fit each page's content to A4 landscape. Page 1 is laid out wider and then scaled down, picking the width
    where it fills the page both ways (wider = less wrapping = shorter rows). Page 2 is only scaled down. */
function fitPages() {
  ['fit1', 'fit2'].forEach(id => {
    const el = document.getElementById(id), page = el.parentElement, ph = page.clientHeight, pw = page.clientWidth;
    el.style.transform = '';
    if (id === 'fit2') {
      el.style.width = pw + 'px';
      const k = Math.min(1, ph / el.scrollHeight, pw / el.scrollWidth);
      el.style.transform = k < 1 ? `scale(${k})` : '';
      return;
    }
    const scaleAt = w => { el.style.width = w + 'px'; return Math.min(pw / w, ph / el.scrollHeight); };
    if (scaleAt(pw) >= 1) { el.style.width = pw + 'px'; return; }
    let lo = pw, hi = pw * 3;               // find w where pw/w == ph/height(w)
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      el.style.width = mid + 'px';
      if (pw / mid > ph / el.scrollHeight) lo = mid; else hi = mid;
    }
    const k = scaleAt(lo);
    el.style.transform = `scale(${k})`;
  });
}
