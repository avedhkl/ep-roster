"""Download the Excel export from the console (needs tests/harness.js running). Usage: python tests/xlsx_test.py out.xlsx"""
import sys
from playwright.sync_api import sync_playwright
B, OUT = 'http://localhost:8787', (sys.argv[1] if len(sys.argv) > 1 else '/tmp/roster.xlsx')
errs = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(accept_downloads=True, viewport={'width': 1366, 'height': 900}); pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(B + '/index.html'); pg.wait_for_selector('#name option:nth-child(3)', state='attached')
    pg.select_option('#name', 'Zuhailah'); pg.fill('#pin', '1111'); pg.click('#loginBtn'); pg.wait_for_selector('#adminLink:not(.hidden)')
    pg.goto(B + '/admin.html'); pg.wait_for_selector('#matrix table')
    if 'December 2026' not in pg.inner_text('#monthTitle'):
        pg.click('#prevM'); pg.wait_for_function("document.querySelector('#monthTitle').textContent.includes('December 2026')")
    pg.click('#tabs button[data-tab="roster"]'); pg.wait_for_selector('#xlsBtn:not(.hidden)')
    with pg.expect_download(timeout=30000) as dl: pg.click('#xlsBtn')
    dl.value.save_as(OUT); print('downloaded', dl.value.suggested_filename)
    b.close()
print('ERRORS:', errs or 'none')
