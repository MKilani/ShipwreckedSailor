"""Parse the 'Vocabulary:' lines of a section into glyph -> meaning entries."""
import re

ZW = re.compile(r"[\u200b\u200c\u200d\ufeff\s]")


def gkey(s):
    """Normalized glyph key: no spaces or zero-width characters."""
    return ZW.sub("", s or "")


def parse_vocab(text):
    """Return a list of (glyph_text, meaning) pairs from one vocabulary line."""
    body = re.sub(r"^\s*Vocabulary\s*:\s*", "", text or "")
    entries = []
    for chunk in re.split(r"\s;\s*", body):
        chunk = chunk.strip().strip(";").strip()
        if not chunk or " = " not in chunk:
            continue
        g, m = chunk.split(" = ", 1)
        entries.append((g.strip(), m.strip()))
    return entries


def meaning_map(paragraphs):
    """Map normalized glyph -> meaning for a section's vocabulary paragraphs."""
    out = {}
    for p in paragraphs:
        if p.get("kind") != "vocabulary":
            continue
        for g, m in parse_vocab(p["text"]):
            out.setdefault(gkey(g), m)
    return out
