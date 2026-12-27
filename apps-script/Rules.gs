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
