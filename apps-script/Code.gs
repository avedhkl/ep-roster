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
