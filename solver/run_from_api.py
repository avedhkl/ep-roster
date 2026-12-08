"""Fetch solver input from the Apps Script API, solve, post the result back.

Run by the GitHub Action. Env: API_URL, SOLVER_KEY. Arg: --month YYYY-MM
Local test: python run_from_api.py --month 2026-12 --input input.json --output out.json
"""
import argparse, json, os, sys, time
import requests
from roster_solver import solve


def call(api, payload):
    r = requests.post(api, data=json.dumps(payload), headers={'Content-Type': 'text/plain;charset=utf-8'},
                      timeout=120, allow_redirects=True)
    r.raise_for_status()
    out = r.json()
    if not out.get('ok'):
        raise RuntimeError(out.get('error', 'API error'))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--month', required=True)
    ap.add_argument('--input'); ap.add_argument('--output')
    ap.add_argument('--time-limit', type=float, default=120)
    a = ap.parse_args()
    api, key = os.environ.get('API_URL'), os.environ.get('SOLVER_KEY')
    if a.input:
        inp = json.load(open(a.input))
    else:
        inp = call(api, {'action': 'solverInput', 'key': key, 'month': a.month})['data']
    t0 = time.time()
    try:
        res = solve(inp, time_limit=a.time_limit)
        if res['status'] not in ('OPTIMAL', 'FEASIBLE'):
            # impossible as asked: retry letting no-call / course requests bend, so the roster maker gets a draft to fix
            res2 = solve(inp, time_limit=a.time_limit, relax=True)
            if res2['status'] in ('OPTIMAL', 'FEASIBLE'):
                res = res2
                res['message'] = ('Not every request could be met. This draft breaks the requests listed under rule errors '
                                  '(leave was kept). Fix them by editing, or change requests and generate again.')
    except Exception as e:  # report failure to the app instead of silently dying
        res = {'status': 'ERROR', 'month': a.month, 'message': f'{type(e).__name__}: {e}'}
    res['solve_seconds'] = round(time.time() - t0, 1)
    print(res['status'], res.get('objective'), 'errors:', len(res.get('errors', [])), 'time', res['solve_seconds'])
    if a.output:
        json.dump(res, open(a.output, 'w'), indent=1)
    if not a.input:
        call(api, {'action': 'solverResult', 'key': key, 'month': a.month, 'result': res})
    if res['status'] not in ('OPTIMAL', 'FEASIBLE'):
        sys.exit(1)


if __name__ == '__main__':
    main()
