# CLAUDE.md — EP Roster (ETD Hospital Kuala Lumpur)

Context for Claude Code. Owner: Dr Khairul Izwan (EP, ETD HKL; GitHub Kay-eYe-MHIA, collaborator on this repo). Roster maker (main admin user): Dr Zuhailah. Explanations in English; the user mixes in Bahasa Malaysia.

## What this is
Monthly Emergency Physician (EP) shift roster for ETD HKL.
- EPs submit requests by the 24th of the month before (this replaces the old free-text Google Sheet "EP HKL ROSTER REQ 2").
- An optimiser builds a roster that fills every shift and treats people fairly.
- Claude helps in three places: reading free-text requests, reviewing drafts, and the "Roster Helper" chat bot for the roster maker.

## Architecture
| Part | Runs on | Notes |
|---|---|---|
| `index.html` + `assets/ep.js` | GitHub Pages (`avedhkl.github.io/ep-roster`) | EP login (name + PIN), calendar request form with fixed codes, "type your request" box that Claude turns into codes, My roster tab |
| `admin.html` + `assets/admin.js` | GitHub Pages | Roster maker console: Requests matrix, Month setup, Roster (generate / AI review / quick edit / publish), Roster Helper chat, Staff & rules |
| `assets/api.js` | — | `api(action, body)`; POSTs as text/plain to the Apps Script `/exec` URL in `assets/config.js` |
| `apps-script/*.gs` (+ `ALL_IN_ONE.gs` = the same code in one file, for pasting) | Apps Script bound to Google Sheet "EP Roster DB" owned by **avedhkl@moh.gov.my** | API + database. Tabs: Settings, Staff, Months, Requests, Rosters, Overrides, Log. HMAC tokens. Claude via UrlFetchApp. Publishes a formatted "Roster YYYY-MM" tab in the HKL colours |
| `solver/roster_solver.py`, `solver/run_from_api.py` | GitHub Actions (`.github/workflows/generate-roster.yml`, workflow_dispatch with input `month`) | OR-Tools CP-SAT. Fetches `solverInput` from the API with `SOLVER_KEY`, solves, posts `solverResult` back |

**Flow:** the console's "Generate" calls the API, which dispatches the workflow (Script Property `GITHUB_TOKEN`). The Action fetches its input, solves, and posts the result, which is stored as a draft. Then: AI review → edits (manual or by the bot) → Publish. EPs see the published snapshot; edits after publishing create a new draft until it is published again.

**Script Properties:** `TOKEN_SECRET` and `SOLVER_KEY` are created by `setup()`; `ANTHROPIC_API_KEY` and `GITHUB_TOKEN` are set by hand.
**Settings tab:** `config_json` (all rules), `github_repo`, `ai_model` (default `claude-sonnet-5-5`).
**GitHub secrets:** `API_URL`, `SOLVER_KEY`.

## Apps Script gotchas (already handled; keep it that way)
- Files load in order. Never reference functions from other files at top level (that's why routes are built in `routes_()`).
- Sheets turns `2027-01` into a Date. Always compare months with `mk_()`; column A is set to text in `setup()`.
- After any Apps Script change, the user must make a **new deployment version** (Deploy → Manage deployments → Edit → New version), or the old code keeps serving. Keep `ALL_IN_ONE.gs` in sync with the split files: regenerate it by concatenating Code, Data, Api, Rules, AI, Publish, Setup in that order.
- Claude cannot log in to the MOH Google account (no browser extension there). The user does all Google-side steps by hand, so give click-by-click instructions.

## Request codes (form; mirrored in `CODES` in Data.gs and `CODE_FLAGS` in roster_solver.py)
- Leave (no duty): AL, CG, MC, LV (note required).
- Activity (no AM/PM; night discouraged): CRS (note required).
- X: no call — no night or weekend call; day work OK.
- Wishes: ON (night), OC (weekend on-call; on a weekday it means a night), AM, AMO (AM only), PM, PMON (PM or night, no AM), OH.
- NOAM: no AM.
- POST: post call; implies a call the day before.

## Roster rules (defaults in `DEFAULT_CONFIG`, Setup.gs; editable in the console or by the bot)
- **Weekday cover:**
  - AM 6–7 across R1, R2 (1–2), ISO12 (1–2), ISO3, FC.
  - PM 4–5 across R1, R2, ISO12 (1–2), SC.
  - Night 2–3.
- **Weekend/PH cover:** WEDAY (first call) 2–3, OC (second call 4pm–8am) 2–3.
- **Groups** (a "call" = night + weekend first call + weekend second call):
  - A consultants: Alzamani (HOD), Hidayah, Umul, Rao, Hafiz, Shamila, Hasnita. No nights, 1–2 WEDAY. Alzamani and Hidayah: no PM.
  - B seniors: Ibrahim (PM ≤ 2/month), Mawar, Zuhailah, Rathini, Khaire, Anwar, Hajar, Chan. Calls 3–4. A Friday night means only 1 weekend call.
  - C non-gazette: Liana (Iso posts only; can do WEDAY), Jessica, Azman.A, Aida, Khairul, Aswad, Chong, Nafisah, Afiq, Elise Wong, Hasif. Calls 3–4, OC 1–2. A Friday night means only 1 weekend call.
  - C+ gazette: Azizi, Fareena, Fatin, Syafiza, Gopi, Azman.S, Natrah. Calls 5–6, including 1 Friday night and 2 OC.
- **Posts:** FC only for A/B (not Alzamani/Hidayah). SC only for C/C+.
- **Hard rules:** post-call day off after every N/OC. Leave and X always respected.
- **Soft rules (weighted):** wishes; about 1 PM a week for non-consultants (hard max 2); avoid PM then AM next day; avoid calls 2 days apart; fairness within each group.
- "Friday night" = a weekday night before a weekend or PH.
- These came from studying the Jan–Nov 2026 rosters plus the roster maker's rules. December 2026 trial: OPTIMAL in about 15 s, 0 hard errors, 111/114 wishes met. The 3 misses were real clashes: 4 people asked for the 22 Dec night (max 3); Liana's 24/25 Dec requests clash through post-call.

## Added after launch (Dec 2026)
- **Old-sheet import** (Requests tab): simple cells are read by `quickCode_`, free text goes to Claude in batches of 8 (`callClaudeJson_`, plain JSON, no tools). There is a time guard, and `nameMatcher_` handles aliases (Settings `import_aliases`).
- **Questions** sheet: questions from the import are stored; the console's "Questions to check" panel calls `answerQuestion` (Claude re-reads that EP's days with the roster maker's answer) or `dismissQuestion`.
- **Pre-roster tab**: `setOverride` fixes a cell (lock N/AM/PM/OH/WEDAY/OC) or marks it off. Fixed cells beat that day's request in the solver and validators. "Off" counts as a day off.
- **Solver fallback**: if the month is infeasible, `run_from_api.py` re-solves with `relax=True` (no-call/course/AM-only/no-AM become heavy penalties; leave stays hard). The broken requests show as rule errors.
- **Caching**: `rows_()` is memoised per request; Staff and Settings are also in CacheService for 5 minutes, cleared by `dirty_()` on writes and by the `onEdit` trigger on manual edits.
- **PINs**: stored as `h:` + HMAC(name|pin) via `pinHash_` (a plain PIN typed into the Sheet still works once and is scrambled on first login). EPs change theirs with `changeMyPin` (Change PIN button); admins reset with `setPin` (shown once). Tokens carry `pinVer_` so a PIN change logs out other devices. PINs are never sent to the browser (`publicStaff_`). Admins: Zuhailah and Khairul (`admin` column).
- **PDF export**: `print.html?month=YYYY-MM` (+ `assets/print.js`, `assets/print.css`) draws the HKL roster PDF layout from `getRoster` + `getConfig`: page 1 is the roster (A4 landscape, shrunk to fit), page 2 the per-EP counts. The browser's Save as PDF makes the file. Footer notes and signatures are in `config.print` (defaults in print.js and `DEFAULT_CONFIG`). Test: `python tests/pdf_test.py out.pdf` with the harness running.
- **Excel export**: the console's "Export Excel" button (`assets/xlsx-export.js`, ExcelJS bundled in `assets/vendor/`, loaded on first use) downloads an .xlsx. The "Roster" sheet has the HKL layout and colours (A4 landscape, fit to one page, frozen headers; hidden helper columns WE/FRI flag weekend/PH and Friday/pre-PH nights). The "Counts" sheet uses formulas (`SUMPRODUCT(ISNUMBER(SEARCH(", "&name&",", ", "&range&","))…)`) so manual edits to names update the counts; cached results are written too. Edits in the file do not sync back to the app. Test: `python tests/xlsx_test.py out.xlsx` with the harness running, then recalculate with LibreOffice and compare.
- **KL public holidays**: `assets/holidays.js` (`KL_HOLIDAYS`, from the JPM Hari Kelepasan Am 2027 list, W.P. Kuala Lumpur incl. Sunday replacement days; * = date may change). Month setup pre-fills an empty PH field and has a "Use KL holidays" button; Generate warns if a listed holiday is not marked as PH. Add each new year's list when JPM publishes it (usually around August).
- **Apps Script scopes**: full `spreadsheets` (SpreadsheetApp.openById does not accept `spreadsheets.readonly`). Never call `Session.getEffectiveUser()`; it needs a scope we don't request.

## Testing (no Google or Claude access needed)
```
pip install ortools requests playwright
ALLINONE=1 TZ=Asia/Kuala_Lumpur node tests/harness.js 8787   # ALLINONE=1 loads the exact pasted file; runs the .gs files in Node with a fake Sheet, fake Claude; "generate" launches the real solver
python tests/ui_test.py http://localhost:8787 /tmp/shots   # headless Chrome through both pages; prints ERRORS: none when clean
```
Test logins: Zuhailah 1111 (admin), Aida 3333 (EP). Sample data: `tests/sample_input_2026-12.json` (real December codes, notes anonymised). The repo is public: never commit real request notes, PINs, keys or the /exec URL's secrets.

## Status (29 Nov 2026)
Done:
- All code written, tested locally end to end, and pushed to `main`.

Waiting on the user (Google side, by hand):
1. Repo Settings → Pages → deploy from `main` / root (may already be done).
2. Create the Sheet "EP Roster DB" as avedhkl@moh.gov.my → Extensions → Apps Script → paste `apps-script/ALL_IN_ONE.gs` into Code.gs → show and replace `appsscript.json` → run `setup()` → copy SOLVER_KEY from the log.
3. Script Properties: `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` (fine-grained PAT from avedhkl, ep-roster only, Actions read/write).
4. Deploy as web app (Execute as Me, Anyone). Get the `/exec` URL.
5. GitHub secrets: `API_URL`, `SOLVER_KEY`.

Then:
- Put the `/exec` URL in `assets/config.js`, push, and smoke-test the live API (`curl -X POST <exec> -d '{"action":"staffNames"}'`).
- Confirm with the user: the Staff list, groups and admin flags; PIN distribution; month setup for January 2027 (deadline 24 Dec).
- Run a first real generate.

Never tested live (expect small fixes):
- Apps Script on real Google (CORS/redirect on POST, quotas).
- The real Claude API, and the model id `claude-sonnet-5-5`.
- GitHub workflow dispatch and the Action posting back to Apps Script (requests follows the 302).
- Whether MOH Workspace allows "Anyone" web-app access. HKL-PoMS uses the same pattern.

Open items / ideas:
- "Thursday ON with weekend OFF" privilege is not modelled.
- No fairness carry-over across months yet (running yearly totals).
- Old free-text sheet import is not built (the EP-page AI reader covers it).
- Privacy: AI features send EP names and request notes to Anthropic. The user should check MOH policy.
