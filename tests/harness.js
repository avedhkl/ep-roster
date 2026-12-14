// Local test harness: runs the Apps Script files in Node with an in-memory Google Sheet,
// serves the static site, launches the real Python solver on "generate", and fakes Claude.
// Usage: TZ=Asia/Kuala_Lumpur node tests/harness.js [port]
const fs = require('fs'), path = require('path'), http = require('http'), vm = require('vm'), crypto = require('crypto'), os = require('os');
const { spawn, execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const PORT = Number(process.argv[2] || 8787);
const API = `http://localhost:${PORT}/api`;

// ---------- fake Google services ----------
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  setValues(v) { v.forEach((row, i) => row.forEach((x, j) => this.sh.set(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.sh.set(this.r, this.c, x); return this; }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) row.push(this.sh.get(this.r + i, this.c + j)); o.push(row); } return o; }
  getDisplayValues() { return this.getValues().map(r => r.map(v => v === '' ? '' : String(v))); }
  setBackgrounds(b) { this.sh.bg.push([this.r, this.c, b]); return this; }
}
['setNumberFormat', 'setFontWeight', 'setFontSize', 'merge', 'setBackground', 'setWrap', 'setHorizontalAlignment', 'setVerticalAlignment',
  'setBorder', 'setFontStyle'].forEach(m => { Range.prototype[m] = function () { return this; }; });
class Sheet {
  constructor(name, id) { this.name = name; this.id = id; this.cells = []; this.bg = []; }
  set(r, c, v) { while (this.cells.length < r) this.cells.push([]); this.cells[r - 1][c - 1] = v; }
  get(r, c) { const row = this.cells[r - 1] || []; const v = row[c - 1]; return v === undefined || v === null ? '' : v; }
  getLastRow() { for (let i = this.cells.length; i > 0; i--) if ((this.cells[i - 1] || []).some(v => v !== '' && v !== undefined)) return i; return 0; }
  width() { return Math.max(0, ...this.cells.map(r => r.length)); }
  getDataRange() { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.width(), 1)); }
  getRange(a, b, c, d) { if (typeof a === 'string') return new Range(this, 1, 1, 1, 1); return new Range(this, a, b, c || 1, d || 1); }
  appendRow(row) { this.cells.splice(this.getLastRow(), 0, row.slice()); this.cells = this.cells.slice(0, this.getLastRow()); }
  deleteRow(r) { this.cells.splice(r - 1, 1); }
  setFrozenRows() { } setFrozenColumns() { } setColumnWidth() { }
  getSheetId() { return this.id; }
}
const book = { sheets: [], nid: 1 };
const spreadsheet = {
  getSheetByName: n => book.sheets.find(s => s.name === n) || null,
  insertSheet: (n, idx) => { const s = new Sheet(n, book.nid++); book.sheets.splice(idx === undefined ? book.sheets.length : idx, 0, s); return s; },
  deleteSheet: s => { book.sheets = book.sheets.filter(x => x !== s); },
  getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST'
};
// A second, separate spreadsheet standing in for the old free-text "EP HKL ROSTER REQ 2" sheet,
// reachable only via SpreadsheetApp.openById (not the bound one), to test the sheet-import feature.
const extBooks = {}; // id -> { sheets: [Sheet,...] }
function extBook(id) { return extBooks[id] || (extBooks[id] = { sheets: [] }); }
const props = {};
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function fmt(d, tz, p) {
  const z = n => String(n).padStart(2, '0');
  return p.replace(/'([^']*)'/g, '\u0001$1\u0001').replace(/yyyy|MMMM|MMM|MM|dd|d|HH|mm|ss|EEE/g, t => ({
    yyyy: d.getFullYear(), MMMM: MON[d.getMonth()], MMM: MON[d.getMonth()].slice(0, 3), MM: z(d.getMonth() + 1), dd: z(d.getDate()),
    d: d.getDate(), HH: z(d.getHours()), mm: z(d.getMinutes()), ss: z(d.getSeconds()), EEE: DOW[d.getDay()] }[t])).replace(/\u0001/g, '');
}
const toBytes = x => typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x.map(b => b & 255));
const Utilities = {
  formatDate: fmt,
  base64EncodeWebSafe: x => toBytes(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
  base64DecodeWebSafe: s => [...Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')],
  newBlob: bytes => ({ getDataAsString: () => Buffer.from(bytes).toString('utf8') }),
  computeHmacSha256Signature: (t, k) => [...crypto.createHmac('sha256', k).update(t).digest()].map(b => b > 127 ? b - 256 : b),
  getUuid: () => crypto.randomUUID(), sleep: () => { }
};
const fetchLog = [];
let claudeMock = null; // set per request type
const UrlFetchApp = {
  fetch(url, opts) {
    fetchLog.push({ url, payload: opts.payload });
    if (url.includes('api.github.com')) {
      const month = JSON.parse(opts.payload).inputs.month;
      const p = spawn('python3', ['run_from_api.py', '--month', month, '--time-limit', '60'], {
        cwd: path.join(ROOT, 'solver'), env: Object.assign({}, process.env, { API_URL: API, SOLVER_KEY: props.SOLVER_KEY }), stdio: 'inherit' });
      p.on('exit', c => console.log('[solver exit]', c));
      return { getResponseCode: () => 204, getContentText: () => '' };
    }
    if (url.includes('api.anthropic.com')) {
      const body = JSON.parse(opts.payload);
      const out = fakeClaude(body);
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(out) };
    }
    throw new Error('Unexpected fetch ' + url);
  }
};

// Scripted Claude: enough to exercise every code path (forced tools, bot tool loop).
function fakeClaude(body) {
  const tu = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_' + crypto.randomUUID().slice(0, 8), name, input }] });
  const forced = body.tool_choice && body.tool_choice.name;
  const jsonMode = !body.tools && /ONLY one JSON object/.test(body.system || '');
  const txt = o => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: (Math.random() < 0.5 ? '```json\n' : 'Here you go:\n') + JSON.stringify(o) + '\n```' }] });
  if (jsonMode && /correcting how one EP/.test(body.system)) {
    const inp = JSON.parse(body.messages[0].content);
    const d = Object.keys(inp.written)[0];
    return txt({ days: [{ day: Number(d), code: 'CRS', note: 'per answer: ' + inp.roster_maker_answer.slice(0, 30) }, { day: 30, code: null }], summary: 'Changed day ' + d });
  }
  if (jsonMode && /several EPs at once/.test(body.system)) {
    const inp = JSON.parse(body.messages[0].content), out = {};
    Object.keys(inp).forEach((n, i) => { out[n] = { questions: i === 0 ? ['Is “' + Object.values(inp[n])[0] + '” a course you attend all day?'] : [], days: Object.keys(inp[n]).map(d => ({ day: Number(d), code: /course|meeting|tlsm|btls|workshop/i.test(inp[n][d]) ? 'CRS' : 'X', note: inp[n][d].slice(0, 40) })) }; });
    return txt(out);
  }
  if (jsonMode && body.messages[0].content.startsWith('Request from')) {
    return txt({ days: [{ day: 7, code: 'LV', note: 'Sri Lanka' }, { day: 8, code: 'lv', note: 'Sri Lanka' }, { day: '15', code: 'ON' }, { day: 19, code: 'X' }, { day: 20, code: 'X' }, { day: 40, code: 'AL' }, { day: 3, code: 'BAD' }],
      questions: ['Is the TLSM course on 14–15 as faculty or participant?'] });
  }
  if (jsonMode) {
    const p = JSON.parse(body.messages[0].content);
    const un = p.wishes_not_met.map(w => ({ type: 'Request not met', text: `${w.name} asked ${w.code} on ${w.day} but did not get it.`, people: [w.name], days: [w.day] }));
    return txt({ summary: [`${p.stats.length} EPs rostered`, `${p.wishes_total - p.wishes_not_met.length}/${p.wishes_total} wishes met`, `${p.hard_rule_errors.length} hard-rule errors`], points: un });
  }
  if (body.tool_choice) throw new Error('forced tool_choice should no longer be used');
  if (forced === 'propose_requests') {
    return tu('propose_requests', { days: [{ day: 7, code: 'LV', note: 'Sri Lanka' }, { day: 8, code: 'LV', note: 'Sri Lanka' }, { day: 15, code: 'ON' }, { day: 19, code: 'X' }, { day: 20, code: 'X' }],
      questions: ['Is the TLSM course on 14–15 as faculty or participant?'] });
  }
  if (forced === 'write_review') {
    const p = JSON.parse(body.messages[0].content);
    const un = p.wishes_not_met.map(w => ({ type: 'Request not met', text: `${w.name} asked ${w.code} on ${w.day} but did not get it.`, people: [w.name], days: [w.day] }));
    return tu('write_review', { summary: [`${p.stats.length} EPs rostered`, `${p.wishes_total - p.wishes_not_met.length}/${p.wishes_total} wishes met`, `${p.hard_rule_errors.length} hard-rule errors`], points: un });
  }
  // bot: look at the last user turn
  const msgs = body.messages, last = msgs[msgs.length - 1];
  if (Array.isArray(last.content) && last.content[0].type === 'tool_result') {
    const r = last.content.map(c => c.content).join(' ');
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done. Tool said: ' + r.slice(0, 300) }] };
  }
  const text = String(last.content).toLowerCase();
  if (text.includes('swap')) {
    const m = text.match(/day (\d+) (\w+) .* with (\w+)/);
    return tu('edit_roster', { month: '2026-12', reason: 'test swap', changes: [{ day: 11, name: 'Aida', shift: null }, { day: 11, name: 'Jessica', shift: 'N' }] });
  }
  if (text.includes('liana')) return tu('update_staff', { name: 'Liana', changes: { can_weday: true, note: 'Iso only; can do weekend first call' }, reason: 'test' });
  if (text.includes('rule')) return tu('update_rule', { path: 'groups.C+.calls_total', value: [5, 6], reason: 'test' });
  if (text.includes('stats')) return tu('get_stats', { month: '2026-12' });
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hello from fake Claude' }] };
}

const ctx = {
  SpreadsheetApp: {
    getActiveSpreadsheet: () => spreadsheet, BorderStyle: { SOLID: 'SOLID' },
    openById: id => {
      const b = extBooks[id];
      if (!b) throw new Error('No such spreadsheet (fake): ' + id);
      return { getSheetByName: n => b.sheets.find(s => s.name === n) || null, getSheets: () => b.sheets.map(s => ({ getName: () => s.name })) };
    }
  },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: (() => { const m = {}; return { getScriptCache: () => ({ get: k => m[k] ?? null, put: (k, v) => { m[k] = v; }, remove: k => { delete m[k]; } }) }; })(),
  LockService: { getScriptLock: () => ({ waitLock() { }, releaseLock() { } }) },
  ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  Logger: { log: (...a) => console.log('[Logger]', ...a) },
  Utilities, UrlFetchApp, console, Date, JSON, Math
};
vm.createContext(ctx);
for (const f of (process.env.ALLINONE ? ['ALL_IN_ONE.gs'] : ['Code.gs', 'Data.gs', 'Api.gs', 'Rules.gs', 'AI.gs', 'Publish.gs', 'Setup.gs'])) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script', f), 'utf8'), ctx, { filename: f });
}

// ---------- seed: setup + December requests from the old sheet ----------
ctx.setup();
props.ANTHROPIC_API_KEY = 'test'; props.GITHUB_TOKEN = 'test';
const sample = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample_input_2026-12.json'), 'utf8'));
vm.runInContext(`saveMonth_('2026-12', { public_holidays: [25], deadline: '2026-11-24', open: true,
  away: { Rao: 'No row in Dec request sheet', Hasif: 'Empty row; no duties Oct-Nov', Natrah: 'HTA rotation' } });`, ctx);
ctx.__reqs = sample.requests;
vm.runInContext(`Object.keys(__reqs).forEach(function(n){ saveRequests_('2026-12', n, __reqs[n], '', 'seed'); });`, ctx);
// known PINs for tests
vm.runInContext(`writeStaffField_('Zuhailah', {pin: '1111'}); writeStaffField_('Khairul', {pin: '2222'}); writeStaffField_('Aida', {pin: '3333'}); writeStaffField_('Jessica', {pin: '1111'});`, ctx);

// December 2026 is meant to already be a published roster (like real life), so solve and publish it now,
// synchronously, with the real solver — the same way run_from_api.py is run locally (--input/--output, no HTTP).
{
  const inFile = path.join(os.tmpdir(), 'ep_roster_seed_input.json');
  const outFile = path.join(os.tmpdir(), 'ep_roster_seed_output.json');
  fs.writeFileSync(inFile, JSON.stringify(vm.runInContext(`buildSolverInput_('2026-12')`, ctx)));
  execFileSync('python3', ['run_from_api.py', '--month', '2026-12', '--input', inFile, '--output', outFile, '--time-limit', '30'],
    { cwd: path.join(ROOT, 'solver'), stdio: 'inherit' });
  ctx.__seedResult = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  vm.runInContext(`apiSolverResult_({ month: '2026-12', result: __seedResult });
    apiPublish_({ month: '2026-12' }, { name: 'Zuhailah' });`, ctx);
  fs.unlinkSync(inFile); fs.unlinkSync(outFile);
}

// A fake "old free-text sheet" (standing in for EP HKL ROSTER REQ 2), for testing importFromSheet.
// Known test id: FAKE_EXT_SHEET_ID, tab "Jan 2027". Jessica already has a real Jan 2027 request saved,
// so the import should skip her (already submitted) unless overwrite is set; "Ghost Person" has no match.
const EXT_SHEET_ID = 'FAKE_EXT_SHEET_ID';
{
  const b = extBook(EXT_SHEET_ID);
  const tab = new Sheet('Jan 2027', 1); b.sheets.push(tab);
  tab.set(1, 1, ' Jan- 2027');
  for (let d = 1; d <= 31; d++) tab.set(1, 1 + d, d === 1 ? '1 (new year)' : String(d));
  tab.set(1, 33, ' Jan-27'); tab.set(1, 34, 'Reason for request');
  tab.set(2, 1, 'Aida'); tab.set(2, 8, 'AL Sri Lanka'); tab.set(2, 16, 'nak night');
  tab.set(3, 1, 'Jessica'); tab.set(3, 8, 'x');
  tab.set(4, 1, 'Ghost Person'); tab.set(4, 8, 'AL');
  vm.runInContext(`saveRequests_('2027-01', 'Jessica', { 3: { code: 'AL', note: '' } }, '', 'seed');`, ctx);
  // Optional: a real exported tab for local-only testing (never commit real request data). IMPORT_TAB_JSON=/path rows.json
  if (process.env.IMPORT_TAB_JSON) {
    const rows = JSON.parse(fs.readFileSync(process.env.IMPORT_TAB_JSON, 'utf8'));
    const t2 = new Sheet('Real tab', 2); b.sheets.push(t2);
    rows.forEach((r, i) => r.forEach((v, j) => t2.set(i + 1, j + 1, v)));
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
http.createServer((req, res) => {
  if (req.url.startsWith('/api')) {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const out = ctx.doPost({ postData: { contents: body } });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(out.s);
    });
    return;
  }
  if (req.url.startsWith('/__sheet')) { const s = book.sheets.find(x => x.name === decodeURIComponent(req.url.split('=')[1])); res.end(JSON.stringify(s ? s.cells.slice(0, 12) : null)); return; }
  if (req.url === '/__debug') { res.end(JSON.stringify({ fetchLog: fetchLog.map(f => f.url), sheets: book.sheets.map(s => [s.name, s.getLastRow()]) })); return; }
  if (req.url === '/assets/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(`window.API_URL='${API}';`); return; }
  let p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, data) => {
    if (e) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' }); res.end(data);
  });
}).listen(PORT, () => console.log('harness on', PORT));
