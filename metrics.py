"""Bounded process-local counters. Never store input, filenames or request headers."""

from collections import Counter, deque
from dataclasses import dataclass, field
from math import ceil
from pathlib import Path
from threading import Lock
from time import monotonic

WINDOWS = (60, 300, 900)
ENDPOINTS = ('/api/analyses', '/api/documents')


def memory() -> dict[str, int] | None:
    """Linux memory figures in KiB; RSS includes shared pages."""
    try:
        fields = {}
        for path in ('/proc/meminfo', '/proc/self/status'):
            for line in Path(path).read_text().splitlines():
                key, _, value = line.partition(':')
                if key in ('MemTotal', 'MemAvailable', 'VmRSS'):
                    fields[key] = int(value.split()[0])
        return {'total': fields['MemTotal'], 'available': fields['MemAvailable'], 'rss': fields['VmRSS']}
    except (OSError, KeyError, ValueError):
        return None


@dataclass
class Bucket:
    second: int
    endpoints: dict[str, Counter] = field(default_factory=dict)
    models: Counter[str] = field(default_factory=Counter)
    tokens: Counter[str] = field(default_factory=Counter)
    chars: int = 0
    rss: int | None = None


class Metrics:
    def __init__(self) -> None:
        self.lock = Lock()
        self.started = int(monotonic())
        self.buckets: deque[Bucket] = deque(maxlen=max(WINDOWS))
        self.latencies: dict[str, deque[tuple[int, float]]] = {
            path: deque(maxlen=256) for path in ENDPOINTS
        }
        self.ram: dict[str, int] | None = None
        self.sampled = -1

    def _current(self) -> Bucket:
        now = int(monotonic())
        if not self.buckets or self.buckets[-1].second != now:
            self.buckets.append(Bucket(now))
        return self.buckets[-1]

    def sample(self) -> None:
        # Called from the HTTP accept loop, not from inference workers.
        now = int(monotonic())
        if self.sampled == now:
            return
        self.sampled = now
        ram = memory()
        with self.lock:
            self.ram = ram
            if ram:
                self._current().rss = ram['rss']

    def record(self, path: str, ms: float, failed: bool, model: str, chars: int, tokens: Counter) -> None:
        with self.lock:
            bucket = self._current()
            stats = bucket.endpoints.setdefault(path, Counter())
            stats.update(requests=1, errors=int(failed), us=round(ms * 1000))
            self.latencies[path].append((bucket.second, ms))
            if not failed and path == '/api/analyses':
                bucket.chars += chars
                bucket.tokens.update(tokens)
                bucket.models[model] += 1

    def snapshot(self, window: int) -> dict:
        step = window // 60
        series: list[dict] = [{'chars': 0, 'requests': 0, 'rss': None} for _ in range(60)]
        endpoints = {path: Counter(requests=0, errors=0, us=0) for path in ENDPOINTS}
        models: Counter[str] = Counter()
        tokens: Counter[str] = Counter()
        with self.lock:
            now = int(monotonic())
            start = now - window + 1
            for bucket in reversed(self.buckets):
                if bucket.second < start:
                    break
                point = series[(bucket.second - start) // step]
                point['chars'] += bucket.chars
                if bucket.rss is not None:
                    point['rss'] = max(point['rss'] or 0, bucket.rss)
                for path, stats in bucket.endpoints.items():
                    endpoints[path].update(stats)
                    point['requests'] += stats['requests']
                tokens.update(bucket.tokens)
                models.update(bucket.models)
            routes = []
            for path, totals in endpoints.items():
                samples = sorted(ms for second, ms in self.latencies[path] if second >= start)
                p95 = samples[ceil(len(samples) * .95) - 1] if samples else None
                routes.append({'path': path, **totals, 'p95': p95})
            return {
                'window': window, 'elapsed': min(window, now - self.started + 1),
                'series': series, 'memory': self.ram, 'endpoints': routes,
                'models': models, 'tokens': tokens,
            }
