/* The Shipwrecked Sailor — vocalization workbench
 * Plain JavaScript, no build step. Data lives in data/shipwrecked.json.
 * Edits are kept in this browser (localStorage) until you click "Export JSON",
 * which downloads the full updated file to commit back to the repository.
 */
const LS_KEY = "shipwreck-workbench-v1";
const $ = (id) => document.getElementById(id);

let DATA = null;            // working copy (what you edit)
let ORIG = null;            // published copy (from the repo), used to show changes
const origTok = new Map();  // token id -> original token
const origSec = new Map();  // section id -> original section
const tokIndex = new Map(); // token id -> { tok, sec, card }
const secUI = new Map();    // section id -> { node, badge }
let saveT = null, searchT = null, toastT = null;

/* ---------- small helpers ---------- */

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === "class") n.className = v;
    else if (k === "value") n.value = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, "");
    else n.setAttribute(k, v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}

const clone = (o) => JSON.parse(JSON.stringify(o));

// lowercase and strip combining diacritics, so "ḏd" matches "dd"
const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function hasText(field, ql, qn) {
  if (!field) return false;
  return field.toLowerCase().includes(ql) || norm(field).includes(qn);
}

// grammatical atoms of a tag string, e.g. "NOUN:M.SG" -> ["NOUN", "M", "SG"]
function atoms(tags) {
  return (tags || "").toUpperCase().split(/[:+\/.\s]+/).filter(Boolean);
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), 4500);
}

/* ---------- change tracking ---------- */

function buildOrigIndex() {
  origTok.clear();
  origSec.clear();
  for (const s of ORIG.sections) {
    origSec.set(s.id, s);
    for (const t of s.tokens) origTok.set(t.id, t);
  }
}

function tokChanged(t) {
  const o = origTok.get(t.id);
  if (!o) return true;
  return (
    ["glyph", "translit", "vocal", "tags"].some((k) => (o[k] || "") !== (t[k] || "")) ||
    (o.extra || []).join("|") !== (t.extra || []).join("|")
  );
}

function computeChanges() {
  let n = 0;
  const seen = new Set();
  for (const s of DATA.sections) {
    const o = origSec.get(s.id);
    if (!o) n++;
    else {
      if (o.glyphs !== s.glyphs) n++;
      if (JSON.stringify(o.paragraphs) !== JSON.stringify(s.paragraphs)) n++;
    }
    for (const t of s.tokens) {
      seen.add(t.id);
      if (tokChanged(t)) n++;
    }
  }
  for (const id of origTok.keys()) if (!seen.has(id)) n++; // deleted forms
  return n;
}

function labelOf(s) {
  return s.variant > 1 ? `${s.label} (${s.variant})` : s.label;
}

function sectionStats(s) {
  const total = s.tokens.length;
  const done = s.tokens.filter((t) => t.vocal && t.vocal.trim()).length;
  return { total, done };
}

/* ---------- rendering the text ---------- */

function renderMain() {
  const root = $("text");
  root.replaceChildren();
  tokIndex.clear();
  secUI.clear();
  for (const s of DATA.sections) root.append(renderSection(s));
  refresh();
  runSearch();
}

function renderSection(s) {
  const node = el("section", { class: "sent", id: "sec-" + s.id });
  const badge = el("span", { class: "badge" });

  const glyph = el("input", {
    class: "glyph-line",
    value: s.glyphs,
    "aria-label": `Hieroglyphs of ${labelOf(s)}`,
  });
  glyph.addEventListener("input", (e) => {
    s.glyphs = e.target.value;
    refresh();
  });

  node.append(el("header", { class: "sent-head" }, el("span", { class: "lbl", title: s.variant > 1 ? "Repeated sentence number: alternative version" : "" }, labelOf(s)), glyph, badge));

  const tokWrap = el("div", { class: "tokens" });
  for (const t of s.tokens) tokWrap.append(renderToken(s, t));
  node.append(tokWrap);

  node.append(
    el(
      "button",
      {
        class: "add",
        onclick: () => {
          s.tokens.push({ id: nextTokId(s), glyph: "", translit: "", vocal: "", tags: "", extra: [] });
          rerenderSection(s);
          refresh();
        },
      },
      "+ add form"
    )
  );

  s.paragraphs.forEach((p) => node.append(renderPara(s, p)));

  node.append(
    el(
      "button",
      {
        class: "add",
        onclick: () => {
          s.paragraphs.push({ kind: "note", text: "" });
          rerenderSection(s);
          refresh();
        },
      },
      "+ add note"
    )
  );

  secUI.set(s.id, { node, badge });
  return node;
}

function renderToken(s, t) {
  const card = el("div", { class: "tok" });

  const del = el(
    "button",
    {
      class: "del",
      title: "Delete this form",
      "aria-label": "Delete this form",
      onclick: () => {
        if (!confirm("Delete this form from the sentence?")) return;
        s.tokens = s.tokens.filter((x) => x !== t);
        rerenderSection(s);
        refresh();
      },
    },
    "×"
  );

  const field = (cls, key, ph) => {
    const i = el("input", { class: cls, placeholder: ph, value: t[key] ?? "", "aria-label": ph });
    i.addEventListener("input", (e) => {
      t[key] = e.target.value;
      refresh();
    });
    return i;
  };

  const tg = field("f-tg", "tags", "tags");
  tg.setAttribute("list", "tag-list");

  const ex = el("input", {
    class: "f-ex",
    placeholder: "note line",
    value: (t.extra || []).join(" | "),
    "aria-label": "Extra line under this form (separate with |)",
  });
  ex.addEventListener("input", (e) => {
    t.extra = e.target.value.split("|").map((x) => x.trim()).filter(Boolean);
    refresh();
  });

  card.append(del, field("f-g", "glyph", "hieroglyphs"), field("f-tr", "translit", "transliteration"), field("f-vo", "vocal", "vocalization"), tg, ex);
  tokIndex.set(t.id, { tok: t, sec: s, card });
  return card;
}

function renderPara(s, p) {
  const label = { translation: "Translation", vocabulary: "Vocabulary", note: "Note" }[p.kind] || "Other";
  const ta = el("textarea", {
    rows: Math.min(8, Math.ceil((p.text || "").length / 110) + 1),
    "aria-label": `${label} for ${labelOf(s)}`,
  });
  ta.value = p.text || "";
  ta.addEventListener("input", (e) => {
    p.text = e.target.value;
    refresh();
  });
  return el("label", { class: "para " + p.kind }, el("span", { class: "pk" }, label), ta);
}

function nextTokId(s) {
  const pre = s.id + ".";
  let max = 0;
  const consider = (id) => {
    if (id.startsWith(pre)) {
      const n = parseInt(id.slice(pre.length), 10);
      if (!isNaN(n)) max = Math.max(max, n);
    }
  };
  for (const id of origTok.keys()) consider(id); // never reuse a deleted id
  for (const t of s.tokens) consider(t.id);
  return pre + (max + 1);
}

function rerenderSection(s) {
  const old = secUI.get(s.id)?.node;
  for (const [id, e] of [...tokIndex]) if (e.sec === s) tokIndex.delete(id);
  const neu = renderSection(s);
  if (old) old.replaceWith(neu);
  applyFilter();
}

/* ---------- refresh after any edit ---------- */

function refresh() {
  for (const e of tokIndex.values()) e.card.classList.toggle("changed", tokChanged(e.tok));
  for (const s of DATA.sections) {
    const ui = secUI.get(s.id);
    if (!ui) continue;
    const st = sectionStats(s);
    ui.badge.textContent = `${st.done}/${st.total} vocalized`;
    ui.node.dataset.status = st.total > 0 && st.done === st.total ? "done" : "todo";
  }
  applyFilter();
  updateProgress();
  queueSave();
  queueSearch();
}

function applyFilter() {
  const f = $("filter-status").value;
  for (const ui of secUI.values()) {
    const st = ui.node.dataset.status;
    ui.node.hidden = (f === "todo" && st !== "todo") || (f === "done" && st !== "done");
  }
}

function updateProgress() {
  let total = 0, done = 0;
  for (const s of DATA.sections) {
    const st = sectionStats(s);
    total += st.total;
    done += st.done;
  }
  const pct = total ? Math.round((100 * done) / total) : 0;
  $("progress-text").textContent = `${done} of ${total} forms vocalized (${pct}%)`;
  $("progress-bar").style.width = pct + "%";

  const changes = computeChanges();
  $("changes").textContent = changes ? `${changes} change${changes === 1 ? "" : "s"} since the published file` : "no changes";
  const status = $("status");
  status.hidden = changes === 0;
  status.textContent =
    `You have ${changes} unexported change${changes === 1 ? "" : "s"}. They are kept only in this browser ` +
    `until you click Export JSON and commit the downloaded file to data/shipwrecked.json in your repository.`;
}

function queueSave() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try {
      if (computeChanges() === 0) localStorage.removeItem(LS_KEY);
      else localStorage.setItem(LS_KEY, JSON.stringify(DATA));
    } catch (e) {
      console.warn("Could not store draft", e);
    }
  }, 400);
}

/* ---------- search ---------- */

function tokenMatches(t, raw, mode) {
  const ql = raw.toLowerCase(), qn = norm(raw);
  switch (mode) {
    case "translit":
      return hasText(t.translit, ql, qn);
    case "vocal":
      return hasText(t.vocal, ql, qn);
    case "glyph":
      return (t.glyph || "").includes(raw);
    case "tag": {
      const up = raw.toUpperCase().trim();
      return atoms(t.tags).includes(up) || (t.tags || "").toUpperCase().includes(up);
    }
    default:
      return (
        (t.glyph || "").includes(raw) ||
        hasText(t.translit, ql, qn) ||
        hasText(t.vocal, ql, qn) ||
        hasText(t.tags, ql, qn) ||
        (t.extra || []).some((x) => hasText(x, ql, qn))
      );
  }
}

function queueSearch() {
  clearTimeout(searchT);
  searchT = setTimeout(runSearch, 150);
}

function runSearch() {
  const raw = $("q").value.trim();
  const mode = $("mode").value;
  const inc = $("inc-text").checked;

  updateTagChips();

  for (const e of tokIndex.values()) e.card.classList.toggle("hit", !!raw && tokenMatches(e.tok, raw, mode));

  const sumEl = $("summary"), formsEl = $("forms"), sentEl = $("sentences");
  formsEl.replaceChildren();
  sentEl.replaceChildren();
  if (!raw) {
    sumEl.textContent = "Results";
    return;
  }

  const ql = raw.toLowerCase(), qn = norm(raw);
  const occ = [];
  const sentences = [];
  let textHitCount = 0;

  for (const s of DATA.sections) {
    const matched = new Set();
    for (const t of s.tokens) {
      if (tokenMatches(t, raw, mode)) {
        occ.push(t);
        matched.add(t.id);
      }
    }
    const textHits = inc ? s.paragraphs.filter((p) => hasText(p.text, ql, qn)) : [];
    textHitCount += textHits.length;
    if (matched.size || textHits.length) sentences.push({ s, matched, textHits });
  }

  const tokSentences = sentences.filter((x) => x.matched.size).length;
  let summary = `${occ.length} occurrence${occ.length === 1 ? "" : "s"} in ${tokSentences} sentence${tokSentences === 1 ? "" : "s"}`;
  if (inc && textHitCount) summary += ` · ${textHitCount} in translations & notes`;
  sumEl.textContent = summary;

  // group the occurrences by form (or by tag combination in tag mode)
  if (occ.length) {
    const groups = new Map();
    for (const t of occ) {
      const key = mode === "tag" ? t.tags || "—" : t.translit || "—";
      const g = groups.get(key) || { count: 0, sample: t };
      g.count++;
      groups.set(key, g);
    }
    const sorted = [...groups.entries()].sort((a, b) => b[1].count - a[1].count);
    for (const [key, g] of sorted) {
      const btn = el(
        "button",
        {
          class: "chip",
          title: `${g.sample.vocal || ""} ${g.sample.tags || ""}`.trim(),
          onclick: () => {
            if (mode === "tag") {
              $("mode").value = "tag";
              $("q").value = key;
            } else {
              $("mode").value = "translit";
              $("q").value = key;
            }
            runSearch();
          },
        },
        key,
        el("b", {}, String(g.count))
      );
      formsEl.append(btn);
    }
  }

  for (const { s, matched, textHits } of sentences) {
    const line = el(
      "div",
      { class: "hs-line" },
      s.tokens.map((t) =>
        el(
          "span",
          { class: "hs-tok" + (matched.has(t.id) ? " on" : "") },
          t.translit || "—",
          t.vocal ? el("small", { class: "vo" }, t.vocal) : null,
          t.tags ? el("small", {}, t.tags) : null
        )
      )
    );
    const translation = s.paragraphs.find((p) => p.kind === "translation");
    const block = el(
      "div",
      { class: "hs" },
      el(
        "button",
        { class: "hs-head", onclick: () => jumpTo(s.id) },
        el("span", { class: "lbl" }, labelOf(s)),
        el("span", { class: "hs-glyph" }, s.glyphs)
      ),
      line,
      translation ? el("div", { class: "hs-tr" }, translation.text) : null,
      textHits.map((p) => el("div", { class: "hs-tr" }, el("em", {}, p.kind + ": "), p.text))
    );
    sentEl.append(block);
  }
}

function updateTagChips() {
  const counts = new Map();
  const full = new Set();
  for (const s of DATA.sections)
    for (const t of s.tokens) {
      if (t.tags) full.add(t.tags);
      for (const a of atoms(t.tags)) counts.set(a, (counts.get(a) || 0) + 1);
    }

  const dl = $("tag-list");
  dl.replaceChildren(...[...full].sort().map((v) => el("option", { value: v })));

  const box = $("tag-chips");
  const mode = $("mode").value;
  const q = $("q").value.trim().toUpperCase();
  box.replaceChildren(
    ...[...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, n]) =>
        el(
          "button",
          {
            class: "chip" + (mode === "tag" && q === tag ? " active" : ""),
            onclick: () => {
              $("mode").value = "tag";
              $("q").value = tag;
              runSearch();
            },
          },
          tag,
          el("b", {}, String(n))
        )
      )
  );
}

/* ---------- navigation ---------- */

function jumpTo(sid) {
  const node = document.getElementById("sec-" + sid);
  if (!node) return;
  if (node.hidden) {
    $("filter-status").value = "all";
    applyFilter();
  }
  node.scrollIntoView({ behavior: "smooth", block: "start" });
  node.classList.add("flash");
  setTimeout(() => node.classList.remove("flash"), 1500);
}

function populateJump() {
  const sel = $("jump");
  for (const s of DATA.sections) sel.append(el("option", { value: s.id }, labelOf(s)));
  sel.addEventListener("change", (e) => {
    if (e.target.value) jumpTo(e.target.value);
    e.target.value = "";
  });
}

/* ---------- export / import / reset ---------- */

function exportJSON() {
  DATA.meta = DATA.meta || {};
  DATA.meta.last_edited = new Date().toISOString();
  const blob = new Blob([JSON.stringify(DATA, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: "shipwrecked.json" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Downloaded shipwrecked.json. Replace data/shipwrecked.json in your repository and commit it.");
}

function importJSON(e) {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const d = JSON.parse(reader.result);
      if (!Array.isArray(d.sections) || d.sections.some((s) => !Array.isArray(s.tokens))) throw new Error("not a workbench file");
      DATA = d;
      renderMain();
      queueSave();
      toast("Imported " + file.name);
    } catch (err) {
      toast("That file is not a valid workbench JSON file.");
    }
  };
  reader.readAsText(file);
}

function resetAll() {
  if (!confirm("Discard all edits in this browser and go back to the published file?")) return;
  DATA = clone(ORIG);
  try { localStorage.removeItem(LS_KEY); } catch (e) {}
  renderMain();
  toast("Edits discarded.");
}

/* ---------- start ---------- */

async function init() {
  const res = await fetch("data/shipwrecked.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  ORIG = await res.json();
  buildOrigIndex();

  let restored = false;
  try {
    const saved = localStorage.getItem(LS_KEY);
    if (saved) {
      const d = JSON.parse(saved);
      if (Array.isArray(d.sections)) {
        DATA = d;
        restored = true;
      }
    }
  } catch (e) {}
  if (!DATA) DATA = clone(ORIG);

  $("q").addEventListener("input", queueSearch);
  $("mode").addEventListener("change", runSearch);
  $("inc-text").addEventListener("change", runSearch);
  $("filter-status").addEventListener("change", applyFilter);
  $("btn-export").addEventListener("click", exportJSON);
  $("file-import").addEventListener("change", importJSON);
  $("btn-reset").addEventListener("click", resetAll);

  populateJump();
  renderMain();
  if (restored) toast("Restored your unexported edits from this browser.");
}

init().catch((err) => {
  console.error(err);
  $("text").textContent =
    "Could not load data/shipwrecked.json. Serve this folder with a web server (see README.md) " +
    "instead of opening index.html directly from disk.";
});
