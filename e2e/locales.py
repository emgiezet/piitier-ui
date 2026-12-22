# /// script
# dependencies = ["playwright==1.56.0"]
# ///
"""Exercise language changes against a dedicated loopback server and a fresh browser profile."""

import argparse
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import Page, expect, sync_playwright

LANGUAGES = {
    'pl': ('Ustawienia', 'Anonimizuj', 'Do weryfikacji', 'Wykryto', 'Ostatni pomiar', 'Brak tekstu'),
    'en': ('Settings', 'Anonymise', 'Needs review', 'Detected', 'Last sample', 'No text'),
    'de': ('Einstellungen', 'Anonymisieren', 'Prüfung nötig', 'Treffer', 'Letzte Messung', 'Kein Text'),
    'fr': ('Paramètres', 'Anonymiser', 'À vérifier', 'Détections', 'Dernière mesure', 'Aucun texte'),
}


def choose(page: Page, language: str) -> None:
    page.locator('#settings').click()
    page.locator('#language').select_option(language)
    expect(page.locator('#preferences h2')).to_have_text(LANGUAGES[language][0])
    page.keyboard.press('Escape')
    expect(page.locator('html')).to_have_attribute('lang', language)
    expect(page.locator('#settings')).to_have_accessible_name(LANGUAGES[language][0])


def check(page: Page, screenshot: Path | None, compare: bool) -> None:
    expect(page.locator('html')).to_have_attribute('lang', 'pl')
    expect(page.locator('#copy')).to_be_enabled(timeout=30000)
    page.locator('#engine').select_option('rules')
    expect(page.locator('#run')).to_be_enabled()
    page.locator('#run').click()
    expect(page.locator('#output')).to_contain_text('[PESEL]')
    choose(page, 'en')
    if screenshot:
        page.screenshot(path=screenshot, full_page=True)
    page.reload()
    expect(page.locator('html')).to_have_attribute('lang', 'en')
    expect(page.locator('#copy')).to_be_enabled()
    source = 'Historia\nPESEL: 90051512341'
    masked = 'Historia\nPESEL: [PESEL]'
    page.locator('#input').fill(source)
    page.locator('#input').press('Control+Enter')
    expect(page.locator('#output')).to_have_text(masked)
    page.locator('#details').click()
    page.locator('nav a[href="#pliki"]').click()
    page.locator('#batch').set_input_files([
        {'name': 'Historia.txt', 'mimeType': 'text/plain', 'buffer': source.encode()},
        {'name': 'empty.txt', 'mimeType': 'text/plain', 'buffer': b' '},
    ])
    page.locator('#process').click()
    expect(page.locator('#jobs .error')).to_be_visible()
    for lang, (_, run, review, detected, sample, error) in LANGUAGES.items():
        choose(page, lang)
        expect(page.locator('#jobs')).to_contain_text('Historia.txt')
        expect(page.locator('#jobs .error')).to_contain_text(error)
        expect(page.locator('#jobs')).to_contain_text(f'{detected}: 1')
        for tab in ('modele', 'historia', 'dashboard', 'playground', 'pliki'):
            page.locator(f'nav a[href="#{tab}"]').click()
            expect(page.locator(f'#{tab}')).to_be_visible()
            if tab == 'dashboard':
                expect(page.locator('#lastUpdate')).to_contain_text(sample)
            elif tab == 'historia':
                expect(page.locator('#records')).to_contain_text(f'{detected}: 1')
                expect(page.locator('#records')).not_to_contain_text('Historia.txt')
            elif tab == 'playground':
                expect(page.locator('#run')).to_contain_text(run)
                expect(page.locator('#input')).to_have_value(source)
                expect(page.locator('#output')).to_have_text(masked)
                expect(page.locator('#findings')).to_contain_text(review)
            page.set_viewport_size({'width': 375, 'height': 820})
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (lang, tab)
            page.set_viewport_size({'width': 1360, 'height': 900})
        print(lang, 'OK')
    if compare:
        page.locator('#jobs [data-compare]').first.click()
        dialog = page.locator('#comparison')
        expect(dialog).to_be_visible(timeout=60000)
        expect(dialog).to_have_accessible_name('Comparaison des modèles')
        expect(page.locator('#agreement')).to_contain_text('Détections identiques')
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()
    with page.expect_download() as download:
        page.locator('#downloadZip').click()
    with ZipFile(download.value.path()) as archive:
        assert archive.read('001-Historia-rules.txt').decode() == masked
        if compare:
            report = archive.read('raport-porownania.html').decode()
            assert 'lang="fr"' in report and 'Détections et durée d’analyse' in report
            assert '90051512341' not in report
    print('ZIP and comparison report OK' if compare else 'ZIP OK')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=7860)
    parser.add_argument('--screenshot', type=Path)
    parser.add_argument('--compare', action='store_true')
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            page = browser.new_page(viewport={'width': 1360, 'height': 900})
            errors = []
            page.on('pageerror', lambda error: errors.append(error))
            page.goto(f'http://127.0.0.1:{args.port}/')
            check(page, args.screenshot, args.compare)
            assert not errors, errors
        finally:
            browser.close()
