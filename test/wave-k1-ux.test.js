// Wave K-1: Tier 1 + Tier 2 UX fixes.
// Static analysis: reads source files, no server or DB needed.
// Covers C1 (Aur dropdown + CSS fade), C2 (pill removal), C5 (Stats rename),
// C7 (tab reorder), C8 (button groups + help text), C9 (badge), C10 (learning fold),
// C12 (community + DM link).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const studioSrc   = fs.readFileSync(path.join(root, 'public/js/views/studio.js'), 'utf8');
const studioCss   = fs.readFileSync(path.join(root, 'public/css/studio.css'), 'utf8');
const libSrc      = fs.readFileSync(path.join(root, 'public/js/lib.js'), 'utf8');
const indexHtml   = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const appSrc      = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
const analyticsSrc = fs.readFileSync(path.join(root, 'public/js/views/analytics.js'), 'utf8');
const aiClipsSrc  = fs.readFileSync(path.join(root, 'public/js/views/ai-clips.js'), 'utf8');
const aiCompareSrc = fs.readFileSync(path.join(root, 'public/js/views/ai-compare.js'), 'utf8');
const setupSrc    = fs.readFileSync(path.join(root, 'public/js/views/setup.js'), 'utf8');
const communitySrc = fs.readFileSync(path.join(root, 'public/js/views/community.js'), 'utf8');

// ── Helper: extract the ordered tab keys from the `names` array in studio.js ──
function studioTabKeys() {
  const m = studioSrc.match(/const names\s*=\s*\[(\[.*?\](?:\s*,\s*\[.*?\])*)\s*\]/s);
  if (!m) return [];
  const keys = [];
  const re = /\['([^']+)'/g;
  let hit;
  while ((hit = re.exec(m[1])) !== null) keys.push(hit[1]);
  return keys;
}

// ── C5 Stats rename ────────────────────────────────────────────────────────────

test('C5: topbar analytics link says "Stats" not "Results"', () => {
  // The topbar <a href="#/analytics" ...> should now read Stats
  assert.ok(
    /href="#\/analytics"[^>]*>\s*Stats/.test(indexHtml),
    'topbar analytics link should read "Stats"',
  );
  assert.ok(
    !/href="#\/analytics"[^>]*>\s*Results/.test(indexHtml),
    'topbar analytics link still reads "Results" — must be "Stats"',
  );
});

test('C5: bottombar analytics link says "Stats" not "Results"', () => {
  // bottombar has aria-label and visible text
  assert.ok(
    indexHtml.includes('aria-label="Stats"') || /data-view="analytics"[^>]*>[\s\S]{0,200}Stats/.test(indexHtml),
    'bottombar analytics link should say "Stats"',
  );
  assert.ok(
    !indexHtml.includes('aria-label="Results"'),
    'bottombar analytics aria-label still reads "Results"',
  );
});

test('C5/C10: app.js TITLES.analytics is "Stats"', () => {
  assert.ok(appSrc.includes("analytics: 'Stats'"), 'TITLES.analytics should be "Stats"');
  assert.ok(!appSrc.includes("analytics: 'Results'"), 'TITLES.analytics still says "Results"');
});

// ── C1 CSS right-edge fade ─────────────────────────────────────────────────────

test('C1: studio.css adds right-edge gradient on .tabs.has-more::after', () => {
  assert.ok(
    /\.tabs\.has-more::after|\.tabs\.has-more:after/.test(studioCss),
    'studio.css missing .tabs.has-more::after gradient rule',
  );
  // gradient must use a CSS property that creates a visual fade
  assert.ok(
    /background\s*:|background-image\s*:/.test(studioCss.slice(studioCss.search(/\.tabs\.has-more/))),
    'has-more::after rule must define a background/background-image gradient',
  );
});

// ── C1 Aur dropdown ───────────────────────────────────────────────────────────

test('C1: studio.js renders "Aur ▾" overflow button', () => {
  assert.ok(studioSrc.includes('Aur ▾'), 'studio.js missing "Aur ▾" overflow button text');
});

test('C1: studio.js caps visible tab buttons at 4 (phone-first)', () => {
  // The implementation should use a constant or literal 4 to slice the names array
  assert.ok(
    /MAX_VISIBLE|slice\(0,\s*4\)|\.slice\(0,4\)/.test(studioSrc),
    'studio.js should limit visible tabs (slice at 4 or MAX_VISIBLE constant)',
  );
});

test('C1: studio.js dropdown is keyboard accessible — Esc closes it', () => {
  assert.ok(
    /Escape|keydown.*Escape|Esc/.test(studioSrc),
    'studio.js Aur dropdown must close on Escape key',
  );
});

// ── C2 Production-steps pill removal ──────────────────────────────────────────

test('C2: studio.js does NOT render the production-steps pill track', () => {
  assert.ok(
    !studioSrc.includes('production-steps'),
    'studio.js still renders .production-steps — remove the d.workflow block',
  );
});

test('C2: studio.css does NOT have a .production-steps rule', () => {
  assert.ok(
    !studioCss.includes('.production-steps'),
    'studio.css still has a .production-steps rule — remove it',
  );
});

// ── C7 Tab reorder: fullai at position 5 ─────────────────────────────────────

test('C7: "fullai" is at index 4 (position 5) in the studio.js tab names', () => {
  const keys = studioTabKeys();
  assert.ok(keys.length >= 5, `Expected at least 5 tabs, found: ${keys.join(', ')}`);
  assert.equal(keys[4], 'fullai', `fullai should be at index 4; actual order: ${keys.join(', ')}`);
});

// C2 Slice 1 reorder: Script first, Takes (aiedit) second, Checks (qc) third, Platforms (metadata) fourth.
// Plan section 1 "Screen 1" → Tab array: [script, Script], [aiedit, tabAiEdit], [qc, Checks], [metadata, Platforms].
test('C7: first 4 tabs are script, aiedit, qc, metadata (C2 phone-visible set)', () => {
  const keys = studioTabKeys();
  assert.deepEqual(
    keys.slice(0, 4),
    ['script', 'aiedit', 'qc', 'metadata'],
    `First 4 tabs wrong; actual: ${keys.slice(0, 4).join(', ')}`,
  );
});

// ── C8 Button grouping in Aur options ────────────────────────────────────────

// C2 Slice 1 replaced details.production-tools with a flat div.production-row; the old
// "Make video" group label (productionSectionLabel) is no longer a summary element — instead
// the tools are flat buttons in .production-row.  Plan section 1 "What moves/stays".
test('C8: studio.js has a flat production-row (C2 replaced production-tools details block)', () => {
  assert.ok(
    studioSrc.includes('production-row'),
    'studio.js missing .production-row — C2 flat tools row not found',
  );
});

// C2 Slice 1: Script is now the first visible tab (not inside a dropdown group).
// Plan section 1 "Tab array": [script, Script] is at index 0.
test('C8: studio.js Script tab is first (C2 moved Script out of overflow to tab 1)', () => {
  const keys = studioTabKeys();
  assert.equal(
    keys[0],
    'script',
    `Script tab must be first (index 0) in C2; actual tab 0: "${keys[0]}"`,
  );
});

test('C8: ai-clips.js has "Aur options" not "More tools"', () => {
  assert.ok(!aiClipsSrc.includes('More tools'), 'ai-clips.js still says "More tools" — update to "Aur options"');
  assert.ok(aiClipsSrc.includes('Aur options'), 'ai-clips.js missing "Aur options"');
});

test('C8: ai-compare.js has "Aur options" not "More tools"', () => {
  assert.ok(!aiCompareSrc.includes('More tools'), 'ai-compare.js still says "More tools" — update to "Aur options"');
  assert.ok(aiCompareSrc.includes('Aur options'), 'ai-compare.js missing "Aur options"');
});

test('C8: setup.js has "Aur options" not "More tools"', () => {
  assert.ok(!setupSrc.includes('More tools'), 'setup.js still says "More tools" — update to "Aur options"');
  assert.ok(setupSrc.includes('Aur options'), 'setup.js missing "Aur options"');
});

// ── C9 Badge: approved → Ready to post ────────────────────────────────────────

test('C9: strings.js STATE_LABEL approved is "Ready to post"', () => {
  const stringsSrc = fs.readFileSync(path.join(root, 'public/js/strings.js'), 'utf8');
  assert.ok(
    /approved\s*:\s*'Ready to post'/.test(stringsSrc),
    'STATE_LABEL.approved should be "Ready to post"',
  );
  assert.ok(
    !/approved\s*:\s*'Approved'/.test(libSrc),
    'lib.js STATE_LABEL[approved] still says "Approved"',
  );
});

// ── C10 Learning fold ─────────────────────────────────────────────────────────

test('C10: analytics.js tab bar includes a "Learning" tab', () => {
  assert.ok(
    /\['learning'\s*,\s*'Learning'\]|"learning"\s*,\s*"Learning"/.test(analyticsSrc),
    'analytics.js missing a "Learning" tab entry',
  );
});

test('C10: analytics.js tab bar includes a "Numbers" tab', () => {
  assert.ok(
    /\['numbers'\s*,\s*'Numbers'\]|"numbers"\s*,\s*"Numbers"/.test(analyticsSrc),
    'analytics.js missing a "Numbers" tab entry',
  );
});

test('C10: app.js redirects #/learning to #/analytics', () => {
  // The route() function must intercept 'learning' and redirect to analytics
  assert.ok(
    /name\s*===\s*'learning'[\s\S]{0,120}analytics|=== ['"]learning['"][\s\S]{0,120}analytics/.test(appSrc),
    'app.js route() should intercept name==="learning" and redirect to #/analytics',
  );
});

test('C10: index.html More menu no longer has a "learning" entry', () => {
  // The more-menu should not contain href="#/learning"
  assert.ok(
    !/class="more-menu-item"[^>]*>[^<]*Reports|href="#\/learning"[^>]*class="more-menu-item"/.test(indexHtml),
    'index.html More menu still has the "Reports & learning" / #/learning entry',
  );
});

// ── C12 Community + DM link ────────────────────────────────────────────────────

test('C12: studio.js DM setup tab has an English "See all rules →" link to Community (dmRulesLink)', () => {
  assert.ok(
    studioSrc.includes('dmRulesLink'),
    'studio.js DM setup tab missing dmRulesLink ("See all rules →")',
  );
});

test('C12: community.js top paragraph mentions Comment → DM and clarifies the page has both', () => {
  // The banner should clarify it covers both comments and DM rules
  assert.ok(
    /Community|Comment.*DM|DM.*Comment/.test(communitySrc),
    'community.js missing updated top paragraph with clear DM context',
  );
  // The updated text should mention that DM rules can be set from the video page
  assert.ok(
    communitySrc.includes('DM setup') || communitySrc.includes('video ke DM'),
    'community.js top paragraph should hint at the DM setup tab on the video page',
  );
});

// ── Follow-up 1: Aur active state + a11y roles ────────────────────────────────

test('FU1: Aur button uses aria-haspopup="menu" (not "listbox")', () => {
  assert.ok(
    studioSrc.includes('aria-haspopup="menu"'),
    'Aur button should have aria-haspopup="menu"',
  );
  assert.ok(
    !studioSrc.includes('aria-haspopup="listbox"'),
    'Aur button still has aria-haspopup="listbox" — should be "menu"',
  );
});

test('FU1: Aur dropdown container has role="menu" (not "listbox")', () => {
  assert.ok(
    studioSrc.includes('role="menu"'),
    'Aur dropdown container should have role="menu"',
  );
  assert.ok(
    !studioSrc.includes('role="listbox"'),
    'Aur dropdown container still has role="listbox" — should be "menu"',
  );
});

test('FU1: Aur dropdown items have role="menuitem" (not "option")', () => {
  assert.ok(
    studioSrc.includes('role="menuitem"'),
    'Aur dropdown items should have role="menuitem"',
  );
  assert.ok(
    !studioSrc.includes('role="option"'),
    'Aur dropdown items still have role="option" — should be "menuitem"',
  );
});

test('FU1: show() updates Aur button text when an overflow tab is selected', () => {
  // When an overflow tab is selected, show() must update the Aur button's text to show the tab name.
  // This requires logic that: finds the overflow tab label and sets aurBtn textContent.
  assert.ok(
    /aurBtn\.textContent|aurBtn\s*&&\s*.*text|aurBtn\.innerHTML/.test(studioSrc),
    'show() must update aurBtn.textContent when an overflow tab is active',
  );
});

test('FU1: show() adds active class to Aur button when overflow tab selected', () => {
  // The Aur button must gain the "active" class when the selected tab is from overflow.
  assert.ok(
    /aurBtn.*classList|classList.*aurBtn/.test(studioSrc),
    'show() must toggle active class on aurBtn for overflow tab selection',
  );
});

// ── Fix 1: FILTERS label for 'approved' must match the badge ─────────────────

test('Fix1: FILTERS["approved"] label is "Ready to post" (matches STATE_LABEL badge)', () => {
  const stringsSrc = fs.readFileSync(path.join(root, 'public/js/strings.js'), 'utf8');
  // The dropdown option for filtering by approved must match what the badge shows.
  assert.ok(
    stringsSrc.includes("'approved', 'Ready to post'"),
    'STUDIO_FILTERS should have [\'approved\', \'Ready to post\'] to match the STATE_LABEL badge',
  );
  assert.ok(
    !stringsSrc.includes("'approved', 'Post karo'"),
    'STUDIO_FILTERS still has [\'approved\', \'Post karo\'] — must change to "Ready to post"',
  );
});

// ── Fix 2: Aur dropdown arrow-key navigation ──────────────────────────────────

test('Fix2: Aur dropdown handles ArrowDown key (moves focus to next item)', () => {
  assert.ok(
    studioSrc.includes("'ArrowDown'"),
    'Aur dropdown keydown handler must handle ArrowDown',
  );
});

test('Fix2: Aur dropdown handles ArrowUp key (moves focus to prev item)', () => {
  assert.ok(
    studioSrc.includes("'ArrowUp'"),
    'Aur dropdown keydown handler must handle ArrowUp',
  );
});

test('Fix2: Aur dropdown handles Home/End keys', () => {
  assert.ok(
    studioSrc.includes("'Home'") && studioSrc.includes("'End'"),
    'Aur dropdown keydown handler must handle Home and End',
  );
});

test('Fix2: Aur dropdown handles Tab key (closes menu, lets focus move on)', () => {
  assert.ok(
    studioSrc.includes("'Tab'"),
    'Aur dropdown keydown handler must handle Tab to close the menu',
  );
});

test('Fix2: Aur button handles ArrowDown to open dropdown and focus first item', () => {
  // The Aur button itself must have a keydown handler for ArrowDown to open the menu.
  assert.ok(
    /aurBtn.*keydown|aurBtn.*addEventListener.*keydown|keydown.*aurBtn/.test(studioSrc),
    'aurBtn must have a keydown handler for ArrowDown open-and-focus behaviour',
  );
});

// ── Fix 3: AbortController prevents document-click listener build-up ──────────

test('Fix3: drawTabs uses AbortController to prevent document-click listener pile-up', () => {
  assert.ok(
    studioSrc.includes('AbortController'),
    'drawTabs must use AbortController to clean up the document click listener on re-render',
  );
});

test('Fix3: document.addEventListener for Aur outside-click uses { signal } option', () => {
  assert.ok(
    /addEventListener\s*\(\s*'click'[\s\S]{0,120}signal/.test(studioSrc),
    'document.addEventListener for Aur outside-click must pass { signal } to auto-remove on abort',
  );
});

// ── Fix 4: app.js VIEWS must not contain 'learning' ──────────────────────────

test('Fix4: app.js VIEWS array does not contain "learning" (redirect handles it before lookup)', () => {
  assert.ok(
    !/'learning'/.test(appSrc.match(/const VIEWS\s*=\s*\[([^\]]+)\]/)?.[1] ?? ''),
    'VIEWS in app.js should not include "learning" — the early-return redirect handles it before the lookup',
  );
});
