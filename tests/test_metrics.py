from collections import Counter
from unittest.mock import patch

from metrics import Metrics


def test_rolling_window_expires_data_and_latency_samples_together():
    with patch('metrics.monotonic', return_value=0) as clock:
        stats = Metrics()
        stats.record('/api/analyses', 100, False, 'rules', 16, Counter({'[NIP]': 1}))
        clock.return_value = 59
        stats.record('/api/analyses', 2, False, 'ner', 30, Counter({'[EMAIL]': 2}))
        view = stats.snapshot(60)
        assert view['series'][0]['chars'] == 16
        assert view['series'][-1]['chars'] == 30
        assert view['endpoints'][0]['p95'] == 100
        clock.return_value = 60
        view = stats.snapshot(60)
        assert view['tokens'] == {'[EMAIL]': 2}
        assert view['models'] == {'ner': 1}
        assert view['endpoints'][0]['p95'] == 2
        assert stats.snapshot(300)['models'] == {'rules': 1, 'ner': 1}
        clock.return_value = 959
        expired = stats.snapshot(900)
        assert expired['models'] == expired['tokens'] == {}
        assert expired['endpoints'][0]['p95'] is None
        assert not any(row['requests'] for row in expired['series'])


def test_latency_sample_cap_does_not_limit_total_or_error_count():
    stats = Metrics()
    for i in range(300):
        stats.record('/api/documents', 100 if i < 44 else 1, i < 44, '', 0, Counter())
    view = stats.snapshot(900)
    files = view['endpoints'][1]
    assert files['requests'] == 300
    assert files['errors'] == 44
    assert files['p95'] == 1
    assert files['us'] == 4_656_000
    assert view['models'] == {}


def test_memory_peak_not_sum_and_missing_samples_are_not_zero():
    with patch('metrics.monotonic', return_value=0) as clock, patch('metrics.memory') as ram:
        stats = Metrics()
        ram.return_value = {'rss': 4096}
        stats.sample()
        clock.return_value = 1
        ram.return_value = {'rss': 1024}
        stats.sample()
        view = stats.snapshot(300)
        assert view['series'][-1]['rss'] == 4096
        assert view['series'][-2]['rss'] is None
        assert view['memory']['rss'] == 1024
