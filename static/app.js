'use strict';

const $ = id => document.getElementById(id);
const pages = {
  dashboard: ['Dashboard', 'Aktywność lokalnego silnika we wszystkich kartach.'],
  playground: ['Anonimizacja tekstu', 'Wykrywaj i maskuj dane wrażliwe w polskich tekstach.'],
  pliki: ['Anonimizacja plików', 'Przetwarzaj wiele dokumentów po kolei. Z plików PDF otrzymasz tekst, nie zmodyfikowany PDF.'],
  modele: ['Modele', 'Wybierz reguły lub połącz je z lokalnym modelem NER. Aktywny silnik jest wspólny dla wszystkich kart.'],
  historia: ['Historia', 'Statystyki ostatnich 100 analiz w tej karcie. Bez treści dokumentów i nazw plików.'],
};
const examples = {
  bank: `Dzień dobry,

proszę o aktualizację danych w mojej umowie.

PESEL: 90051512340
Numer dowodu: ABC523456
NIP firmy: 5260001246
Numer konta: PL61 1090 1014 0000 0712 1981 2874

Dziękuję za pomoc.`,
  invoice: `Dane nabywcy do faktury\nNIP: 5260001246\nREGON: 123456785\n\nProszę o zwrot na rachunek PL61 1090 1014 0000 0712 1981 2874.`,
  insurance: `Zgłoszenie szkody\nPESEL ubezpieczonego: 90051512341\nDowód osobisty: ABC523456\nKarta płatnicza: 4111 1111 1111 1111`,
  ner: `Nazywam się Jan Kowalski. Mieszkam w Warszawie przy ulicy Testowej 12.\nAdres e-mail: jan.kowalski@example.org\nTelefon: 555 010 010\nPESEL: 90051512340`,
};
const labels = {
  IMIĘ: ['Imię', 'violet', 'person'], NAZWISKO: ['Nazwisko', 'blue', 'person'],
  OSOBA: ['Osoba', 'violet', 'person'],
  PESEL: ['PESEL', 'violet', 'person'], NR_DOWODU: ['Nr dowodu', 'blue', 'id'],
  NIP: ['NIP', 'orange', 'office'], IBAN: ['IBAN', 'green', 'bank'],
  REGON: ['REGON', 'pink', 'office'], NR_KARTY: ['Nr karty', 'blue', 'id'],
};
const input = $('input');
const records = [];
const jobs = [];
let info, result, busy = false, highlighted = false, noticeTimer;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', `#${name}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
for (const node of document.querySelectorAll('[data-icon]')) node.replaceWith(icon(node.dataset.icon));
function picker(id) {
  const select = $(id);
  let label = select.parentNode.querySelector('span');
  if (!label) {
    label = el('span');
    select.before(label);
  }
  label.textContent = select.selectedOptions[0].textContent;
}
function navigate() {
  const page = Object.hasOwn(pages, location.hash.slice(1)) ? location.hash.slice(1) : 'playground';
  for (const id of Object.keys(pages)) $(id).hidden = id !== page;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${page}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  [$('title').textContent, $('subtitle').textContent] = pages[page].map(t);
  document.title = `Piitier · ${$('title').textContent}`;
  $('config').hidden = !['playground', 'pliki', 'dashboard'].includes(page);
  $('import').hidden = page !== 'playground';
  $('openPlayground').hidden = page !== 'dashboard';
  refreshDashboard();
  window.scrollTo(0, 0);
}
function notify(message) {
  $('notice').textContent = message;
  $('notice').hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $('notice').hidden = true, 2800);
}
function appearance() {
  const theme = $('appearance').value;
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.size = $('size').value;
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
}
for (const id of ['appearance', 'size']) {
  const pref = localStorage.getItem(id);
  if (pref) $(id).value = pref;
  $(id).onchange = () => { localStorage.setItem(id, $(id).value); appearance(); };
}
$('theme').onclick = () => {
  $('appearance').value = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  $('appearance').onchange();
};
$('settings').onclick = () => $('preferences').showModal();
matchMedia('(prefers-color-scheme: dark)').onchange = appearance;
appearance();
window.onhashchange = navigate;
picker('examples');
picker('engine');

$('language').value = locale;
$('language').onchange = event => {
  locale = event.target.value;
  localStorage.setItem('language', locale);
  translatePage();
  picker('examples');
  picker('interval');
  if (info) configure(info);
  $('notice').hidden = true;
  for (const id of ['status', 'error']) {
    const node = $(id);
    if (node.dataset.message) node.textContent = t(node.dataset.message);
  }
  historyView();
  for (const job of jobs) renderJob(job);
  renderOutput();
  if (result) {
    showTiming();
    summary();
  }
  controls();
  navigate();
};

function status(text, online) {
  $('status').dataset.message = text;
  $('status').textContent = t(text);
  $('status').classList.toggle('online', online);
}
async function request(path, method = 'GET', body, headers) {
  let response;
  try {
    response = await fetch(`/api/${path}`, { method, body, headers });
  } catch {
    status('Brak połączenia', false);
    throw new Error('Nie można połączyć się z Piitier. Sprawdź serwer lokalny i odśwież stronę.');
  }
  const data = await response.json();
  status('Silnik lokalny', true);
  if (!response.ok) {
    const errors = {
      comparison: 'Porównanie wymaga dwóch modeli NER.',
      load_failed: 'Nie udało się wczytać modelu.',
      too_large: 'Plik przekracza limit 5 MiB.',
      too_long: 'Limit 100 000 znaków na dokument.',
    };
    throw new Error(errors[data.error.code] ?? data.error.message);
  }
  return data;
}
function controls() {
  let length = 0;
  for (const point of input.value) length++;
  const limit = info?.active === 'rules' ? info.limits.text : info?.limits.ner;
  const over = length > limit;
  const count = length.toLocaleString(locale);
  $('counter').textContent = `${over ? `${count} / ${limit.toLocaleString(locale)}` : count} ${t('znaków')}`;
  $('counter').classList.toggle('error', over);
  $('run').disabled = busy || !info || !input.value.trim() || over;
  const unavailable = info?.models.length !== 2;
  const tooLong = length > info?.limits.ner;
  $('compare').disabled = $('run').disabled || unavailable || tooLong;
  $('compare').title = unavailable ? t('Porównanie wymaga dwóch modeli NER.') : tooLong
    ? `${t('Limit porównania')}: ${info.limits.ner.toLocaleString(locale)} ${t('znaków')}`
    : t('Porównaj najnowszy i poprzedni model NER');
  $('language').disabled = busy;
  input.readOnly = busy;
  for (const id of ['engine', 'clear', 'examples', 'import', 'batch', 'reset', 'process']) $(id).disabled = busy || !info;
  for (const btn of $('models').querySelectorAll('button')) btn.disabled = busy;
  $('process').disabled ||= !jobs.some(job => !job.analysis);
  $('compareFiles').disabled = busy || unavailable || !jobs.some(job => !job.comparison);
  $('downloadZip').disabled = busy || !jobs.some(job => job.analysis || job.comparison);
  for (const button of $('jobs').querySelectorAll('[data-compare]')) button.disabled = busy || unavailable;
  $('download').disabled = $('copy').disabled = !result;
}
async function perform(fn) {
  if (busy) return;
  busy = true;
  $('error').hidden = true;
  controls();
  try {
    await fn();
  } catch (error) {
    $('error').dataset.message = error.message;
    $('error').textContent = t(error.message);
    $('error').hidden = false;
  } finally {
    busy = false;
    controls();
  }
}
function row(title, description, action) {
  const item = el('div', undefined, 'row');
  const text = el('div');
  text.append(el('strong', title), el('p', description, 'meta'));
  item.append(text, action);
  return item;
}
const engineName = name => name === 'rules' ? t('Reguły Piitier') : `${name} + ${t('reguły')}`;
function configure(data) {
  info = data;
  $('version').textContent = `piitier v${info.version}`;
  $('fileModels').textContent = info.models.length === 2
    ? `${t('Porównanie')}: ${info.models.map(model => model.name).join(` ${t('i')} `)}`
    : t('Porównanie wymaga dwóch modeli NER.');
  $('engine').replaceChildren();
  $('models').replaceChildren();
  for (const {name, bytes} of [{name: 'rules'}, ...info.models]) {
    const title = engineName(name);
    $('engine').add(new Option(title, name));
    const active = name === info.active;
    const action = active ? el('span', t('Aktywny'), 'active') : el('button', t(name === 'rules' ? 'Wyładuj model' : 'Wczytaj'), 'outline');
    if (!active) action.onclick = () => choose(name);
    const description = name === 'rules'
      ? t('PESEL, nr dowodu, NIP, REGON, IBAN i nr karty')
      : `${t(name === info.models[0].name ? 'Najnowszy' : 'Poprzedni')} · NER + ${t('reguły')} · CPU · ${(bytes / 1e9).toLocaleString(locale, {maximumFractionDigits: 2})} GB`;
    const limit = name === 'rules' ? info.limits.text : info.limits.ner;
    $('models').append(row(title, `${description} · ${t('Limit')}: ${limit.toLocaleString(locale)} ${t('znaków')}`, action));
  }
  $('engine').value = info.active;
  picker('engine');
}
function choose(name) {
  perform(async () => {
    status('Zmiana silnika…', false);
    try {
      configure(await request('engine', 'PUT', name));
      invalidate();
      notify(`${t('Aktywny silnik')}: ${engineName(name)}`);
      refreshDashboard();
    } catch (error) {
      $('engine').value = info.active;
      throw error;
    }
  });
}
$('engine').onchange = event => choose(event.target.value);

function label(token) {
  const key = token.slice(1, -1).replace(/_(?:n|\d+)$/, '');
  const [name, tone, glyph] = labels[key] ?? [key.replaceAll('_', ' '), 'violet', 'scan'];
  return [t(name), tone, glyph];
}
function highlight(text, token) {
  const node = el('mark', text);
  [node.title, node.dataset.tone] = label(token);
  return node;
}
function renderOutput() {
  const output = $('output');
  output.replaceChildren();
  output.classList.toggle('empty', !result);
  output.classList.toggle('highlight', highlighted);
  $('masked').setAttribute('aria-pressed', !highlighted);
  $('marked').setAttribute('aria-pressed', highlighted);
  if (!result) {
    output.textContent = t('Tutaj pojawi się wynik analizy.');
    return;
  }
  renderText(output, result, highlighted ? input.value : null);
}
function renderText(output, data, original, changes) {
  // Piitier offsets count Unicode code points, not UTF-16 code units.
  const source = Array.from(original ?? data.masked);
  const fragment = document.createDocumentFragment();
  let pos = 0, shift = 0;
  for (const hit of data.spans) {
    const {start, end, token} = hit;
    const from = start + shift;
    const to = original ? end : from + token.length;
    const mark = highlight(source.slice(from, to).join(''), token);
    if (changes?.has(hit)) mark.classList.add('different');
    fragment.append(source.slice(pos, from).join(''), mark);
    pos = to;
    shift = to - end;
  }
  fragment.append(source.slice(pos).join(''));
  output.replaceChildren(fragment);
  output.scrollTop = 0;
}
function details() {
  const tbody = $('findings').querySelector('tbody');
  tbody.replaceChildren();
  if ($('findings').hidden) return;
  for (const hit of result.spans) {
    const tr = el('tr');
    const type = el('td');
    type.append(highlight(hit.token, hit.token));
    const model = hit.source === 'model:ner';
    const validation = model ? `${Math.round(hit.score * 100)}%` : t(hit.status === 'valid' ? 'Poprawny format' : 'Do weryfikacji');
    tr.append(type, el('td', `${hit.start + 1}–${hit.end}`), el('td', t(model ? 'Model NER' : 'Reguła')), el('td', validation));
    tbody.append(tr);
  }
}
function summary() {
  const counts = new Map();
  for (const {category} of result.spans) counts.set(category, (counts.get(category) || 0) + 1);
  $('count').textContent = result.spans.length;
  $('categories').replaceChildren();
  for (const [token, count] of counts) {
    const [name, tone, glyph] = label(token);
    const node = el('div', undefined, 'category');
    const tile = el('span', undefined, 'tile');
    tile.dataset.tone = tone;
    tile.append(icon(glyph));
    node.append(tile, el('span', name), el('b', count));
    $('categories').append(node);
  }
  if (!counts.size) $('categories').append(el('p', t('Silnik nie wykrył danych. Sprawdź tekst przed udostępnieniem.')));
  $('summary').hidden = false;
  $('details').hidden = !counts.size;
  details();
}
$('details').onclick = () => {
  $('findings').hidden = !$('findings').hidden;
  $('details').setAttribute('aria-expanded', !$('findings').hidden);
  details();
};
$('masked').onclick = () => { highlighted = false; renderOutput(); };
$('marked').onclick = () => { highlighted = true; renderOutput(); };
function invalidate() {
  result = null;
  $('summary').hidden = $('findings').hidden = true;
  $('details').setAttribute('aria-expanded', 'false');
  $('timing').replaceChildren();
  $('error').hidden = true;
  renderOutput();
  controls();
}
function historyView() {
  $('records').replaceChildren();
  for (const {time, name, count, ms, kind} of records) {
    $('records').append(row(`${time.toLocaleTimeString(locale)} · ${t(kind)}`, `${engineName(name)} · ${ms.toLocaleString(locale)} ms`, el('span', `${t('Wykryto')}: ${count}`, 'count')));
  }
  $('forget').disabled = !records.length;
  if (!records.length) $('records').append(el('p', t($('remember').checked ? 'Brak analiz w tej sesji.' : 'Historia wyłączona w ustawieniach.'), 'row'));
}
$('forget').onclick = $('remember').onchange = () => { records.length = 0; historyView(); };
async function analyse(text, kind, comparisonModel) {
  const name = comparisonModel ?? info.active;
  const headers = {'X-Engine': name};
  if (comparisonModel) headers['X-Mode'] = 'compare';
  if (!kind) headers['X-Preview'] = 'initial';
  const data = await request('analyses', 'POST', text, headers);
  if ($('remember').checked && kind) {
    records.unshift({ time: new Date(), kind, name, count: data.spans.length, ms: data.ms });
    if (records.length > 100) records.pop();
    historyView();
  }
  return data;
}
function showTiming() {
  $('timing').replaceChildren(icon('check'), t('Gotowe'), el('small', `· ${result.ms.toLocaleString(locale)} ms`));
}
async function run(kind = 'Tekst') {
  invalidate();
  $('output').textContent = t('Analizowanie tekstu…');
  try {
    result = await analyse(input.value, kind);
    showTiming();
    summary();
  } finally {
    renderOutput();
  }
}
input.oninput = invalidate;
input.onkeydown = event => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    $('run').click();
  }
};
$('clear').onclick = () => { input.value = ''; invalidate(); input.focus(); };
$('run').onclick = () => perform(run);
$('compare').onclick = () => perform(async () => {
  const caption = $('compare').querySelector('span');
  caption.textContent = t('Porównuję…');
  try {
    const cached = result && {name: info.active, data: result};
    const text = input.value;
    showComparison(await compareModels(text, cached), text);
  } finally {
    caption.textContent = t('Porównaj');
  }
});
$('examples').onchange = event => {
  input.value = examples[event.target.value];
  event.target.value = '';
  perform(() => run('Przykład'));
};

function compareSpans(results) {
  // Match original ranges, not masked offsets: one extra detection shifts all later masks.
  const ranges = new Map();
  results.forEach(({data}, index) => {
    for (const hit of data.spans) {
      const key = `${hit.start}:${hit.end}`;
      if (!ranges.has(key)) ranges.set(key, {start: hit.start, end: hit.end, hits: [null, null]});
      ranges.get(key).hits[index] = hit;
    }
  });
  return [...ranges.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}

async function compareModels(text, cached) {
  const results = [];
  for (const {name} of info.models) {
    const data = cached?.name === name ? cached.data : await analyse(text, 'Porównanie', name);
    results.push({name, data});
  }
  const rows = compareSpans(results);
  const different = new Set();
  let common = 0;
  for (const {hits} of rows) {
    if (hits[0]?.token === hits[1]?.token) common++;
    else for (const hit of hits) if (hit) different.add(hit);
  }
  return {results, rows, different, common};
}

function detectionRow({start, end, hits}, changed) {
  const tr = el('tr');
  tr.append(el('td', `${start + 1}–${end}`));
  for (const hit of hits) {
    const cell = el('td');
    if (hit) {
      const mark = highlight(hit.token, hit.token);
      if (changed) mark.classList.add('different');
      cell.append(mark, hit.source === 'model:ner' ? ` ${Math.round(hit.score * 100)}%` : ` ${t('Reguła')}`);
    } else cell.textContent = t('Brak wykrycia');
    tr.append(cell);
  }
  return tr;
}

function showComparison({results, rows, different, common}, text, filename = '') {
  const dialog = $('comparison');
  $('compareFile').hidden = !filename;
  $('compareFile').textContent = filename;
  $('agreement').textContent = `${t('Zgodne wykrycia')}: ${common} · ${t('Różnice')}: ${rows.length - common} (${t('podkreślone')})`;
  $('latestName').textContent = results[0].name;
  $('previousName').textContent = results[1].name;
  const papers = results.map(({name, data}) => {
    const card = el('article', undefined, 'card');
    const head = el('div', undefined, 'row heading');
    const title = el('div');
    title.append(el('h2', engineName(name)), el('p', `${t('Wykryto')}: ${data.spans.length} · ${data.ms.toLocaleString(locale)} ms`));
    const save = el('button', undefined, 'icon outline');
    save.setAttribute('aria-label', `${t('Pobierz wynik')}: ${name}`);
    save.title = t('Pobierz zamaskowany tekst');
    save.append(icon('icon-download'));
    save.onclick = () => download(data.masked, filename ? exportName(filename, name) : `${name}.txt`);
    head.append(title, save);
    const paper = el('div', undefined, 'paper');
    paper.tabIndex = 0;
    card.append(head, paper);
    $('panels').append(card);
    return paper;
  });
  function view(original) {
    $('compareMasks').setAttribute('aria-pressed', !original);
    $('compareHighlights').setAttribute('aria-pressed', original);
    papers.forEach((paper, i) => {
      paper.classList.toggle('highlight', original);
      renderText(paper, results[i].data, original ? text : null, different);
    });
  }
  function table() {
    const tbody = $('diff').querySelector('tbody');
    tbody.replaceChildren();
    for (const row of rows) {
      const changed = row.hits.some(hit => different.has(hit));
      if (!$('onlyChanges').checked || changed) tbody.append(detectionRow(row, changed));
    }
    $('diff').hidden = !tbody.childElementCount;
    $('noDiff').hidden = !$('diff').hidden;
    $('noDiff').textContent = t(rows.length ? 'Oba modele zastosowały takie same maski.' : 'Żaden model nie wykrył danych.');
  }
  $('compareMasks').onclick = () => view(false);
  $('compareHighlights').onclick = () => view(true);
  $('onlyChanges').checked = different.size > 0;
  $('onlyChanges').onchange = table;
  dialog.onclose = () => {
    $('compareFile').textContent = '';
    $('panels').replaceChildren();
    $('diff').querySelector('tbody').replaceChildren();
    $('compareMasks').onclick = $('compareHighlights').onclick = $('onlyChanges').onchange = null;
    dialog.onclose = null;
  };
  view(false);
  table();
  dialog.showModal();
  dialog.scrollTop = 0;
}

function download(content, filename) {
  const blob = content instanceof Blob ? content : new Blob([content], {type:'text/plain;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const link = el('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('download').onclick = () => download(result.masked, 'piitier.txt');
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(result.masked);
    notify(t('Skopiowano zamaskowany tekst'));
  } catch {
    notify(t('Brak dostępu do schowka. Pobierz wynik jako plik.'));
  }
};
async function readFile(file) {
  if (file.size > info.limits.file) throw new Error('Plik przekracza limit 5 MiB.');
  const format = file.name.split('.').pop().toLowerCase();
  if (!['txt', 'md', 'csv', 'pdf'].includes(format)) throw new Error('Obsługiwane formaty: TXT, MD, CSV i PDF.');
  const data = await request('documents', 'POST', file, {'X-Format': format});
  return data.text;
}
$('import').onclick = () => $('file').click();
$('file').onchange = event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) perform(async () => { input.value = await readFile(file); await run('Plik'); });
};
function exportName(filename, suffix) {
  return `${filename.replace(/\.[^.]+$/, '')}-${suffix}.txt`;
}

function comparisonReport(compared) {
  const doc = document.implementation.createHTMLDocument(`Piitier · ${t('Porównanie modeli')}`);
  doc.documentElement.lang = locale;
  const charset = el('meta');
  charset.setAttribute('charset', 'utf-8');
  const viewport = el('meta');
  viewport.name = 'viewport';
  viewport.content = 'width=device-width, initial-scale=1';
  doc.head.prepend(charset, viewport);
  doc.head.append(el('style', `
    body{max-width:1100px;margin:40px auto;padding:0 20px;font:15px/1.5 system-ui,sans-serif;color:#19352b}
    h1{letter-spacing:-.04em;margin:4px 0}h2{font-size:19px;margin:32px 0 12px;overflow-wrap:anywhere}
    p{color:#51665d}strong{color:#176348}section{overflow:auto;border:1px solid #dce3df;border-radius:12px}
    table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:14px}
    th,td{padding:12px;text-align:left;white-space:nowrap}th{background:#e8f4ec}
    td{border-top:1px solid #dce3df}td:first-child{white-space:normal;overflow-wrap:anywhere;min-width:120px}
    mark{background:#fff0d6;color:#894403;border-radius:5px;padding:2px 4px}
    @media print{body{margin:0;padding:0}section{overflow:visible}th,td{white-space:normal;padding:5px}tr,h2{break-inside:avoid}h2{break-after:avoid}}
  `));

  function table(headers) {
    const section = el('section');
    const grid = el('table');
    const head = el('tr');
    head.append(...headers.map(title => el('th', title)));
    const tbody = el('tbody');
    grid.createTHead().append(head);
    grid.append(tbody);
    section.append(grid);
    doc.body.append(section);
    return tbody;
  }

  const names = compared[0].comparison.results.map(model => model.name);
  const totals = el('p');
  doc.body.append(el('strong', `piitier · ${new Date().toLocaleString(locale)}`),
    el('h1', t('Porównanie modeli')), totals, el('h2', t('Wykrycia i czas analizy')));
  const summary = table([t('Plik'), ...names, t('Zgodne'), t('Różnice')]);
  doc.body.append(el('p', t('Zgodność oznacza tę samą maskę w tym samym zakresie znaków. Różne poziomy pewności nie zmieniają wyniku. Oba modele korzystają z reguł Piitier.')));
  let matches = 0, differences = 0;
  for (const {filename, comparison} of compared) {
    const {results, rows, common, different} = comparison;
    const count = rows.length - common;
    matches += common;
    differences += count;
    const tr = el('tr');
    tr.append(el('td', filename));
    for (const {data} of results) {
      tr.append(el('td', `${data.spans.length} · ${data.ms.toLocaleString(locale)} ms`));
    }
    tr.append(el('td', common), el('td', count));
    summary.append(tr);
    if (!count) continue;
    doc.body.append(el('h2', filename));
    const details = table([t('Pozycja'), ...names]);
    for (const row of rows) {
      if (row.hits.some(hit => different.has(hit))) details.append(detectionRow(row, true));
    }
  }
  totals.textContent = `${t('Porównane pliki')}: ${compared.length}/${jobs.length} · ${t('Zgodne wykrycia')}: ${matches} · ${t('Różnice')}: ${differences}`;
  doc.body.append(el('p', t(differences
    ? 'Tabele szczegółowe pokazują tylko różnice. Pozycje liczone są od 1 w tekście źródłowym. Procent oznacza pewność modelu.'
    : 'Nie znaleziono różnic między maskami obu modeli.')));
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

function* zipEntries() {
  const compared = [];
  for (const [index, {file, analysis, comparison}] of jobs.entries()) {
    // The active model's cached result can also be one side of the comparison.
    const results = comparison?.results ?? [];
    const prefix = String(index + 1).padStart(3, '0');
    const stem = file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\p{Cc}]/gu, '_');
    const base = `${prefix}-${stem}`;
    if (analysis && !results.some(result => result.name === analysis.name)) {
      yield [`${base}-${analysis.name}.txt`, analysis.data.masked];
    }
    for (const {name, data} of results) yield [`${base}-${name}.txt`, data.masked];
    if (comparison) compared.push({filename: `${prefix} · ${file.name}`, comparison});
  }
  if (compared.length) yield ['raport-porownania.html', comparisonReport(compared)];
}

// ZIP32, single disk, UTF-8 filenames. Compress one document at a time; the
// browser's gzip stream supplies both the raw DEFLATE payload and its CRC32.
async function resultsZip() {
  const encoder = new TextEncoder();
  const files = [], directory = [];
  let offset = 0, directorySize = 0, count = 0;
  const now = new Date();
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  for (const [filename, masked] of zipEntries()) {
    const name = encoder.encode(filename);
    const stream = new Blob([masked]).stream().pipeThrough(new CompressionStream('gzip'));
    const gzip = new Uint8Array(await new Response(stream).arrayBuffer());
    if (gzip[3] !== 0) throw new Error('Nieobsługiwany nagłówek kompresji przeglądarki.');
    const payload = gzip.subarray(10, -8);
    const trailer = new DataView(gzip.buffer, gzip.length - 8);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 8, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, trailer.getUint32(0, true), true);
    local.setUint32(18, payload.length, true);
    local.setUint32(22, trailer.getUint32(4, true), true);
    local.setUint16(26, name.length, true);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    // UNIX metadata prevents legacy extractors from recoding UTF-8 names as DOS text.
    central.setUint16(4, 0x0314, true);
    new Uint8Array(central.buffer, 6).set(new Uint8Array(local.buffer, 4));
    central.setUint16(40, 0o100600, true);
    central.setUint32(42, offset, true);
    files.push(local, name, payload);
    directory.push(central, name);
    offset += local.byteLength + name.length + payload.length;
    directorySize += central.byteLength + name.length;
    count++;
    if (count >= 65535 || offset + directorySize >= 0xffffffff) {
      throw new Error('Za dużo danych na jeden ZIP. Podziel kolejkę na mniejsze części.');
    }
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end], {type: 'application/zip'});
}

$('downloadZip').onclick = () => perform(async () => {
  const caption = $('downloadZip').querySelector('span');
  caption.textContent = t('Pakowanie…');
  try {
    download(await resultsZip(), 'piitier-wyniki.zip');
  } finally {
    caption.textContent = t('Pobierz ZIP');
  }
});

function renderJob(job) {
  const {file, analysis, comparison} = job;
  const actions = el('div', undefined, 'actions');
  const notes = [`${file.size.toLocaleString(locale)} B`];
  if (analysis) {
    notes.push(`${engineName(analysis.name)} · ${t('Wykryto')}: ${analysis.data.spans.length}`);
    const save = el('button', t('Pobierz'), 'outline');
    save.onclick = () => download(analysis.data.masked, exportName(file.name, 'piitier'));
    actions.append(save);
  }
  if (comparison) {
    const {rows, common} = comparison;
    notes.push(`${t('Zgodne')}: ${common} · ${t('Różnice')}: ${rows.length - common}`);
    const view = el('button', t('Zobacz porównanie'), 'outline');
    view.prepend(icon('split'));
    view.onclick = () => showComparison(comparison, job.text, file.name);
    actions.append(view);
  } else if (info.models.length === 2) {
    const compare = el('button', t('Porównaj'), 'outline');
    compare.dataset.compare = '';
    compare.disabled = busy;
    compare.onclick = () => processFiles([job], true);
    actions.append(compare);
  }
  const item = row(file.name, notes.join(' · '), actions);
  if (job.error || job.state) {
    const message = el('p', t(job.error || job.state), job.error ? 'meta error' : 'meta');
    message.setAttribute('role', 'status');
    item.firstChild.append(message);
  }
  if (job.item) job.item.replaceWith(item);
  else $('jobs').append(item);
  job.item = item;
}

$('batch').onchange = event => {
  for (const file of event.target.files) {
    const job = {file, state: 'W kolejce'};
    jobs.push(job);
    renderJob(job);
  }
  event.target.value = '';
  $('queue').hidden = !jobs.length;
  controls();
};
$('reset').onclick = () => {
  jobs.length = 0;
  $('jobs').replaceChildren();
  $('queue').hidden = true;
};

function processFiles(selected, compare) {
  return perform(async () => {
    for (const job of selected) {
      if (compare ? job.comparison : job.analysis) continue;
      job.error = null;
      job.state = compare ? 'Porównywanie modeli…' : 'Analizowanie…';
      renderJob(job);
      try {
        // Keep the exact document offsets, including CRLF, separate from the Playground editor.
        job.text ??= await readFile(job.file);
        if (compare) {
          job.comparison = await compareModels(job.text, job.analysis);
        } else {
          const cached = job.comparison?.results.find(model => model.name === info.active);
          job.analysis = cached ?? {name: info.active, data: await analyse(job.text, 'Plik')};
        }
      } catch (error) {
        job.error = error.message;
      }
      job.state = '';
      renderJob(job);
    }
    if (compare && selected.length === 1 && selected[0].comparison) {
      const job = selected[0];
      showComparison(job.comparison, job.text, job.file.name);
    }
  });
}
$('process').onclick = () => processFiles(jobs, false);
$('compareFiles').onclick = () => processFiles(jobs, true);

historyView();
navigate();
perform(async () => {
  configure(await request('engine'));
  input.value = examples.bank;
  if (!$('playground').hidden) await run(null);
  else invalidate();
});
