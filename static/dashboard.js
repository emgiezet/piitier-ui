'use strict';

// app.js supplies the shared request, formatting and navigation helpers.
const dashboard = {window: 300, metric: 'chars', generation: 0, timer: null, data: null};
const formats = new Map(languages.map(lang => [lang, new Intl.NumberFormat(lang, {maximumSignificantDigits: 3})]));
const number = value => formats.get(locale).format(value);
const kib = value => value >= 1048576 ? `${number(value / 1048576)} GiB` : `${number(value / 1024)} MiB`;

function drawSeries() {
  const {data, metric} = dashboard;
  if (!data) return;
  const step = data.window / data.series.length;
  const ram = metric === 'rss';
  const values = data.series.map(point => ram ? point.rss : point[metric] / step);
  const max = Math.max(...values);
  const format = ram ? kib : number;
  $('from').textContent = `−${data.window / 60} min`;
  $('resolution').textContent = `${t(ram ? 'Szczyt RSS' : 'Średnia')} ${t('co')} ${step} s`;
  $('peak').textContent = max ? format(max) : '';
  $('half').textContent = max ? format(max / 2) : '';
  $('noTraffic').hidden = max > 0;
  $('noTraffic').textContent = t(ram ? 'Brak pomiarów pamięci' : 'Brak ruchu w tym okresie');
  const unit = {rss: 'RAM procesu', chars: 'Znaki na sekundę', requests: 'Żądania na sekundę'}[metric];
  $('chart').setAttribute('aria-label', `${t(unit)}, ${t('maksimum')}: ${format(max)}`);
  // Gaps in RSS measurements are unknown, not zero. Each run has its own area.
  let line = '', area = '', start = null;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!max || value === null) continue;
    const x = 600 * i / values.length;
    const y = 145 - 140 * value / max;
    const end = 600 * (i + 1) / values.length;
    if (start === null) {
      start = x;
      line += `M${x} ${y}`;
      area += `M${x} 145`;
    }
    line += `V${y}H${end}`;
    area += `V${y}H${end}`;
    if (values[i + 1] == null) {
      area += 'V145Z';
      start = null;
    }
  }
  $('area').setAttribute('d', area);
  $('curve').setAttribute('d', line);
}

function breakdown(target, counts, empty, describe) {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const container = $(target);
  container.replaceChildren();
  if (!rows.length) container.append(el('p', empty));
  for (const [key, count] of rows) {
    const [name, tone] = describe(key);
    const item = el('div');
    const bar = el('progress');
    bar.max = rows[0][1];
    bar.value = count;
    bar.dataset.tone = tone;
    bar.setAttribute('aria-label', name);
    item.append(el('span', name), bar, el('strong', count.toLocaleString(locale)));
    container.append(item);
  }
}

function showDashboard(data) {
  dashboard.data = data;
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  const total = sum(data.endpoints, 'requests');
  const errors = sum(data.endpoints, 'errors');
  const chars = sum(data.series, 'chars');
  const avg = (us, n) => n ? number(us / n / 1000) : '—';
  $('rateChars').textContent = number(chars / data.elapsed);
  $('rateCalls').textContent = number(total / data.elapsed);
  $('latency').textContent = avg(sum(data.endpoints, 'us'), total);
  $('rateErrors').textContent = total ? number(errors * 100 / total) : '—';
  $('rateErrors').classList.toggle('error', errors > 0);
  $('totalChars').textContent = `${t('Znaki')}: ${chars.toLocaleString(locale)}`;
  $('totalCalls').textContent = `${t('Żądania')}: ${total.toLocaleString(locale)}`;
  $('totalErrors').textContent = `${t('Nieudane')}: ${errors.toLocaleString(locale)}`;
  const mem = data.memory;
  $('ramBar').hidden = !mem;
  if (mem) {
    $('ramBar').max = mem.total;
    $('ramBar').value = mem.total - mem.available;
  }
  $('ram').textContent = mem ? `${kib(mem.total - mem.available)} / ${kib(mem.total)}` : t('Brak pomiaru');
  $('rss').textContent = mem ? kib(mem.rss) : '—';
  $('free').textContent = mem ? kib(mem.available) : '—';
  $('activeModel').textContent = engineName(data.active);
  $('hitTotal').textContent = Object.values(data.tokens).reduce((a, b) => a + b, 0).toLocaleString(locale);
  breakdown('usage', data.models, t('Brak zakończonych analiz.'), name => [engineName(name), 'green']);
  breakdown('labels', data.tokens, t('Brak wykryć w tym okresie.'), label);
  $('routes').replaceChildren();
  for (const {path, requests, errors, us, p95} of data.endpoints) {
    const tr = el('tr');
    const cells = [`POST ${path}`, requests.toLocaleString(locale), number(requests / data.elapsed),
      requests ? `${avg(us, requests)} ms` : '—', p95 == null ? '—' : `${number(p95)} ms`, errors];
    tr.append(...cells.map(value => el('td', value)));
    $('routes').append(tr);
  }
  drawSeries();
}

async function refreshDashboard() {
  const generation = ++dashboard.generation;
  clearTimeout(dashboard.timer);
  if ($('dashboard').hidden || document.hidden) return;
  picker('interval');
  try {
    const data = await request(`dashboard?window=${dashboard.window}`);
    if (generation !== dashboard.generation) return;
    if (info && !busy && data.active !== info.active) {
      configure({...info, active: data.active});
      invalidate();
    }
    showDashboard(data);
    $('lastUpdate').classList.remove('error');
    $('lastUpdate').textContent = `${t('Ostatni pomiar')}: ${new Date().toLocaleTimeString(locale)}`;
  } catch (error) {
    if (generation !== dashboard.generation) return;
    $('lastUpdate').classList.add('error');
    $('lastUpdate').textContent = `${t('Nie odświeżono danych.')} ${t(error.message)}`;
  }
  const delay = Number($('interval').value);
  if (delay) dashboard.timer = setTimeout(refreshDashboard, delay * 1000);
}

for (const key of ['window', 'metric']) {
  const buttons = document.querySelectorAll(`[data-${key}]`);
  for (const button of buttons) {
    button.onclick = () => {
      for (const other of buttons) other.setAttribute('aria-pressed', button === other);
      if (key === 'window') {
        dashboard.window = Number(button.dataset.window);
        refreshDashboard();
      } else {
        dashboard.metric = button.dataset.metric;
        drawSeries();
      }
    };
  }
}
document.getElementById('interval').onchange = refreshDashboard;
document.getElementById('refresh').onclick = refreshDashboard;
document.addEventListener('visibilitychange', refreshDashboard);
