#!/usr/bin/env python3
"""
Link attestations of the same word across the text.

Two forms are linked when all three agree:
  - the same transliteration,
  - exactly the same grammatical tags,
  - the same meaning, looked up in the vocabulary line of their own sentence.
Each linked group gets an id ("L1", "L2", ...) stored on every member as `lemma`.
Forms without a transliteration or without a vocabulary entry stay unlinked.

Nothing is filled in by default: forms you have not vocalized stay empty. Groups
with a single attested vocalization are listed as PENDING in the report; in the
website, "Apply to all" fills them. Groups with several different vocalizations
are linked and flagged as conflicts for you to resolve.

Usage:
    python3 tools/link_lemmas.py data/shipwrecked.json data/shipwrecked.json [report.txt] [--fill]
"""
import json
import os
import sys
from collections import OrderedDict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vocab import gkey, meaning_map  # noqa: E402

PLACEHOLDERS = {"", "—", "-"}


def link(data, fill=False):
    groups = OrderedDict()
    no_meaning = []
    for s in data["sections"]:
        mm = meaning_map(s["paragraphs"])
        for t in s["tokens"]:
            t["lemma"] = None
            tr, tg = t["translit"].strip(), t["tags"].strip()
            meaning = mm.get(gkey(t["glyph"]))
            if tr in PLACEHOLDERS:
                continue
            if meaning is None:
                no_meaning.append(f"{s['label']} {t['glyph']} {tr}")
                continue
            key = (tr, tg, " ".join(meaning.split()))
            groups.setdefault(key, []).append((s, t))

    report = []
    n_linked = n_filled = n_conflict = 0
    for i, ((tr, tg, meaning), members) in enumerate(groups.items(), start=1):
        lid = f"L{i}"
        for _, t in members:
            t["lemma"] = lid
        n_linked += len(members)
        vocs = [t["vocal"].strip() for _, t in members if t["vocal"].strip()]
        distinct = set(vocs)
        if len(distinct) == 1 and len(vocs) < len(members):
            v = vocs[0]
            for s, t in members:
                if not t["vocal"].strip():
                    if fill:
                        t["vocal"] = v
                        n_filled += 1
                    report.append(f"PENDING  {s['label']:<9} {tr}  {tg}  ({meaning})  group reads {v}")
        elif len(distinct) > 1:
            n_conflict += 1
            report.append(f"CONFLICT {tr}  {tg}  ({meaning})  variants: " + ", ".join(sorted(distinct)))
            for s, t in members:
                report.append(f"    {s['label']:<9} {t['glyph']:<12} {t['vocal'] or '(empty)'}")

    if no_meaning:
        report.append("")
        report.append("NO VOCABULARY ENTRY (not linked):")
        report += ["    " + x for x in no_meaning]

    data.setdefault("meta", {})["format_version"] = 3
    print(f"lemma groups: {len(groups)}  (linked forms: {n_linked})")
    print(f"forms without a vocabulary entry (unlinked): {len(no_meaning)}")
    print(f"empty forms filled: {n_filled}" + ("" if fill else " (fill off; see report)"))
    print(f"groups with conflicting vocalizations: {n_conflict}")
    return report


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    fill = "--fill" in sys.argv
    args = [a for a in sys.argv[1:] if a != "--fill"]
    with open(args[0], encoding="utf-8") as f:
        data = json.load(f)
    report = link(data, fill=fill)
    with open(args[1], "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    if len(args) > 2:
        with open(args[2], "w", encoding="utf-8") as f:
            f.write("\n".join(report) + "\n")
