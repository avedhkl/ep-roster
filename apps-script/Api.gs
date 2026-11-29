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
      return { name: s.name, group: s.group, active: s.active, admin: s.admin, pin: s.pin,
        pm_max_month: s.pm_max_month, can_weday: s.can_weday, posts_only: s.posts_only, note: s.note,
        submitted: !!reqs[s.name], updated: reqs[s.name] ? reqs[s.name].updated : null, away: meta.away[s.name] || '' };
    }),
    requests: reqs,
    overrides: readOverrides_(month),
    roster: roster ? { status: roster.status, version: roster.version, updated: roster.updated } : null
  };
}

function apiSaveMonth_(b, user) {
  saveMonth_(b.month, b.fields || {});
  log_(user.name, 'month', b.month + ' ' + JSON.stringify(b.fields));
  return monthMeta_(b.month);
}

function apiGetConfig_() { return { config: getConfig_(), staff: readStaff_() }; }

function apiSaveConfig_(b, user) {
  saveConfig_(b.config, user.name, b.reason || 'edited in console');
  return getConfig_();
}

function apiSaveStaff_(b, user) {
  // b.staff: {name, ...fields}; b.add: true to add a new person
  var s = b.staff || {};
  if (b.add) {
    if (readStaff_().some(function (x) { return x.name.toLowerCase() === String(s.name).toLowerCase(); })) throw new Error('Name already exists');
    var pin = s.pin || String(Math.floor(1000 + Math.random() * 9000));
    sheet_('Staff').appendRow([s.name, s.group || 'C', pin, true, !!s.admin, s.pm_max_month === undefined ? '' : s.pm_max_month,
      s.can_weday === undefined ? '' : s.can_weday, (s.posts_only || []).join(','), s.note || '']);
    sheet_('Staff').getRange(sheet_('Staff').getLastRow(), 3).setNumberFormat('@').setValue(pin);
    log_(user.name, 'staff-add', s.name);
  } else {
    var ch = {};
    Object.keys(s).forEach(function (k) { if (k !== 'name') ch[k] = s[k]; });
    if (ch.reset_pin) { ch.pin = String(Math.floor(1000 + Math.random() * 9000)); delete ch.reset_pin; }
    writeStaffField_(s.name, ch);
    log_(user.name, 'staff', s.name + ' ' + JSON.stringify(ch));
  }
  return readStaff_();
}

function apiSaveRequestsFor_(b, user) {
  // roster maker entering / correcting requests on behalf of an EP (allowed after deadline)
  var days = saveRequests_(b.month, b.name, b.days, b.note, user.name);
  return { saved: Object.keys(days).length };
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
    saveMonth_(month, { status: 'draft', status_detail: 'Draft ready (' + res.status + ', ' + (res.solve_seconds || '?') + 's)' });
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
  var overrides = readOverrides_(month).map(function (o) { return { name: o.name, day: o.day, shift: o.shift, kind: o.kind }; });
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
