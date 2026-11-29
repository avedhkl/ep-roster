# EP Roster · ETD Hospital Kuala Lumpur

A web app for the monthly Emergency Physician roster.

- **EPs** log in with their name and PIN and enter requests on a calendar, or type them in plain English or Malay and let Claude fill in the calendar for them to check.
- **The roster maker** (e.g. Dr Zuhailah) sees every request, sets up the month, generates a draft that covers every shift and treats everyone fairly, asks Claude to review it, edits it, chats with the **Roster Helper** bot to change rules or the roster, and publishes it. Publishing writes the roster to a formatted tab in the Google Sheet and shows it to every EP.

## How it fits together

| Part | Where it runs | What it does |
|---|---|---|
| `index.html`, `admin.html`, `assets/` | GitHub Pages (`avedhkl.github.io/ep-roster`) | EP request page and roster maker console |
| `apps-script/` | Apps Script bound to a Google Sheet owned by **avedhkl@moh.gov.my** | API and database (Staff, Months, Requests, Rosters, Overrides, Log tabs), login, Claude calls, validation, publishing |
| `solver/` + `.github/workflows/generate-roster.yml` | GitHub Actions | The optimiser (OR-Tools CP-SAT). "Generate" in the console starts this workflow; it reads the requests from the API and posts the draft back |

Claude is used in three places:

1. **Request reader:** turns an EP's free-text request into day codes on the calendar. The EP checks and saves it.
2. **AI review:** after a draft is made, Claude writes numbered review points (unmet wishes and why, fairness gaps, rule exceptions, assumptions), and the matching roster cells are flagged.
3. **Roster Helper bot:** the roster maker chats with it. It has tools to look up requests, the roster and counts, edit the draft, lock or forbid shifts for the next run, change rules and staff settings, set holidays and who is away, and re-run the optimiser. Every change is written to the `Log` tab.

The optimiser itself stays rule-based, so the same requests always give a roster that can be explained and checked. Claude works around it.

## One-time setup (about 30 minutes)

### 1. GitHub (avedhkl account)
1. Create a new repository **`ep-roster`** under `avedhkl` (it must be public for free GitHub Pages). The repo holds no requests or roster data; that stays in the Google Sheet.
2. Upload every file in this folder, keeping the folder structure (on github.com use **Add file → Upload files** and drag the folder contents in).

### 2. Google Sheet and Apps Script (signed in as avedhkl@moh.gov.my)
1. Create a new Google Sheet named **EP Roster DB**.
2. **Extensions → Apps Script.** Delete what's in `Code.gs` and paste the whole of `apps-script/ALL_IN_ONE.gs` (the separate files in that folder are the same code split up, for editing).
3. **Project Settings → tick "Show appsscript.json"**, then replace that file's contents with `apps-script/appsscript.json`.
4. Select the `setup` function and click **Run**, then approve the permissions. Open **Execution log** and copy the `SOLVER_KEY` it prints.
5. **Project Settings → Script Properties**, add:
   - `ANTHROPIC_API_KEY`: a Claude API key from console.anthropic.com
   - `GITHUB_TOKEN`: a fine-grained personal access token from the avedhkl GitHub account (Settings → Developer settings → Fine-grained tokens), limited to repository `ep-roster`, with permission **Actions: Read and write**
6. **Deploy → New deployment → Web app**, with Execute as **Me** and Who has access **Anyone**. Copy the URL that ends in `/exec`.

### 3. Connect the pieces
1. In the repo, edit `assets/config.js` and paste the `/exec` URL.
2. Repo **Settings → Secrets and variables → Actions → New repository secret**:
   - `API_URL` = the `/exec` URL
   - `SOLVER_KEY` = the key from step 2.4
3. Repo **Settings → Pages**: Source **Deploy from a branch**, branch `main`, folder `/ (root)`. After a minute the app is live at `https://avedhkl.github.io/ep-roster/`.

### 4. Before the first month
1. In the Sheet's **Staff** tab, check names, groups (A consultant, B senior, C non-gazette, C+ gazette) and the `admin` column. Admins can open the roster maker console; Dr Zuhailah and Dr Khairul are ticked.
2. Send each EP their PIN from the `pin` column, or see it in the console's **Staff & rules** tab.
3. In the console, go to **Month setup** for the coming month: enter public holidays, check the deadline (default is the 24th of the month before), and tick anyone not in the department.

## Monthly flow

1. EPs enter requests by the 24th. The **Requests** tab shows who hasn't submitted.
2. The roster maker presses **Generate roster**. A draft arrives in 1–3 minutes.
3. Press **Ask Claude to review** and read the points; flagged cells turn orange.
4. Fix things with **Quick edit** or ask the **Roster Helper**, for example:
   - "Swap Aida's night on 11th with Jessica"
   - "Rathini balik 20hb, masukkan dia untuk minggu akhir"
   - "Lock Chan off on 31st and re-run"
   - "Gazette EPs should do 6 calls from now on"
5. Press **Publish roster**. It appears to every EP under **My roster** and as a formatted tab `Roster YYYY-MM` in the Sheet. Changes after publishing make a new draft; EPs keep seeing the published version until you publish again.

## Request codes

| Code | Meaning |
|---|---|
| AL / CG / MC | Annual leave / cuti ganti / MC |
| LV | Other leave, outstation or posting (note required) |
| CRS | Course, meeting or exam (note required) |
| X | No call: no night and no weekend call (day work is fine) |
| ON | Wants a night shift |
| OC | Wants a weekend/PH on-call (on a weekday it is read as a night) |
| AM / AMO | Prefers AM / AM only (no PM or night) |
| PM / PMON | Prefers PM / PM or night (no AM) |
| NOAM | No AM (morning commitment) |
| OH | Office hour / admin |
| POST | Post call (off after a call they asked for) |

## Rules the optimiser follows (editable)

The defaults come from the Jan–Nov 2026 rosters and the roster maker's rules. Change them in **Staff & rules** or ask the Roster Helper.

- **Daily cover.** Weekdays: AM 6–7 across Resus 1, Resus 2, Iso 1&2, Iso 3/Obs and First Call; PM 4–5; night 2–3. Weekends/PH: 2–3 on First Call and 2–3 on Second Call (4pm–8am).
- **Calls** (night + weekend first call + weekend second call):
  - Consultants: no nights, 1–2 weekend first calls.
  - Seniors: 3–4.
  - Non-gazette: 3–4. A Friday night means only 1 weekend call.
  - Gazette: 5–6, including 1 Friday night and 2 weekend on-calls.
- **Always:** a post-call day off after every call, and no call on consecutive days.
- **Posts:** weekday First Call goes only to consultants and seniors (not Alzamani or Hidayah); PM Second Call only to juniors. Liana is on Iso posts only.
- **PM shifts:** non-consultants get about 1 PM a week (never more than 2). PM followed by AM the next day is avoided.
- **Requests:** leave, courses and X are always respected. Wishes (ON, OC, AM, PM…) are met unless they clash with cover or with each other. Each unmet wish is listed, and the AI review explains it.

## Updating the app

- **Web pages:** edit the files in GitHub; Pages updates within a minute.
- **Apps Script:** after pasting new code, go to **Deploy → Manage deployments → Edit → Version: New version → Deploy**. The URL stays the same. If you skip this, the old code keeps running.
- **Claude model:** set the `ai_model` row in the Sheet's **Settings** tab.

## Privacy

The AI features send EP names, request codes and notes to Anthropic's API, and nothing else. Check that this fits MOH data policy before going live. The request notes field asks for short labels ("course", "Sri Lanka"), not medical details. If needed, Claude can be switched off by removing `ANTHROPIC_API_KEY`; everything else keeps working.

## Testing locally

```
pip install ortools requests playwright
TZ=Asia/Kuala_Lumpur node tests/harness.js 8787     # runs the Apps Script code with a fake Sheet + fake Claude
python tests/ui_test.py http://localhost:8787 /tmp/shots
```

The harness loads `tests/sample_input_2026-12.json`: real December 2026 request codes with the notes removed. Test logins are Zuhailah 1111 (roster maker) and Aida 3333 (EP).
