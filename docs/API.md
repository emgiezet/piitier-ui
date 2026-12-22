# Local API

[Start the server](../README.md#quick-start) before running these examples. They use synthetic data.
All paths are relative to `http://127.0.0.1:7860`. Use the actual port if you changed `PORT`.
Send raw bytes, not a JSON wrapper or multipart form. Responses are JSON.

## Analyse text

```bash
curl -sS http://127.0.0.1:7860/api/analyses \
  -H 'Content-Type: text/plain; charset=utf-8' \
  --data-binary 'PESEL: 90051512341'
```

With rules active, the relevant response fields are:

```json
{
  "masked": "PESEL: [PESEL]",
  "spans": [
    {"start": 7, "end": 18, "token": "[PESEL]", "category": "[PESEL]", "status": "suspect"}
  ]
}
```

Each span also carries `source` and `score`. `ms` is the analysis duration. `start` and `end`
are zero-based Unicode code-point offsets into the **original** text, with `end` excluded. In
JavaScript, use `Array.from(text).slice(start, end).join('')` rather than slicing UTF-16 code units.
A numbered `token` such as `[NAZWISKO_1]` belongs to the category `[NAZWISKO_n]`.

## Import a file

```bash
printf 'PESEL: 90051512341' | curl -sS http://127.0.0.1:7860/api/documents \
  -H 'X-Format: txt' --data-binary @-
```

`X-Format` accepts `txt`, `md`, `csv` or `pdf`. The response contains `text`, **not masked text**.
Pass that string to `/api/analyses` to mask it. Do not redirect extraction output to shared logs.

## Select an engine

| Method | Path | Behaviour |
| --- | --- | --- |
| `GET` | `/api/engine` | Returns engine `version`, `active`, up to two local `models` and `limits`. |
| `PUT` | `/api/engine` | Raw body: `rules` or a listed model name. Changes the engine for every tab. |
| `POST` | `/api/analyses` | UTF-8 text. Optional `X-Engine` guards against another tab switching engines. |
| `GET` | `/api/dashboard?window=300` | Aggregate metrics for 60, 300 (default) or 900 seconds. |

To compare, send the same text twice with `X-Mode: compare`, setting `X-Engine` to a different
listed NER model each time. This does not select a new shared engine. Compare spans by original
range and token, not by offsets into `masked`.

## Errors

Read `error.code` for program logic. The GUI translates errors locally. Requests must use the
loopback host and port; a supplied `Origin` must match. These checks are not authentication.

| HTTP | Example codes | Action |
| --- | --- | --- |
| 400 | `empty`, `format`, `no_text`, `unreadable`, `encoding` | Check text, file type and encoding. Use OCR for a scan. |
| 400 | `comparison`, `window` | Use two installed NER models or a supported metrics window. |
| 403 | `origin` | Open the UI from the local server. |
| 404 | `unknown_model`, `not_found` | Check the model list and path. |
| 409 | `changed` | Read the active engine again before resubmitting. |
| 413 | `too_large`, `too_long` | Stay within 5 MiB per body and 100,000 characters per document. |
| 500 / 503 | `failed`, `load_failed` | Check the input or local checkpoint. Do not assume the document was masked. |
