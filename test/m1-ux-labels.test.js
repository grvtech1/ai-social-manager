// M1 Lane C — C1 Part 1: English labels (all Hinglish converted to English).
// Static analysis: reads source files and asserts every label is plain English.
// No server or DB needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const studioSrc  = fs.readFileSync(path.join(root, 'public/js/views/studio.js'), 'utf8');
const libSrc     = fs.readFileSync(path.join(root, 'public/js/lib.js'), 'utf8');
const stringsSrc = fs.readFileSync(path.join(root, 'public/js/strings.js'), 'utf8');
const indexHtml  = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const appSrc     = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');

// ── Helper: parse the first JS object literal after a given const name ─────────
// Returns the raw JSON-like string between the outermost { }.
function extractConst(src, name) {
  const re = new RegExp(`(?:const|export const)\\s+${name}\\s*=\\s*Object\\.freeze\\(\\{`);
  const m = re.exec(src);
  if (!m) return null;
  let depth = 0;
  let i = m.index + m[0].length - 1; // points at opening {
  const start = i;
  while (i < src.length) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
    i++;
  }
  return null;
}

// Parse all key:value string pairs from a frozen object literal
function parseStringPairs(literal) {
  const pairs = {};
  const re = /(\w+)\s*:\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(literal)) !== null) pairs[m[1]] = m[2];
  return pairs;
}

// ── A8.1: NEXT_BUTTON — every action key has a plain English label ────────────

const NEXT_BUTTON_LITERAL = extractConst(stringsSrc, 'NEXT_BUTTON');
assert.ok(NEXT_BUTTON_LITERAL, 'NEXT_BUTTON const not found in strings.js');
const NEXT_BUTTON = parseStringPairs(NEXT_BUTTON_LITERAL);

// All keys that existed before the change must still be present
const REQUIRED_KEYS = ['record', 'approve', 'fix', 'export', 'publish', 'manual', 'numbers',
  'regen', 'qc', 'render', 'script', 'connections', 'posts', 'operations', 'setup', 'edit',
  'aiedit_waiting'];

test('NEXT_BUTTON: all required keys are present', () => {
  for (const key of REQUIRED_KEYS) {
    assert.ok(key in NEXT_BUTTON, `NEXT_BUTTON missing key: ${key}`);
  }
});

test('NEXT_BUTTON: every label is plain English (not Hinglish)', () => {
  const HINGLISH_RE = /[ऀ-ॿ]|karo|daalo|dekho|banao|chalao|taiyaar|faisla/i;
  const PLAIN_RE = /^[A-Za-z0-9 &\/.→]+$/;
  for (const [key, label] of Object.entries(NEXT_BUTTON)) {
    assert.ok(
      PLAIN_RE.test(label),
      `NEXT_BUTTON['${key}'] = '${label}' contains non-English characters`,
    );
    assert.ok(
      !HINGLISH_RE.test(label),
      `NEXT_BUTTON['${key}'] = '${label}' contains Hinglish — should be plain English`,
    );
  }
});

test('NEXT_BUTTON: specific English labels for key actions', () => {
  assert.ok(NEXT_BUTTON.record?.includes('Upload'),      'record label should mention Upload');
  assert.ok(NEXT_BUTTON.approve?.includes('approve') || NEXT_BUTTON.approve?.includes('Watch'), 'approve label present');
  assert.ok(NEXT_BUTTON.script?.includes('script') || NEXT_BUTTON.script?.includes('Script'), 'script label present');
  assert.ok(NEXT_BUTTON.aiedit_waiting, 'aiedit_waiting label present');
  assert.ok(NEXT_BUTTON.render?.length > 0, 'render label is set');
  assert.ok(NEXT_BUTTON.qc?.includes('quality') || NEXT_BUTTON.qc?.includes('check') || NEXT_BUTTON.qc?.includes('Check'), 'qc label mentions check');
  assert.ok(NEXT_BUTTON.publish?.includes('Publish') || NEXT_BUTTON.publish?.includes('publish'), 'publish label present');
});

// ── A8.2: Studio tab names ─────────────────────────────────────────────────────

test('studio tab names: Full AI → AI voice video (via STUDIO.tabFullAi)', () => {
  assert.ok(!studioSrc.includes("'Poori AI video'"),    "old tab name 'Poori AI video' still present");
  assert.ok(!studioSrc.includes("'Full AI'"),           "literal 'Full AI' still in studio.js — use STUDIO.tabFullAi");
  assert.ok(studioSrc.includes('STUDIO.tabFullAi'),     "studio.js should reference STUDIO.tabFullAi");
  assert.ok(stringsSrc.includes("tabFullAi: 'AI voice video'"), "strings.js tabFullAi should be 'AI voice video'");
});

test('studio tab names: AI Edit → Record & prepare takes (via STUDIO.tabAiEdit)', () => {
  assert.ok(!studioSrc.includes("'AI Edit'"),           "literal 'AI Edit' still in studio.js — use STUDIO.tabAiEdit");
  assert.ok(studioSrc.includes('STUDIO.tabAiEdit'),     "studio.js should reference STUDIO.tabAiEdit");
  assert.ok(stringsSrc.includes("tabAiEdit: 'Record & prepare takes'"), "strings.js tabAiEdit should be 'Record & prepare takes'");
});

test('studio tab overflow button: Aur ▼ → More ▾ (via STUDIO.moreTabsBtn)', () => {
  assert.ok(!studioSrc.includes("'Aur ▼'"),        "old 'Aur ▼' literal still in studio.js");
  assert.ok(!studioSrc.includes('Aur &#9660;'),         "old HTML entity Aur &#9660; still in studio.js");
  assert.ok(studioSrc.includes('STUDIO.moreTabsBtn'),   "studio.js should use STUDIO.moreTabsBtn");
  assert.ok(stringsSrc.includes("moreTabsBtn: 'More"),  "strings.js moreTabsBtn should start with 'More'");
});

test('studio tab names: Quality checks → Checks', () => {
  assert.ok(!studioSrc.includes("'Quality checks'"), "old tab name 'Quality checks' still present");
  assert.ok(studioSrc.includes("'Checks'"),           "new tab name 'Checks' not found");
});

test('studio tab names: Platform metadata → Platforms', () => {
  assert.ok(!studioSrc.includes("'Platform metadata'"), "old tab name 'Platform metadata' still present");
  assert.ok(studioSrc.includes("'Platforms'"),           "new tab name 'Platforms' not found");
});

test('studio tab names: Sources & claims → Sources', () => {
  assert.ok(!studioSrc.includes("'Sources & claims'"), "old tab name 'Sources & claims' still present");
  assert.ok(studioSrc.includes("'Sources'"),            "new tab name 'Sources' not found");
});

test('studio tab names: Comment DM offer → DM setup', () => {
  assert.ok(!studioSrc.includes("'Comment → DM offer'"), "old tab name still present");
  assert.ok(studioSrc.includes("'DM setup'"),             "new tab name 'DM setup' not found");
});

// ── A8.3: "More tools" → "More actions" (7 Dec: the dropdown went, its tools are visible buttons of the row) ──

test('no "More tools" summary label and no Hinglish "Aur options" in studio.js; the tool row has no "More actions" dropdown', () => {
  assert.ok(!studioSrc.includes('>More tools<'), 'old label "More tools" still present in studio.js');
  assert.ok(!studioSrc.includes('>Aur options<'), '"Aur options" Hinglish label should not be in studio.js');
  assert.ok(!studioSrc.includes('STUDIO.moreActionsLabel'), 'the dropdown label is not used: there is no dropdown');
  assert.ok(!stringsSrc.includes('moreActionsLabel'), 'and the string is gone');
});

// ── A8.4: "Your next step" / NEXT_WHO → plain English ─────────────────────────

test('"Your next step" NEXT_WHO labels are plain English', () => {
  assert.ok(!studioSrc.includes("'Agla kaam'"), 'Hinglish label "Agla kaam" should not be in studio.js');
  assert.ok(!studioSrc.includes("'Your next step'"), '"Your next step" literal should not be in studio.js (uses NEXT_WHO)');
  assert.ok(stringsSrc.includes("'Your turn'"), 'NEXT_WHO.you label should be "Your turn"');
  assert.ok(stringsSrc.includes("'App is working'"), 'NEXT_WHO.app label should be "App is working"');
});

// ── A8.5: Privacy check text → plain English ──────────────────────────────────

test('privacy check text: plain English "Check yourself" prompt present', () => {
  assert.ok(!studioSrc.includes('Khud check karo'), '"Khud check karo" Hinglish text should not be in studio.js');
  assert.ok(studioSrc.includes('STUDIO.privacyCheckPrompt'), 'studio.js should use STUDIO.privacyCheckPrompt');
  assert.ok(stringsSrc.includes("privacyCheckPrompt: 'Check yourself:"), 'STUDIO.privacyCheckPrompt should start with "Check yourself:"');
});

test('privacy check button: plain English "I checked" button present', () => {
  assert.ok(!studioSrc.includes('Maine dekh liya'), '"Maine dekh liya" Hinglish text should not be in studio.js');
  assert.ok(studioSrc.includes('STUDIO.privacyCheckedBtn'), 'studio.js should use STUDIO.privacyCheckedBtn');
  assert.ok(stringsSrc.includes("privacyCheckedBtn: 'I checked'"), 'STUDIO.privacyCheckedBtn should be "I checked"');
});

// ── A8.6: strings.js badge STATE_LABEL English ────────────────────────────────

// Extract the STATE_LABEL object literal from strings.js
const STATE_LABEL_MATCH = extractConst(stringsSrc, 'STATE_LABEL');
assert.ok(STATE_LABEL_MATCH, 'STATE_LABEL not found in strings.js');
const STATE_LABEL = parseStringPairs(STATE_LABEL_MATCH);

const BADGE_STATES = ['scripted', 'rendered', 'review_required', 'approved', 'uploading', 'published'];

test('badge STATE_LABEL: all key video states have an English label', () => {
  for (const s of BADGE_STATES) {
    assert.ok(s in STATE_LABEL, `STATE_LABEL missing state: ${s}`);
    const label = STATE_LABEL[s];
    assert.ok(label.length > 0, `STATE_LABEL['${s}'] is empty`);
  }
});

test('badge STATE_LABEL: specific English labels', () => {
  assert.equal(STATE_LABEL.scripted,        'Script ready',   'scripted label wrong');
  assert.equal(STATE_LABEL.rendered,        'Edit done',      'rendered label wrong');
  assert.equal(STATE_LABEL.review_required, 'Review needed',  'review_required label wrong');
  assert.equal(STATE_LABEL.uploading,       'Uploading',      'uploading label wrong');
});

// ── A8.7: index.html sidebar labels ───────────────────────────────────────────

test('sidebar: "Studio & review" → "Videos"', () => {
  assert.ok(!indexHtml.includes('>Studio &amp; review '),  'old sidebar label still present');
  assert.ok(indexHtml.includes('>Videos '),                'new sidebar label "Videos" not found in sidebar');
});

test('sidebar: "Research" → "Ideas"', () => {
  // The sidebar has data-view="research"; the text should now say Ideas
  assert.ok(
    /data-view="research"[^>]*>Ideas</.test(indexHtml),
    'sidebar research link should read "Ideas"',
  );
});

test('sidebar: "Publishing" → "Connections" (sidebar)', () => {
  // The legacy sidebar publishing link
  assert.ok(
    /data-view="publishing"[^>]*>Accounts</.test(indexHtml), // R4-W1: glossary name
    'sidebar publishing link should read "Accounts"',
  );
});

test('sidebar: "Community" → "Comment DM rules" (sidebar)', () => {
  assert.ok(
    /data-view="community"[^>]*>Inbox and DM rules</.test(indexHtml), // R4-W1: glossary name
    'sidebar community link should read "Inbox and DM rules"',
  );
});

// ── A8.8: More menu labels ─────────────────────────────────────────────────────

test('More menu: "Publishing" → "Connections"', () => {
  // more-menu-item for publishing
  assert.ok(
    /class="more-menu-item"[^>]*>[^<]*Accounts/.test(indexHtml) || // R4-W1: glossary name
    />[^<]*Accounts[^<]*<\/a>/.test(indexHtml),
    'More menu publishing link should read "Accounts"',
  );
});

test('More menu: "Community" → "Comment DM rules"', () => {
  assert.ok(
    indexHtml.includes('>Inbox and DM rules<'), // R4-W1: glossary name
    'More menu community link should read "Inbox and DM rules"',
  );
});

// ── A8.9: app.js TITLES consistency — analytics uses "Stats" (Wave K-1 rename) ─
// Wave K-1 renamed "Results" → "Stats" in both the top bar and TITLES (C5 + C10).

test('app.js TITLES: analytics uses "Stats" to match the renamed top-bar link', () => {
  assert.ok(appSrc.includes("analytics: 'Stats'"), 'TITLES.analytics should be "Stats" (Wave K-1 renamed Results → Stats)');
  assert.ok(!appSrc.includes("analytics: 'Results'"), 'TITLES.analytics still says "Results" — update to "Stats"');
});

test('app.js TITLES: the renamed pages carry their new names in the browser tab too', () => {
  assert.ok(appSrc.includes("publishing: 'Accounts'"), 'TITLES.publishing should be "Accounts"'); // R4-W1: glossary name
  assert.ok(appSrc.includes("community: 'Inbox and DM rules'"), 'TITLES.community should be "Inbox and DM rules"');
});

// ── A8.10: C1 Part 2 — editor entry, topbar new-video, EDITOR_ENTRY strings ──

test('studio-editor-entry: "Editor kholo →" replaced with EDITOR_ENTRY.openBtn', () => {
  const src = fs.readFileSync(path.join(root, 'public/js/views/studio-editor-entry.js'), 'utf8');
  assert.ok(!src.includes('Editor kholo'),   '"Editor kholo" Hinglish still in studio-editor-entry.js');
  assert.ok(src.includes('EDITOR_ENTRY.openBtn'), 'studio-editor-entry.js should use EDITOR_ENTRY.openBtn');
  assert.ok(stringsSrc.includes("openBtn: 'Open editor"), "strings.js EDITOR_ENTRY.openBtn should say 'Open editor'");
});

test('studio-editor-entry: "Editor" heading replaced with EDITOR_ENTRY.heading', () => {
  const src = fs.readFileSync(path.join(root, 'public/js/views/studio-editor-entry.js'), 'utf8');
  assert.ok(src.includes('EDITOR_ENTRY.heading'),  'studio-editor-entry.js should use EDITOR_ENTRY.heading');
  assert.ok(stringsSrc.includes("heading: 'Edit video'"), "strings.js EDITOR_ENTRY.heading should be 'Edit video'");
});

test('index.html topbar: "+ New video" button always present', () => {
  assert.ok(indexHtml.includes('+ New video'), 'topbar should have a "+ New video" button');
  assert.ok(indexHtml.includes('topbar-new-video'), 'topbar new-video button should have topbar-new-video class');
});
