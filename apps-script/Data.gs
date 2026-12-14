/** Request codes shown on the EP form. Keep in sync with solver/roster_solver.py CODE_FLAGS. */
var CODES = [
  { code: 'AL', label: 'Annual leave', kind: 'leave' },
  { code: 'CG', label: 'Cuti ganti', kind: 'leave' },
  { code: 'MC', label: 'MC', kind: 'leave' },
  { code: 'LV', label: 'Other leave / outstation / posting', kind: 'leave', needsNote: true },
  { code: 'CRS', label: 'Course / meeting / exam', kind: 'activity', needsNote: true },
  { code: 'X', label: 'No call (no night / no weekend call)', kind: 'block' },
  { code: 'ON', label: 'I want a night shift', kind: 'wish' },
  { code: 'OC', label: 'I want on-call (weekend/PH)', kind: 'wish' },
  { code: 'AM', label: 'Prefer AM', kind: 'wish' },
  { code: 'AMO', label: 'AM only (no PM / night)', kind: 'wish' },
  { code: 'PM', label: 'Prefer PM', kind: 'wish' },
  { code: 'PMON', label: 'PM or night (no AM)', kind: 'wish' },
  { code: 'NOAM', label: 'No AM (morning commitment)', kind: 'block' },
  { code: 'OH', label: 'Office hour / admin', kind: 'wish' },
  { code: 'POST', label: 'Post call (off after a call I asked for)', kind: 'block' }
];
var CODE_SET = CODES.reduce(function (o, c) { o[c.code] = c; return o; }, {});

// ---------- staff ----------
function readStaff_() {
  return rows_('Staff').filter(function (r) { return r.name; }).map(function (r) {
    return {
      _row: r._row, name: String(r.name).trim(), group: String(r.group || 'C').trim(), pin: String(r.pin),
      active: bool_(r.active), admin: bool_(r.admin),
      pm_max_month: r.pm_max_month === '' ? null : Number(r.pm_max_month),
      can_weday: r.can_weday === '' ? null : bool_(r.can_weday),
      posts_only: r.posts_only ? String(r.posts_only).split(/[,\s]+/).filter(String) : [],
      note: r.note || ''
    };
  });
}

function writeStaffField_(name, changes) {
  var s = readStaff_().filter(function (x) { return x.name.toLowerCase() === String(name).toLowerCase(); })[0];
  if (!s) throw new Error('No staff named ' + name);
  var sh = sheet_('Staff'), head = SHEETS.Staff;
  Object.keys(changes).forEach(function (k) {
    var col = head.indexOf(k);
    if (col < 0 || k === 'name') return;
    var v = changes[k];
    if (k === 'posts_only' && Array.isArray(v)) v = v.join(',');
    if (k === 'pin') { sh.getRange(s._row, col + 1).setNumberFormat('@'); }
    if (k === 'group' && !getConfig_().groups[v]) throw new Error('Unknown group ' + v);
    sh.getRange(s._row, col + 1).setValue(v === null ? '' : v);
  });
  dirty_('Staff');
  return s.name;
}

// ---------- config ----------
function getConfig_() {
  var raw = setting_('config_json', '');
  return raw ? JSON.parse(raw) : JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function saveConfig_(cfg, who, why) {
  ['coverage', 'groups'].forEach(function (k) { if (!cfg[k]) throw new Error('Config missing ' + k); });
  setSetting_('config_json', JSON.stringify(cfg));
  log_(who, 'config', why || 'config saved');
}

// ---------- months ----------
function monthRow_(month) {
  return rows_('Months').filter(function (r) { return mk_(r.month) === month; })[0];
}

function monthMeta_(month) {
  var r = monthRow_(month) || {};
  var parts = month.split('-'), y = +parts[0], m = +parts[1];
  var nd = new Date(y, m, 0).getDate();
  var ph = String(r.public_holidays || '').split(/[,\s]+/).filter(String).map(Number);
  var deadline = r.deadline ? new Date(r.deadline) : new Date(y, m - 2, 24, 23, 59, 59);
  if (r.deadline) deadline.setHours(23, 59, 59);
  var days = [];
  for (var d = 1; d <= nd; d++) {
    var dt = new Date(y, m - 1, d);
    days.push({ day: d, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getDay()],
      weekend: dt.getDay() === 0 || dt.getDay() === 6, ph: ph.indexOf(d) >= 0 });
  }
  return {
    month: month, year: y, mon: m, ndays: nd, days: days, public_holidays: ph,
    away: r.away_json ? JSON.parse(r.away_json) : {},
    deadline: Utilities.formatDate(deadline, 'Asia/Kuala_Lumpur', "yyyy-MM-dd'T'HH:mm:ss"),
    deadline_passed: Date.now() > deadline.getTime(),
    open: r.open === '' || r.open === undefined ? true : bool_(r.open),
    status: r.status || '', status_detail: r.status_detail || '', exists: !!r.month
  };
}

function saveMonth_(month, fields) {
  var row = monthRow_(month) || {};
  var obj = { month: month, updated: new Date() };
  if (fields.public_holidays !== undefined) obj.public_holidays = [].concat(fields.public_holidays).join(',');
  if (fields.away !== undefined) obj.away_json = JSON.stringify(fields.away);
  if (fields.deadline !== undefined) obj.deadline = fields.deadline;
  if (fields.open !== undefined) obj.open = !!fields.open;
  if (fields.status !== undefined) obj.status = fields.status;
  if (fields.status_detail !== undefined) obj.status_detail = fields.status_detail;
  if (!row.month && obj.open === undefined) obj.open = true;
  upsert_('Months', function (x) { return mk_(x.month) === month; }, obj);
}

function defaultMonth_() {
  // the month EPs are requesting for: next month
  var now = new Date();
  var d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return Utilities.formatDate(d, 'Asia/Kuala_Lumpur', 'yyyy-MM');
}

// ---------- requests ----------
function readRequests_(month) {
  var out = {};
  rows_('Requests').forEach(function (r) {
    if (mk_(r.month) !== month) return;
    out[r.name] = { days: r.days_json ? JSON.parse(r.days_json) : {}, note: r.note || '', updated: r.updated };
  });
  return out;
}

function cleanDays_(days, meta) {
  var clean = {};
  Object.keys(days || {}).forEach(function (d) {
    var v = days[d] || {}, code = String(v.code || '').toUpperCase(), dn = Number(d);
    if (!code) return;
    if (!CODE_SET[code]) throw new Error('Unknown code ' + code + ' on day ' + d);
    if (!(dn >= 1 && dn <= meta.ndays)) throw new Error('Day ' + d + ' is not in ' + meta.month);
    var note = String(v.note || '').slice(0, 200);
    if (CODE_SET[code].needsNote && !note) throw new Error('Day ' + d + ': please write what the ' + CODE_SET[code].label.toLowerCase() + ' is');
    clean[dn] = { code: code, note: note };
  });
  return clean;
}

function saveRequests_(month, name, days, note, who) {
  var meta = monthMeta_(month);
  var clean = cleanDays_(days, meta);
  withLock_(function () {
    upsert_('Requests', function (x) { return mk_(x.month) === month && x.name === name; },
      { month: month, name: name, days_json: JSON.stringify(clean), note: String(note || '').slice(0, 1000), updated: new Date() });
  });
  log_(who, 'requests', month + ' ' + name + ' (' + Object.keys(clean).length + ' days)');
  return clean;
}

// ---------- overrides ----------
function readOverrides_(month) {
  return rows_('Overrides').filter(function (r) { return mk_(r.month) === month; }).map(function (r) {
    return { name: r.name, day: Number(r.day), shift: r.shift || null, kind: r.kind || 'lock', reason: r.reason || '', _row: r._row };
  });
}

function addOverride_(month, o, who) {
  sheet_('Overrides').appendRow([month, o.name, o.day, o.shift || '', o.kind || 'lock', o.reason || '', who, new Date()]);
  dirty_('Overrides');
  log_(who, 'override', month + ' ' + JSON.stringify(o));
}

function removeOverrides_(month, name, day, who) {
  var sh = sheet_('Overrides');
  var rows = readOverrides_(month).filter(function (o) { return o.name === name && (!day || o.day === Number(day)); });
  rows.sort(function (a, b) { return b._row - a._row; }).forEach(function (o) { sh.deleteRow(o._row); });
  dirty_('Overrides');
  log_(who, 'override-remove', month + ' ' + name + ' ' + (day || 'all'));
  return rows.length;
}

// ---------- rosters ----------
function readRoster_(month) {
  var r = rows_('Rosters').filter(function (x) { return mk_(x.month) === month; })[0];
  if (!r) return null;
  return {
    month: month, status: r.status, version: Number(r.version || 0), updated: r.updated, by: r.by,
    result: r.result_json ? JSON.parse(r.result_json) : null,
    review: r.review_json ? JSON.parse(r.review_json) : null,
    edits: r.edits_json ? JSON.parse(r.edits_json) : [],
    published: r.published_json ? JSON.parse(r.published_json) : null,
    published_at: r.published_at || null
  };
}

function writeRoster_(month, fields) {
  var cur = readRoster_(month);
  var obj = { month: month, updated: new Date() };
  if (fields.status !== undefined) obj.status = fields.status;
  if (fields.by !== undefined) obj.by = fields.by;
  if (fields.result !== undefined) obj.result_json = JSON.stringify(fields.result);
  if (fields.review !== undefined) obj.review_json = fields.review ? JSON.stringify(fields.review) : '';
  if (fields.edits !== undefined) obj.edits_json = JSON.stringify(fields.edits);
  if (fields.published !== undefined) { obj.published_json = JSON.stringify(fields.published); obj.published_at = new Date(); }
  if (fields.newVersion) obj.version = (cur ? cur.version : 0) + 1;
  ['result_json', 'published_json'].forEach(function (k) {
    if ((obj[k] || '').length > 49000) throw new Error('Roster too large for one cell (' + k + ')');
  });
  upsert_('Rosters', function (x) { return mk_(x.month) === month; }, obj);
}
