# The Shipwrecked Sailor — vocalization workbench

A static website (no server, no build step) for reading, searching and editing
your vocalized analysis of the Shipwrecked Sailor. It runs on GitHub Pages.

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The website |
| `data/shipwrecked.json` | **The text and all your analysis.** This is the file you edit and commit. |
| `tools/docx_to_json.py` | Converts a Word file into `data/shipwrecked.json` (only needed to rebuild from Word) |

## Publish on GitHub Pages

1. Create a new repository on GitHub, e.g. `shipwrecked-sailor`.
2. Upload all files of this folder (keep the `data/` folder structure), or push with git.
3. Go to **Settings → Pages**, choose *Deploy from a branch*, branch `main`, folder `/ (root)`, and save.
4. After a minute the site is at `https://<your-username>.github.io/shipwrecked-sailor/`.

## Working on the analysis

- **Search** (right-hand panel): type a transliteration, vocalization, hieroglyph
  or grammatical tag. Choose where to search with the drop-down. The matching
  sentences appear in the panel, with the matching forms highlighted; click a
  sentence to jump to it. Tick *also translations & notes* to search the English
  and the notes too.
- **Grouped results**: under the search box, each distinct form is listed with its
  count. Click one to see only that form.
- **Grammatical tags**: the chips list every tag with its frequency; click one to
  see all forms carrying it (e.g. `PASS`, `M.SG`, `PRON-SFX`).
- **Editing**: every field is editable: hieroglyphs, transliteration, vocalization,
  tags, the extra note line under a form, the hieroglyph line of a sentence,
  translations, vocabulary and notes. Add or delete forms and notes with the
  dashed buttons. Edited forms turn green.
- **Show** (above the text): filter to sentences that still need vocalization.
- Your edits are saved automatically in the browser you are using. A yellow banner
  reminds you that they are not yet in the repository.

## Saving your work back to GitHub

The website cannot write to GitHub by itself, so saving is two steps:

1. Click **Export JSON**. This downloads `shipwrecked.json` (the whole text with
   all your edits).
2. Replace `data/shipwrecked.json` in the repository with that file and commit:
   - On github.com: open the `data` folder → **Add file → Upload files** → select
     the downloaded file (named `shipwrecked.json`) → commit. It replaces the old one.
   - Or with git: copy the file to `data/`, then `git add data/shipwrecked.json`,
     `git commit -m "Update vocalization"`, `git push`.

Reloading the site afterwards shows the new version. To continue on another computer,
click **Import JSON** and choose the downloaded file.

**Discard edits** throws away the unexported changes in this browser and returns to
the file in the repository.

## Preview on your own computer

Open a terminal in this folder and run:

    python3 -m http.server 8000

then open http://localhost:8000 in your browser. (Opening `index.html` by double-clicking
will not load the data; a small local server is needed.)

## Data format (for reference)

`data/shipwrecked.json` contains:

- `front`: the bibliography and glossing notes that precede the text
- `sections`: one entry per sentence (§ number), with
  - `id`, `label` (e.g. `§16`), `variant` (1 unless the document repeats the same
    sentence number, in which case later copies are 2, 3, …)
  - `glyphs`: the hieroglyphs of the sentence heading
  - `tokens`: the forms, in order, each with `glyph`, `translit`, `vocal`, `tags`, `extra`
  - `paragraphs`: translation (`⇒`), vocabulary and notes, in order

Tags are kept as written (e.g. `NOUN:M.SG`, `VERB:ANT.PASS+NOUN:F.SG`). The search
splits them into parts, so `M`, `SG` or `PASS` each find the forms they belong to.

## Rebuilding from the Word file

    python3 tools/docx_to_json.py Shipwrecked_edited_vocalized_2_0.docx data/shipwrecked.json

This overwrites `data/shipwrecked.json`, so commit or export your current version first.
