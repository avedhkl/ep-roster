"""EP HKL monthly roster generator (OR-Tools CP-SAT).

Input (dict, as served by the Apps Script API `solverInput`):
{
  "month": "2027-01",
  "public_holidays": [1],
  "config": {coverage, groups, post_rules, pm_per_week_max_nonconsultant, pm_per_week_hard_max, weights},
  "staff": [{"name", "group", "pm_max_month"?, "can_weday"?, "posts_only"?: ["ISO12","ISO3"]}],
  "requests": {"Name": {"5": {"code": "AL", "note": ""}}},
  "overrides": [{"name", "day", "shift", "kind": "lock"|"forbid"}]
}
Output: dict with assignments per day, wish results, per-person stats and validation errors.
"""
import math, calendar, datetime, collections
from ortools.sat.python import cp_model

AM_POSTS = ['AM_R1', 'AM_R2', 'AM_ISO12', 'AM_ISO3', 'FC']
PM_POSTS = ['PM_R1', 'PM_R2', 'PM_ISO12', 'SC']
WD_SHIFTS = AM_POSTS + PM_POSTS + ['N', 'OH']
WE_SHIFTS = ['WEDAY', 'OC']
CALLS = ('N', 'OC')
POST_KEY = {'AM_R1': 'R1', 'AM_R2': 'R2', 'AM_ISO12': 'ISO12', 'AM_ISO3': 'ISO3', 'FC': 'FC',
            'PM_R1': 'R1', 'PM_R2': 'R2', 'PM_ISO12': 'ISO12', 'SC': 'SC'}

# Request codes used by the web form -> internal flags
CODE_FLAGS = {
    'AL': ['LEAVE'], 'CG': ['LEAVE'], 'MC': ['LEAVE'], 'LV': ['LEAVE'],
    'X': ['NOCALL'], 'ON': ['W_NIGHT'], 'OC': ['W_CALL'],
    'AM': ['W_AM'], 'AMO': ['W_AM', 'AMONLY'], 'PM': ['W_PM'],
    'PMON': ['W_PM_OR_NIGHT', 'NOAM'], 'NOAM': ['NOAM'], 'OH': ['W_OH', 'AMONLY'],
    'CRS': ['ACT'], 'POST': ['POST'],
}

DEFAULT_WEIGHTS = dict(want=60, quota=120, fri_rule=45, fri_required=90, pm_week=40, pm_then_am=12,
                       gap2=8, oh_nonA=3, am_extra=2, pm_extra=1, night_extra=6, we_extra=4,
                       act_night=25, balance=6, pm_cap=80)


def month_calendar(month, public_holidays):
    y, m = map(int, month.split('-'))
    nd = calendar.monthrange(y, m)[1]
    days = list(range(1, nd + 1))
    ph = set(int(d) for d in public_holidays)
    is_we = {d: datetime.date(y, m, d).weekday() >= 5 or d in ph for d in days}

    def next_off(d):
        if d < nd:
            return is_we[d + 1]
        return (datetime.date(y, m, d) + datetime.timedelta(1)).weekday() >= 5
    fri = {d: (not is_we[d]) and next_off(d) for d in days}
    weeks = collections.defaultdict(list)
    for d in days:
        weeks[datetime.date(y, m, d).isocalendar()[1]].append(d)
    return y, m, nd, days, ph, is_we, fri, weeks


def parse_requests(raw):
    """{'Name': {'5': {'code': 'AL', 'note': '..'}}} -> {'Name': {5: {'codes': [...], 'code':..., 'text':..}}}"""
    out = {}
    for name, days in (raw or {}).items():
        out[name] = {}
        for d, v in days.items():
            code = (v.get('code') or '').upper()
            if code not in CODE_FLAGS:
                continue
            out[name][int(d)] = {'code': code, 'codes': list(CODE_FLAGS[code]), 'text': v.get('note', '') or code}
    # POST implies a call the day before
    for name, days in out.items():
        for d in list(days):
            if 'POST' in days[d]['codes'] and d - 1 >= 1 and (d - 1) not in days:
                days[d - 1] = {'code': 'OC', 'codes': ['W_CALL'], 'text': '(implied by post call next day)'}
    return out


def solve(inp, time_limit=90, workers=8, relax=False):
    """relax=True: no-call / course / AM-only / no-AM requests become heavy penalties instead of hard rules (leave stays hard)."""
    cfg = inp['config']
    W = dict(DEFAULT_WEIGHTS, **(cfg.get('weights') or {}))
    y, m, nd, days, ph, is_we, fri_night, weeks = month_calendar(inp['month'], inp.get('public_holidays', []))
    staff = [s for s in inp['staff']]
    names = [s['name'] for s in staff]
    S = {s['name']: s for s in staff}
    G = cfg['groups']
    req = parse_requests(inp.get('requests'))
    cov = cfg['coverage']
    post_rules = cfg.get('post_rules', {})

    mdl = cp_model.CpModel()
    x = {}
    for p in names:
        for d in days:
            for s in (WE_SHIFTS if is_we[d] else WD_SHIFTS):
                x[p, d, s] = mdl.NewBoolVar(f'x_{p}_{d}_{s}')

    def v(p, d, s):
        return x.get((p, d, s), 0)

    callb = {}
    for p in names:
        for d in days:
            b = mdl.NewBoolVar('')
            e = v(p, d, 'N') + v(p, d, 'OC')
            mdl.Add(e == 1).OnlyEnforceIf(b); mdl.Add(e == 0).OnlyEnforceIf(b.Not())
            callb[p, d] = b
    pen = []

    def block(var):  # a request-based "must not": hard normally, a heavy penalty in relaxed mode
        if relax: pen.append((500, var))
        else: mdl.Add(var == 0)

    # cells the roster maker fixed: their own decision beats the EP's request for that day
    locked_cells, off_cells = set(), set()
    for o in inp.get('overrides', []) or []:
        if o.get('name') not in S: continue
        if o.get('kind', 'lock') == 'lock':
            locked_cells.add((o['name'], int(o['day'])))
        elif not o.get('shift'):
            off_cells.add((o['name'], int(o['day'])))  # marked off by the roster maker: a day off, like leave

    # ---- eligibility & availability ----
    for p in names:
        g = G[S[p]['group']]
        only = S[p].get('posts_only') or []
        can_weday = S[p].get('can_weday', g.get('can_weday', False))
        for d in days:
            r = req.get(p, {}).get(d, {'codes': []})['codes']
            if (p, d) in locked_cells:
                r = []
            shifts = WE_SHIFTS if is_we[d] else WD_SHIFTS
            fixed = (p, d) in locked_cells  # the roster maker's fixed shift overrides group limits for this one cell
            for s in shifts:
                if not fixed:
                    if s == 'N' and not g.get('can_night'): mdl.Add(x[p, d, s] == 0)
                    if s == 'OC' and not g.get('can_oc'): mdl.Add(x[p, d, s] == 0)
                    if s == 'WEDAY' and not can_weday: mdl.Add(x[p, d, s] == 0)
                    if s in PM_POSTS and S[p].get('pm_max_month', 99) == 0: mdl.Add(x[p, d, s] == 0)
                if only and s in POST_KEY and POST_KEY[s] not in only: mdl.Add(x[p, d, s] == 0)
                pr = post_rules.get(s)
                if pr and (S[p]['group'] not in pr.get('groups', []) or p in pr.get('exclude', [])):
                    mdl.Add(x[p, d, s] == 0)
            mdl.Add(sum(x[p, d, s] for s in shifts) <= 1)
            if 'LEAVE' in r or 'POST' in r:
                for s in shifts: mdl.Add(x[p, d, s] == 0)
            if 'NOCALL' in r:
                for s in ('N', 'OC', 'WEDAY'):
                    if (p, d, s) in x: block(x[p, d, s])
            if 'ACT' in r:
                for s in shifts:
                    if s == 'N': pen.append((W['act_night'], x[p, d, s]))
                    elif s != 'OH': block(x[p, d, s])
                if not is_we[d]: block(x[p, d, 'OH'])
            if 'NOAM' in r and not is_we[d]:
                for s in AM_POSTS + ['OH']: block(x[p, d, s])
            if 'AMONLY' in r:
                for s in PM_POSTS + ['N', 'OC']:
                    if (p, d, s) in x: block(x[p, d, s])
            # Only Group A (consultants) default to Office Hour when not on a named post —
            # that's what OH is for. B/C/C+ simply get a rest day when not posted/on-call,
            # same as weekends; forcing everyone to "work something" dumped the department's
            # surplus into the uncapped OH slot every weekday.
            if not is_we[d] and S[p]['group'] == 'A' and not ({'LEAVE', 'POST', 'ACT'} & set(r)) and (p, d) not in off_cells:
                prev = callb[p, d - 1] if d > 1 else 0
                mdl.Add(sum(x[p, d, s] for s in shifts) + prev >= 1)

    # ---- roster-maker overrides ----
    override_notes = []
    for o in inp.get('overrides', []) or []:
        p, d, s, kind = o['name'], int(o['day']), o.get('shift'), o.get('kind', 'lock')
        if p not in S or d not in days:
            override_notes.append(f'ignored override {o} (unknown person/day)'); continue
        block = {'AM': AM_POSTS, 'PM': PM_POSTS}.get(s)
        if kind == 'forbid' and not s:
            for ss in (WE_SHIFTS if is_we[d] else WD_SHIFTS): mdl.Add(x[p, d, ss] == 0)
        elif block:
            if is_we[d]:
                override_notes.append(f'ignored override {o} (AM/PM on a weekend/PH)'); continue
            e = sum(x[p, d, ss] for ss in block)
            mdl.Add(e == 1) if kind == 'lock' else mdl.Add(e == 0)
        elif (p, d, s) not in x:
            override_notes.append(f'ignored override {o} (shift not valid that day)')
        elif kind == 'lock':
            mdl.Add(x[p, d, s] == 1)
        else:
            mdl.Add(x[p, d, s] == 0)

    # ---- post-call & spacing ----
    for p in names:
        for d in days:
            if d + 1 in days:
                for s in (WE_SHIFTS if is_we[d + 1] else WD_SHIFTS):
                    mdl.Add(x[p, d + 1, s] == 0).OnlyEnforceIf(callb[p, d])
            if d + 2 in days:
                c2 = mdl.NewBoolVar('')
                mdl.Add(callb[p, d] + callb[p, d + 2] <= 1 + c2)
                pen.append((W['gap2'], c2))
            if d + 1 in days and not is_we[d] and not is_we[d + 1]:
                pa = mdl.NewBoolVar('')
                mdl.Add(sum(x[p, d, s] for s in PM_POSTS) + sum(x[p, d + 1, s] for s in AM_POSTS) <= 1 + pa)
                pen.append((W['pm_then_am'], pa))

    # ---- coverage ----
    for d in days:
        if is_we[d]:
            for s, key in (('WEDAY', 'weekend_day'), ('OC', 'weekend_oncall')):
                lo, hi = cov[key]
                tot = sum(x[p, d, s] for p in names)
                mdl.Add(tot >= lo); mdl.Add(tot <= hi)
                ex = mdl.NewIntVar(0, max(0, hi - lo), ''); mdl.Add(ex >= tot - lo); pen.append((W['we_extra'], ex))
        else:
            for s in AM_POSTS:
                lo, hi = cov['weekday_am'][POST_KEY[s]]
                tot = sum(x[p, d, s] for p in names); mdl.Add(tot >= lo); mdl.Add(tot <= hi)
            for s in PM_POSTS:
                lo, hi = cov['weekday_pm'][POST_KEY[s]]
                tot = sum(x[p, d, s] for p in names); mdl.Add(tot >= lo); mdl.Add(tot <= hi)
            am = sum(x[p, d, s] for p in names for s in AM_POSTS)
            pm = sum(x[p, d, s] for p in names for s in PM_POSTS)
            lo, hi = cov['weekday_am_total']; mdl.Add(am >= lo); mdl.Add(am <= hi + 1)
            ex = mdl.NewIntVar(0, 20, ''); mdl.Add(ex >= am - lo); pen.append((W['am_extra'], ex))
            lo, hi = cov['weekday_pm_total']; mdl.Add(pm >= lo); mdl.Add(pm <= hi)
            ex = mdl.NewIntVar(0, 20, ''); mdl.Add(ex >= pm - lo); pen.append((W['pm_extra'], ex))
            lo, hi = cov['night']
            n = sum(x[p, d, 'N'] for p in names); mdl.Add(n >= lo); mdl.Add(n <= hi)
            ex = mdl.NewIntVar(0, max(0, hi - lo), ''); mdl.Add(ex >= n - lo); pen.append((W['night_extra'], ex))

    # ---- quotas ----
    avail_frac, tot_calls, tot_pm = {}, {}, {}
    for p in names:
        r = req.get(p, {})
        away = sum(1 for d in days if 'LEAVE' in r.get(d, {'codes': []})['codes'])
        f = (nd - away) / nd
        avail_frac[p] = f
        grp = S[p]['group']; g = G[grp]
        nights = sum(v(p, d, 'N') for d in days)
        fri = sum(v(p, d, 'N') for d in days if fri_night[d])
        oc = sum(v(p, d, 'OC') for d in days)
        weday = sum(v(p, d, 'WEDAY') for d in days)
        pms = sum(v(p, d, s) for d in days for s in PM_POSTS)
        tot_pm[p] = pms
        calls = nights + weday + oc
        tot_calls[p] = calls

        def band(expr, lo, hi):
            ff = 1.0 if f >= 0.8 else f
            lo2 = int(round(lo * ff)); hi2 = max(lo2, int(math.ceil(hi * ff - 1e-9)))
            under = mdl.NewIntVar(0, 60, ''); over = mdl.NewIntVar(0, 60, '')
            mdl.Add(expr + under >= lo2); mdl.Add(expr - over <= hi2)
            pen.append((W['quota'], under)); pen.append((W['quota'], over))
        if 'calls_total' in g: band(calls, *g['calls_total'])
        if 'night' in g: band(nights, *g['night'])
        if 'weekend_day' in g and S[p].get('can_weday', g.get('can_weday')): band(weday, *g['weekend_day'])
        if 'weekend_oncall' in g and g.get('can_oc'): band(oc, *g['weekend_oncall'])
        if g.get('fri_night_required') and f > 0.6:
            u = mdl.NewIntVar(0, 5, ''); mdl.Add(fri + u >= g['fri_night_required']); pen.append((W['fri_required'], u))
        if g.get('fri_night_cuts_weekend'):
            hasfri = mdl.NewBoolVar('')
            mdl.Add(fri >= 1).OnlyEnforceIf(hasfri); mdl.Add(fri == 0).OnlyEnforceIf(hasfri.Not())
            wk = weday + oc
            o = mdl.NewIntVar(0, 10, ''); mdl.Add(wk - o <= 1).OnlyEnforceIf(hasfri); pen.append((W['fri_rule'], o))
        cap = S[p].get('pm_max_month')
        if cap is not None and cap > 0:
            o = mdl.NewIntVar(0, 30, ''); mdl.Add(pms - o <= cap); pen.append((W['pm_cap'], o))
        if grp != 'A' or (cap and cap >= 4):
            for wk_days in weeks.values():
                pw = sum(v(p, d, s) for d in wk_days for s in PM_POSTS)
                mdl.Add(pw <= cfg.get('pm_per_week_hard_max', 2))
                o = mdl.NewIntVar(0, 7, ''); mdl.Add(pw - o <= cfg.get('pm_per_week_max_nonconsultant', 1)); pen.append((W['pm_week'], o))
        if grp != 'A':
            pen.append((W['oh_nonA'], sum(v(p, d, 'OH') for d in days)))

    # ---- fairness within group ----
    for grp in G:
        mem = [p for p in names if S[p]['group'] == grp and avail_frac[p] > 0.6]
        if len(mem) < 2: continue
        for label, tot in (('calls', tot_calls), ('pm', tot_pm)):
            if label == 'pm' and grp == 'A': continue
            mx = mdl.NewIntVar(0, 60, ''); mn = mdl.NewIntVar(0, 60, '')
            for p in mem:
                mdl.Add(mx >= tot[p]); mdl.Add(mn <= tot[p])
            pen.append((W['balance'] * (3 if label == 'calls' else 2), mx - mn))

    # ---- wishes ----
    wants = []
    for p, dd in req.items():
        if p not in S: continue
        for d, info in dd.items():
            if d not in days: continue
            c = info['codes']
            opts = None
            if is_we[d]:
                if {'W_CALL', 'W_NIGHT', 'W_AM'} & set(c): opts = WE_SHIFTS
            else:
                if 'W_NIGHT' in c or 'W_CALL' in c: opts = ['N']
                elif 'W_PM_OR_NIGHT' in c: opts = PM_POSTS + ['N']
                elif 'W_PM' in c: opts = PM_POSTS
                elif 'W_OH' in c: opts = AM_POSTS + ['OH']
                elif 'W_AM' in c: opts = AM_POSTS
            if opts:
                sat = mdl.NewBoolVar('')
                e = sum(v(p, d, s) for s in opts)
                mdl.Add(e >= 1).OnlyEnforceIf(sat); mdl.Add(e == 0).OnlyEnforceIf(sat.Not())
                wants.append((p, d, info['text'], info['code'], sat))
                pen.append((W['want'], 1 - sat))

    mdl.Minimize(sum(w * e for w, e in pen))
    sol = cp_model.CpSolver()
    sol.parameters.max_time_in_seconds = time_limit
    sol.parameters.num_workers = workers
    sol.parameters.random_seed = 7
    st = sol.Solve(mdl)
    status = sol.StatusName(st)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {'status': status, 'month': inp['month'],
                'message': 'No roster satisfies the hard rules. Check overrides, coverage minimums, or too many people off on the same day.',
                'override_notes': override_notes}
    assign = {}
    for (p, d, s), var in x.items():
        if sol.Value(var):
            assign.setdefault(str(d), []).append([s, p])
    res = {'status': status, 'month': inp['month'], 'objective': sol.ObjectiveValue(), 'relaxed': relax,
           'assign': assign,
           'wants': [{'name': p, 'day': d, 'text': t, 'code': c, 'met': bool(sol.Value(sat))} for p, d, t, c, sat in wants],
           'override_notes': override_notes}
    res['stats'] = person_stats(inp, assign)
    res['errors'] = validate(inp, assign)
    return res


def duty_map(assign):
    duty = collections.defaultdict(dict)
    for d, lst in assign.items():
        for s, p in lst:
            duty[p][int(d)] = s
    return duty


def person_stats(inp, assign):
    y, m, nd, days, ph, is_we, fri, weeks = month_calendar(inp['month'], inp.get('public_holidays', []))
    duty = duty_map(assign)
    out = []
    for s in inp['staff']:
        p = s['name']; dd = duty.get(p, {}); c = collections.Counter(dd.values())
        frin = sum(1 for d, sh in dd.items() if sh == 'N' and fri[d])
        out.append({'name': p, 'group': s['group'], 'night': c['N'] - frin, 'fri_night': frin, 'oc': c['OC'],
                    'weday': c['WEDAY'], 'calls': c['N'] + c['OC'] + c['WEDAY'],
                    'pm': sum(c[k] for k in PM_POSTS), 'am': sum(c[k] for k in AM_POSTS), 'oh': c['OH'],
                    'fc': c['FC'], 'sc': c['SC']})
    return out


def validate(inp, assign):
    cfg = inp['config']; cov = cfg['coverage']
    y, m, nd, days, ph, is_we, fri, weeks = month_calendar(inp['month'], inp.get('public_holidays', []))
    S = {s['name']: s for s in inp['staff']}
    req = parse_requests(inp.get('requests'))
    locked = {(o['name'], int(o['day'])) for o in (inp.get('overrides') or []) if o.get('kind', 'lock') == 'lock'}
    errs = []
    duty = collections.defaultdict(dict)
    for d in days:
        lst = assign.get(str(d), [])
        c = collections.Counter(s for s, p in lst)
        for s, p in lst:
            if d in duty[p]: errs.append(f'{p} has two duties on day {d}')
            duty[p][d] = s
        if is_we[d]:
            for s, k in (('WEDAY', 'weekend_day'), ('OC', 'weekend_oncall')):
                if not cov[k][0] <= c[s] <= cov[k][1]: errs.append(f'Day {d}: {s} has {c[s]} (needs {cov[k][0]}-{cov[k][1]})')
        else:
            pm = sum(c[s] for s in PM_POSTS)
            for s in AM_POSTS + PM_POSTS:
                if c[s] < 1: errs.append(f'Day {d}: post {s} is empty')
            if pm < cov['weekday_pm_total'][0]: errs.append(f'Day {d}: only {pm} on PM')
            if c['N'] < cov['night'][0]: errs.append(f'Day {d}: only {c["N"]} on night')
    for p, dd in duty.items():
        g = S.get(p, {}).get('group')
        for d, s in dd.items():
            if s in CALLS and (d + 1) in dd: errs.append(f'{p} works on day {d+1} straight after a call')
            codes = [] if (p, d) in locked else req.get(p, {}).get(d, {'codes': []})['codes']
            if 'LEAVE' in codes: errs.append(f'{p} is on leave on day {d} but rostered {s}')
            if 'NOCALL' in codes and s in ('N', 'OC', 'WEDAY'): errs.append(f'{p} asked no call on day {d} but rostered {s}')
            if s == 'N' and g == 'A': errs.append(f'{p} (consultant) rostered night on day {d}')
    return errs
