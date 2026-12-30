#!/usr/bin/env python3
"""
Convert the vocalized Shipwrecked Sailor .docx into data/shipwrecked.json.

Usage:
    python3 tools/docx_to_json.py path/to/Shipwrecked.docx data/shipwrecked.json

Only needed once (or if you want to rebuild from Word). Day-to-day editing
happens in the website, which exports JSON you can commit back to GitHub.
"""
import json
import re
import sys
from datetime import date

import docx
from docx.oxml.ns import qn

ZW = "\u200b"


def clean(s):
    return (s or "").replace(ZW, "").strip()


def para_text(el):
    return "".join(t.text or "" for t in el.iter(qn("w:t")))


def parse_token_table(table):
    """Return a list of token dicts from one sentence table."""
    rows = [[clean(c.text) for c in r.cells] for r in table.rows]
    n = len(rows)
    ncols = max(len(r) for r in rows)
    # Column 0 is the row-label column (◆ or blank). Data starts at column 1.
    glyph_row = rows[0]
    translit_row = rows[1] if n > 1 else [""] * ncols
    tags_row = rows[-1]
    # Vocalization sits between transliteration and tags when present.
    has_vocal = n >= 4
    vocal_row = rows[2] if has_vocal else [""] * ncols
    extra_rows = rows[3:-1] if n >= 5 else []

    tokens = []
    for c in range(1, ncols):
        g = glyph_row[c] if c < len(glyph_row) else ""
        tr = translit_row[c] if c < len(translit_row) else ""
        vo = vocal_row[c] if c < len(vocal_row) else ""
        tg = tags_row[c] if c < len(tags_row) else ""
        ex = [r[c] for r in extra_rows if c < len(r) and r[c]]
        if not any([g, tr, vo, tg]):
            continue
        tokens.append({
            "glyph": g,
            "translit": tr,
            "vocal": vo,
            "tags": tg,
            "extra": ex,
        })
    return tokens


def classify(text):
    t = text.strip()
    if t.startswith("⇒"):
        return "translation"
    if t.startswith("Vocabulary"):
        return "vocabulary"
    if t.upper().startswith("NOTE"):
        return "note"
    return "other"


def convert(src, dst):
    d = docx.Document(src)
    body = d.element.body
    front = []          # paragraphs before the first sentence
    sections = []
    current = None
    table_iter = iter(d.tables)
    warnings = []
    seen_section = False
    label_counts = {}

    for el in body.iterchildren():
        if el.tag == qn("w:tbl"):
            table = next(table_iter)
            if current is None:
                warnings.append("table without a preceding § heading")
                continue
            if current["tokens"] is not None:
                warnings.append(f"second table under {current['label']}")
                continue
            current["tokens"] = parse_token_table(table)
        elif el.tag == qn("w:p"):
            text = clean(para_text(el))
            if not text:
                continue
            m = re.match(r"^§\s*([0-9][0-9\-–]*)\s*:\s*(.*)$", text)
            if m:
                label_id = m.group(1).replace("–", "-")
                glyphs = m.group(2).strip()
                # The document sometimes repeats a sentence number (alternative
                # analyses of the same sentence). Keep every copy, with a unique id.
                n_seen = label_counts.get(label_id, 0) + 1
                label_counts[label_id] = n_seen
                uid = label_id if n_seen == 1 else f"{label_id}_v{n_seen}"
                current = {
                    "id": uid,
                    "label": f"§{label_id}",
                    "variant": n_seen,
                    "glyphs": glyphs,
                    "tokens": None,
                    "paragraphs": [],
                }
                sections.append(current)
                seen_section = True
                continue
            if not seen_section:
                front.append(text)
            elif current is not None:
                current["paragraphs"].append({"kind": classify(text), "text": text})

    # Sections without a table get an empty token list (and a warning)
    for s in sections:
        if s["tokens"] is None:
            warnings.append(f"{s['label']} has no table")
            s["tokens"] = []

    # Token ids
    for s in sections:
        for i, t in enumerate(s["tokens"]):
            t["id"] = f"{s['id']}.{i + 1}"

    out = {
        "meta": {
            "title": "The Shipwrecked Sailor",
            "subtitle": "Vocalized Middle Egyptian analysis",
            "source_file": src.split("/")[-1],
            "converted_on": date.today().isoformat(),
            "format_version": 1,
            "last_edited": None,
        },
        "front": front,
        "sections": sections,
    }
    with open(dst, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    n_tok = sum(len(s["tokens"]) for s in sections)
    n_voc = sum(1 for s in sections for t in s["tokens"] if t["vocal"])
    print(f"sections: {len(sections)}  tokens: {n_tok}  vocalized: {n_voc}")
    for w in warnings:
        print("WARNING:", w)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    convert(sys.argv[1], sys.argv[2])
