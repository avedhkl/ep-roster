/** EP HKL Roster — Apps Script backend, all in one file. Paste this whole file into Code.gs. Generated from the separate .gs files in this folder. */

// ======================= Code.gs =======================
/**
 * EP HKL Roster — Apps Script API.
 * Bound to the Google Sheet owned by avedhkl@moh.gov.my (the database).
 * Deploy: Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone.
 * Run setup() once from the editor before the first deployment.
 */

var SHEETS = {
  Settings: ['key', 'value'],
  Staff: ['name', 'group', 'pin', 'active', 'admin', 'pm_max_month', 'can_weday', 'posts_only', 'note'],
  Months: ['month', 'public_holidays', 'away_json', 'deadline', 'open', 'status', 'status_detail', 'updated'],
  Requests: ['month', 'name', 'days_json', 'note', 'updated'],
  Rosters: ['month', 'status', 'version', 'updated', 'by', 'result_json', 'review_json', 'edits_json', 'published_json', 'published_at'],
  Overrides: ['month', 'name', 'day', 'shift', 'kind', 'reason', 'by', 'created'],
  Questions: ['month', 'name', 'questions_json', 'source_json', 'status', 'answer', 'updated'],
  Log: ['time', 'who', 'action', 'detail'],
  // Append-only archive of every hand-finalized roster ever uploaded, kept even after later
  // months overwrite the single-row-per-month Rosters tab - a record to learn from later.
  FinalRosters: ['month', 'assign_json', 'extras_json', 'by', 'at']
};

// ---------- HTTP entry points ----------
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action) return handle_(p);
  return json_({ ok: true, app: 'EP HKL Roster API', time: new Date().toISOString() });
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json_({ ok: false, error: 'Bad JSON' }); }
  return handle_(body);
}

/** Built on first use: Apps Script runs files in order, so later files' functions are not defined yet at load time. */
function routes_() {
  return {
  // public
  'ping': { role: null, fn: function (b) { return { time: new Date().toISOString() }; } },
  'staffNames': { role: null, fn: apiStaffNames_ },
  'login': { role: null, fn: apiLogin_ },
  // EP
  'monthInfo': { role: 'ep', fn: apiMonthInfo_ },
  'myRequests': { role: 'ep', fn: apiMyRequests_ },
  'saveMyRequests': { role: 'ep', fn: apiSaveMyRequests_ },
  'aiParseRequest': { role: 'ep', fn: apiAiParseRequest_ },
  'publishedRoster': { role: 'ep', fn: apiPublishedRoster_ },
  'changeMyPin': { role: 'ep', fn: apiChangeMyPin_ },
  'setPin': { role: 'admin', fn: apiSetPin_ },
  // roster maker
  'adminOverview': { role: 'admin', fn: apiAdminOverview_ },
  'saveMonth': { role: 'admin', fn: apiSaveMonth_ },
  'getConfig': { role: 'admin', fn: apiGetConfig_ },
  'saveConfig': { role: 'admin', fn: apiSaveConfig_ },
  'saveStaff': { role: 'admin', fn: apiSaveStaff_ },
  'generate': { role: 'admin', fn: apiGenerate_ },
  'getRoster': { role: 'admin', fn: apiGetRoster_ },
  'editRoster': { role: 'admin', fn: apiEditRoster_ },
  'aiReview': { role: 'admin', fn: apiAiReview_ },
  'publish': { role: 'admin', fn: apiPublish_ },
  'botChat': { role: 'admin', fn: apiBotChat_ },
  'saveRequestsFor': { role: 'admin', fn: apiSaveRequestsFor_ },
  'importSheetTabs': { role: 'admin', fn: apiImportSheetTabs_ },
  'importFromSheet': { role: 'admin', fn: apiImportFromSheet_ },
  'listQuestions': { role: 'admin', fn: apiListQuestions_ },
  'answerQuestion': { role: 'admin', fn: apiAnswerQuestion_ },
  'dismissQuestion': { role: 'admin', fn: apiDismissQuestion_ },
  'setOverride': { role: 'admin', fn: apiSetOverride_ },
  'uploadRoster': { role: 'admin', fn: apiUploadRoster_ },
  // GitHub Action
  'solverInput': { role: 'solver', fn: apiSolverInput_ },
  'solverResult': { role: 'solver', fn: apiSolverResult_ }
  };
}

function handle_(b) {
  try {
    var r = routes_()[b.action];
    if (!r) return json_({ ok: false, error: 'Unknown action: ' + b.action });
    var user = null;
    if (r.role === 'solver') {
      if (!b.key || b.key !== prop_('SOLVER_KEY')) return json_({ ok: false, error: 'Bad solver key' });
      user = { name: 'solver', role: 'solver' };
    } else if (r.role) {
      user = verifyToken_(b.token);
      if (!user) return json_({ ok: false, error: 'Please log in again', auth: false });
      if (r.role === 'admin' && !user.admin) return json_({ ok: false, error: 'Roster maker access only' });
    }
    var data = r.fn(b, user);
    return json_({ ok: true, data: data });
  } catch (err) {
    log_('system', 'error', b.action + ': ' + err);
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- auth ----------
function apiStaffNames_() {
  return readStaff_().filter(function (s) { return s.active; }).map(function (s) { return s.name; });
}

function apiLogin_(b) {
  var name = String(b.name || '').trim(), pin = String(b.pin || '').trim();
  var s = readStaff_().filter(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })[0];
  var ok = s && s.active && pin.length >= 4 && pinMatches_(s, pin);
  if (!ok) {
    Utilities.sleep(600);
    throw new Error('Name or PIN not recognised');
  }
  var stored = s.pin;
  if (stored.indexOf('h:') !== 0) {            // first login with a plain PIN typed into the Sheet: store it scrambled from now on
    stored = pinHash_(s.name, pin);
    writeStaffField_(s.name, { pin: stored });
  }
  log_(s.name, 'login', '');
  return { token: makeToken_(s.name, s.admin, stored), name: s.name, admin: !!s.admin, group: s.group };
}

// ---------- PINs ----------
/** PINs are kept as "h:" + an HMAC of name and PIN, never as plain text. A plain PIN typed into the Sheet by hand still works once. */
function pinHash_(name, pin) {
  return 'h:' + sign_(String(name).toLowerCase() + '|' + String(pin));
}

function pinMatches_(s, pin) {
  var stored = String(s.pin || '');
  if (!stored) return false;
  return stored.indexOf('h:') === 0 ? stored === pinHash_(s.name, pin) : stored === String(pin);
}

function checkNewPin_(pin) {
  pin = String(pin || '').trim();
  if (pin.length < 4 || pin.length > 20) throw new Error('PIN must be 4 to 20 characters');
  if (/\s/.test(pin)) throw new Error('PIN cannot contain spaces');
  if (/^0/.test(pin)) throw new Error('PIN cannot start with 0 (Google Sheets drops a leading zero). Please choose another PIN.');
  return pin;
}

/** Short fingerprint of the stored PIN, carried in the token: changing the PIN logs out other devices. */
function pinVer_(stored) { return sign_('pv|' + String(stored || '')).slice(0, 10); }

function apiChangeMyPin_(b, user) {
  var s = readStaff_().filter(function (x) { return x.name === user.name; })[0];
  if (!s || !pinMatches_(s, String(b.oldPin || '').trim())) { Utilities.sleep(600); throw new Error('Your current PIN is not correct'); }
  var pin = checkNewPin_(b.newPin);
  if (pin === String(b.oldPin || '').trim()) throw new Error('The new PIN is the same as the current one');
  var stored = pinHash_(s.name, pin);
  writeStaffField_(s.name, { pin: stored });
  log_(s.name, 'pin-change', 'changed own PIN');
  return { token: makeToken_(s.name, s.admin, stored) };
}

/** Roster maker sets (or randomises) someone's PIN. The new PIN is returned once so it can be passed on. */
function apiSetPin_(b, user) {
  var s = readStaff_().filter(function (x) { return x.name === b.name; })[0];
  if (!s) throw new Error('No staff named ' + b.name);
  var pin = String(b.pin || '').trim() ? checkNewPin_(b.pin) : String(Math.floor(1000 + Math.random() * 9000));
  writeStaffField_(s.name, { pin: pinHash_(s.name, pin) });
  log_(user.name, 'pin-reset', 'reset PIN for ' + s.name);
  return { name: s.name, pin: pin };
}

function makeToken_(name, admin, storedPin) {
  var exp = Date.now() + 1000 * 60 * 60 * 24 * 14; // 14 days
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify({ n: name, a: !!admin, e: exp, v: pinVer_(storedPin) }));
  return payload + '.' + sign_(payload);
}

function verifyToken_(tok) {
  if (!tok || tok.indexOf('.') < 0) return null;
  var parts = tok.split('.');
  if (sign_(parts[0]) !== parts[1]) return null;
  var p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
  if (p.e < Date.now()) return null;
  var s = readStaff_().filter(function (x) { return x.name === p.n; })[0];
  if (!s || !s.active) return null;
  if (p.v && p.v !== pinVer_(s.pin)) return null;   // PIN changed since this login
  return { name: s.name, admin: !!s.admin, role: s.admin ? 'admin' : 'ep', group: s.group };
}

function sign_(text) {
  var sig = Utilities.computeHmacSha256Signature(text, prop_('TOKEN_SECRET'));
  return Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}

// ---------- helpers ----------
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) {
    sh = ss_().insertSheet(name);
    sh.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Read a table into objects keyed by header. Each object gets _row (1-based sheet row).
    Cached per request; Staff and Settings are also kept in CacheService for 5 minutes (cleared on any change). */
var _RC = {};
var SHARED_CACHE = { Staff: 1, Settings: 1 };

function rows_(name) {
  if (_RC[name]) return _RC[name];
  var v = null, ck = 'rows_' + name;
  if (SHARED_CACHE[name]) {
    try { var hit = CacheService.getScriptCache().get(ck); if (hit) v = JSON.parse(hit); } catch (e) { v = null; }
  }
  if (!v) {
    v = sheet_(name).getDataRange().getValues();
    if (SHARED_CACHE[name]) { try { CacheService.getScriptCache().put(ck, JSON.stringify(v), 300); } catch (e) { } }
  }
  var h = v[0] || [];
  _RC[name] = v.slice(1).map(function (r, i) {
    var o = { _row: i + 2 };
    h.forEach(function (k, j) { o[k] = r[j]; });
    return o;
  });
  return _RC[name];
}

/** Call after writing to a tab so later reads see the change. */
function dirty_(name) {
  delete _RC[name];
  if (SHARED_CACHE[name]) { try { CacheService.getScriptCache().remove('rows_' + name); } catch (e) { } }
}

function upsert_(name, keyFn, obj) {
  var sh = sheet_(name), head = SHEETS[name];
  var existing = rows_(name).filter(keyFn)[0];
  var row = head.map(function (k) { return obj[k] !== undefined ? obj[k] : (existing ? existing[k] : ''); });
  if (existing) sh.getRange(existing._row, 1, 1, head.length).setValues([row]);
  else sh.appendRow(row);
  dirty_(name);
}

function log_(who, action, detail) {
  try { sheet_('Log').appendRow([new Date(), who, action, String(detail || '').slice(0, 4000)]); } catch (e) { }
}

function setting_(key, fallback) {
  var r = rows_('Settings').filter(function (x) { return x.key === key; })[0];
  return r && r.value !== '' ? r.value : fallback;
}

function setSetting_(key, value) {
  upsert_('Settings', function (x) { return x.key === key; }, { key: key, value: value });
}

function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE' || v === 1 || v === '1'; }

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/** Month key as 'yyyy-MM' even if the sheet turned it into a Date. */
function mk_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Kuala_Lumpur', 'yyyy-MM');
  return String(v || '').trim();
}

/** Simple trigger: someone edited the Sheet by hand, so drop the cached copy of that tab. */
function onEdit(e) {
  try { dirty_(e.range.getSheet().getName()); } catch (err) { }
}

// ======================= Data.gs =======================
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

// ======================= Api.gs =======================
// ---------- EP endpoints ----------
function apiMonthInfo_(b, user) {
  var month = b.month || defaultMonth_();
  var meta = monthMeta_(month);
  meta.codes = CODES;
  meta.default_month = defaultMonth_();
  meta.roster_status = (readRoster_(month) || {}).status || '';
  meta.wish_counts = wishCounts_(month, user.name);
  return meta;
}

/** How many other active EPs already asked for each wish code (ON, OC, AM...), per day.
    Counts only — never names or notes — so people can space out requests like ON/OC without
    seeing each other's leave or private notes. */
function wishCounts_(month, exceptName) {
  var reqs = readRequests_(month), out = {};
  Object.keys(reqs).forEach(function (name) {
    if (name === exceptName) return;
    var days = reqs[name].days || {};
    Object.keys(days).forEach(function (d) {
      var code = days[d].code;
      if (!CODE_SET[code] || CODE_SET[code].kind !== 'wish') return;
      out[d] = out[d] || {};
      out[d][code] = (out[d][code] || 0) + 1;
    });
  });
  return out;
}

function apiMyRequests_(b, user) {
  var month = b.month || defaultMonth_();
  var r = readRequests_(month)[user.name] || { days: {}, note: '' };
  return { month: month, name: user.name, days: r.days, note: r.note, updated: r.updated || null };
}

function apiSaveMyRequests_(b, user) {
  var month = b.month || defaultMonth_();
  var meta = monthMeta_(month);
  if (!user.admin && (meta.deadline_passed || !meta.open)) {
    throw new Error('Requests for ' + month + ' are closed (deadline ' + meta.deadline.slice(0, 10) + '). Please contact the roster maker.');
  }
  var days = saveRequests_(month, user.name, b.days, b.note, user.name);
  return { saved: Object.keys(days).length, month: month };
}

function apiAiParseRequest_(b, user) {
  var month = b.month || defaultMonth_();
  return aiParseRequest_(String(b.text || '').slice(0, 2000), monthMeta_(month), user.name);
}

function apiPublishedRoster_(b, user) {
  var month = b.month || defaultMonth_();
  var r = readRoster_(month);
  if (!r || !r.published) return { month: month, published: false };
  return { month: month, published: true, meta: monthMeta_(month), assign: r.published.assign, extras: r.published.extras || {},
    published_at: r.published_at, changed_since: r.status !== 'published' };
}

// ---------- roster maker endpoints ----------
function apiAdminOverview_(b) {
  var month = b.month || defaultMonth_();
  var staff = readStaff_();
  var reqs = readRequests_(month);
  var meta = monthMeta_(month);
  var roster = readRoster_(month);
  return {
    meta: meta, codes: CODES,
    staff: staff.map(function (s) {
      return { name: s.name, group: s.group, active: s.active, admin: s.admin, pin_set: !!s.pin,
        pm_max_month: s.pm_max_month, can_weday: s.can_weday, posts_only: s.posts_only, note: s.note,
        submitted: !!reqs[s.name], updated: reqs[s.name] ? reqs[s.name].updated : null, away: meta.away[s.name] || '' };
    }),
    requests: reqs,
    overrides: readOverrides_(month),
    open_questions: readQuestions_(month).filter(function (q) { return q.status === 'open'; }).length,
    roster: roster ? { status: roster.status, version: roster.version, updated: roster.updated } : null
  };
}

function apiSaveMonth_(b, user) {
  saveMonth_(b.month, b.fields || {});
  log_(user.name, 'month', b.month + ' ' + JSON.stringify(b.fields));
  return monthMeta_(b.month);
}

function publicStaff_() {
  return readStaff_().map(function (s) { var o = {}; Object.keys(s).forEach(function (k) { if (k !== 'pin' && k !== '_row') o[k] = s[k]; }); o.pin_set = !!s.pin; return o; });
}

function apiGetConfig_() { return { config: getConfig_(), staff: publicStaff_(), import_sheet_id: setting_('import_sheet_id', '') }; }

function apiSaveConfig_(b, user) {
  saveConfig_(b.config, user.name, b.reason || 'edited in console');
  return getConfig_();
}

function apiSaveStaff_(b, user) {
  // b.staff: {name, ...fields}; b.add: true to add a new person
  var s = b.staff || {};
  if (b.add) {
    if (readStaff_().some(function (x) { return x.name.toLowerCase() === String(s.name).toLowerCase(); })) throw new Error('Name already exists');
    var pin = s.pin ? checkNewPin_(s.pin) : String(Math.floor(1000 + Math.random() * 9000));
    sheet_('Staff').appendRow([s.name, s.group || 'C', pinHash_(s.name, pin), true, !!s.admin, s.pm_max_month === undefined ? '' : s.pm_max_month,
      s.can_weday === undefined ? '' : s.can_weday, (s.posts_only || []).join(','), s.note || '']);
    dirty_('Staff');
    log_(user.name, 'staff-add', s.name);
    return { staff: publicStaff_(), new_pin: pin, name: s.name };
  } else {
    var ch = {};
    Object.keys(s).forEach(function (k) { if (k !== 'name') ch[k] = s[k]; });
    delete ch.pin; delete ch.reset_pin;   // PINs change only through setPin / changeMyPin
    writeStaffField_(s.name, ch);
    log_(user.name, 'staff', s.name + ' ' + JSON.stringify(ch));
  }
  return { staff: publicStaff_() };
}

function apiSaveRequestsFor_(b, user) {
  // roster maker entering / correcting requests on behalf of an EP (allowed after deadline)
  var days = saveRequests_(b.month, b.name, b.days, b.note, user.name);
  return { saved: Object.keys(days).length };
}

// ---------- import requests from the old free-text sheet ----------
/** Accepts a bare spreadsheet ID or a full Google Sheets URL. */
function extractSheetId_(s) {
  s = String(s || '').trim();
  var m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : s;
}

function apiImportSheetTabs_(b, user) {
  var id = extractSheetId_(b.sheetId);
  if (!id) throw new Error('Paste the sheet URL or ID first');
  setSetting_('import_sheet_id', id);
  var ss;
  try { ss = SpreadsheetApp.openById(id); }
  catch (e) {
    log_(user.name, 'import-error', id + ' ' + e);
    throw new Error('Cannot open that sheet. Check the link, and share the old sheet (Viewer is enough) with avedhkl@moh.gov.my, the account that runs this app. If you just updated the app, also re-run setup once in the Apps Script editor to approve the new permission. (' + String(e.message || e).slice(0, 120) + ')');
  }
  log_(user.name, 'import-tabs', id);
  return { tabs: ss.getSheets().map(function (s) { return s.getName(); }) };
}

/** Import one month's tab of the old free-text request sheet (name in column A, day numbers across the first row).
    Simple cells (AL, X, ON, OC, AM, PM, CG, MC, post call...) are read directly; only real free text goes to Claude,
    in a few batched calls. Stops safely before the Apps Script time limit; press Import again to continue. */
function apiImportFromSheet_(b, user) {
  var t0 = Date.now();
  var month = b.month, id = extractSheetId_(b.sheetId), tabName = String(b.tabName || '');
  if (!id || !tabName) throw new Error('Pick a sheet and a tab first');
  setSetting_('import_sheet_id', id);
  var meta = monthMeta_(month);
  var ss;
  try { ss = SpreadsheetApp.openById(id); }
  catch (e) { throw new Error('Cannot open that sheet: ' + String(e.message || e).slice(0, 150)); }
  var sh = ss.getSheetByName(tabName);
  if (!sh) throw new Error('No tab named ' + tabName);
  var rows = sh.getDataRange().getDisplayValues();
  if (!rows.length) throw new Error('That tab is empty');
  // find the header row (first row with "1" then "2" across) and its day columns
  var hdrRow = -1, dayCols = [];
  for (var hr = 0; hr < Math.min(rows.length, 5) && hdrRow < 0; hr++) {
    var cols = [];
    for (var c = 1; c < rows[hr].length; c++) {
      var m = String(rows[hr][c] || '').trim().match(/^(\d{1,2})\b/);
      var day = m ? Number(m[1]) : null;
      if (day && day === cols.length + 1 && day <= 31) cols.push({ col: c, day: day });
      else if (cols.length) break;
    }
    if (cols.length >= 28) { hdrRow = hr; dayCols = cols; }
  }
  if (hdrRow < 0) throw new Error('Could not find the day numbers 1..' + meta.ndays + ' across the top of tab "' + tabName + '". Is it the right tab for ' + month + '?');
  if (dayCols.length !== meta.ndays) throw new Error('Tab "' + tabName + '" has ' + dayCols.length + ' day columns but ' + month + ' has ' + meta.ndays + ' days. Check the month selected at the top of the console.');

  var matcher = nameMatcher_();
  var existing = readRequests_(month);
  var result = { imported: [], skipped_no_match: [], skipped_existing: [], errors: [], questions: [], matched: [], remaining: [] };
  var people = []; // {name, days:{}, free:{day:text}}
  for (var r = hdrRow + 1; r < rows.length; r++) {
    var rawName = String(rows[r][0] || '').trim();
    if (!rawName || /^(month|hta|ep cme|standby)$/i.test(rawName)) continue;
    var cells = {};
    dayCols.forEach(function (dc) { var v = String(rows[r][dc.col] || '').trim(); if (v) cells[dc.day] = v; });
    var name = matcher(rawName);
    if (!name) { if (Object.keys(cells).length) result.skipped_no_match.push(rawName); continue; }
    if (name.toLowerCase() !== rawName.toLowerCase()) result.matched.push(rawName + ' → ' + name);
    if (!Object.keys(cells).length) continue;
    if (existing[name] && !b.overwrite) { result.skipped_existing.push(name); continue; }
    var p = { name: name, days: {}, free: {} };
    Object.keys(cells).forEach(function (d) {
      var q = quickCode_(cells[d]);
      if (q) p.days[d] = q; else p.free[d] = cells[d];
    });
    people.push(p);
  }

  // free text -> Claude, a few people per call
  var needAi = people.filter(function (p) { return Object.keys(p.free).length; });
  for (var i = 0; i < needAi.length; i += 8) {
    var batch = needAi.slice(i, i + 8);
    if (Date.now() - t0 > 4.5 * 60 * 1000) { batch.concat(needAi.slice(i + 8)).forEach(function (p) { p.pending = true; }); break; }
    var payload = {};
    batch.forEach(function (p) { payload[p.name] = p.free; });
    try {
      var out = callClaudeJson_(requestRulesText_(meta) +
        '\n\nYou get several EPs at once, as {"Name": {"day": "what they wrote in that day\'s cell"}}. Each cell belongs to that day only, unless the text clearly names other days.',
        JSON.stringify(payload),
        '{"Name": {"days": [{"day": 7, "code": "CRS", "note": "TLSM course"}], "questions": ["only if unclear"]}}', 4000);
      batch.forEach(function (p) {
        var o = out[p.name] || {};
        (o.days || []).forEach(function (d) {
          var code = String(d.code || '').toUpperCase(), dn = Number(d.day);
          if (CODE_SET[code] && dn >= 1 && dn <= meta.ndays) p.days[dn] = { code: code, note: String(d.note || '').slice(0, 200) };
        });
        Object.keys(p.free).forEach(function (d) {   // anything Claude skipped: keep as a course/activity note rather than lose it
          if (!p.days[d]) p.days[d] = { code: 'CRS', note: p.free[d].slice(0, 200) };
        });
        if ((o.questions || []).length) {
          result.questions.push({ name: p.name, questions: o.questions.map(String) });
          p.saveQuestions = o.questions.map(String);
        }
      });
    } catch (e) {
      batch.forEach(function (p) { result.errors.push({ name: p.name, error: String(e.message || e) }); p.failed = true; });
    }
  }

  people.forEach(function (p) {
    if (p.failed) return;
    if (p.pending) { result.remaining.push(p.name); return; }
    Object.keys(p.days).forEach(function (d) { // notes are required for LV/CRS
      if (CODE_SET[p.days[d].code].needsNote && !p.days[d].note) p.days[d].note = p.days[d].code === 'LV' ? 'leave' : 'activity';
    });
    try {
      saveRequests_(month, p.name, p.days, '', user.name + ' (import)');
      result.imported.push({ name: p.name, days: Object.keys(p.days).length });
      if (p.saveQuestions) saveQuestion_(month, p.name, p.saveQuestions, p.free);
    } catch (e) { result.errors.push({ name: p.name, error: String(e.message || e) }); }
  });
  log_(user.name, 'import', month + ' ' + tabName + ': ' + result.imported.length + ' imported, ' + result.skipped_no_match.length +
    ' no match, ' + result.skipped_existing.length + ' already submitted, ' + result.errors.length + ' errors, ' + result.remaining.length + ' remaining');
  return result;
}

/** Plain codes people write in the old sheet, read without AI. Returns {code, note} or null for free text. */
function quickCode_(text) {
  var t = String(text).trim(), lo = t.toLowerCase().replace(/\s+/g, ' ');
  var rest = function (re) { return t.replace(re, '').replace(/^[\s:\-–(]+|[\s)]+$/g, ''); };
  if (/^(x|no|nc|no call|no oc|no oncall|no on call)$/.test(lo)) return { code: 'X', note: '' };
  if (/^(x|no call)\s*\(.*\)$/.test(lo) || /^x\s+\w/.test(lo)) return { code: 'X', note: rest(/^(x|no call)/i) };
  if (/^(al|cuti|annual leave)$/.test(lo)) return { code: 'AL', note: '' };
  if (/^al\s*[\(\-:]/.test(lo) || /^al\s+\w/.test(lo)) return { code: 'AL', note: rest(/^al/i) };
  if (/^(cg|cuti ganti)(\s*\(.*\))?$/.test(lo)) return { code: 'CG', note: rest(/^(cg|cuti ganti)/i) };
  if (/^mc$/.test(lo)) return { code: 'MC', note: '' };
  if (/^(paternity|maternity) leave$/.test(lo)) return { code: 'LV', note: t };
  if (/^hta$/.test(lo)) return { code: 'LV', note: 'HTA posting' };
  if (/^(on|night|night shift|ed night shift)$/.test(lo)) return { code: 'ON', note: '' };
  if (/^(oc|on call|oncall)$/.test(lo)) return { code: 'OC', note: '' };
  if (/^(pc|post call|postcall|post night|pno)$/.test(lo)) return { code: 'POST', note: '' };
  if (/^am$/.test(lo)) return { code: 'AM', note: '' };
  if (/^am only$/.test(lo)) return { code: 'AMO', note: '' };
  if (/^pm$/.test(lo)) return { code: 'PM', note: '' };
  if (/^(pm\/on|on\/pm|pm or on|on or pm)$/.test(lo)) return { code: 'PMON', note: '' };
  if (/^(oh|am\/oh|oh\/am|office hour)$/.test(lo)) return { code: 'OH', note: '' };
  return null;
}

/** Match a name from the old sheet to an EP in the app: exact, alias (Settings "import_aliases"), or a unique prefix. */
function nameMatcher_() {
  var staff = readStaff_().filter(function (s) { return s.active; });
  var norm = function (x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
  var byNorm = {};
  staff.forEach(function (s) { byNorm[norm(s.name)] = s.name; });
  var aliases = { azman: 'Azman.A', azmana: 'Azman.A', azmans: 'Azman.S', chanxinyi: 'Chan', elise: 'Elise Wong', jess: 'Jessica' };
  try { var extra = JSON.parse(setting_('import_aliases', '{}')); Object.keys(extra).forEach(function (k) { aliases[norm(k)] = extra[k]; }); } catch (e) { }
  return function (raw) {
    var n = norm(raw);
    if (!n) return null;
    if (byNorm[n]) return byNorm[n];
    if (aliases[n] && byNorm[norm(aliases[n])]) return byNorm[norm(aliases[n])];
    var hits = staff.filter(function (s) { var k = norm(s.name); return k.indexOf(n) === 0 || n.indexOf(k) === 0; });
    return hits.length === 1 ? hits[0].name : null;
  };
}

function apiGenerate_(b, user) {
  var month = b.month;
  if (b.keepEditsAsLocks) editsToLocks_(month, user.name);
  dispatchSolver_(month, user.name);
  return monthMeta_(month);
}

function apiGetRoster_(b) {
  var month = b.month;
  var r = readRoster_(month);
  var meta = monthMeta_(month);
  if (!r || !r.result) return { month: month, meta: meta, roster: null };
  var inp = buildSolverInput_(month);
  return { month: month, meta: meta, roster: r, requests: inp.requests, staff: inp.staff,
    stats: personStats_(inp, r.result.assign), errors: validateRoster_(inp, r.result.assign) };
}

function apiEditRoster_(b, user) {
  // b.changes: [{day, name, shift|null}]
  return applyRosterEdits_(b.month, b.changes || [], user.name, b.reason || 'manual edit');
}

function apiAiReview_(b, user) {
  var review = aiReview_(b.month, user.name);
  return review;
}

function apiPublish_(b, user) {
  var r = readRoster_(b.month);
  if (!r || !r.result) throw new Error('No roster to publish');
  var url = publishRosterTab_(b.month);
  writeRoster_(b.month, { status: 'published', by: user.name, published: { assign: r.result.assign, extras: r.result.extras || {}, version: r.version } });
  saveMonth_(b.month, { status: 'published', status_detail: 'Published by ' + user.name });
  log_(user.name, 'publish', b.month);
  return { url: url };
}

function apiBotChat_(b, user) {
  return botChat_(b.messages || [], b.month || defaultMonth_(), user.name);
}

// ---------- solver bridge ----------
function apiSolverInput_(b) { return buildSolverInput_(b.month); }

function apiSolverResult_(b) {
  var month = b.month, res = b.result || {};
  var ok = res.status === 'OPTIMAL' || res.status === 'FEASIBLE';
  if (ok) {
    var inp = buildSolverInput_(month);
    res.extras = rosterExtras_(inp, res.assign);
    writeRoster_(month, { status: 'draft', result: res, review: null, edits: [], by: 'solver', newVersion: true });
    saveMonth_(month, { status: 'draft', status_detail: res.relaxed
      ? 'Draft ready, but not every request could be met: see the rule errors list and fix those cells'
      : 'Draft ready (' + res.status + ', ' + (res.solve_seconds || '?') + 's)' });
  } else {
    saveMonth_(month, { status: 'failed', status_detail: res.message || res.status });
  }
  log_('solver', 'result', month + ' ' + res.status);
  return { stored: ok };
}

function buildSolverInput_(month) {
  var meta = monthMeta_(month);
  var cfg = getConfig_();
  var staff = readStaff_().filter(function (s) { return s.active && !meta.away[s.name]; }).map(function (s) {
    var o = { name: s.name, group: s.group };
    if (s.pm_max_month !== null && !isNaN(s.pm_max_month)) o.pm_max_month = s.pm_max_month;
    if (s.can_weday !== null) o.can_weday = s.can_weday;
    if (s.posts_only.length) o.posts_only = s.posts_only;
    return o;
  });
  var names = staff.map(function (s) { return s.name; });
  var reqs = readRequests_(month), requests = {};
  Object.keys(reqs).forEach(function (n) { if (names.indexOf(n) >= 0) requests[n] = reqs[n].days; });
  var overrides = readOverrides_(month).map(function (o) { return { name: o.name, day: o.day, shift: o.shift, kind: o.kind, reason: o.reason }; });
  return { month: month, public_holidays: meta.public_holidays, config: cfg, staff: staff, requests: requests,
    overrides: overrides, away: meta.away };
}

function dispatchSolver_(month, who) {
  var repo = setting_('github_repo', 'avedhkl/ep-roster');
  var token = prop_('GITHUB_TOKEN');
  if (!token) throw new Error('GITHUB_TOKEN is not set in Script Properties');
  var res = UrlFetchApp.fetch('https://api.github.com/repos/' + repo + '/actions/workflows/generate-roster.yml/dispatches', {
    method: 'post', muteHttpExceptions: true, contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: setting_('github_branch', 'main'), inputs: { month: month } })
  });
  if (res.getResponseCode() !== 204) throw new Error('GitHub refused the run (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 200));
  saveMonth_(month, { status: 'generating', status_detail: 'Started by ' + who + ' at ' +
    Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'd MMM HH:mm') + ' (takes 1–3 min)' });
  log_(who, 'generate', month);
}

/** Turn manual edits into lock overrides so a re-run keeps them. */
function editsToLocks_(month, who) {
  var r = readRoster_(month);
  if (!r || !r.edits || !r.edits.length) return 0;
  var n = 0;
  r.edits.forEach(function (e) {
    removeOverrides_(month, e.name, e.day, who);
    if (e.shift) addOverride_(month, { name: e.name, day: e.day, shift: e.shift, kind: 'lock', reason: 'kept from manual edit' }, who);
    else addOverride_(month, { name: e.name, day: e.day, shift: null, kind: 'forbid', reason: 'kept from manual edit' }, who);
    n++;
  });
  return n;
}

function applyRosterEdits_(month, changes, who, reason) {
  var r = readRoster_(month);
  if (!r || !r.result) throw new Error('No roster for ' + month + ' yet');
  var inp = buildSolverInput_(month);
  var before = validateRoster_(inp, r.result.assign).length;
  var assign = r.result.assign;
  var meta = monthMeta_(month);
  changes.forEach(function (c) {
    var d = String(c.day), name = c.name;
    if (inp.staff.map(function (s) { return s.name; }).indexOf(name) < 0) throw new Error('Unknown or away EP: ' + name);
    if (!(Number(d) >= 1 && Number(d) <= meta.ndays)) throw new Error('Bad day ' + d);
    var dayInfo = meta.days[Number(d) - 1];
    var weekend = dayInfo.weekend || dayInfo.ph;
    if (c.shift && SHIFTS[c.shift] === undefined) throw new Error('Unknown shift ' + c.shift);
    if (c.shift && weekend !== SHIFTS[c.shift].weekend) throw new Error(c.shift + ' is not a ' + (weekend ? 'weekend/PH' : 'weekday') + ' shift (day ' + d + ')');
    assign[d] = (assign[d] || []).filter(function (t) { return t[1] !== name; });
    if (c.shift) assign[d].push([c.shift, name]);
  });
  var errors = validateRoster_(inp, assign);
  r.result.assign = assign;
  r.result.extras = rosterExtras_(inp, assign);
  var edits = (r.edits || []).concat(changes.map(function (c) {
    return { day: Number(c.day), name: c.name, shift: c.shift || null, by: who, reason: reason, at: new Date().toISOString() };
  }));
  var fields = { result: r.result, edits: edits, by: who };
  if (r.status === 'published') {
    fields.status = 'draft';
    saveMonth_(month, { status: 'draft', status_detail: 'Edited after publishing — EPs still see the published version until you publish again' });
  }
  writeRoster_(month, fields);
  log_(who, 'edit', month + ' ' + JSON.stringify(changes) + ' — ' + reason);
  return { errors: errors, errors_before: before, stats: personStats_(inp, assign) };
}


// ---------- questions from the AI reader (import) ----------
function readQuestions_(month) {
  return rows_('Questions').filter(function (r) { return mk_(r.month) === month && r.name; }).map(function (r) {
    return { name: r.name, questions: r.questions_json ? JSON.parse(r.questions_json) : [], source: r.source_json ? JSON.parse(r.source_json) : {},
      status: r.status || 'open', answer: r.answer || '', updated: r.updated, _row: r._row };
  });
}

function saveQuestion_(month, name, questions, source) {
  upsert_('Questions', function (x) { return mk_(x.month) === month && x.name === name; },
    { month: month, name: name, questions_json: JSON.stringify(questions), source_json: JSON.stringify(source || {}), status: 'open', answer: '', updated: new Date() });
}

function apiListQuestions_(b) {
  var month = b.month, reqs = readRequests_(month);
  return readQuestions_(month).filter(function (q) { return b.all || q.status === 'open'; }).map(function (q) {
    var days = (reqs[q.name] || {}).days || {};
    var current = {};
    Object.keys(q.source).forEach(function (d) { current[d] = days[d] || null; });
    return { name: q.name, questions: q.questions, source: q.source, current: current, status: q.status, answer: q.answer };
  });
}

function apiAnswerQuestion_(b, user) {
  var month = b.month, name = b.name, answer = String(b.answer || '').trim();
  if (!answer) throw new Error('Type your answer first');
  var q = readQuestions_(month).filter(function (x) { return x.name === name; })[0];
  if (!q) throw new Error('No question found for ' + name);
  var meta = monthMeta_(month);
  var reqs = readRequests_(month), days = JSON.parse(JSON.stringify(((reqs[name] || {}).days) || {}));
  var out = callClaudeJson_(requestRulesText_(meta) +
    '\n\nYou are correcting how one EP\'s request was read. You get what they wrote per day, how it was read, the question that was asked, and the roster maker\'s answer. ' +
    'Return the corrected codes for every day the answer affects (it may cover days not in the original text, e.g. "also put her off on 12th"). Use code null to clear a day.',
    JSON.stringify({ ep: name, written: q.source, read_as: days, questions: q.questions, roster_maker_answer: answer }),
    '{"days": [{"day": 7, "code": "CRS", "note": "TLSM faculty"}], "summary": "one short sentence on what changed"}', 1500);
  var changed = [];
  (out.days || []).forEach(function (d) {
    var dn = Number(d.day); if (!(dn >= 1 && dn <= meta.ndays)) return;
    var code = d.code ? String(d.code).toUpperCase() : null;
    if (!code) { if (days[dn]) { delete days[dn]; changed.push(dn + ': cleared'); } return; }
    if (!CODE_SET[code]) return;
    var note = String(d.note || '').slice(0, 200);
    if (CODE_SET[code].needsNote && !note) note = code === 'LV' ? 'leave' : 'activity';
    days[dn] = { code: code, note: note }; changed.push(dn + ': ' + code + (note ? ' (' + note + ')' : ''));
  });
  saveRequests_(month, name, days, (reqs[name] || {}).note || '', user.name + ' (answered question)');
  upsert_('Questions', function (x) { return mk_(x.month) === month && x.name === name; }, { status: 'answered', answer: answer, updated: new Date() });
  log_(user.name, 'question-answer', month + ' ' + name + ': ' + answer + ' -> ' + changed.join('; '));
  return { changed: changed, summary: out.summary || '' };
}

function apiDismissQuestion_(b, user) {
  upsert_('Questions', function (x) { return mk_(x.month) === b.month && x.name === b.name; }, { status: 'kept', updated: new Date() });
  log_(user.name, 'question-keep', b.month + ' ' + b.name);
  return { ok: true };
}

// ---------- pre-roster: fixed shifts (locks) and offs ----------
var LOCKABLE = { N: 'weekday', AM: 'weekday', PM: 'weekday', OH: 'weekday', WEDAY: 'weekend', OC: 'weekend' };

/** kind: 'lock' (shift must be this), 'off' (no duty that day), 'clear' (remove any fix for this cell). */
function apiSetOverride_(b, user) {
  var month = b.month, name = b.name, day = Number(b.day), kind = b.kind, shift = b.shift || null;
  var meta = monthMeta_(month);
  if (!(day >= 1 && day <= meta.ndays)) throw new Error('Bad day');
  if (!readStaff_().some(function (s) { return s.name === name; })) throw new Error('Unknown EP ' + name);
  var di = meta.days[day - 1], we = di.weekend || di.ph;
  removeOverrides_(month, name, day, user.name);
  if (kind === 'lock') {
    if (!LOCKABLE[shift]) throw new Error('Cannot fix shift ' + shift);
    if ((LOCKABLE[shift] === 'weekend') !== we) throw new Error(shift + ' is a ' + LOCKABLE[shift] + ' shift; day ' + day + ' is a ' + (we ? 'weekend/PH' : 'weekday'));
    addOverride_(month, { name: name, day: day, shift: shift, kind: 'lock', reason: b.reason || 'pre-roster' }, user.name);
  } else if (kind === 'off') {
    addOverride_(month, { name: name, day: day, shift: null, kind: 'forbid', reason: b.reason || 'pre-roster: off' }, user.name);
  }
  return { overrides: readOverrides_(month) };
}

/** The roster maker's own finalized roster (parsed client-side from an uploaded Excel file)
    replaces the current draft and goes straight to publish - Other Activities/Leave still
    come from rosterExtras_ (requests + off-overrides), not from the uploaded file. */
function apiUploadRoster_(b, user) {
  var month = b.month, assign = b.assign || {};
  if (!assign || typeof assign !== 'object' || !Object.keys(assign).length) throw new Error('No roster data in the upload');
  var inp = buildSolverInput_(month);
  var extras = rosterExtras_(inp, assign);
  // Other Activities / Annual Leave: once she's finalizing by hand, her text in those two
  // columns (including a cell she cleared on purpose) replaces what the app would compute -
  // same treatment as the shift columns, not just "fill it in for her" like a solver draft.
  var actText = b.activities || {}, leaveText = b.leave || {};
  Object.keys(extras).forEach(function (d) {
    if (actText[d] !== undefined) extras[d].activities = actText[d] ? [actText[d]] : [];
    if (leaveText[d] !== undefined) extras[d].leave = leaveText[d] ? [leaveText[d]] : [];
  });
  writeRoster_(month, { status: 'draft', result: { status: 'MANUAL', month: month, assign: assign, wants: [], extras: extras },
    review: null, edits: [], by: user.name, newVersion: true });
  archiveFinalRoster_(month, assign, extras, user.name);
  log_(user.name, 'upload-roster', month + ': ' + Object.keys(assign).length + ' days uploaded by hand');
  return apiPublish_({ month: month }, user);
}

/** Append-only record of every finalized roster ever uploaded, for later research
    (e.g. fairness carry-over across months) - never overwritten by later months. */
function archiveFinalRoster_(month, assign, extras, who) {
  var sh = sheet_('FinalRosters');
  sh.getRange('A:A').setNumberFormat('@');
  sh.appendRow([month, JSON.stringify(assign), JSON.stringify(extras), who, new Date()]);
  dirty_('FinalRosters');
}

// ======================= Rules.gs =======================
/** Shift definitions, validation and statistics (JS port of solver/roster_solver.py validate & stats). */
var SHIFTS = {
  AM_R1: { weekend: false, label: 'AM Resus 1', block: 'AM' },
  AM_R2: { weekend: false, label: 'AM Resus 2', block: 'AM' },
  AM_ISO12: { weekend: false, label: 'AM Iso 1 & 2', block: 'AM' },
  AM_ISO3: { weekend: false, label: 'AM Iso 3 / Yellow Obs / Decont', block: 'AM' },
  FC: { weekend: false, label: 'AM First Call', block: 'AM' },
  PM_R1: { weekend: false, label: 'PM Resus 1 / Decont / Iso 3', block: 'PM' },
  PM_R2: { weekend: false, label: 'PM Resus 2', block: 'PM' },
  PM_ISO12: { weekend: false, label: 'PM Iso 1 & 2', block: 'PM' },
  SC: { weekend: false, label: 'PM Second Call', block: 'PM' },
  N: { weekend: false, label: 'Night 10pm–10am', block: 'N' },
  OH: { weekend: false, label: 'Office hour', block: 'OH' },
  WEDAY: { weekend: true, label: 'Weekend/PH First Call', block: 'WEDAY' },
  OC: { weekend: true, label: 'Weekend/PH Second Call 4pm–8am', block: 'OC' }
};
var AM_POSTS = ['AM_R1', 'AM_R2', 'AM_ISO12', 'AM_ISO3', 'FC'];
var PM_POSTS = ['PM_R1', 'PM_R2', 'PM_ISO12', 'SC'];
var LEAVE_CODES = ['AL', 'CG', 'MC', 'LV'];

function calInfo_(inp) {
  var meta = monthMeta_(inp.month);
  var isWe = {}, fri = {};
  meta.days.forEach(function (d) { isWe[d.day] = d.weekend || d.ph; });
  meta.days.forEach(function (d) {
    var nextOff = d.day < meta.ndays ? isWe[d.day + 1] : (new Date(meta.year, meta.mon - 1, d.day + 1).getDay() % 6 === 0);
    fri[d.day] = !isWe[d.day] && nextOff;
  });
  return { meta: meta, isWe: isWe, fri: fri };
}

function dutyMap_(assign) {
  var duty = {};
  Object.keys(assign || {}).forEach(function (d) {
    assign[d].forEach(function (t) { (duty[t[1]] = duty[t[1]] || {})[Number(d)] = t[0]; });
  });
  return duty;
}

function validateRoster_(inp, assign) {
  var c = calInfo_(inp), cov = inp.config.coverage, errs = [];
  var group = {}; inp.staff.forEach(function (s) { group[s.name] = s.group; });
  var seen = {};
  c.meta.days.forEach(function (di) {
    var d = di.day, lst = assign[String(d)] || [], cnt = {};
    lst.forEach(function (t) {
      cnt[t[0]] = (cnt[t[0]] || 0) + 1;
      var k = t[1] + '|' + d;
      if (seen[k]) errs.push(t[1] + ' has two duties on day ' + d);
      seen[k] = 1;
    });
    var n = function (s) { return cnt[s] || 0; };
    if (c.isWe[d]) {
      if (n('WEDAY') < cov.weekend_day[0] || n('WEDAY') > cov.weekend_day[1]) errs.push('Day ' + d + ': weekend first call has ' + n('WEDAY'));
      if (n('OC') < cov.weekend_oncall[0] || n('OC') > cov.weekend_oncall[1]) errs.push('Day ' + d + ': weekend second call has ' + n('OC'));
    } else {
      AM_POSTS.concat(PM_POSTS).forEach(function (s) { if (!n(s)) errs.push('Day ' + d + ': ' + SHIFTS[s].label + ' is empty'); });
      var pm = PM_POSTS.reduce(function (a, s) { return a + n(s); }, 0);
      if (pm < cov.weekday_pm_total[0]) errs.push('Day ' + d + ': only ' + pm + ' on PM');
      if (n('N') < cov.night[0]) errs.push('Day ' + d + ': only ' + n('N') + ' on night');
    }
  });
  var duty = dutyMap_(assign);
  var locked = {};
  (inp.overrides || []).forEach(function (o) { if ((o.kind || 'lock') === 'lock') locked[o.name + '|' + o.day] = 1; });
  Object.keys(duty).forEach(function (p) {
    var dd = duty[p], req = (inp.requests || {})[p] || {};
    Object.keys(dd).forEach(function (ds) {
      var d = Number(ds), s = dd[d], code = locked[p + '|' + d] ? null : (req[d] || req[ds] || {}).code;
      if ((s === 'N' || s === 'OC') && dd[d + 1]) errs.push(p + ' works on day ' + (d + 1) + ' straight after a call');
      if (LEAVE_CODES.indexOf(code) >= 0) errs.push(p + ' is on leave (' + code + ') on day ' + d + ' but rostered ' + SHIFTS[s].label);
      if (code === 'X' && (s === 'N' || s === 'OC' || s === 'WEDAY')) errs.push(p + ' asked no call on day ' + d + ' but rostered ' + SHIFTS[s].label);
      if (s === 'N' && group[p] === 'A') errs.push(p + ' (consultant) rostered night on day ' + d);
      if (!group[p]) errs.push(p + ' is rostered but is away/inactive this month');
    });
  });
  return errs;
}

function personStats_(inp, assign) {
  var c = calInfo_(inp), duty = dutyMap_(assign);
  return inp.staff.map(function (s) {
    var dd = duty[s.name] || {}, cnt = {}, fri = 0;
    Object.keys(dd).forEach(function (d) { cnt[dd[d]] = (cnt[dd[d]] || 0) + 1; if (dd[d] === 'N' && c.fri[d]) fri++; });
    var n = function (k) { return cnt[k] || 0; };
    return { name: s.name, group: s.group, night: n('N') - fri, fri_night: fri, oc: n('OC'), weday: n('WEDAY'),
      calls: n('N') + n('OC') + n('WEDAY'), pm: PM_POSTS.reduce(function (a, k) { return a + n(k); }, 0),
      am: AM_POSTS.reduce(function (a, k) { return a + n(k); }, 0), oh: n('OH'), fc: n('FC'), sc: n('SC') };
  });
}

/** Post-call list, standby VVIP, activities and leave per day (for display and publishing). */
function rosterExtras_(inp, assign) {
  var c = calInfo_(inp), duty = dutyMap_(assign), order = inp.staff.map(function (s) { return s.name; });
  var out = {}, vcount = {};
  // An "off" fixed in Pre-roster (no request behind it) with a real reason - e.g. a course
  // the roster maker entered directly instead of through the EP's own request - should still
  // show up as an activity, not just vanish the person from the roster with no explanation.
  var offByDay = {};
  (inp.overrides || []).forEach(function (o) {
    if (o.kind === 'forbid' && !o.shift && o.reason && o.reason !== 'pre-roster: off') {
      offByDay[o.day] = offByDay[o.day] || {};
      offByDay[o.day][o.name] = o.reason;
    }
  });
  c.meta.days.forEach(function (di) {
    var d = di.day, e = { post: [], vvip: '', activities: [], leave: [] };
    order.forEach(function (p) {
      var prev = (duty[p] || {})[d - 1];
      if (prev === 'N' || prev === 'OC') e.post.push(p);
      var r = ((inp.requests || {})[p] || {})[d] || ((inp.requests || {})[p] || {})[String(d)];
      if (r && r.code === 'CRS') e.activities.push(p + ': ' + (r.note || 'course'));
      else if (!r && (offByDay[d] || {})[p]) e.activities.push(p + ': ' + offByDay[d][p]);
      if (r && LEAVE_CODES.indexOf(r.code) >= 0) e.leave.push(r.code === 'AL' ? p : p + ' (' + (r.code === 'LV' ? (r.note || 'leave') : r.code) + ')');
    });
    var cand = order.filter(function (p) {
      var s = (duty[p] || {})[d];
      if (c.isWe[d]) return s === 'WEDAY';
      return (s === 'OH' || s === 'AM_R2' || s === 'AM_ISO12' || s === 'AM_ISO3') && p !== 'Alzamani' && p !== 'Hidayah';
    });
    if (cand.length) {
      cand.sort(function (a, b) { return (vcount[a] || 0) - (vcount[b] || 0) || order.indexOf(a) - order.indexOf(b); });
      e.vvip = cand[0]; vcount[cand[0]] = (vcount[cand[0]] || 0) + 1;
    }
    out[d] = e;
  });
  return out;
}

// ======================= AI.gs =======================
/** Claude integration: request reader, roster review, and the Roster Helper bot. API key: Script Property ANTHROPIC_API_KEY. */

function callClaude_(body) {
  var key = prop_('ANTHROPIC_API_KEY');
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set in Script Properties');
  body.model = body.model || setting_('ai_model', 'claude-sonnet-5-5');
  body.max_tokens = body.max_tokens || 2000;
  var res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify(body)
  });
  var code = res.getResponseCode(), text = res.getContentText() || '{}', out;
  try { out = JSON.parse(text); } catch (e) { out = {}; }
  if (code !== 200) {
    log_('system', 'ai-error', 'HTTP ' + code + ' model=' + body.model + ' ' + text.slice(0, 1500));
    throw new Error('AI error ' + code + ': ' + ((out.error && out.error.message) || text.slice(0, 200)));
  }
  return out;
}

/** Ask Claude for a JSON object in plain text (no tools), parse and return it. One retry if the JSON is broken. */
function callClaudeJson_(system, userText, shape, maxTokens) {
  var sys = system + '\n\nReply with ONLY one JSON object, no other text and no code fences, in this shape:\n' + shape;
  var msgs = [{ role: 'user', content: userText }];
  for (var attempt = 0; attempt < 2; attempt++) {
    var resp = callClaude_({ system: sys, messages: msgs, max_tokens: maxTokens || 2000 });
    var txt = (resp.content || []).filter(function (c) { return c.type === 'text'; }).map(function (c) { return c.text; }).join('');
    var obj = parseJsonLoose_(txt);
    if (obj) return obj;
    log_('system', 'ai-badjson', 'stop=' + resp.stop_reason + ' ' + txt.slice(0, 1000));
    msgs = msgs.concat([{ role: 'assistant', content: txt || '(empty)' }, { role: 'user', content: 'That was not a valid JSON object. Reply again with only the JSON object.' }]);
  }
  throw new Error('The AI reply could not be read. Please try again, or enter the days on the calendar.');
}

function parseJsonLoose_(txt) {
  if (!txt) return null;
  var t = String(txt).replace(/```(?:json)?/gi, '');
  var a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

function toolInput_(resp, name) {
  var b = (resp.content || []).filter(function (c) { return c.type === 'tool_use' && c.name === name; })[0];
  if (!b) throw new Error('AI did not return ' + name);
  return b.input;
}

function calendarText_(meta) {
  return meta.days.map(function (d) {
    return d.day + ' ' + d.dow + (d.ph ? ' (public holiday)' : '');
  }).join(', ');
}

function codesText_() {
  return CODES.map(function (c) { return c.code + ' = ' + c.label + (c.needsNote ? ' (needs a short note)' : ''); }).join('\n');
}

// ---------- 1. EP free-text request -> fixed codes ----------
function requestRulesText_(meta) {
  return [
    'You turn Emergency Physicians\' roster requests (English, Malay or a mix) into fixed day codes for the ETD Hospital Kuala Lumpur roster for ' + meta.month + '.',
    'Calendar: ' + calendarText_(meta),
    'Allowed codes:\n' + codesText_(),
    'Rules: one code per day. Use only days in this month. Expand ranges ("7-11 Dec" = 7,8,9,10,11). "No call", "X", "no oncall" = X. "Night", "ON" = ON. "Oncall/OC" on a weekend or PH = OC; on a weekday it means a night, so use ON. ' +
    'Cuti/annual leave = AL; cuti ganti = CG; outstation/overseas/posting = LV with the place as note. Courses, meetings, exams, workshops = CRS with the name as note. ' +
    '"Morning appointment, can work PM" = PMON. "AM only" = AMO. Family events with no shift wish usually mean X (no call) unless they say leave.',
    'If something is ambiguous, still give your best reading and add a short question in questions. Never invent requests the person did not make.'
  ].join('\n\n');
}

function aiParseRequest_(text, meta, name) {
  if (!text.trim()) throw new Error('Type your request first');
  var system = requestRulesText_(meta);
  var out = callClaudeJson_(system, 'Request from Dr ' + name + ':\n' + text,
    '{"days": [{"day": 7, "code": "AL", "note": ""}], "questions": ["short question if something is unclear"]}', 1500);

  out.days = (out.days || []).map(function (d) { return { day: Number(d.day), code: String(d.code || '').toUpperCase(), note: String(d.note || '') }; })
    .filter(function (d) { return d.day >= 1 && d.day <= meta.ndays && CODE_SET[d.code]; });
  out.questions = (out.questions || []).filter(function (q) { return q && String(q).trim(); }).map(String);
  log_(name, 'ai-parse', text.slice(0, 300));
  return out;
}

// ---------- 2. AI review of a draft roster ----------
function aiReview_(month, who) {
  var r = readRoster_(month);
  if (!r || !r.result) throw new Error('No roster to review');
  var inp = buildSolverInput_(month);
  var stats = personStats_(inp, r.result.assign);
  var errors = validateRoster_(inp, r.result.assign);
  var unmet = (r.result.wants || []).filter(function (w) { return !w.met; });
  var cfg = inp.config;
  var groupsTxt = Object.keys(cfg.groups).map(function (g) { return g + ': ' + JSON.stringify(cfg.groups[g]); }).join('\n');
  var reqCount = {};
  Object.keys(inp.requests).forEach(function (n) { reqCount[n] = Object.keys(inp.requests[n]).length; });
  var notSubmitted = inp.staff.filter(function (s) { return !inp.requests[s.name]; }).map(function (s) { return s.name; });
  var payload = {
    month: month, public_holidays: inp.public_holidays, away_this_month: inp.away,
    groups: groupsTxt, staff: inp.staff, stats: stats, hard_rule_errors: errors,
    wishes_total: (r.result.wants || []).length, wishes_not_met: unmet,
    overrides: inp.overrides, manual_edits: r.edits, requests_per_person: reqCount, no_requests_submitted: notSubmitted,
    requests: inp.requests
  };
  var review = callClaudeJson_('You review a draft monthly Emergency Physician roster for ETD Hospital Kuala Lumpur before the consultant roster maker approves it. ' +
      'Be specific: name people and dates. Explain why each unmet wish could not be met (e.g. too many asked for the same night, post-call clash). ' +
      'Flag fairness gaps within a group (calls, PM, weekends), anyone outside their group quota, rule exceptions that came from the EP\'s own requests, hard-rule errors, ' +
      'and assumptions the roster maker should confirm (people away, people who submitted nothing). Plain, short sentences. No praise, no filler.',
    JSON.stringify(payload),
    '{"summary": ["3-6 one-line facts about the roster"], "points": [{"type": "Hard rule | Request not met | Fairness | Rule exception | Assumption | Low count", "text": "...", "people": ["Name"], "days": [12]}]}', 3000);
  review.summary = review.summary || []; review.points = review.points || [];

  review.generated = new Date().toISOString();
  review.version = r.version;
  writeRoster_(month, { review: review });
  log_(who, 'ai-review', month);
  return review;
}

// ---------- 3. Roster Helper bot ----------
var BOT_TOOLS = [
  { name: 'get_rules', description: 'Current roster rules (coverage, groups and quotas, post rules, weights) and the staff table with groups and special settings.',
    input_schema: { type: 'object', properties: {} } },
  { name: 'update_rule', description: 'Change one rule in the config by dot path, e.g. "groups.C+.calls_total" = [5,6], "coverage.night" = [2,3], "pm_per_week_max_nonconsultant" = 1, "weights.want" = 60.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, value: {}, reason: { type: 'string' } }, required: ['path', 'value', 'reason'] } },
  { name: 'update_staff', description: 'Change an EP\'s settings: group (A consultant/B senior/C non-gazette/C+ gazette), active, admin, pm_max_month (number or null), can_weday (true/false/null), posts_only (e.g. ["ISO12","ISO3"] or []), note.',
    input_schema: { type: 'object', properties: { name: { type: 'string' }, changes: { type: 'object' }, reason: { type: 'string' } }, required: ['name', 'changes', 'reason'] } },
  { name: 'set_month', description: 'Set month details: public_holidays (list of day numbers), away (object name->reason for EPs not in the department that month; replaces the whole list), deadline (yyyy-mm-dd), open (true/false).',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, public_holidays: { type: 'array', items: { type: 'integer' } }, away: { type: 'object' }, deadline: { type: 'string' }, open: { type: 'boolean' } }, required: ['month'] } },
  { name: 'get_requests', description: 'EP requests for the month (codes per day). Optionally for one EP.',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, name: { type: 'string' } }, required: ['month'] } },
  { name: 'get_roster', description: 'The current roster. Filter by EP name and/or day. Also returns status and number of hard-rule errors.',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, name: { type: 'string' }, day: { type: 'integer' } }, required: ['month'] } },
  { name: 'get_stats', description: 'Per-EP counts this month: nights, Friday nights, weekend on-call, weekend first call, total calls, PM, AM, office hour.',
    input_schema: { type: 'object', properties: { month: { type: 'string' } }, required: ['month'] } },
  { name: 'edit_roster', description: 'Change the draft roster directly. Each change sets what one EP does on one day: shift code or null for nothing. Shift codes: AM_R1, AM_R2, AM_ISO12, AM_ISO3, FC, PM_R1, PM_R2, PM_ISO12, SC, N, OH (weekdays); WEEKDAY codes cannot be used on weekends/PH where only WEDAY (first call) and OC (second call 4pm-8am) exist. A swap is two or more changes. Returns hard-rule errors after the change.',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, changes: { type: 'array', items: { type: 'object', properties: {
      day: { type: 'integer' }, name: { type: 'string' }, shift: { type: ['string', 'null'] } }, required: ['day', 'name'] } }, reason: { type: 'string' } },
      required: ['month', 'changes', 'reason'] } },
  { name: 'add_override', description: 'Fix something for the next generation run: kind "lock" forces an EP onto a shift on a day; kind "forbid" blocks a shift (or all duty if shift is null) for an EP on a day.',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, name: { type: 'string' }, day: { type: 'integer' }, shift: { type: ['string', 'null'] }, kind: { type: 'string', enum: ['lock', 'forbid'] }, reason: { type: 'string' } }, required: ['month', 'name', 'day', 'kind', 'reason'] } },
  { name: 'remove_override', description: 'Remove overrides for an EP (one day, or all days if day is omitted).',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, name: { type: 'string' }, day: { type: 'integer' } }, required: ['month', 'name'] } },
  { name: 'list_overrides', description: 'List locks/forbids for the month.', input_schema: { type: 'object', properties: { month: { type: 'string' } }, required: ['month'] } },
  { name: 'regenerate', description: 'Run the optimiser again for the month (takes 1-3 minutes, result arrives as a new draft). keep_edits_as_locks=true turns manual edits into locks first so they are kept.',
    input_schema: { type: 'object', properties: { month: { type: 'string' }, keep_edits_as_locks: { type: 'boolean' } }, required: ['month', 'keep_edits_as_locks'] } }
];

function botSystem_(month, who) {
  var cfg = getConfig_();
  var meta = monthMeta_(month);
  var r = readRoster_(month);
  return [
    'You are Roster Helper, the assistant for the consultant who makes the monthly Emergency Physician (EP) roster at the Emergency & Trauma Department, Hospital Kuala Lumpur. You are talking to Dr ' + who + '.',
    'Today is ' + Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'EEE d MMM yyyy') + '. The month being worked on is ' + month +
      ' (status: ' + (meta.status || 'requests open') + (r ? ', roster version ' + r.version + ' ' + r.status : ', no roster yet') + ').',
    'How the roster works: weekdays have AM 8am-4pm posts (Resus 1, Resus 2, Iso 1&2, Iso 3/Yellow Obs, First Call), PM 2pm-10pm posts (Resus 1/Decont/Iso 3, Resus 2, Iso 1&2, Second Call), and a Night 10pm-10am; weekends/PH have First Call (day) and Second Call 4pm-8am. ' +
      'A day off follows every night or weekend second call. Groups: A consultants (no nights), B senior EPs, C non-gazette juniors, C+ gazette EPs. A "call" = night + weekend first call + weekend second call. ' +
      'An optimiser builds the roster from the EP requests and these rules; you can change rules, edit the draft directly, add locks/forbids for the next run, or re-run it.',
    'How to work: use the tools to look things up rather than guessing. When the roster maker asks for a change, make it, then say exactly what changed and show any hard-rule errors it caused. ' +
      'If a request is ambiguous (which person, which day, rule change vs one-off edit), ask one short question first. A one-off change for this month is an edit or override; a change that should apply every month is a rule or staff setting — if unclear, ask. ' +
      'Before regenerate, warn that a fresh run replaces the current draft; use keep_edits_as_locks=true unless told otherwise. Never claim a change happened unless the tool succeeded.',
    'Reply in the language the roster maker uses (English or Bahasa Malaysia, mixing is fine). Keep replies short; use a small list or table only when listing several people or days.',
    'Current group rules: ' + JSON.stringify(cfg.groups)
  ].join('\n\n');
}

function botTool_(name, input, month, who) {
  var m = input.month || month;
  switch (name) {
    case 'get_rules': return { config: getConfig_(), staff: publicStaff_() };
    case 'update_rule':
      var cfg = getConfig_(), parts = input.path.split('.'), o = cfg;
      for (var i = 0; i < parts.length - 1; i++) { if (o[parts[i]] === undefined) o[parts[i]] = {}; o = o[parts[i]]; }
      var old = o[parts[parts.length - 1]];
      o[parts[parts.length - 1]] = input.value;
      saveConfig_(cfg, who + ' via bot', input.path + ': ' + JSON.stringify(old) + ' -> ' + JSON.stringify(input.value) + ' (' + input.reason + ')');
      return { ok: true, path: input.path, old: old, new: input.value };
    case 'update_staff':
      var ch = input.changes || {}; delete ch.pin; delete ch.name;
      var n = writeStaffField_(input.name, ch);
      log_(who + ' via bot', 'staff', n + ' ' + JSON.stringify(ch) + ' (' + input.reason + ')');
      return { ok: true, name: n, changes: ch };
    case 'set_month':
      var f = {};
      ['public_holidays', 'away', 'deadline', 'open'].forEach(function (k) { if (input[k] !== undefined) f[k] = input[k]; });
      saveMonth_(m, f); log_(who + ' via bot', 'month', m + ' ' + JSON.stringify(f));
      return monthMeta_(m);
    case 'get_requests':
      var rq = readRequests_(m);
      if (input.name) { var k = Object.keys(rq).filter(function (x) { return x.toLowerCase() === input.name.toLowerCase(); })[0]; return k ? { name: k, requests: rq[k] } : { note: 'No requests from ' + input.name }; }
      var outR = {}; Object.keys(rq).forEach(function (x) { outR[x] = rq[x].days; }); return outR;
    case 'get_roster':
      var r = readRoster_(m);
      if (!r || !r.result) return { note: 'No roster yet for ' + m, status: monthMeta_(m).status_detail };
      var inp = buildSolverInput_(m), res = [];
      Object.keys(r.result.assign).forEach(function (d) {
        if (input.day && Number(d) !== input.day) return;
        r.result.assign[d].forEach(function (t) {
          if (input.name && t[1].toLowerCase() !== input.name.toLowerCase()) return;
          res.push({ day: Number(d), shift: t[0], name: t[1] });
        });
      });
      res.sort(function (a, b) { return a.day - b.day; });
      return { status: r.status, version: r.version, errors: validateRoster_(inp, r.result.assign), assignments: res.slice(0, 400) };
    case 'get_stats':
      var r2 = readRoster_(m); if (!r2 || !r2.result) return { note: 'No roster yet' };
      return personStats_(buildSolverInput_(m), r2.result.assign);
    case 'edit_roster': return applyRosterEdits_(m, input.changes || [], who + ' via bot', input.reason);
    case 'add_override':
      addOverride_(m, { name: input.name, day: input.day, shift: input.shift || null, kind: input.kind, reason: input.reason }, who + ' via bot');
      return { ok: true, overrides: readOverrides_(m).length };
    case 'remove_override': return { removed: removeOverrides_(m, input.name, input.day, who + ' via bot') };
    case 'list_overrides': return readOverrides_(m).map(function (o) { delete o._row; return o; });
    case 'regenerate':
      if (input.keep_edits_as_locks) editsToLocks_(m, who);
      dispatchSolver_(m, who + ' via bot');
      return { ok: true, note: 'Started. The new draft appears in 1-3 minutes.' };
  }
  throw new Error('Unknown tool ' + name);
}

function trimHistory_(messages, maxMsgs) {
  var msgs = messages.slice(-maxMsgs);
  // the history must start with a plain user message (not a tool_result)
  while (msgs.length && !(msgs[0].role === 'user' && (typeof msgs[0].content === 'string' ||
    !msgs[0].content.some(function (c) { return c.type === 'tool_result'; })))) msgs.shift();
  return msgs;
}

function botChat_(messages, month, who) {
  var msgs = trimHistory_(messages, 30);
  if (!msgs.length) throw new Error('Empty message');
  var system = botSystem_(month, who), actions = [];
  for (var turn = 0; turn < 8; turn++) {
    var resp = callClaude_({ system: system, messages: msgs, tools: BOT_TOOLS, max_tokens: 2000 });
    msgs.push({ role: 'assistant', content: resp.content });
    if (resp.stop_reason !== 'tool_use') break;
    var results = resp.content.filter(function (c) { return c.type === 'tool_use'; }).map(function (tu) {
      var out, isErr = false;
      try { out = botTool_(tu.name, tu.input || {}, month, who); }
      catch (e) { out = { error: String(e.message || e) }; isErr = true; }
      actions.push({ tool: tu.name, input: tu.input, error: isErr ? out.error : null });
      var txt = JSON.stringify(out);
      if (txt.length > 30000) txt = txt.slice(0, 30000) + '…(truncated)';
      return { type: 'tool_result', tool_use_id: tu.id, content: txt, is_error: isErr };
    });
    msgs.push({ role: 'user', content: results });
  }
  var last = msgs[msgs.length - 1];
  var reply = last.role === 'assistant' ? last.content.filter(function (c) { return c.type === 'text'; }).map(function (c) { return c.text; }).join('\n') : '';
  if (!reply) reply = 'I made ' + actions.length + ' change(s) but ran out of steps before summarising. Please check the roster tab.';
  log_(who, 'bot', JSON.stringify(actions).slice(0, 1500));
  return { messages: msgs, reply: reply, actions: actions };
}

// ======================= Publish.gs =======================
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

// ======================= Setup.gs =======================
/** Default rules, taken from the Jan–Nov 2026 rosters and the roster maker's rules. Edit later in the console or via the bot. */
var DEFAULT_CONFIG = {
  coverage: {
    weekday_am: { R1: [1, 1], R2: [1, 2], ISO12: [1, 2], ISO3: [1, 1], FC: [1, 1] },
    weekday_am_total: [6, 7],
    weekday_pm: { R1: [1, 1], R2: [1, 1], ISO12: [1, 2], SC: [1, 1] },
    weekday_pm_total: [4, 5],
    night: [2, 3],
    weekend_day: [2, 3],
    weekend_oncall: [2, 3]
  },
  groups: {
    'A': { label: 'Consultant / no nights', night: [0, 0], weekend_oncall: [0, 0], weekend_day: [1, 2], can_night: false, can_oc: false, can_weday: true },
    'B': { label: 'Senior EP', night: [1, 2], calls_total: [3, 4], weekend_day: [1, 2], can_night: true, can_oc: false, can_weday: true, fri_night_cuts_weekend: true },
    'C': { label: 'Non-gazette junior', calls_total: [3, 4], weekend_oncall: [1, 2], can_night: true, can_oc: true, can_weday: false, fri_night_cuts_weekend: true },
    'C+': { label: 'Gazette', calls_total: [5, 6], weekend_oncall: [2, 2], fri_night_required: 1, can_night: true, can_oc: true, can_weday: false }
  },
  post_rules: {
    FC: { groups: ['A', 'B'], exclude: ['Alzamani', 'Hidayah'] },
    SC: { groups: ['C', 'C+'], exclude: [] }
  },
  print: {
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
  },
  pm_per_week_max_nonconsultant: 1,
  pm_per_week_hard_max: 2,
  weights: { want: 60, quota: 120, fri_rule: 45, fri_required: 90, pm_week: 40, pm_then_am: 12, gap2: 8, oh_nonA: 3,
    am_extra: 2, pm_extra: 1, night_extra: 6, we_extra: 4, act_night: 25, balance: 6, pm_cap: 80 }
};

var SEED_STAFF = [
  ['Alzamani', 'A', { pm_max_month: 0, note: 'HOD' }], ['Hidayah', 'A', { pm_max_month: 0 }], ['Rao', 'A', { pm_max_month: 4 }],
  ['Umul', 'A', { pm_max_month: 1 }], ['Hafiz', 'A', { pm_max_month: 4 }], ['Shamila', 'A', { pm_max_month: 4 }],
  ['Hasnita', 'A', { pm_max_month: 4 }],
  ['Ibrahim', 'B', { pm_max_month: 2, note: 'Consultant who does nights: PM 2/52' }], ['Mawar', 'B', {}], ['Zuhailah', 'B', { admin: true, note: 'Roster maker' }],
  ['Rathini', 'B', {}], ['Khaire', 'B', {}], ['Anwar', 'B', {}], ['Hajar', 'B', {}], ['Chan', 'B', {}],
  ['Liana', 'C', { posts_only: 'ISO12,ISO3', can_weday: true, note: 'Iso only (TIMB approved)' }], ['Jessica', 'C', {}],
  ['Azman.A', 'C', {}], ['Aida', 'C', {}], ['Khairul', 'C', { admin: true }], ['Aswad', 'C', {}], ['Chong', 'C', {}],
  ['Nafisah', 'C', {}], ['Afiq', 'C', {}], ['Elise Wong', 'C', {}], ['Hasif', 'C', {}],
  ['Azizi', 'C+', {}], ['Fareena', 'C+', {}], ['Fatin', 'C+', {}], ['Syafiza', 'C+', {}], ['Gopi', 'C+', {}],
  ['Azman.S', 'C+', {}], ['Natrah', 'C+', {}]
];

/** Run once from the Apps Script editor. Safe to re-run: it only adds what is missing. */
function setup() {
  Object.keys(SHEETS).forEach(function (n) {
    var sh = sheet_(n);
    if (['Months', 'Requests', 'Rosters', 'Overrides', 'FinalRosters'].indexOf(n) >= 0) sh.getRange('A:A').setNumberFormat('@');
    if (n === 'Staff') sh.getRange('C:C').setNumberFormat('@');
  });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN_SECRET')) props.setProperty('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('SOLVER_KEY')) props.setProperty('SOLVER_KEY', Utilities.getUuid().replace(/-/g, ''));
  if (!setting_('config_json', '')) setSetting_('config_json', JSON.stringify(DEFAULT_CONFIG));
  if (!setting_('github_repo', '')) setSetting_('github_repo', 'avedhkl/ep-roster');
  if (!setting_('ai_model', '')) setSetting_('ai_model', 'claude-sonnet-5-5');
  if (!readStaff_().length) {
    var rows = SEED_STAFF.map(function (s) {
      var o = s[2];
      return [s[0], s[1], String(Math.floor(1000 + Math.random() * 9000)), true, !!o.admin,
        o.pm_max_month === undefined ? '' : o.pm_max_month, o.can_weday === undefined ? '' : o.can_weday, o.posts_only || '', o.note || ''];
    });
    sheet_('Staff').getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    dirty_('Staff');
  }
  Logger.log('Setup done. SOLVER_KEY (put in GitHub secret SOLVER_KEY): ' + props.getProperty('SOLVER_KEY'));
  Logger.log('Now set Script Properties ANTHROPIC_API_KEY and GITHUB_TOKEN, then Deploy > New deployment > Web app.');
}

/** Import EP requests from the old free-text request sheet tab (e.g. "Jan 2027") is not automatic — use the AI reader on the EP page instead. */
