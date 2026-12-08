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
    case 'get_rules': return { config: getConfig_(), staff: readStaff_().map(function (s) { delete s.pin; delete s._row; return s; }) };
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
