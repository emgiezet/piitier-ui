"""Local, single-user HTTP adapter for the adjacent Piitier checkout."""

import argparse
import json
import os
import re
from collections import Counter
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from time import perf_counter

import piitier
from piitier.coref import Coreferencer
from piitier.loaders import PdfNoTextError, get_loader
from piitier.ner.inference import NerPredictor
from piitier.render import mask
from pypdf.errors import PyPdfError

from metrics import ENDPOINTS, WINDOWS, Metrics

ROOT = Path(__file__).resolve().parent
WEIGHTS = ROOT.parent / 'piitier/training/out'
ASSETS = {
    'index.html': 'text/html; charset=utf-8', 'app.css': 'text/css',
    'app.js': 'text/javascript', 'mark.svg': 'image/svg+xml',
    'dashboard.js': 'text/javascript', 'dashboard.css': 'text/css',
    'i18n.js': 'text/javascript',
    'manrope.ttf': 'font/ttf', 'ibm-plex-mono.ttf': 'font/ttf',
}
MAX_FILE = 5 * 1024 * 1024
MAX_TEXT = 100_000


class Problem(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        self.code, self.message, self.status = code, message, status


def load_document(data: bytes, extension: str) -> str:
    if extension not in ('txt', 'md', 'csv', 'pdf'):
        raise Problem('format', 'Obsługiwane formaty: TXT, MD, CSV i PDF.')
    with TemporaryDirectory() as folder:
        path = Path(folder) / f'input.{extension}'
        loader = get_loader(path)
        assert loader is not None
        path.write_bytes(data)
        try:
            return loader(path)
        except PdfNoTextError:
            raise Problem('no_text', 'PDF nie ma warstwy tekstowej. Najpierw wykonaj OCR.') from None
        except (ValueError, PyPdfError):
            raise Problem('unreadable', 'Nie można odczytać pliku. Sprawdź format i szyfrowanie.') from None


def merged(spans: list[piitier.Span]) -> list[piitier.Span]:
    # The renderer requires disjoint ranges. Keep the union, even for partial
    # overlaps, and prefer a rule's label over a model prediction.
    result: list[piitier.Span] = []
    for span in sorted(spans, key=lambda s: (s.start, -s.end)):
        if not result or span.start >= result[-1].end:
            result.append(span)
            continue
        prev = result[-1]
        winner = prev
        if prev.source == 'model:ner' and (span.source != 'model:ner' or span.score > prev.score):
            winner = span
        status = 'suspect' if 'suspect' in (prev.status, span.status) else 'valid'
        result[-1] = replace(winner, start=prev.start, end=max(prev.end, span.end), status=status)
    return result


class Engine:
    def __init__(self) -> None:
        self.lock = Lock()
        self.coref = Coreferencer()
        self.name = 'rules'
        self.predictor: NerPredictor | None = None
        self.models: dict[str, Path] = {}
        # Sort by numeric revision: v10 comes after v9, regardless of copy time.
        def revision(path: Path) -> tuple[int, str]:
            match = re.search(r'-v([0-9]+)$', path.name)
            return (int(match[1]) if match else -1, path.name)

        for path in sorted(WEIGHTS.glob('*'), key=revision, reverse=True):
            if not re.fullmatch(r'[A-Za-z0-9._-]+', path.name):
                continue
            if all((path / f).is_file() for f in ('model.safetensors', 'tokenizer.json', 'config.json')):
                self.models[path.name] = path
                if len(self.models) == 2:
                    break

    def info(self) -> dict:
        return {
            'version': piitier.__version__, 'active': self.name,
            'models': [{'name': k, 'bytes': (p / 'model.safetensors').stat().st_size}
                       for k, p in self.models.items()],
            'limits': {'text': MAX_TEXT, 'ner': MAX_TEXT, 'file': MAX_FILE},
        }

    def _load(self, name: str) -> NerPredictor:
        if name not in self.models:
            raise Problem('unknown_model', 'Nie znaleziono modelu.', 404)
        os.environ['HF_HUB_OFFLINE'] = '1'
        try:
            return NerPredictor(self.models[name])
        except (ImportError, OSError, ValueError, RuntimeError):
            raise Problem('load_failed', f'Nie udało się wczytać modelu {name}.', 503) from None

    def select(self, name: str) -> dict:
        with self.lock:
            if name != self.name:
                self.predictor = None if name == 'rules' else self._load(name)
                self.name = name
            return self.info()

    def analyse(self, text: str, name: str, *, compare: bool = False) -> dict:
        if not text.strip():
            raise Problem('empty', 'Brak tekstu do analizy.')
        with self.lock:
            if compare:
                if len(self.models) != 2 or name not in self.models:
                    raise Problem('comparison', 'Porównanie wymaga dwóch dostępnych modeli NER.')
            elif name != self.name:
                raise Problem('changed', 'Zmieniono silnik w innej karcie. Wybierz silnik ponownie.', 409)
            if len(text) > MAX_TEXT:
                raise Problem('too_long', f'Limit dla wybranego silnika: {MAX_TEXT} znaków.', 413)
            # A comparison may use a temporary checkpoint, never swap the shared engine.
            predictor = self.predictor if name == self.name else self._load(name)
            start = perf_counter()
            spans = piitier.detect(text)
            if predictor:
                # Retain both sides of partial matches at window boundaries, even
                # when the windows disagree on a label. Number the union only once.
                spans.extend(predictor.predict_window_spans(text, predictor.threshold))
            hits = merged(spans)
            numbering = self.coref.assign(text, hits)
            del predictor
        return {
            'masked': mask(text, hits, numbering),
            'spans': [{'start': s.start, 'end': s.end,
                       'token': s.label.placeholder.replace('_n', f'_{numbering[s.start, s.end]}')
                       if s.label.numbered else s.label.placeholder,
                       'category': s.label.placeholder, 'source': s.source,
                       'status': s.status, 'score': s.score} for s in hits],
            'ms': round((perf_counter() - start) * 1000, 2),
        }


engine = Engine()


class StudioServer(ThreadingHTTPServer):
    def __init__(self, address: tuple[str, int]):
        self.metrics = Metrics()
        self.metrics.sample()
        super().__init__(address, Handler)

    def service_actions(self) -> None:
        super().service_actions()
        self.metrics.sample()


class Handler(BaseHTTPRequestHandler):
    server: StudioServer

    def log_message(self, format: str, *args: object) -> None:
        # Never log user-supplied paths, headers or content.
        return

    def reply(self, body: bytes, mime: str, status: int = 200) -> None:
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def payload(self) -> bytes:
        length = self.headers.get('Content-Length', '')
        if not re.fullmatch('[0-9]{1,10}', length):
            raise Problem('length', 'Nieprawidłowy rozmiar żądania.')
        if int(length) > MAX_FILE:
            raise Problem('too_large', 'Maksymalny rozmiar pliku to 5 MiB.', 413)
        body = self.rfile.read(int(length))
        if len(body) != int(length):
            raise Problem('incomplete', 'Przesyłanie przerwane.')
        return body

    def route(self) -> dict:
        host = self.headers.get('Host')
        port = self.connection.getsockname()[1]
        if host not in (f'127.0.0.1:{port}', f'localhost:{port}') or self.headers.get(
            'Origin'
        ) not in (None, f'http://{host}'):
            raise Problem('origin', 'Niedozwolone źródło żądania.', 403)
        if self.command == 'GET' and self.path.partition('?')[0] == '/api/dashboard':
            query = self.path.partition('?')[2] or 'window=300'
            for window in WINDOWS:
                if query == f'window={window}':
                    return {'active': engine.name, **self.server.metrics.snapshot(window)}
            raise Problem('window', 'Wybierz zakres 1, 5 lub 15 minut.')
        if self.command == 'GET' and self.path == '/api/engine':
            return engine.info()
        if self.command == 'PUT' and self.path == '/api/engine':
            return engine.select(self.payload().decode())
        if self.command == 'POST' and self.path == '/api/documents':
            text = load_document(self.payload(), self.headers.get('X-Format', ''))
            if len(text) > MAX_TEXT:
                raise Problem('too_long', f'Plik zawiera więcej niż {MAX_TEXT} znaków.', 413)
            return {'text': text}
        if self.command == 'POST' and self.path == '/api/analyses':
            text = self.payload().decode()
            self.char_count = len(text)
            compare = self.headers.get('X-Mode') == 'compare'
            return engine.analyse(text, self.analysis_engine, compare=compare)
        raise Problem('not_found', 'Nie znaleziono zasobu.', 404)

    def dispatch(self) -> None:
        started = perf_counter()
        self.char_count = 0
        self.analysis_engine = self.headers.get('X-Engine', engine.name)
        status = 200
        try:
            result = self.route()
        except UnicodeDecodeError:
            status, result = 400, {'error': {'code': 'encoding', 'message': 'Oczekiwano UTF-8.'}}
        except Problem as exc:
            status, result = exc.status, {'error': {'code': exc.code, 'message': exc.message}}
        except (OSError, RuntimeError, ValueError, LookupError, PyPdfError):
            # Parser and inference exceptions can embed document contents.
            status, result = 500, {'error': {'code': 'failed', 'message': 'Błąd przetwarzania danych.'}}
        if (self.command == 'POST' and self.path in ENDPOINTS and status != 403
                and self.headers.get('X-Preview') != 'initial'):
            self.server.metrics.record(
                self.path, (perf_counter() - started) * 1000, status >= 400,
                self.analysis_engine, self.char_count,
                Counter(hit['category'] for hit in result.get('spans', ())),
            )
        self.reply(json.dumps(result, ensure_ascii=False).encode(), 'application/json', status)

    do_POST = do_PUT = dispatch

    def do_GET(self) -> None:
        asset = 'index.html' if self.path == '/' else self.path.removeprefix('/')
        if asset in ASSETS:
            self.reply((ROOT / 'static' / asset).read_bytes(), ASSETS[asset])
        else:
            self.dispatch()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Piitier UI')
    parser.add_argument('--port', type=int, default=7860)
    args = parser.parse_args()
    with StudioServer(('127.0.0.1', args.port)) as server:
        if engine.models:
            latest = next(iter(engine.models))
            print(f'Ładowanie modelu {latest}…', flush=True)
            try:
                engine.select(latest)
            except Problem as exc:
                print(f'{exc.message} Aktywne są tylko reguły Piitier.', flush=True)
        print(f'Piitier UI: http://127.0.0.1:{server.server_port}', flush=True)
        server.serve_forever()
