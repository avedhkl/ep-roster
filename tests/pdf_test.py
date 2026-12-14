from playwright.sync_api import sync_playwright
import sys
B='http://localhost:8787'; errs=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_page(viewport={'width':1400,'height':900})
    pg.on('pageerror',lambda e: errs.append(str(e))); pg.on('console',lambda m: m.type=='error' and errs.append(m.text))
    pg.goto(B+'/index.html'); pg.wait_for_selector('#name option:nth-child(3)',state='attached')
    pg.select_option('#name','Zuhailah'); pg.fill('#pin','1111'); pg.click('#loginBtn'); pg.wait_for_selector('#adminLink:not(.hidden)')
    pg.goto(B+'/admin.html'); pg.wait_for_selector('#matrix table')
    if 'December 2026' not in pg.inner_text('#monthTitle'):
        pg.click('#prevM'); pg.wait_for_function("document.querySelector('#monthTitle').textContent.includes('December 2026')")
    pg.click('#tabs button[data-tab="roster"]'); pg.wait_for_selector('#pdfBtn:not(.hidden)')
    with pg.context.expect_page() as np: pg.click('#pdfBtn')
    pp=np.value; pp.on('pageerror',lambda e: errs.append(str(e)))
    pp.evaluate("window.print = () => {}")  # stop the dialog in tests
    pp.wait_for_selector('#printBtn:not([disabled])', timeout=20000)
    pp.screenshot(path='/tmp/print_screen.png', full_page=True)
    pp.pdf(path=sys.argv[1] if len(sys.argv) > 1 else '/tmp/Roster_test.pdf', format='A4', landscape=True, print_background=True, prefer_css_page_size=True)
    print('title:', pp.title(), '| bar:', pp.inner_text('#barTitle'))
    b.close()
print('ERRORS:', errs or 'none')
