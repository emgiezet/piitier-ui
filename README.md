<h1 align="center">piitier-ui</h1>

<p align="center"><strong>Review and mask personal data in Polish documents, in your browser.</strong></p>

<p align="center">
<a href="https://github.com/emgiezet/piitier-ui/releases/latest"><img alt="GitHub release" src="https://img.shields.io/github/v/release/emgiezet/piitier-ui?logo=github"></a>
<a href="https://github.com/emgiezet/piitier/tree/v0.1.1"><img alt="Piitier engine 0.1.1" src="https://img.shields.io/badge/piitier-0.1.1-176348"></a>
<a href="#quick-start"><img alt="Python 3.12+" src="https://img.shields.io/badge/python-3.12%2B-blue?logo=python&logoColor=white"></a>
<a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
<a href="docs/GUIDE.md"><img alt="Interface languages: PL EN DE FR" src="https://img.shields.io/badge/UI-PL%20%C2%B7%20EN%20%C2%B7%20DE%20%C2%B7%20FR-176348"></a>
</p>

[Piitier](https://github.com/emgiezet/piitier) detects personal data. This UI shows you exactly which
characters it found, why it flagged them and what the recipient will see. You can compare two local
NER models on the same document or process a folder’s worth of files in one queue.

<p align="center">
<a href="docs/media/playground.png"><img src="docs/media/playground.png" alt="Playground showing a synthetic Polish contract request beside the masked result and detection counts" width="960"></a>
</p>

> **Review before sharing.** The rules mask a PESEL even when its checksum fails. They can still
> miss the name next to it. A PDF export is plain text, not a redacted copy of the PDF.

## Quick start

You need Git, Make, [uv](https://docs.astral.sh/uv/), Python 3.12+ and a modern browser. Start in an
empty directory. Keep both checkouts side by side: the UI uses the engine’s virtual environment.

```bash
git clone --branch v0.1.1 --depth 1 https://github.com/emgiezet/piitier.git
(cd piitier && uv sync --locked --no-dev)
git clone https://github.com/emgiezet/piitier-ui.git
cd piitier-ui
make run
```

Open [127.0.0.1:7860](http://127.0.0.1:7860). The first example runs automatically. Use the gear
button → **Język** to choose English, Deutsch or Français. Polish is the default. Changing the UI
language leaves the document, examples and Piitier placeholders in Polish.

Already have the engine next door? Run `make run` from this repository. Use `make run PORT=7861`
if the port is taken. No Node build, model download or cloud account is required to use the rules.

## A one-minute review

In **Playground**, select **Piitier rules**, paste the first line and press `Ctrl+Enter` or `⌘+Enter`.

```text
Input:  PESEL: 90051512341, NIP: 5260001246
Result: PESEL: [PESEL], NIP: [NIP]
```

Open **Details**. The first number fails validation and is marked **Needs review**. It is still
masked. **Highlights** reveals the original matches for inspection. **Copy** and **Download** use
the masked result in either view.

| Task | Where to go |
| --- | --- |
| Process TXT, Markdown, CSV or text PDFs | [Files and ZIP exports](docs/GUIDE.md#files-and-exports) |
| Add local NER weights or compare revisions | [Models and comparisons](docs/GUIDE.md#models-and-comparisons) |
| See latency, traffic and memory across tabs | [Dashboard and history](docs/GUIDE.md#dashboard-and-history) |
| Check what stays in memory or on disk | [Data handling](docs/GUIDE.md#data-handling) |
| Understand a placeholder like `[NAZWISKO_1]` | [Piitier entity taxonomy](https://github.com/emgiezet/piitier/blob/v0.1.1/docs/TAXONOMY.md) |

## Development

The server binds to `127.0.0.1` for one user. It serves the HTML, JavaScript, CSS and fonts from
[`static/`](static/). [`server.py`](server.py) calls Piitier in the same process. [`metrics.py`](metrics.py)
keeps aggregate counters in memory. See the [local API](docs/API.md) for request examples and offsets.

```bash
(cd ../piitier && uv sync --locked)
make check
```

`make check` runs Ruff, mypy, the Python tests and Node syntax checks. The surname-field integration
cases require the Piitier development checkout with `name_fields` rules, not present in engine 0.1.1.
For the [browser check](e2e/locales.py), start a dedicated local instance, then run:

```bash
uv run --with playwright==1.56.0 playwright install chromium
uv run e2e/locales.py
```

Use synthetic data for issues, screenshots and tests. See [release notes](CHANGELOG.md) for version-specific details.

## License

[Apache License 2.0](LICENSE), the same as the Piitier engine. See [NOTICE](NOTICE).

Fonts: [Manrope](static/OFL-Manrope.txt) and [IBM Plex Mono](static/OFL-IBMPlexMono.txt), both under the SIL Open Font License 1.1.
