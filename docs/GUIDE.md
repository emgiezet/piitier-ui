# Using Piitier UI

[Quick start](../README.md#quick-start) · [Local API](API.md) · [Release notes](../CHANGELOG.md)

## Choose the interface language

Open the gear button in the top bar. The first setting is the language selector.

| Language | Settings | Text editor | File queue | Run |
| --- | --- | --- | --- | --- |
| Polski | Ustawienia → Język | Playground | Pliki | Anonimizuj |
| English | Settings → Language | Playground | Files | Anonymise |
| Deutsch | Einstellungen → Sprache | Texteditor | Dateien | Anonymisieren |
| Français | Paramètres → Langue | Éditeur | Fichiers | Anonymiser |

The selection applies immediately and survives a reload in the same browser profile at the same
address. You can switch with an analysis open. Detection still targets **Polish**. The interface
translates category names, not document text, file names or tokens such as `[IMIĘ_1]`.

## Review one document

1. In **Playground**, paste text, open a file or choose an example. An example replaces the current input.
2. Select the engine. With Piitier 0.1.1, rules cover PESEL, NIP, REGON, Polish identity cards, IBAN
   and payment card numbers. Use a local named-entity recognition (NER) model for names in prose,
   addresses and other contextual data.
3. Press **Anonymise**. Switch between **Masks** and **Highlights**. Highlights show sensitive text;
   switch back to Masks before sharing your screen.
4. Open **Details**. Positions count characters in the input, starting at 1, with both ends included.
   A percentage is a model score, not a guarantee. A failed rule check still produces a mask.
5. Check the entire result, especially unmarked passages. If you edit the input or change engines,
   run the analysis again before copying or downloading.

## Files and exports

In **Files**, drop documents into the queue. **Anonymise files** processes them sequentially.
A failed file has its own error message. Download a single completed result or choose **Download ZIP**
to collect completed results. Check for failures before clearing the queue.

| Input | Handling |
| --- | --- |
| TXT, MD, CSV | UTF-8 with or without a BOM, then Windows-1250. CSV is processed as text, not a spreadsheet. |
| PDF | Extractable text only. Run OCR on scans first. The UI has no password prompt. |
| Size | Up to 5 MiB per file and 100,000 Unicode code points per extracted document or pasted text. |
| Output | UTF-8 `.txt`. No embedded images, PDF layout or original files in the ZIP. |

**File names are not anonymised.** ZIP entries include the input name stem and engine name. A
comparison adds `raport-porownania.html`, which lists file names, counts, timing and differing
positions. Rename sensitive files before import. Inspect the archive before passing it on.

## Models and comparisons

The UI does not fetch models. For optional CPU inference, enable the engine’s NER dependencies
from the UI directory:

```bash
(cd ../piitier && uv sync --locked --no-dev --extra ner)
```

Place each complete, trusted Piitier checkpoint in a separate directory. Keep all tokenizer and
model configuration files together. For example, the server looks for these files at startup:

```text
piitier/training/out/
  pii-5-v4/
    config.json
    model.safetensors
    tokenizer.json
  pii-5-v3/
    config.json
    model.safetensors
    tokenizer.json
```

See the [engine’s model documentation](https://github.com/emgiezet/piitier#the-model) for weights.
The UI lists at most two complete directories, sorting `-v10` ahead of `-v9`. Restart the server after
adding files. At startup it tries the newest checkpoint. If loading fails, check the terminal and
**Models**: the server can start with rules alone.

**Compare** requires two models. It runs both with the same rules without changing the active engine.
An agreement means identical masks at the same original character positions. A confidence difference
alone does not count. Use **Differences only** to review disagreements. Two models can both miss the
same value, so agreement is not a measure of accuracy.

## Dashboard and history

**Dashboard** shows activity across all tabs over 1, 5 or 15 minutes. It counts document imports and
analyses separately. Reading the dashboard and the initial example do not count as workload. The p95
latency uses at most the last 256 requests per endpoint in the window. An unavailable memory reading
is not zero.

**History** holds up to 100 analysis summaries in the current tab: time, type, engine, detection count
and duration. It does not record file names or text. Disabling history clears these entries, not the
editor, queue or server metrics.

## Data handling

- The browser sends the document to a server on the same machine. The server writes uploaded files
  to a temporary directory for parsing and removes that directory when the loader finishes.
- The editor and queue retain their working data in the tab. Clear them when finished. The browser
  saves appearance, text size and language preferences locally, not the document in history.
- The server disables request logging and sends `Cache-Control: no-store`. Stopping it clears its
  in-memory statistics. Downloads and clipboard contents remain under your control.
- Use a trusted machine. The local server has no user accounts or authentication. Do not expose it
  through a public proxy or tunnel.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| `../piitier/.venv/bin/python` is missing | Run the engine setup in [Quick start](../README.md#quick-start). Installing a global CLI does not create that environment. |
| The UI loads a different engine checkout | Check `PIITIER_DIR` and the optional `.piitier` link. These select Python and sources, not the checkpoint directory. |
| A second tab changed the engine | Select the engine again and rerun. The server shares one active engine across tabs. |
| Compare is disabled | Check that two checkpoints are listed, the text is non-empty and the character count is within the limit. |
| A PDF looks blank | Check for selectable text. OCR and redaction of the original PDF are outside the UI. |
