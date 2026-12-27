// Excel export in the HKL EP roster layout. Sheet "Roster" (editable), sheet "Counts" (formulas that follow manual edits).
// Uses ExcelJS (assets/vendor/exceljs.min.js), loaded on first use.
const XL = {
  cols: [ // key, header, group header, fill, width
    { k: 'DATE', h: 'Date', w: 5 }, { k: 'DAY', h: 'Day', w: 7 },
    { k: 'AM_R1', h: 'Resus 1, Decont', g: '8 AM - 4 PM', f: 'FF0000', w: 13 },
    { k: 'AM_R2', h: 'Resus 2', f: 'FDA117', w: 13 },
    { k: 'AM_ISO12', h: 'Reccu 1 & Reccu 2', f: '62FF24', w: 13 },
    { k: 'AM_ISO3', h: 'Reccu 3, Yellow Observation', f: '00B0F0', w: 13 },
    { k: 'FC', alt: 'WEDAY', h: 'FIRST CALL\nYellow, Yellow Ext, Green', f: 'FFFF00', w: 16 },
    { k: 'PM_R1', h: 'Resus 1, Decont', g: '2 PM - 10 PM', f: 'FF0000', w: 13 },
    { k: 'PM_R2', h: 'Resus 2', f: 'FDA117', w: 13 },
    { k: 'PM_ISO12', h: 'Reccu 1 & Reccu 2', f: '62FF24', w: 13 },
    { k: 'SC', h: 'SECOND CALL\nYellow, Ext, Obs & Green', f: 'FFFF00', w: 15 },
    { k: 'OC', h: 'SECOND CALL (WEEKEND)', g: '4 PM - 8 AM', f: 'FFFF00', w: 16 },
    { k: 'N', h: 'NIGHT', g: '10 PM - 10 AM', f: 'FF0000', w: 16 },
    { x: 'post', h: 'Post Call & Post Night', w: 16 },
    { x: 'vvip', h: 'Standby VVIP (if any)', w: 11 },
    { x: 'ra', h: 'Regional Anesthesia', w: 10 },
    { k: 'OH', h: 'Office Hour/Medical Standby/MCI Medical Commander', w: 26 },
    { x: 'activities', h: 'Other Activities', w: 48 },
    { x: 'leave', h: 'Annual Leave', w: 28 },
    { x: 'WE', h: 'Weekend/PH (1=yes)', w: 6, helper: true },
    { x: 'FRI', h: 'Friday/pre-PH night (1=yes)', w: 6, helper: true }
  ],
  BLUE: '558ED5', WEEKEND: 'A6C9EB', GREY: '7F7F7F'
};

const XL_DEFAULT_PRINT = {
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

function loadExcelJS() {
  if (window.ExcelJS) return Promise.resolve();
  return new Promise((ok, bad) => {
    const s = document.createElement('script');
    s.src = 'assets/vendor/exceljs.min.js';
    s.onload = ok; s.onerror = () => bad(new Error('Could not load the Excel library'));
    document.head.appendChild(s);
  });
}

async function exportRosterXlsx(month) {
  await loadExcelJS();
  const [r, c] = await Promise.all([api('getRoster', { month }), api('getConfig')]);
  if (!r.roster || !r.roster.result) throw new Error('There is no roster for this month yet');
  const wb = buildRosterWorkbook(r, c.config, c.staff);
  const buf = await wb.xlsx.writeBuffer();
  const m = r.meta, mon = new Date(m.year, m.mon - 1, 1).toLocaleDateString('en-GB', { month: 'long' });
  const name = `Roster_EP_${mon}_${m.year}${r.roster.status === 'published' ? '' : '_DRAFT_v' + r.roster.version}.xlsx`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return name;
}

function buildRosterWorkbook(r, cfg, staffAll) {
  const meta = r.meta, res = r.roster.result, assign = res.assign, extras = res.extras || {};
  const order = r.staff.map(s => s.name);
  const pr = Object.assign({}, XL_DEFAULT_PRINT, cfg.print || {});
  const nd = meta.ndays, isWe = d => { const x = meta.days[d - 1]; return x.weekend || x.ph; };
  const friNight = d => !isWe(d) && (d < nd ? isWe(d + 1) : new Date(meta.year, meta.mon - 1, d + 1).getDay() === 6);
  const cols = XL.cols, NC = cols.length, lastVisible = cols.findIndex(c => c.helper); // 0-based count of visible cols
  const colL = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const L = {}; cols.forEach((c, i) => { L[c.k || c.x] = colL(i); });
  const fill = hex => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + hex } });
  const thin = { style: 'thin', color: { argb: 'FF000000' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const font = (sz, bold = true) => ({ name: 'Arial', size: sz, bold });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'EP Roster app, ETD HKL'; wb.created = new Date();
  const MON = new Date(meta.year, meta.mon - 1, 1).toLocaleDateString('en-GB', { month: 'long' }).toUpperCase();

  // ---------- sheet 1: Roster ----------
  const ws = wb.addWorksheet('Roster', {
    views: [{ state: 'frozen', xSplit: 2, ySplit: 6 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
      margins: { left: 0.25, right: 0.25, top: 0.3, bottom: 0.3, header: 0.1, footer: 0.1 } }
  });
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w; if (c.helper) ws.getColumn(i + 1).hidden = true; });
  const lastCol = colL(lastVisible - 1);
  ws.mergeCells(`A1:${lastCol}1`); ws.mergeCells(`A2:${lastCol}2`);
  ws.getCell('A1').value = `EMERGENCY PHYSICIAN ${MON} ${meta.year} ROSTER`;
  ws.getCell('A1').font = font(14); ws.getCell('A1').alignment = { horizontal: 'center' };
  ws.getCell('A2').value = 'Emergency and Trauma Department, Hospital Kuala Lumpur';
  ws.getCell('A2').font = font(11); ws.getCell('A2').alignment = { horizontal: 'center' };
  if (r.roster.status !== 'published') {
    ws.getCell(`${colL(lastVisible - 2)}3`).value = `DRAFT · version ${r.roster.version}`;
    ws.getCell(`${colL(lastVisible - 2)}3`).font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFC00000' } };
  }
  // header rows 5 (groups) and 6 (posts)
  const H1 = 5, H2 = 6;
  cols.forEach((c, i) => {
    const a = ws.getCell(H1, i + 1), b = ws.getCell(H2, i + 1);
    [a, b].forEach(x => { x.fill = fill(XL.BLUE); x.border = border; x.font = font(9); x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
    if (c.k && c.f) { b.value = c.h; b.fill = fill(c.f); } else if (c.k !== 'DATE' && c.k !== 'DAY') { a.value = c.h; ws.mergeCells(H1, i + 1, H2, i + 1); }
  });
  ws.mergeCells(H1, 1, H2, 2); ws.getCell(H1, 1).value = 'Date/Day';
  // group headers over post columns
  [['8 AM - 4 PM', 'AM_R1', 'FC'], ['2 PM - 10 PM', 'PM_R1', 'SC'], ['4 PM - 8 AM', 'OC', 'OC'], ['10 PM - 10 AM', 'N', 'N']].forEach(([t, a, b]) => {
    const i1 = cols.findIndex(c => c.k === a) + 1, i2 = cols.findIndex(c => c.k === b) + 1;
    if (i2 > i1) ws.mergeCells(H1, i1, H1, i2);
    ws.getCell(H1, i1).value = t;
  });
  ws.getRow(H1).height = 18; ws.getRow(H2).height = 46;

  const sortNames = ns => ns.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  // Items are usually "Name: reason" and get grouped by reason; a plain line with no "Name: "
  // prefix (e.g. free text typed straight into Other Activities before a re-export) is kept as-is
  // instead of being silently dropped.
  const groupAct = items => { const by = {}, o = [], raw = []; items.forEach(it => { const i = it.indexOf(': '); if (i < 0) { if (it.trim()) raw.push(it.trim()); return; } const w = it.slice(i + 2).trim(); if (!by[w]) { by[w] = []; o.push(w); } by[w].push(it.slice(0, i)); }); return o.map(w => `${w} : ${by[w].join(', ')}.`).concat(raw).join(' '); };
  const first = H2 + 1, last = H2 + nd;
  meta.days.forEach(di => {
    const d = di.day, row = ws.getRow(H2 + d), we = di.weekend || di.ph, lst = assign[String(d)] || [], e = extras[d] || {};
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1); let v = '';
      if (c.k === 'DATE') v = d;
      else if (c.k === 'DAY') v = di.dow + (di.ph ? ' (PH)' : '');
      else if (c.k) { const want = we && c.alt ? c.alt : c.k; v = sortNames(lst.filter(t => t[0] === want).map(t => t[1])).join(', '); }
      else if (c.x === 'post') v = (e.post || []).join(', ');
      else if (c.x === 'vvip') v = e.vvip || '';
      else if (c.x === 'activities') v = groupAct(e.activities || []);
      else if (c.x === 'leave') v = (e.leave || []).join(', ');
      else if (c.x === 'WE') v = we ? 1 : 0;
      else if (c.x === 'FRI') v = friNight(d) ? 1 : 0;
      cell.value = v;
      if (c.helper) return;
      cell.border = border; cell.font = font(9);
      cell.alignment = { horizontal: (c.x === 'activities' || c.x === 'leave' || c.k === 'OH') ? 'left' : 'center', vertical: 'middle', wrapText: true };
      if (c.k === 'DATE' || c.k === 'DAY') cell.fill = fill(XL.BLUE);
      else if (we) cell.fill = fill(XL.WEEKEND);
      else if (c.k === 'OC') cell.fill = fill(XL.GREY);
    });
  });
  // notes + signatures
  let rr = last + 2;
  (pr.notes || []).forEach(n => {
    ws.mergeCells(rr, 1, rr, 8); const cell = ws.getCell(rr, 1);
    cell.value = n; cell.font = font(8); cell.fill = fill('A6A6A6'); cell.alignment = { wrapText: true, vertical: 'middle' }; cell.border = border;
    ws.getRow(rr).height = 22; rr++;
  });
  const sigCols = [cols.findIndex(c => c.k === 'OH') + 1, cols.findIndex(c => c.x === 'leave') + 1];
  (pr.signatures || []).slice(0, 2).forEach((s, i) => {
    const r0 = last + 3, col = sigCols[i];
    ws.getCell(r0, col).value = '……………………………………';
    ws.getCell(r0 + 1, col).value = s.name; ws.getCell(r0 + 2, col).value = s.title;
    [r0 + 1, r0 + 2].forEach(x => { ws.getCell(x, col).font = font(9); });
  });
  ws.pageSetup.printArea = `A1:${lastCol}${rr}`;

  // ---------- sheet 2: Counts (formulas follow manual edits on Roster) ----------
  const cs = wb.addWorksheet('Counts', { views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 } });
  const groups = cfg.groups || {}, prules = cfg.post_rules || {}, S = {};
  (staffAll || []).forEach(s => { S[s.name] = s; });
  const g = n => groups[(S[n] || {}).group] || {};
  const blocked = (n, post) => { const p = prules[post]; return p ? (!p.groups.includes((S[n] || {}).group) || (p.exclude || []).includes(n)) : false; };
  const rng = k => `Roster!$${L[k]}$${first}:$${L[k]}$${last}`;
  const has = (k, row) => `ISNUMBER(SEARCH(", "&$B${row}&",",", "&${rng(k)}&","))`;
  const WE = `${rng('WE')}`, FRI = `${rng('FRI')}`;
  const C2 = [
    { h: 'Group', w: 7 },
    { h: 'Second call Weekend / PH', fx: rw => `SUMPRODUCT(--${has('OC', rw)})`, bg: 'BDD7EE', na: n => !g(n).can_oc },
    { h: 'Night Shift (- Friday)', fx: rw => `SUMPRODUCT(${has('N', rw)}*(${FRI}=0))`, bg: '0070C0', fg: 'FFFFFF', na: n => !g(n).can_night },
    { h: 'Friday / pre PH Night Shift', fx: rw => `SUMPRODUCT(${has('N', rw)}*(${FRI}=1))`, bg: '0070C0', fg: 'FFFFFF', na: n => !g(n).can_night },
    { h: 'First Call Weekend / PH', fx: rw => `SUMPRODUCT(${has('FC', rw)}*(${WE}=1))`, bg: '00B050', na: n => !(S[n] && S[n].can_weday != null ? S[n].can_weday : g(n).can_weday) },
    { h: 'First Call Weekday', fx: rw => `SUMPRODUCT(${has('FC', rw)}*(${WE}=0))`, bg: '92D050', na: n => blocked(n, 'FC') },
    { h: 'AM Resus 1', fx: rw => `SUMPRODUCT(--${has('AM_R1', rw)})`, hb: 'FF0000', bg: 'FFFF00' },
    { h: 'AM Resus 2', fx: rw => `SUMPRODUCT(--${has('AM_R2', rw)})`, hb: 'FDA117', bg: 'FFFF00' },
    { h: 'AM Iso 1 & Iso 2', fx: rw => `SUMPRODUCT(--${has('AM_ISO12', rw)})`, hb: '62FF24', bg: 'FFFF00' },
    { h: 'AM Iso 3 & Yellow Obs', fx: rw => `SUMPRODUCT(--${has('AM_ISO3', rw)})`, hb: '00B0F0', bg: 'FFFF00' },
    { h: 'PM Resus 1 & Iso 3', fx: rw => `SUMPRODUCT(--${has('PM_R1', rw)})`, hb: 'FF0000', bg: 'F4B6B6' },
    { h: 'PM Resus 2', fx: rw => `SUMPRODUCT(--${has('PM_R2', rw)})`, hb: 'FDA117', bg: 'F4B6B6' },
    { h: 'PM Iso 1 & Iso 2', fx: rw => `SUMPRODUCT(--${has('PM_ISO12', rw)})`, hb: '62FF24', bg: 'F4B6B6' },
    { h: 'Second call ( Weekday )', fx: rw => `SUMPRODUCT(--${has('SC', rw)})`, bg: 'BDD7EE', na: n => blocked(n, 'SC') },
    { h: 'AM', fx: rw => `SUM(I${rw}:L${rw})+H${rw}`, hb: 'FFFF00', bg: 'FFFF00' },
    { h: 'PM', fx: rw => `SUM(M${rw}:P${rw})`, hb: 'F4B6B6', bg: 'E6999A' },
    { h: 'Total calls (night + weekend)', fx: rw => `SUM(D${rw}:G${rw})`, hb: 'F4B084', bg: 'FCE4D6' },
    { h: 'AL', fx: rw => `SUMPRODUCT(--${has('leave', rw)})`, hb: 'FFC000', bg: 'FFC000' },
    { h: 'Office Hour', fx: rw => `SUMPRODUCT(--${has('OH', rw)})`, hb: '5B9BD5', bg: 'FFC000' }
  ];
  cs.mergeCells('A1:U1');
  cs.getCell('A1').value = `EP duty counts · ${MON} ${meta.year} — these follow the Roster sheet, so they update when you edit names there`;
  cs.getCell('A1').font = font(11);
  const hr = 3;
  ['NO', 'EP'].concat(C2.map(c => c.h)).forEach((h, i) => {
    const cell = cs.getCell(hr, i + 1); cell.value = h; cell.font = font(8);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; cell.border = border;
    const c = C2[i - 2]; cell.fill = fill(i === 0 ? 'FFE699' : (c && c.hb) || 'F4B084');
  });
  cs.getRow(hr).height = 48; cs.getColumn(1).width = 5; cs.getColumn(2).width = 14;
  C2.forEach((c, i) => { cs.getColumn(i + 3).width = c.w || 9; });
  // precomputed results so the numbers show even before the file is recalculated
  const duty = {};
  Object.keys(assign).forEach(d => assign[d].forEach(([s, p]) => { (duty[p] = duty[p] || {})[Number(d)] = s; }));
  order.forEach((n, i) => {
    const rw = hr + 1 + i, grp = (S[n] || {}).group || '';
    const dd = duty[n] || {}, cnt = k => Object.keys(dd).filter(d => dd[d] === k).length;
    const fri = Object.keys(dd).filter(d => dd[d] === 'N' && friNight(Number(d))).length;
    const al = meta.days.filter(di => ((extras[di.day] || {}).leave || []).includes(n)).length;
    const am = ['AM_R1', 'AM_R2', 'AM_ISO12', 'AM_ISO3', 'FC'].reduce((a, k) => a + cnt(k), 0), pm = ['PM_R1', 'PM_R2', 'PM_ISO12', 'SC'].reduce((a, k) => a + cnt(k), 0);
    const vals = [grp, cnt('OC'), cnt('N') - fri, fri, cnt('WEDAY'), cnt('FC'), cnt('AM_R1'), cnt('AM_R2'), cnt('AM_ISO12'), cnt('AM_ISO3'),
      cnt('PM_R1'), cnt('PM_R2'), cnt('PM_ISO12'), cnt('SC'), am, pm, cnt('N') + cnt('OC') + cnt('WEDAY'), al, cnt('OH')];
    const no = cs.getCell(rw, 1); no.value = i + 1; no.fill = fill('FFE699');
    const nm = cs.getCell(rw, 2); nm.value = n; nm.fill = fill(grp === 'A' || grp === 'B' ? 'F8CBAD' : 'FFE699');
    C2.forEach((c, j) => {
      const cell = cs.getCell(rw, j + 3);
      cell.value = c.fx ? { formula: c.fx(rw), result: vals[j] } : vals[j];
      if (c.na && c.na(n)) cell.fill = fill('BFBFBF');
      else if (c.bg) { cell.fill = fill(c.bg); if (c.fg) cell.font = { name: 'Arial', size: 9, bold: true, color: { argb: 'FF' + c.fg } }; }
    });
    for (let j = 1; j <= C2.length + 2; j++) {
      const cell = cs.getCell(rw, j); cell.border = border;
      cell.alignment = { horizontal: j === 2 ? 'left' : 'center', vertical: 'middle' };
      if (!cell.font || !cell.font.color) cell.font = font(9);
    }
  });
  const away = meta.away || {};
  if (Object.keys(away).length) {
    const r0 = hr + order.length + 2;
    cs.getCell(r0, 2).value = 'Not rostered this month'; cs.getCell(r0, 2).font = font(9);
    Object.keys(away).forEach((n, i) => { cs.getCell(r0 + 1 + i, 2).value = n; cs.getCell(r0 + 1 + i, 3).value = away[n]; });
  }
  const notes = cs.getCell(hr + order.length + 2, 8);
  notes.value = 'Counts look for each name between commas in the Roster sheet, so keep names spelt as they are and separated by ", ".';
  notes.font = { name: 'Arial', size: 8, italic: true };
  return wb;
}
