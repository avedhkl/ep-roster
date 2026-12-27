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
