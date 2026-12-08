"""Headless browser run-through of the EP page and the roster maker console (needs tests/harness.js running)."""
import sys, time
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/shots'
import os; os.makedirs(OUT, exist_ok=True)
errors = []

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    # ---------- EP on a phone ----------
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append('EP pageerror: ' + str(e)))
    pg.on('console', lambda m: m.type == 'error' and errors.append('EP console: ' + m.text))
    pg.goto(BASE + '/index.html')
    pg.wait_for_selector('#name option:nth-child(3)', state='attached')
    pg.screenshot(path=f'{OUT}/01_ep_login.png')
    pg.select_option('#name', 'Aida'); pg.fill('#pin', '3333'); pg.click('#loginBtn')
    pg.wait_for_selector('#cal .day')
    # go to Jan 2027 (open month)
    title = pg.inner_text('#monthTitle')
    if 'January 2027' not in title:
        pg.click('#nextM'); pg.wait_for_function("document.querySelector('#monthTitle').textContent.includes('January 2027')")
    pg.click('#cal .day[data-day="12"]')
    pg.click('#codeBtns button[data-code="CRS"]')
    pg.screenshot(path=f'{OUT}/03_ep_picker.png')
    pg.fill('#pickNote', '')
    pg.click('#pickOk')  # should refuse without note
    time.sleep(0.3)
    assert not pg.is_hidden('#picker'), 'picker should stay open without note'
    pg.fill('#pickNote', 'ACLS instructor'); pg.click('#pickOk')
    pg.fill('#aiText', 'AL 7-8 Sri Lanka, nak night 15hb, no call 19-20')
    pg.click('#aiBtn'); pg.wait_for_selector('#cal .day[data-day="15"] .chip')
    pg.click('#saveBtn'); pg.wait_for_function("document.querySelector('#savedAt').textContent.startsWith('Saved')")
    pg.screenshot(path=f'{OUT}/02_ep_calendar.png', full_page=True)
    chips = pg.eval_on_selector_all('#cal .day .chip', 'els => els.map(e => e.closest(".day").dataset.day + ":" + e.textContent)')
    print('EP chips after save:', chips)
    # My roster tab for December (published)
    pg.click('#prevM'); pg.wait_for_function("document.querySelector('#monthTitle').textContent.includes('December 2026')")
    pg.click('.tabs button[data-tab="ros"]'); pg.wait_for_selector('#rosBody ul')
    pg.screenshot(path=f'{OUT}/04_ep_myroster.png')
    print('EP my shifts:', pg.inner_text('#rosBody ul')[:200].replace('\n', ' | '))
    ctx.close()

    # ---------- Roster maker on a laptop ----------
    ctx = b.new_context(viewport={'width': 1366, 'height': 900})
    pg = ctx.new_page()
    pg.on('pageerror', lambda e: errors.append('ADMIN pageerror: ' + str(e)))
    pg.on('console', lambda m: m.type == 'error' and errors.append('ADMIN console: ' + m.text))
    pg.on('dialog', lambda d: d.accept())
    pg.goto(BASE + '/index.html')
    pg.wait_for_selector('#name option:nth-child(3)', state='attached')
    pg.select_option('#name', 'Zuhailah'); pg.fill('#pin', '1111'); pg.click('#loginBtn')
    pg.wait_for_selector('#adminLink:not(.hidden)')
    pg.goto(BASE + '/admin.html')
    pg.wait_for_selector('#matrix table')
    if 'December 2026' not in pg.inner_text('#monthTitle'):
        pg.click('#prevM'); pg.wait_for_function("document.querySelector('#monthTitle').textContent.includes('December 2026')")
        pg.wait_for_selector('#matrix table')
    pg.screenshot(path=f'{OUT}/05_admin_requests.png')
    # questions panel (present when an import asked questions)
    if pg.is_visible('#qCard'):
        n0 = len(pg.query_selector_all('#qList .qitem'))
        pg.screenshot(path=f'{OUT}/05b_questions.png')
        first = pg.query_selector('#qList .qitem')
        first.query_selector('[data-ans]').fill('faculty, keep off that day')
        first.query_selector('[data-apply]').click()
        pg.wait_for_function(f"document.querySelectorAll('#qList .qitem').length < {n0}", timeout=15000)
        print('questions answered: one fewer open, now', len(pg.query_selector_all('#qList .qitem')))
    # pre-roster: fix a night for an EP on a weekday
    pg.click('#tabs button[data-tab="pre"]'); pg.wait_for_selector('#preGrid table')
    cell = pg.query_selector('#preGrid td[data-n="Chong"][data-d="16"]')
    cell.click(); pg.wait_for_selector('#cellEd:not(.hidden)')
    pg.screenshot(path=f'{OUT}/05c_pre_cell.png')
    pg.click('#ceShifts button[data-k="N"]')
    pg.wait_for_selector('#preGrid td[data-n="Chong"][data-d="16"] .lock')
    print('pre-roster fixed:', pg.inner_text('#preGrid td[data-n="Chong"][data-d="16"]'), '|', pg.inner_text('#preFacts'))
    pg.screenshot(path=f'{OUT}/05d_pre_grid.png')
    pg.click('#tabs button[data-tab="roster"]'); pg.wait_for_selector('#rosterGrid table')
    pg.click('#reviewBtn'); pg.wait_for_selector('#review ol li')
    pg.screenshot(path=f'{OUT}/06_admin_roster.png', full_page=False)
    pg.locator('#rosterGrid').scroll_into_view_if_needed()
    pg.screenshot(path=f'{OUT}/07_admin_grid.png')
    print('flagged cells:', pg.eval_on_selector_all('#rosterGrid td.flag', 'e => e.length'))
    # quick edit
    pg.select_option('#eDay', '2'); pg.select_option('#eName', 'Chong'); pg.select_option('#eShift', 'OH'); pg.click('#eBtn')
    time.sleep(1.5)
    print('facts:', pg.inner_text('#rFacts').replace('\n', ' '))
    # bot
    pg.click('#tabs button[data-tab="bot"]')
    pg.fill('#botIn', 'Please swap Aida\'s night on day 11 with Jessica'); pg.click('#botBtn')
    pg.wait_for_selector('#log .msg.ai:has-text("Done")', timeout=20000)
    pg.screenshot(path=f'{OUT}/08_admin_bot.png')
    # staff
    pg.click('#tabs button[data-tab="staff"]'); pg.wait_for_selector('#staffTbl table')
    pg.screenshot(path=f'{OUT}/09_admin_staff.png')
    pg.click('#tabs button[data-tab="month"]'); pg.wait_for_selector('#awayList input')
    pg.screenshot(path=f'{OUT}/10_admin_month.png')
    ctx.close()
    b.close()

print('ERRORS:', errors or 'none')
