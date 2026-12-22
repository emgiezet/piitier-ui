# Browser provider: Playwright for Python

Use a dedicated local Piitier UI server with synthetic documents only. The locale journey runs
as `uv run e2e/locales.py --port {port}`. Add `--compare` with two installed NER models or
`--screenshot {path}` for the English Playground. For individual operations keep the same Python
session, using the Playwright version pinned in `e2e/locales.py`.

### boot-check
`uv run --with playwright==1.56.0 playwright --version`

Install Chromium once with `uv run --with playwright==1.56.0 playwright install chromium`.

### open
```python
from playwright.sync_api import expect, sync_playwright
pw = sync_playwright().start()
browser = pw.chromium.launch()
page = browser.new_page()
page.goto('http://127.0.0.1:{port}/')
```

### goto
`page.goto('{url}')`

### click
`page.locator('{selector}').click()`

### fill
`page.locator('{selector}').fill('{text}')`

### select
`page.locator('{selector}').select_option('{value}')`

### assert-text
`expect(page.locator('{selector}')).to_contain_text('{text}')`

### screenshot
`page.screenshot(path='{path}', full_page=True)`

### close
```python
browser.close()
pw.stop()
```
