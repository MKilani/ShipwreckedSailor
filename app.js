/* The Shipwrecked Sailor — vocalization workbench
 * Plain JavaScript, no build step. Data lives in data/shipwrecked.json and the
 * mode (editable or locked) in config.json.
 *
 * Each form is matched to its entry in its sentence's "Vocabulary:" line, which
 * gives its meaning. Forms with the same transliteration, the same grammatical
 * tags and the same meaning belong to one link group (they share a `lemma` id).
 * The groups are recomputed after every edit:
 *   - a form that no longer matches its group leaves it,
 *   - a form that matches another group joins it, and two unlinked forms that
 *     match each other form a new group.
 * Transliteration and vocalization of a linked form apply to its whole group.
 * Vocalizations are never overwritten by a join; differences are shown as conflicts.
 *
 * Edits stay in this browser (localStorage) until "Export JSON" downloads the file.
 */
const LS_KEY = "shipwreck-workbench-v1";
const $ = (id) => document.getElementById(id);
const FIELD_CLASS = { glyph: "f-g", translit: "f-tr", vocal: "f-vo" };
const PLACEHOLDERS = new Set(["", "—", "-"]);

let DATA = null;              // working copy
let ORIG = null;              // published copy from the repository
let LOCKED = false;           // read-only mode from config.json
const origTok = new Map();    // token id -> original token
const origSec = new Map();    // section id -> original section
const tokIndex = new Map();   // token id -> { tok, sec, card, foot, gl }
const secUI = new Map();      // section id -> { node, badge }
const lemmaIndex = new Map(); // lemma id -> tokens in document order
const SEC_OF = new Map();     // token id -> its sentence
const MEAN = new Map();       // token id -> meaning from the vocabulary (or null)
let saveT = null, searchT = null, toastT = null;

/* ---------- helpers ---------- */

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

// in locked mode, every input is read-only
const ro = (node) => {
  if (LOCKED) node.readOnly = true;
  return node;
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function hasText(field, ql, qn) {
  if (!field) return false;
  return field.toLowerCase().includes(ql) || norm(field).includes(qn);
}

function atoms(tags) {
  return (tags || "").toUpperCase().split(/[:+\/.\s]+/).filter(Boolean);
}

function labelOf(s) {
  return s.variant > 1 ? `${s.label} (${s.variant})` : s.label;
}

function sectionStats(s) {
  const total = s.tokens.length;
  const done = s.tokens.filter((t) => t.vocal && t.vocal.trim()).length;
  return { total, done };
}

function allTokens() {
  const out = [];
  for (const s of DATA.sections) for (const t of s.tokens) out.push(t);
  return out;
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), 4500);
}

/* ---------- vocabulary: glyph -> meaning ---------- */

// Same rules as tools/vocab.py
const gkey = (s) => (s || "").replace(/[\s\u200b\u200c\u200d\ufeff]/g, "");

function parseVocab(text) {
  const body = (text || "").replace(/^\s*Vocabulary\s*:\s*/, "");
  const out = [];
  for (const chunk0 of body.split(/\s;\s*/)) {
    const chunk = chunk0.trim().replace(/^;+|;+$/g, "").trim();
    const i = chunk.indexOf(" = ");
    if (!chunk || i < 0) continue;
    out.push([chunk.slice(0, i).trim(), chunk.slice(i + 3).trim()]);
  }
  return out;
}

function vocabMap(s) {
  const m = new Map();
  for (const p of s.paragraphs)
    if (p.kind === "vocabulary")
      for (const [g, mean] of parseVocab(p.text)) if (!m.has(gkey(g))) m.set(gkey(g), mean);
  return m;
}

function buildMeanings() {
  MEAN.clear();
  for (const s of DATA.sections) {
    const m = vocabMap(s);
    for (const t of s.tokens) MEAN.set(t.id, m.get(gkey(t.glyph)) ?? null);
  }
}

const meaningOf = (t) => MEAN.get(t.id) ?? null;
const isLinkable = (t) => !PLACEHOLDERS.has((t.translit || "").trim());

// The identity a link requires: transliteration + tags + meaning
function keyOf(t) {
  const m = meaningOf(t);
  if (!isLinkable(t) || !m) return null;
  return [t.translit.trim(), (t.tags || "").trim(), m.trim().replace(/\s+/g, " ")].join("\u0001");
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
  for (const id of origTok.keys()) if (!seen.has(id)) n++;
  const present = new Set(DATA.sections.map((s) => s.id));
  for (const id of origSec.keys()) if (!present.has(id)) n++; // removed by a merge
  return n;
}

/* ---------- link groups ---------- */

function newLemmaId() {
  let max = 0;
  const consider = (id) => {
    const m = /^L(\d+)$/.exec(id || "");
    if (m) max = Math.max(max, +m[1]);
  };
  for (const t of origTok.values()) consider(t.lemma);
  for (const t of allTokens()) consider(t.lemma);
  return "L" + (max + 1);
}

// Recompute every link group from the three values. A group keeps its id when
// most of its members already had that id; the ids never collide.
function reconcile() {
  const byKey = new Map();
  const order = new Map();
  for (const t of allTokens()) {
    const k = keyOf(t);
    if (!k) {
      t.lemma = null;
      continue;
    }
    if (!byKey.has(k)) {
      byKey.set(k, []);
      order.set(k, order.size);
    }
    byKey.get(k).push(t);
  }

  const pairs = [];
  for (const [k, mem] of byKey) {
    const cnt = new Map();
    for (const t of mem) if (t.lemma) cnt.set(t.lemma, (cnt.get(t.lemma) || 0) + 1);
    for (const [L, c] of cnt) pairs.push({ c, k, L, o: order.get(k) });
  }
  pairs.sort((a, b) => b.c - a.c || a.o - b.o);

  const keyLemma = new Map(), claimed = new Set();
  for (const p of pairs) {
    if (keyLemma.has(p.k) || claimed.has(p.L)) continue;
    keyLemma.set(p.k, p.L);
    claimed.add(p.L);
  }
  for (const [k, mem] of byKey) {
    const L = keyLemma.get(k) || newLemmaId();
    for (const t of mem) t.lemma = L;
  }
}

function buildLemmaIndex() {
  lemmaIndex.clear();
  SEC_OF.clear();
  for (const s of DATA.sections)
    for (const t of s.tokens) {
      SEC_OF.set(t.id, s);
      if (t.lemma) {
        if (!lemmaIndex.has(t.lemma)) lemmaIndex.set(t.lemma, []);
        lemmaIndex.get(t.lemma).push(t);
      }
    }
}

// the other forms in the same link group, as a comparable list of ids
function mates(t) {
  if (!t.lemma) return [];
  return allTokens().filter((x) => x.lemma === t.lemma && x !== t).map((x) => x.id).sort();
}

function groupConflict(members) {
  return new Set(members.map((m) => (m.vocal || "").trim()).filter(Boolean)).size > 1;
}

// Write a field on a token and update its input on screen (no propagation)
function setField(t, key, v) {
  t[key] = v;
  const e = tokIndex.get(t.id);
  if (e) {
    const inp = e.card.querySelector("." + FIELD_CLASS[key]);
    if (inp && inp.value !== v) inp.value = v;
  }
}

// Transliteration and vocalization of a linked form apply to its whole group
function propagate(t, key, v) {
  if (!t.lemma) return;
  for (const m of lemmaIndex.get(t.lemma) || []) if (m !== t) setField(m, key, v);
}

const UNLINK_MSG = "This form no longer matches its link group (transliteration, tags or meaning differ), so it has left the group.";

// Tell the user when an edit made a form join or leave a group
function reportMembership(t, before) {
  const after = mates(t);
  if (before.join() === after.join()) return;
  if (after.length) toast(`Linked with ${after.length} other form${after.length === 1 ? "" : "s"}: same transliteration, tags and meaning.`);
  else if (before.length) toast(UNLINK_MSG);
}

function applyAll(lid, key, v) {
  if (LOCKED) return;
  for (const m of lemmaIndex.get(lid) || []) setField(m, key, v);
  refresh();
  if ($("dlg").open) renderGroup(lid);
}

function updateFooter(e) {
  const t = e.tok;
  e.card.classList.toggle("linked", !!t.lemma);
  e.foot.replaceChildren();
  if (!keyOf(t)) {
    e.foot.append(el("span", { class: "lk-none", title: "No transliteration or vocabulary entry, so it cannot be linked" }, "no link"));
    return;
  }
  const lid = t.lemma;
  const mem = lemmaIndex.get(lid) || [];
  if (mem.length < 2) {
    e.foot.append(el("span", { class: "lk-none", title: "No other form has the same transliteration, tags and meaning yet" }, "alone"));
    return;
  }
  const conflict = groupConflict(mem);
  e.foot.append(
    el(
      "button",
      {
        class: "lk-badge" + (conflict ? " warn" : ""),
        title: conflict
          ? "Linked forms have different vocalizations: click to choose one"
          : "Linked forms: click to see them together",
        onclick: () => renderGroup(lid, true),
      },
      `⇄ ${mem.length}` + (conflict ? " ⚠" : "")
    )
  );
}

/* ---------- group dialog ---------- */

function dialog(title, nodes) {
  const d = $("dlg");
  $("dlg-body").replaceChildren(
    el("h2", {}, title),
    ...nodes.filter(Boolean),
    el("div", { class: "dlg-foot" }, el("button", { onclick: () => d.close() }, "Close"))
  );
  if (!d.open) d.showModal();
}

function renderGroup(lid, open = false) {
  const mem = lemmaIndex.get(lid) || [];
  if (!mem.length) {
    $("dlg").close();
    return;
  }
  const head = mem[0];
  const counts = new Map();
  for (const m of mem) {
    const v = (m.vocal || "").trim();
    if (v) counts.set(v, (counts.get(v) || 0) + 1);
  }
  const variants = [...counts.entries()].sort((a, b) => b[1] - a[1]);

  const intro = el(
    "p",
    {},
    `${mem.length} attestation${mem.length === 1 ? "" : "s"} of ${head.translit} (${head.tags || "—"}) meaning “${meaningOf(head)}”. ` +
      (LOCKED ? "" : "Transliteration and vocalization changed on any of them apply to all.")
  );
  const conflictNote =
    variants.length > 1
      ? el("p", { class: "warn-text" }, "⚠ These forms have different vocalizations." + (LOCKED ? "" : " Choose one to apply to all, or edit each one."))
      : null;
  const variantChips = variants.length
    ? el(
        "div",
        { class: "chips" },
        variants.map(([v, n]) =>
          el(
            "button",
            { class: "chip", title: LOCKED ? v : "Apply to all", onclick: LOCKED ? null : () => applyAll(lid, "vocal", v) },
            v,
            el("b", {}, String(n))
          )
        )
      )
    : null;

  const applyRow = LOCKED
    ? null
    : (() => {
        const allInput = el("input", { placeholder: "vocalization for all", "aria-label": "Vocalization for all linked forms" });
        const applyBtn = el("button", { onclick: () => allInput.value.trim() && applyAll(lid, "vocal", allInput.value.trim()) }, "Apply to all");
        return el("div", { class: "apply-row" }, allInput, applyBtn);
      })();

  const rows = mem.map((m) => {
    const sec = SEC_OF.get(m.id);
    const vin = ro(el("input", { value: m.vocal || "", placeholder: "(no vocalization)", "aria-label": "Vocalization of this form" }));
    vin.addEventListener("change", () => applyAll(lid, "vocal", vin.value.trim()));
    return el(
      "div",
      { class: "dlg-inst" },
      el("div", { class: "gl-row" }, el("span", { class: "gl-g" }, m.glyph), el("span", { class: "gl-t" }, m.translit), vin),
      sec ? attestationBlock(m, sec, false) : null
    );
  });

  if (open || $("dlg").open)
    dialog(`${head.translit} · ${head.tags || ""}`, [
      intro,
      conflictNote,
      variantChips,
      applyRow,
      el("h4", {}, "Attestations"),
      el("div", { class: "dlg-scroll" }, rows),
    ]);
}

/* ---------- meaning window ---------- */

// An attestation shown with its whole sentence: transliterations, vocalizations, translation
function attestationBlock(inst, sec, here) {
  const translation = sec.paragraphs.find((p) => p.kind === "translation");
  return el(
    "div",
    { class: "pop-inst" + (here ? " here" : "") },
    el(
      "div",
      { class: "pop-inst-head" },
      el("button", { class: "lk-badge", onclick: () => { closePop(); $("dlg").close(); jumpTo(sec.id); } }, labelOf(sec)),
      here ? el("span", { class: "pop-here" }, "this form") : null,
      el("span", { class: "pop-inst-g" }, sec.glyphs)
    ),
    el(
      "div",
      { class: "pop-verse" },
      sec.tokens.map((x) =>
        el("span", { class: "pop-tok" + (x === inst ? " on" : "") }, x.translit || "—", el("small", {}, x.vocal || "·"))
      )
    ),
    translation ? el("div", { class: "pop-tr-line" }, translation.text) : null
  );
}

function openPop(t, anchor, s) {
  const pop = $("pop");
  const m = meaningOf(t);
  const instances = t.lemma ? lemmaIndex.get(t.lemma) || [t] : [t];
  const others = instances.length - 1;
  const linkText = !keyOf(t)
    ? "Cannot be linked: no transliteration or vocabulary entry."
    : others
      ? `${instances.length} attestations of this form (same transliteration, tags and meaning).`
      : "Only attestation: no other form has the same transliteration, tags and meaning.";

  const blocks = instances.map((inst) => attestationBlock(inst, SEC_OF.get(inst.id) || s, inst === t));

  const parts = [
    el(
      "div",
      { class: "pop-head" },
      el("span", { class: "pop-g" }, t.glyph || "∅"),
      el("div", {}, el("div", { class: "pop-tr" }, t.translit || "—"), el("div", { class: "pop-vo" }, t.vocal || "(not vocalized)"))
    ),
    el("div", { class: "pop-meaning" }, m || "No vocabulary entry for this form in its sentence."),
    el("div", { class: "pop-tags" }, t.tags || "—"),
    el("div", { class: "pop-link" }, linkText),
  ];
  if (instances.length > 1) parts.push(el("h4", {}, "Attestations"), ...blocks);
  if (t.lemma && instances.length > 1)
    parts.push(el("div", { class: "pop-actions" }, el("button", { onclick: () => { closePop(); renderGroup(t.lemma, true); } }, "Edit as group")));
  pop.replaceChildren(...parts);
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  let top = r.bottom + 6;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
  const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
  pop.style.top = top + "px";
  pop.style.left = left + "px";
}

function closePop() {
  $("pop").hidden = true;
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

  const glyph = ro(el("input", { class: "glyph-line", value: s.glyphs, "aria-label": `Hieroglyphs of ${labelOf(s)}` }));
  glyph.addEventListener("input", (e) => {
    s.glyphs = e.target.value;
    refresh();
  });

  const nxt = DATA.sections[DATA.sections.indexOf(s) + 1];
  node.append(
    el(
      "header",
      { class: "sent-head" },
      el("span", { class: "lbl", title: s.variant > 1 ? "Repeated sentence number: alternative version" : "" }, labelOf(s)),
      glyph,
      badge,
      nxt
        ? el("button", { class: "struct", title: "Merge this verse with the next one", onclick: () => mergeWithNext(s) }, `merge with ${nxt.label} ⤵`)
        : null
    )
  );

  const tokWrap = el("div", { class: "tokens" });
  for (const t of s.tokens) tokWrap.append(renderToken(s, t));
  node.append(tokWrap);

  node.append(
    el(
      "button",
      {
        class: "add",
        onclick: () => {
          s.tokens.push({ id: nextTokId(s), glyph: "", translit: "", vocal: "", tags: "", extra: [], lemma: null });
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

  const cut = el(
    "button",
    {
      class: "cut struct",
      title: "Start a new verse at this form (the form and the ones after it move to a new verse)",
      "aria-label": "Split the verse before this form",
      onclick: () => splitBefore(s, s.tokens.indexOf(t)),
    },
    "✂"
  );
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
    const i = ro(el("input", { class: cls, placeholder: ph, value: t[key] ?? "", "aria-label": ph }));
    i.addEventListener("input", (e) => {
      const v = e.target.value;
      const before = mates(t);
      if (key === "tags") {
        t.tags = v;
      } else if (key === "glyph") {
        t.glyph = v;
        buildMeanings();
      } else if (key === "translit") {
        propagate(t, "translit", v);
        t.translit = v;
      } else {
        propagate(t, "vocal", v);
        t.vocal = v;
      }
      refresh();
      reportMembership(t, before);
    });
    return i;
  };

  const tg = field("f-tg", "tags", "tags");
  tg.setAttribute("list", "tag-list");

  const gl = el("button", { class: "gl", "data-pop": "", onclick: (e) => openPop(t, e.currentTarget, s) });

  const ex = ro(
    el("input", {
      class: "f-ex",
      placeholder: "note line",
      value: (t.extra || []).join(" | "),
      "aria-label": "Extra line under this form (separate with |)",
    })
  );
  ex.addEventListener("input", (e) => {
    t.extra = e.target.value.split("|").map((x) => x.trim()).filter(Boolean);
    refresh();
  });

  const foot = el("div", { class: "lk" });
  card.append(del, cut, field("f-g", "glyph", "hieroglyphs"), field("f-tr", "translit", "transliteration"), field("f-vo", "vocal", "vocalization"), gl, tg, ex, foot);
  tokIndex.set(t.id, { tok: t, sec: s, card, foot, gl });
  return card;
}

function renderPara(s, p) {
  const label = { translation: "Translation", vocabulary: "Vocabulary", note: "Note" }[p.kind] || "Other";
  const ta = ro(el("textarea", { rows: Math.min(8, Math.ceil((p.text || "").length / 110) + 1), "aria-label": `${label} for ${labelOf(s)}` }));
  ta.value = p.text || "";
  ta.addEventListener("input", (e) => {
    p.text = e.target.value;
    // a changed vocabulary line can change meanings, so the links of this sentence are recomputed
    const before = new Map(s.tokens.map((t) => [t.id, mates(t).join()]));
    buildMeanings();
    reconcile();
    refresh();
    const changed = s.tokens.filter((t) => mates(t).join() !== before.get(t.id)).length;
    if (changed) toast(`${changed} form${changed === 1 ? "" : "s"} in this sentence changed link group, because the meaning changed.`);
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
  for (const id of origTok.keys()) consider(id);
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
  buildMeanings();
  reconcile();
  buildLemmaIndex();
  if (!$("stress-panel").hidden) renderStress();
  for (const e of tokIndex.values()) {
    e.card.classList.toggle("changed", tokChanged(e.tok));
    updateFooter(e);
    const m = meaningOf(e.tok);
    e.gl.textContent = m || "no vocabulary entry";
    e.gl.title = m ? "Meaning: " + m : "No vocabulary entry for this form in its sentence";
    e.gl.classList.toggle("none", !m);
  }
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
  $("changes").textContent = LOCKED ? "" : changes ? `${changes} change${changes === 1 ? "" : "s"} since the published file` : "no changes";
  const status = $("status");
  status.hidden = LOCKED || changes === 0;
  status.textContent =
    `You have ${changes} unexported change${changes === 1 ? "" : "s"}. They are kept only in this browser ` +
    `until you click Export JSON and commit the downloaded file to data/shipwrecked.json in your repository.`;
}

function queueSave() {
  if (LOCKED) return;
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
        hasText(meaningOf(t), ql, qn) ||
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

  if (occ.length) {
    const groups = new Map();
    for (const t of occ) {
      const key = mode === "tag" ? t.tags || "—" : t.translit || "—";
      const g = groups.get(key) || { count: 0, sample: t };
      g.count++;
      groups.set(key, g);
    }
    for (const [key, g] of [...groups.entries()].sort((a, b) => b[1].count - a[1].count)) {
      formsEl.append(
        el(
          "button",
          {
            class: "chip",
            title: `${g.sample.vocal || ""} ${g.sample.tags || ""}`.trim(),
            onclick: () => {
              $("mode").value = mode === "tag" ? "tag" : "translit";
              $("q").value = key;
              runSearch();
            },
          },
          key,
          el("b", {}, String(g.count))
        )
      );
    }
  }

  for (const { s, matched, textHits } of sentences) {
    const line = el(
      "div",
      { class: "hs-line" },
      s.tokens.map((t) =>
        el(
          "span",
          { class: "hs-tok" + (matched.has(t.id) ? " on" : ""), "data-pop": "", title: meaningOf(t) || "", onclick: (e) => openPop(t, e.currentTarget, s) },
          t.translit || "—",
          t.vocal ? el("small", { class: "vo" }, t.vocal) : null,
          t.tags ? el("small", {}, t.tags) : null
        )
      )
    );
    const translation = s.paragraphs.find((p) => p.kind === "translation");
    sentEl.append(
      el(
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
      )
    );
  }
}

function updateTagChips() {
  const counts = new Map();
  const full = new Set();
  for (const t of allTokens()) {
    if (t.tags) full.add(t.tags);
    for (const a of atoms(t.tags)) counts.set(a, (counts.get(a) || 0) + 1);
  }
  $("tag-list").replaceChildren(...[...full].sort().map((v) => el("option", { value: v })));

  const mode = $("mode").value;
  const q = $("q").value.trim().toUpperCase();
  $("tag-chips").replaceChildren(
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

/* ---------- split and merge verses ---------- */

function uniqueSectionId(base) {
  const ids = new Set(DATA.sections.map((s) => s.id));
  let n = 1;
  while (ids.has(`${base}_s${n}`)) n++;
  return `${base}_s${n}`;
}

// split before token index idx: the form and all later forms go to a new verse
function splitBefore(s, idx) {
  if (LOCKED || idx <= 0 || idx >= s.tokens.length) return;
  const kept = s.tokens.slice(0, idx);
  const moved = s.tokens.slice(idx);
  const keptG = new Set(kept.map((t) => gkey(t.glyph)));
  const movedG = new Set(moved.map((t) => gkey(t.glyph)));

  // vocabulary entries follow their forms; an entry used by both parts is copied to both
  const firstParas = [], secondParas = [];
  for (const p of s.paragraphs) {
    if (p.kind !== "vocabulary") {
      firstParas.push(p);
      continue;
    }
    const a = [], b = [];
    for (const [g, mean] of parseVocab(p.text)) {
      const k = gkey(g);
      if (movedG.has(k) && !keptG.has(k)) b.push([g, mean]);
      else if (keptG.has(k) && !movedG.has(k)) a.push([g, mean]);
      else if (keptG.has(k) && movedG.has(k)) { a.push([g, mean]); b.push([g, mean]); }
      else a.push([g, mean]);
    }
    const line = (list) => "Vocabulary: " + list.map(([g, mean]) => `${g} = ${mean}`).join(" ;  ") + " ;";
    if (a.length) firstParas.push({ kind: "vocabulary", text: line(a) });
    if (b.length) secondParas.push({ kind: "vocabulary", text: line(b) });
  }
  // a translation for the new verse is still to be written
  secondParas.unshift({ kind: "translation", text: "⇒ " });

  const k = DATA.sections.filter((x) => x.label.startsWith(s.label + ".")).length + 2;
  const next = {
    id: uniqueSectionId(s.id),
    label: `${s.label}.${k}`,
    variant: 1,
    glyphs: moved.map((t) => t.glyph).join(""),
    tokens: moved,
    paragraphs: secondParas,
  };
  s.tokens = kept;
  s.glyphs = kept.map((t) => t.glyph).join("");
  s.paragraphs = firstParas;
  DATA.sections.splice(DATA.sections.indexOf(s) + 1, 0, next);
  structureChanged(next.id);
  toast(`Split: ${labelOf(s)} keeps ${kept.length} forms, ${next.label} has ${moved.length}.`);
}

// merge a verse with the one after it (the first verse keeps its id and label)
function mergeWithNext(s) {
  if (LOCKED) return;
  const i = DATA.sections.indexOf(s);
  const nxt = DATA.sections[i + 1];
  if (!nxt) return;
  s.tokens = s.tokens.concat(nxt.tokens);
  s.glyphs = [s.glyphs, nxt.glyphs].filter(Boolean).join(" ");
  s.paragraphs = s.paragraphs.concat(nxt.paragraphs);
  DATA.sections.splice(i + 1, 1);
  structureChanged(s.id);
  toast(`Merged ${labelOf(s)} with ${nxt.label}.`);
}

function structureChanged(focusId) {
  renderMain();
  fillJump();
  if (focusId) jumpTo(focusId);
  queueSave();
}

/* ---------- stress panel ---------- */

// stressed syllables = combining acute accents (U+0301) in the vocalization
const stressOf = (v) => (v || "").normalize("NFD").split("\u0301").length - 1;

function showStress(on) {
  $("search-panel").hidden = on;
  $("stress-panel").hidden = !on;
  $("btn-stress").textContent = on ? "Search panel" : "Stress count";
  if (on) renderStress();
}

function renderStress() {
  const rows = DATA.sections.map((s, i) => {
    const n = s.tokens.reduce((sum, t) => sum + stressOf(t.vocal), 0);
    const unvocalized = s.tokens.filter((t) => !(t.vocal || "").trim()).length;
    return el(
      "button",
      { class: "stress-row", onclick: () => jumpTo(s.id), title: "Show this verse" },
      el("span", { class: "stress-i" }, String(i + 1)),
      el("span", { class: "lbl" }, labelOf(s)),
      el("span", { class: "stress-g" }, s.glyphs),
      unvocalized ? el("span", { class: "stress-u", title: "forms without vocalization" }, `${unvocalized} open`) : null,
      el("span", { class: "stress-n", title: "stressed syllables" }, String(n)),
      el("span", { class: "stress-bar", style: `width:${Math.min(n, 12) * 6}px` })
    );
  });
  const total = DATA.sections.reduce((sum, s) => sum + s.tokens.reduce((a, t) => a + stressOf(t.vocal), 0), 0);
  $("stress-panel").replaceChildren(
    el("h3", {}, "Stressed syllables per verse"),
    el("p", { class: "stress-sum" }, `${total} stressed syllables in ${DATA.sections.length} verses (marked ́ in the vocalization). “open” = forms still without vocalization.`),
    el("div", { class: "stress-list" }, rows),
    el("button", { class: "stress-back", onclick: () => showStress(false) }, "← Back to search")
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

function fillJump() {
  $("jump").replaceChildren(
    el("option", { value: "" }, "choose a sentence…"),
    ...DATA.sections.map((s) => el("option", { value: s.id }, labelOf(s)))
  );
}

function populateJump() {
  fillJump();
  $("jump").addEventListener("change", (e) => {
    if (e.target.value) jumpTo(e.target.value);
    e.target.value = "";
  });
}

/* ---------- export / import / reset (editable mode only) ---------- */

function exportJSON() {
  if (LOCKED) return;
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
  if (LOCKED) return;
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
  if (LOCKED) return;
  if (!confirm("Discard all edits in this browser and go back to the published file?")) return;
  DATA = clone(ORIG);
  try { localStorage.removeItem(LS_KEY); } catch (e) {}
  renderMain();
  toast("Edits discarded.");
}

/* ---------- start ---------- */

async function loadConfig() {
  try {
    const r = await fetch("config.json", { cache: "no-cache" });
    if (!r.ok) return "editable";
    const c = await r.json();
    return c.mode === "locked" ? "locked" : "editable";
  } catch (e) {
    return "editable";
  }
}

async function init() {
  LOCKED = (await loadConfig()) === "locked";
  document.body.classList.toggle("locked", LOCKED);
  $("mode-note").textContent = LOCKED ? "· read-only" : "";

  const res = await fetch("data/shipwrecked.json", { cache: "no-cache" });
  if (!res.ok) throw new Error("HTTP " + res.status);
  ORIG = await res.json();
  buildOrigIndex();

  let restored = false;
  if (!LOCKED) {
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
  }
  if (!DATA) DATA = clone(ORIG);

  $("q").addEventListener("input", queueSearch);
  $("mode").addEventListener("change", runSearch);
  $("inc-text").addEventListener("change", runSearch);
  $("filter-status").addEventListener("change", applyFilter);
  $("btn-export").addEventListener("click", exportJSON);
  $("file-import").addEventListener("change", importJSON);
  $("btn-reset").addEventListener("click", resetAll);
  $("btn-stress").addEventListener("click", () => showStress($("stress-panel").hidden));
  $("dlg").addEventListener("click", (e) => {
    if (e.target === $("dlg")) $("dlg").close();
  });

  document.addEventListener("mousedown", (e) => {
    if (!$("pop").hidden && !$("pop").contains(e.target) && !e.target.closest("[data-pop]")) closePop();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePop();
  });
  window.addEventListener("scroll", closePop, { passive: true });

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
