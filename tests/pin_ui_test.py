"""Browser check of Change PIN (EP) and Set PIN (admin). Needs tests/harness.js running."""
import sys
from playwright.sync_api import sync_playwright
B = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787'
errs = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(B + '/index.html'); pg.wait_for_selector('#name option:nth-child(3)', state='attached')
    pg.select_option('#name', 'Jessica'); pg.fill('#pin', '1111'); pg.click('#loginBtn')
    if not pg.wait_for_selector('#pinBtn:not(.hidden)', timeout=8000): raise SystemExit('no pin button')
    pg.click('#pinBtn'); pg.fill('#pinOld', '1111'); pg.fill('#pinNew', 'jess2027'); pg.fill('#pinNew2', 'jess2028'); pg.click('#pinSave')
    pg.wait_for_selector('.toast:has-text("do not match")'); print('mismatch caught')
    pg.fill('#pinNew2', 'jess2027'); pg.click('#pinSave'); pg.wait_for_selector('.toast:has-text("PIN changed")')
    pg.screenshot(path='/tmp/pin_ep.png')
    pg.reload(); pg.wait_for_selector('#cal .day'); print('still logged in after change (token refreshed)')
    pg.click('#logout'); pg.wait_for_selector('#name option:nth-child(3)', state='attached')
    pg.select_option('#name', 'Jessica'); pg.fill('#pin', 'jess2027'); pg.click('#loginBtn'); pg.wait_for_selector('#cal .day'); print('login with new PIN ok')
    # admin resets Jessica
    ad = b.new_page(viewport={'width': 1366, 'height': 900})
    ad.on('pageerror', lambda e: errs.append(str(e)))
    ad.on('dialog', lambda d: (print('dialog:', d.message.splitlines()[0]), d.accept('7777') if d.type == 'prompt' else d.accept()))
    ad.goto(B + '/index.html'); ad.wait_for_selector('#name option:nth-child(3)', state='attached')
    ad.select_option('#name', 'Zuhailah'); ad.fill('#pin', '1111'); ad.click('#loginBtn'); ad.wait_for_selector('#adminLink:not(.hidden)')
    ad.goto(B + '/admin.html'); ad.click('#tabs button[data-tab="staff"]'); ad.wait_for_selector('#staffTbl table')
    ad.click('#staffTbl tr[data-name="Jessica"] [data-reset]'); ad.wait_for_timeout(1500)
    ad.screenshot(path='/tmp/pin_admin.png')
    print('staff table shows PINs?', any(c.isdigit() for c in ad.inner_text('#staffTbl tr[data-name="Jessica"] td:last-child').replace('Set PIN', '')))
    pg.reload(); pg.wait_for_selector('#name option:nth-child(3)', state='attached', timeout=8000); print('Jessica logged out after admin reset')
    b.close()
print('ERRORS:', errs or 'none')
