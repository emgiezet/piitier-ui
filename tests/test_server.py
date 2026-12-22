import json
from http.client import HTTPConnection
from io import BytesIO
from threading import Thread

import piitier
import pytest
from piitier.labels import Label
from pypdf import PdfWriter

import server
from server import MAX_FILE, MAX_TEXT, StudioServer, merged


@pytest.fixture
def port():
    with StudioServer(('127.0.0.1', 0)) as server:
        thread = Thread(target=server.serve_forever, args=(0.02,))
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


def call(port, body=b'', path='/api/analyses', method='POST', **headers):
    conn = HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        conn.request(method, path, body, headers)
        response = conn.getresponse()
        assert response.getheader('Cache-Control') == 'no-store'
        return response.status, json.loads(response.read())
    finally:
        conn.close()


def test_dashboard_records_only_manual_work_without_document_contents(port):
    text = 'Łódź 90051512341'
    path = '/api/dashboard?window=60'
    call(port, text.encode(), **{'X-Preview': 'initial'})
    call(port, text.encode(), Origin='https://other.example')
    status, empty = call(port, path=path, method='GET')
    assert status == 200
    assert empty['models'] == {}
    assert empty['endpoints'][0]['requests'] == 0
    call(port, text.encode())
    call(port, b' ')
    call(port, b'abc', '/api/documents', **{'X-Format': 'txt'})
    status, data = call(port, path=path, method='GET')
    assert status == 200
    assert data['active'] == 'rules'
    assert data['models'] == {'rules': 1}
    assert data['tokens'] == {'[PESEL]': 1}
    assert sum(point['chars'] for point in data['series']) == len(text)
    assert sum(point['requests'] for point in data['series']) == 3
    analyses, uploads = data['endpoints']
    assert (analyses['requests'], analyses['errors']) == (2, 1)
    assert (uploads['requests'], uploads['errors']) == (1, 0)
    assert '90051512341' not in str(data) and 'Łódź' not in str(data)


def test_dashboard_rejects_bad_windows_and_foreign_origins(port):
    path = '/api/dashboard'
    assert call(port, path=path, method='GET', Origin='https://other.example')[0] == 403
    status, data = call(port, path=path + '?window=0', method='GET')
    assert (status, data['error']['code']) == (400, 'window')
    assert call(port, path=path, method='GET')[1]['window'] == 300


def test_spans_are_original_unicode_offsets_and_suspects_are_masked(port):
    text = '𝄞 Zażółć 90051512341\r\nNIP: 5260001246'
    status, data = call(port, text.encode())
    assert status == 200
    assert data['masked'] == '𝄞 Zażółć [PESEL]\r\nNIP: [NIP]'
    first, second = data['spans']
    assert first['status'] == 'suspect'
    assert second['status'] == 'valid'
    assert text[first['start']:first['end']] == '90051512341'
    assert '90051512341' not in str(data)


def test_numbered_surnames_match_masked_text_and_share_dashboard_category(port):
    text = 'Nazwisko: Testowa\nNazwisko rodowe: Próbna\nNazwisko: Testowa'
    status, data = call(port, text.encode())
    assert status == 200
    assert data['masked'] == (
        'Nazwisko: [NAZWISKO_1]\nNazwisko rodowe: [NAZWISKO_2]\nNazwisko: [NAZWISKO_1]'
    )
    assert [s['token'] for s in data['spans']] == ['[NAZWISKO_1]', '[NAZWISKO_2]', '[NAZWISKO_1]']
    dashboard = call(port, path='/api/dashboard', method='GET')[1]
    assert dashboard['tokens'] == {'[NAZWISKO_n]': 3}
    assert call(port, 'Nazwisko: Próbna'.encode())[1]['masked'] == 'Nazwisko: [NAZWISKO_1]'


def test_partial_overlaps_do_not_leak_suffix_or_drop_adjacent_span():
    spans = [piitier.Span(2, 6, Label.IMIE, 'model:ner', 0.9, 'valid'),
             piitier.Span(4, 9, Label.PESEL, 'rule:pesel', 1, 'suspect'),
             piitier.Span(9, 12, Label.NIP, 'rule:nip', 1, 'valid')]
    result = merged(spans)
    assert [(s.start, s.end, s.label, s.status) for s in result] == [
        (2, 9, Label.PESEL, 'suspect'), (9, 12, Label.NIP, 'valid')]


def test_text_without_pii_is_unchanged(port):
    text = '<b>Łódź</b>\n\tTest'
    status, data = call(port, text.encode())
    assert status == 200
    assert data['masked'] == text
    assert data['spans'] == []


@pytest.mark.parametrize('body,headers,status,code', [
    (b' ', {}, 400, 'empty'), (b'\xff', {}, 400, 'encoding'),
    (b'a' * (MAX_TEXT + 1), {}, 413, 'too_long'),
    (b'abc', {'Content-Length': str(MAX_FILE + 1)}, 413, 'too_large'),
    (b'abc', {'Content-Length': '-1'}, 400, 'length'),
    (b'abc', {'X-Engine': 'other'}, 409, 'changed'),
    (b'abc', {'Host': 'other.example'}, 403, 'origin'),
    (b'abc', {'Origin': 'https://other.example'}, 403, 'origin'),
])
def test_rejections(port, body, headers, status, code):
    actual, data = call(port, body, **headers)
    assert actual == status
    assert data['error']['code'] == code


@pytest.mark.parametrize('versions,expected', [
    ([], []), ([4], [4]), ([3, 4], [4, 3]), ([8, 10, 9, 1], [10, 9]),
])
def test_engine_offers_only_latest_and_previous_complete_model(port, tmp_path, monkeypatch, versions, expected):
    for version in [*versions, 11]:
        folder = tmp_path / f'pii-5-v{version}'
        folder.mkdir()
        (folder / 'config.json').touch()
        if version != 11:
            (folder / 'tokenizer.json').touch()
            (folder / 'model.safetensors').touch()
    monkeypatch.setattr(server, 'WEIGHTS', tmp_path)
    monkeypatch.setattr(server, 'engine', server.Engine())
    status, data = call(port, path='/api/engine', method='GET')
    assert status == 200
    assert [m['name'] for m in data['models']] == [f'pii-5-v{v}' for v in expected]
    assert call(port, b'pii-5-v8', '/api/engine', 'PUT')[0] == 404


@pytest.mark.parametrize('versions,model,body,code', [
    ([4], 'pii-5-v4', b'test', 'comparison'),
    ([4, 3], 'rules', b'test', 'comparison'),
    ([4, 3], 'pii-5-v2', b'test', 'comparison'),
    ([4, 3], 'pii-5-v3', b' ', 'empty'),
    ([4, 3], 'pii-5-v3', b'x' * (MAX_TEXT + 1), 'too_long'),
])
def test_comparison_rejects_invalid_input_before_loading(port, monkeypatch, tmp_path, versions, model, body, code):
    local = server.Engine()
    local.models = {f'pii-5-v{v}': tmp_path for v in versions}
    monkeypatch.setattr(server, 'engine', local)
    status, data = call(port, body, **{'X-Mode': 'compare', 'X-Engine': model})
    assert status == (413 if code == 'too_long' else 400)
    assert data['error']['code'] == code
    assert local.name == 'rules'


@pytest.mark.parametrize('compare', [False, True])
def test_long_analysis_keeps_window_union_and_document_numbering(port, monkeypatch, tmp_path, compare):
    first = 'Nazwisko: Testowa\n'
    body = first + 'ż' * (4092 - len(first)) + '\n'
    end = '\nNazwisko rodowe: Próbna\nNazwisko: Testowa'
    address = 'kontakt@example.invalid'
    padding = ' ' * (MAX_TEXT - len(body + address + end))
    text = body + address + padding + end

    class WindowPredictions:
        threshold = 0.0

        def predict_window_spans(self, document, threshold):
            start = document.index(address)
            stop = start + len(address)
            return [
                piitier.Span(start, start + 10, Label.EMAIL, 'model:ner', 0.98, 'valid'),
                piitier.Span(start + 5, stop, Label.OSOBA, 'model:ner', 0.7, 'valid'),
            ]

    local = server.Engine()
    (tmp_path / 'model.safetensors').touch()
    local.models = {'v4': tmp_path, 'v3': tmp_path}
    monkeypatch.setattr(local, '_load', lambda name: WindowPredictions())
    monkeypatch.setattr(server, 'engine', local)
    local.select('v4')
    assert call(port, path='/api/engine', method='GET')[1]['limits']['ner'] == MAX_TEXT
    headers = {'X-Mode': 'compare', 'X-Engine': 'v3'} if compare else {}
    status, data = call(port, text.encode(), **headers)
    assert status == 200
    assert data['masked'] == (
        body.replace('Testowa', '[NAZWISKO_1]') + '[EMAIL]' + padding
        + '\nNazwisko rodowe: [NAZWISKO_2]\nNazwisko: [NAZWISKO_1]'
    )
    assert [text[s['start']:s['end']] for s in data['spans']] == [
        'Testowa', address, 'Próbna', 'Testowa'
    ]
    assert local.name == 'v4'


def test_only_known_models_can_be_selected(port):
    status, data = call(port, b'../other', '/api/engine', 'PUT')
    assert (status, data['error']['code']) == (404, 'unknown_model')
    for method in ('PUT', 'GET'):
        status, data = call(port, b'rules', '/api/engine', method)
        assert status == 200
        assert data['active'] == 'rules'
    assert call(port, path='/../server.py', method='GET')[0] == 404


@pytest.mark.parametrize('ext,encoding', [('md', 'utf-8-sig'), ('csv', 'cp1250'), ('txt', 'utf-8')])
def test_upload_keeps_polish_characters_and_line_breaks(port, ext, encoding):
    text = 'imię;PESEL\r\nŁukasz;90051512340\n'
    status, data = call(port, text.encode(encoding), '/api/documents', **{'X-Format': ext})
    assert status == 200
    assert data['text'] == text


def test_upload_rejects_nontext_files(port):
    pdf = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(80, 80)
    writer.write(pdf)
    for ext, raw, code in [('txt', b'a\0', 'unreadable'), ('../txt', b'a', 'format'),
                           ('pdf', pdf.getvalue(), 'no_text')]:
        status, data = call(port, raw, '/api/documents', **{'X-Format': ext})
        assert status == 400
        assert data['error']['code'] == code
