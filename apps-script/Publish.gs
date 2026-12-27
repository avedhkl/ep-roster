/** Write the roster as a formatted tab ("Roster YYYY-MM") in the HKL layout and colours. */
var COLS = [
  { h1: 'Date', h2: '', w: 40 }, { h1: 'Day', h2: '', w: 55 },
  { h1: '8 AM - 4 PM', h2: 'Resus 1', shift: 'AM_R1', c: '#FF0000', w: 95 },
  { h1: '', h2: 'Resus 2', shift: 'AM_R2', c: '#FDA117', w: 95 },
  { h1: '', h2: 'Iso 1 & Iso 2', shift: 'AM_ISO12', c: '#62FF24', w: 95 },
  { h1: '', h2: 'Iso 3, Yellow Obs & Decont', shift: 'AM_ISO3', c: '#00B0F0', w: 95 },
  { h1: '', h2: 'FIRST CALL', shift: 'FC', alt: 'WEDAY', c: '#FFFF00', w: 120 },
  { h1: '2 PM - 10 PM', h2: 'Resus 1, Decont & Iso 3', shift: 'PM_R1', c: '#FF0000', w: 95 },
  { h1: '', h2: 'Resus 2', shift: 'PM_R2', c: '#FDA117', w: 95 },
  { h1: '', h2: 'Iso 1 & Iso 2', shift: 'PM_ISO12', c: '#62FF24', w: 95 },
  { h1: '', h2: 'SECOND CALL', shift: 'SC', c: '#FFFF00', w: 95 },
  { h1: '4 PM - 8 AM', h2: 'SECOND CALL (WEEKEND)', shift: 'OC', c: '#FFFF00', w: 120 },
  { h1: '10 PM - 10 AM', h2: 'NIGHT', shift: 'N', c: '#FF0000', w: 120 },
  { h1: 'Post Call & Post Night', h2: '', extra: 'post', w: 120 },
  { h1: 'Standby VVIP', h2: '', extra: 'vvip', w: 85 },
  { h1: 'Office Hour', h2: '', shift: 'OH', w: 160 },
  { h1: 'Other Activities', h2: '', extra: 'activities', w: 260 },
  { h1: 'Annual Leave', h2: '', extra: 'leave', w: 200 }
];
var HEAD_BLUE = '#558ED5', WEEKEND_BLUE = '#A6C9EB', GREY = '#7F7F7F';

function publishRosterTab_(month) {
  var r = readRoster_(month), inp = buildSolverInput_(month), meta = monthMeta_(month);
  var assign = r.result.assign, extras = rosterExtras_(inp, assign);
  var order = inp.staff.map(function (s) { return s.name; });
  var title = 'Roster ' + month;
  var ss = ss_(), sh = ss.getSheetByName(title);
  if (sh) ss.deleteSheet(sh);
  sh = ss.insertSheet(title, 0);
  var monName = Utilities.formatDate(new Date(meta.year, meta.mon - 1, 1), 'Asia/Kuala_Lumpur', 'MMMM yyyy').toUpperCase();
  var nc = COLS.length;
  // The title spans columns 3..nc, not 1..nc: columns 1-2 (Date/Day) are frozen below, and a
  // merge can't cross a frozen-column boundary - Sheets refuses setFrozenColumns in that case.
  sh.getRange(1, 1, 2, 2).merge();
  sh.getRange(1, 3).setValue('EMERGENCY PHYSICIAN ' + monName + ' ROSTER').setFontSize(14).setFontWeight('bold');
  sh.getRange(2, 3).setValue('Emergency and Trauma Department, Hospital Kuala Lumpur').setFontWeight('bold');
  sh.getRange(1, 3, 1, nc - 2).merge().setHorizontalAlignment('center');
  sh.getRange(2, 3, 1, nc - 2).merge().setHorizontalAlignment('center');
  var h1 = COLS.map(function (c) { return c.h1; }), h2 = COLS.map(function (c) { return c.h2; });
  sh.getRange(4, 1, 2, nc).setValues([h1, h2]).setFontWeight('bold').setFontSize(9).setWrap(true)
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setBackground(HEAD_BLUE);
  [[4, 1, 2, 1], [4, 2, 2, 1], [4, 3, 1, 5], [4, 8, 1, 4]].forEach(function (m) { sh.getRange(m[0], m[1], m[2], m[3]).merge(); });
  for (var j = 12; j <= nc; j++) if (!COLS[j - 1].h2) sh.getRange(4, j, 2, 1).merge();
  COLS.forEach(function (c, j) { if (c.c && c.h2) sh.getRange(5, j + 1).setBackground(c.c); sh.setColumnWidth(j + 1, c.w); });

  var rows = [], bgs = [];
  meta.days.forEach(function (di) {
    var d = di.day, lst = assign[String(d)] || [], e = extras[d] || {};
    var we = di.weekend || di.ph;
    var row = COLS.map(function (c, j) {
      if (j === 0) return d;
      if (j === 1) return di.dow + (di.ph ? ' (PH)' : '');
      if (c.shift) {
        var want = we && c.alt ? c.alt : c.shift;
        return lst.filter(function (t) { return t[0] === want; }).map(function (t) { return t[1]; })
          .sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); }).join(', ');
      }
      if (c.extra === 'post') return (e.post || []).join(', ');
      if (c.extra === 'vvip') return e.vvip || '';
      if (c.extra === 'activities') return (e.activities || []).join('; ');
      if (c.extra === 'leave') return (e.leave || []).join(', ');
      return '';
    });
    rows.push(row);
    bgs.push(COLS.map(function (c, j) {
      if (we) return c.extra === 'vvip' ? '#FFFF00' : WEEKEND_BLUE;
      return c.shift === 'OC' ? GREY : null;
    }));
  });
  var body = sh.getRange(6, 1, rows.length, nc);
  body.setValues(rows).setBackgrounds(bgs).setFontSize(9).setWrap(true).setVerticalAlignment('middle');
  sh.getRange(6, 1, rows.length, 16).setHorizontalAlignment('center');
  sh.getRange(4, 1, rows.length + 2, nc).setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);
  sh.setFrozenRows(5); sh.setFrozenColumns(2);

  // summary table on the right
  var stats = personStats_(inp, assign);
  var sc = nc + 2;
  var head = ['No', 'EP', 'Group', 'Night (not Fri)', 'Friday / pre-PH night', 'Weekend 2nd call', 'Weekend 1st call', 'Total calls', 'PM', 'AM', 'Office hour'];
  var sv = stats.map(function (s, i) { return [i + 1, s.name, s.group, s.night, s.fri_night, s.oc, s.weday, s.calls, s.pm, s.am, s.oh]; });
  sh.getRange(4, sc, 1, head.length).setValues([head]).setFontWeight('bold').setFontSize(9).setWrap(true).setBackground(HEAD_BLUE).setHorizontalAlignment('center');
  if (sv.length) sh.getRange(5, sc, sv.length, head.length).setValues(sv).setFontSize(9).setHorizontalAlignment('center')
    .setBorder(true, true, true, true, true, true);
  sh.setColumnWidth(sc + 1, 90);
  var away = Object.keys(meta.away || {});
  if (away.length) {
    sh.getRange(6 + sv.length, sc + 1).setValue('Not rostered this month').setFontWeight('bold');
    sh.getRange(7 + sv.length, sc + 1, away.length, 2).setValues(away.map(function (n) { return [n, meta.away[n]]; })).setFontSize(9);
  }
  sh.getRange(rows.length + 8, 1).setValue('Generated by EP Roster app, version ' + r.version + ', ' +
    Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'd MMM yyyy HH:mm')).setFontStyle('italic').setFontSize(8);
  return ss.getUrl() + '#gid=' + sh.getSheetId();
}
