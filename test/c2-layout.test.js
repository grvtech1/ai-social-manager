/**
 * C2 Layout release — behaviour tests.
 * Each describe block maps to one slice. Tests read compiled JS/CSS source or
 * run DOM assertions; they never grep internal source structure except where the
 * plan explicitly calls out a specific line (e.g. the tab names array, the modal
 * focus rule).
 *
 * Run (single file):
 *   node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/c2-layout.test.js
 */
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const pub = path.join(root, 'public');

function readSrc(rel) {
  return fs.readFileSync(path.join(pub, rel), 'utf8');
}

// ---------------------------------------------------------------------------
// Slice 0 — Hallmark Floor fixes
// ---------------------------------------------------------------------------

test('S0: overflow-x: clip applied to html and body in app.css', () => {
  const css = readSrc('css/app.css');
  // Must match either "html, body" or separate "html" / "body" rules with overflow-x: clip
  assert.match(css, /overflow-x\s*:\s*clip/, 'overflow-x: clip must be present in app.css');
  // The html rule specifically must be present (body rule alone is insufficient)
  assert.match(css, /html\s*[{,][^}]*overflow-x\s*:\s*clip/, 'overflow-x: clip must apply to html element');
});

test('S0: .modal:focus outline:none has :not(:focus-visible) guard', () => {
  const css = readSrc('css/app.css');
  // Old rule that strips ring for keyboard users must be gone
  assert.doesNotMatch(css, /\.modal:focus\s*\{[^}]*outline\s*:\s*none/,
    '.modal:focus { outline: none } strips keyboard ring — must be replaced with :not(:focus-visible) guard');
  // New guarded rule must be present
  assert.match(css, /\.modal:focus:not\(:focus-visible\)\s*\{[^}]*outline\s*:\s*none/,
    '.modal:focus:not(:focus-visible) { outline: none } guard must be present');
});

test('S0: Feedback button has no emoji — uses text only', () => {
  const src = readSrc('js/views/studio.js');
  // The emoji 💬 must not appear on the Feedback button
  assert.doesNotMatch(src, /💬\s*Feedback/, 'Emoji 💬 must be removed from Feedback button');
  // The button itself must still exist
  assert.match(src, /data-act="feedback"/, 'Feedback button must still be present');
  assert.match(src, /Feedback/, 'Button must still read "Feedback"');
});

test('S0: Videos page subtitle has no arrow chain', () => {
  const src = readSrc('js/views/studio.js');
  // The arrow chain breadcrumb must be replaced
  assert.doesNotMatch(src, /Script → render → QC → your approval → export or publish/,
    'Arrow chain breadcrumb must be removed from the Videos page');
  // A replacement sentence mentioning "version" must be there
  assert.match(src, /Each approval locks to one version/,
    '"Each approval locks to one version" must replace the arrow chain');
});

// ---------------------------------------------------------------------------
// Slice 1 — Video page: tab reorder and tools row
// ---------------------------------------------------------------------------

test('S1: tab names array is reordered — Script first, Takes (aiedit) second', () => {
  const src = readSrc('js/views/studio.js');
  // names is an array of [key, label] pairs; use .+ to match across inner brackets
  const namesMatch = src.match(/const names = \[(.+)\];/);
  assert.ok(namesMatch, 'const names = [...] must exist in studio.js');
  const names = namesMatch[1];
  // First four visible tabs: script, aiedit, qc, metadata
  assert.match(names, /'script'/, "'script' must be in names");
  assert.match(names, /'aiedit'/, "'aiedit' must be in names");
  assert.match(names, /'qc'/, "'qc' must be in names");
  assert.match(names, /'metadata'/, "'metadata' must be in names");
  // script must come before aiedit in the array
  const scriptIdx = names.indexOf("'script'");
  const aieditIdx = names.indexOf("'aiedit'");
  assert.ok(scriptIdx < aieditIdx, "'script' must appear before 'aiedit' in the names array");
  // script must be in the first 4 (visible slots), not overflow
  // The plan says visible: [script, aiedit, qc, metadata], overflow: [fullai, shots, ...]
  const firstFour = names.slice(0, names.indexOf("'fullai'") !== -1 ? names.indexOf("'fullai'") : names.length);
  assert.match(firstFour, /'script'/, "'script' must be in the first 4 visible tabs");
  assert.match(firstFour, /'metadata'/, "'metadata' must be in the first 4 visible tabs");
});

test('S1: "shots" tab has label "Recordings" not "Shots"', () => {
  const src = readSrc('js/views/studio.js');
  // shots key must map to "Recordings"
  assert.match(src, /\['shots',\s*'Recordings'\]/, "'shots' tab must be labelled 'Recordings'");
  assert.doesNotMatch(src, /\['shots',\s*'Shots'\]/, "'shots' must not be labelled 'Shots' any more");
});

test('S1: production-tools details element is removed, production-row div is present', () => {
  const src = readSrc('js/views/studio.js');
  // The collapsible details.production-tools must be gone (replaced by flat row)
  assert.doesNotMatch(src, /<details class="production-tools"/,
    'details.production-tools must be removed from the detail render');
  // Flat production-row must be present
  assert.match(src, /class="production-row/, 'production-row must be present');
});

test('S1: editor entry card (ee-card) is NOT rendered on the video page', () => {
  const src = readSrc('js/views/studio.js');
  // editorEntryCard call in the detail render area must be gone
  // The import can remain but the call inside the pkg ? editorEntryCard(...) block should be gone
  assert.doesNotMatch(src, /\$\{pkg \? editorEntryCard\(/, 'editorEntryCard inline render must be removed from the pkg guard');
});

test('S1: Edit video button in production-row uses canEditVideo guard', () => {
  const src = readSrc('js/views/studio.js');
  // The guard must still be referenced near the production-row
  assert.match(src, /canEditVideo/, 'canEditVideo must still be used in studio.js');
});

test('S1: production-row CSS is present in studio.css', () => {
  const css = readSrc('css/studio.css');
  assert.match(css, /\.production-row/, '.production-row CSS must be defined in studio.css');
});

// ---------------------------------------------------------------------------
// Slice 2 — Status card + tools: DOM order check via CSS order values
// ---------------------------------------------------------------------------

test('S2: quality-warn details is not auto-opened at <=720px in CSS', () => {
  const css = readSrc('css/studio.css');
  // There must be no open attribute injected via CSS (checking for JS-side is in S2 context)
  // The plan says: confirm quality-warn defaults to closed — check the CSS doesn't force-open it
  // We check there's no forced display:block on quality-warn at 720px
  assert.doesNotMatch(css, /@media[^}]*720px[^}]*\.quality-warn[^}]*open/,
    'quality-warn must not be force-opened at 720px via CSS');
});

// ---------------------------------------------------------------------------
// Slice 3 — Editor: Save changes button + step state sidebar
// ---------------------------------------------------------------------------

test('S3: strings.js has EDITOR_APPLY_BTN, EDITOR_STALE, EDITOR_UNSAVED', () => {
  const src = readSrc('js/strings.js');
  assert.match(src, /EDITOR_APPLY_BTN/, 'EDITOR_APPLY_BTN must be in strings.js');
  assert.match(src, /EDITOR_STALE/, 'EDITOR_STALE must be in strings.js');
  assert.match(src, /EDITOR_UNSAVED/, 'EDITOR_UNSAVED must be in strings.js');
  // Values must not be Hinglish
  const applyMatch = src.match(/EDITOR_APPLY_BTN\s*:\s*['"]([^'"]+)['"]/);
  assert.ok(applyMatch, 'EDITOR_APPLY_BTN value must be present');
  assert.strictEqual(applyMatch[1], 'Save changes', 'EDITOR_APPLY_BTN must equal "Save changes"');
});

test('S3: editor-workspace.js button text references EDITOR string, not literal "Apply draft"', () => {
  const src = readSrc('js/views/editor-workspace.js');
  // The literal string "Apply draft" must not appear as button text
  assert.doesNotMatch(src, />Apply draft</, '"Apply draft" literal must not remain as button text');
  // The reset on error (line 331 equivalent) must not re-set to "Apply draft" literal
  // We allow it in a comment but not as assignment
  const noLiteral = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(noLiteral, /textContent\s*=\s*['"]Apply draft['"]/,
    'btn.textContent = "Apply draft" must be replaced with EDITOR string reference');
});

test('S3: editor-workspace.css has .done state for ew-steps button', () => {
  const css = readSrc('css/editor-workspace.css');
  assert.match(css, /\.ew-steps\s+button\.done/, '.ew-steps button.done CSS state must be present');
});

test('S3: editor-workspace.js renders no-render block when urls.video is falsy', () => {
  const src = readSrc('js/views/editor-workspace.js');
  // Must have a check for no render condition
  assert.match(src, /urls\.video/, 'editor-workspace.js must reference urls.video for no-render guard');
  // Must have "Make the full video first" (or similar) block
  assert.match(src, /Make the full video first/, '"Make the full video first" block must be present');
});

test('S3: editor header format is "Step N of 7: Label" without middle-dot', () => {
  const src = readSrc('js/views/editor-workspace.js');
  // Must not have the old "Step N of 7 · Label — description" middle-dot format
  // (The plan says remove it: "Step N of 7: Label")
  // Check that the ew-count or header does NOT use middot (·) between step number and label
  // We look for a pattern like "of 7 ·" which was the old style
  assert.doesNotMatch(src, /of 7\s*[·•]\s*/, '"Step N of 7 · label" middle-dot format must be removed');
});

// ---------------------------------------------------------------------------
// Slice 4 — Checks: decision card at top, all checks collapsed
// ---------------------------------------------------------------------------

test('S4: QC tab renders decision card (.qc-decision) before the checks list', () => {
  const src = readSrc('js/views/studio.js');
  // qc-decision div must be rendered
  assert.match(src, /class="qc-decision"/, '.qc-decision div must be present in QC render');
});

test('S4: details.qc-all-checks wraps all check items, collapsed by default', () => {
  const src = readSrc('js/views/studio.js');
  // qc-all-checks details element must exist
  assert.match(src, /class="qc-all-checks"/, 'details.qc-all-checks must be present');
  // Must have a summary with "See all checks"
  assert.match(src, /See all checks/, '"See all checks" summary must be present');
  // Must NOT have open attribute in its static rendering (it must be collapsed by default)
  // We check the summary text is followed by the checks, not opened
  const allChecksMatch = src.match(/<details[^>]*class="qc-all-checks"[^>]*>/);
  assert.ok(allChecksMatch, 'details.qc-all-checks element must exist');
  assert.doesNotMatch(allChecksMatch[0], /\bopen\b/, 'qc-all-checks must not have open attribute by default');
});

test('S4: QC head uses separate sentences, not middle-dot meta string', () => {
  const src = readSrc('js/views/studio.js');
  // The old middle-dot meta string must be gone from QC head
  assert.doesNotMatch(src, /\d+ fail\s*·\s*\d+ warn/,
    'Middle-dot QC summary (N fail · N warn) must be removed');
  // Three separate sentences pattern must be present
  assert.match(src, /needs fixing before you can approve/,
    '"needs fixing before you can approve" sentence must be present in QC');
});

test('S4: studio.css has .qc-decision style', () => {
  const css = readSrc('css/studio.css');
  assert.match(css, /\.qc-decision/, '.qc-decision CSS must be in studio.css');
});

// ---------------------------------------------------------------------------
// Slice 5 — Home: phone 2 screens
// ---------------------------------------------------------------------------

test('S5: home-brief.js wraps sections in details.home-brief-phone', () => {
  const src = readSrc('js/views/home-brief.js');
  assert.match(src, /home-brief-phone/, 'details.home-brief-phone must be present in home-brief.js');
  // The summary must reference task count
  assert.match(src, /Today plan/, '"Today plan" text must be in home-brief-phone summary');
});

test('S5: home.css collapses brief-content and hides published grid on phone', () => {
  const css = readSrc('css/home.css');
  // Must hide .brief-content on phone
  assert.match(css, /home-brief-phone/, '.home-brief-phone must be styled in home.css');
  // Must hide .my-videos-published on phone
  assert.match(css, /my-videos-published/, '.my-videos-published must be styled in home.css');
  // Must hide in-progress items beyond 4 on phone
  assert.match(css, /nth-child/, 'nth-child rule must cap in-progress items on phone');
});

test('S5: home.js adds see-all-videos link after in-progress grid', () => {
  const src = readSrc('js/views/home.js');
  assert.match(src, /see-all-videos/, 'see-all-videos link class must be present in home.js');
});

test('S5: home.js adds my-videos-published class to published grid container', () => {
  const src = readSrc('js/views/home.js');
  // The myVideosSection call or the container wrapping it must have the class
  // Check home-my-videos.js since myVideosSection lives there
  const mvsrc = readSrc('js/views/home-my-videos.js');
  const combined = src + mvsrc;
  assert.match(combined, /my-videos-published/, 'my-videos-published class must appear in home or home-my-videos');
});

// ---------------------------------------------------------------------------
// Slice 6 — Setup: Essential / Advanced split + voice card
// ---------------------------------------------------------------------------

test('S6: strings.js has SETTINGS_ESSENTIAL_TAB, SETTINGS_ADVANCED_TAB, SETTINGS_ESSENTIAL_SAVE', () => {
  const src = readSrc('js/strings.js');
  assert.match(src, /SETTINGS_ESSENTIAL_TAB/, 'SETTINGS_ESSENTIAL_TAB must be in strings.js');
  assert.match(src, /SETTINGS_ADVANCED_TAB/, 'SETTINGS_ADVANCED_TAB must be in strings.js');
  assert.match(src, /SETTINGS_ESSENTIAL_SAVE/, 'SETTINGS_ESSENTIAL_SAVE must be in strings.js');
  // Check values
  const tabMatch = src.match(/SETTINGS_ESSENTIAL_TAB\s*:\s*['"]([^'"]+)['"]/);
  assert.ok(tabMatch, 'SETTINGS_ESSENTIAL_TAB value must be present');
  assert.strictEqual(tabMatch[1], 'First-time setup', 'SETTINGS_ESSENTIAL_TAB must equal "First-time setup"');
  const advMatch = src.match(/SETTINGS_ADVANCED_TAB\s*:\s*['"]([^'"]+)['"]/);
  assert.ok(advMatch, 'SETTINGS_ADVANCED_TAB value must be present');
  assert.strictEqual(advMatch[1], 'Advanced', 'SETTINGS_ADVANCED_TAB must equal "Advanced"');
});

test('S6: setup.js has mode detection and essential render path with 4 fields', () => {
  const src = readSrc('js/views/setup.js');
  // Must have mode detection using localStorage
  assert.match(src, /settings-mode/, '"settings-mode" localStorage key must be in setup.js');
  // Must have First-time setup render with the 4 fields
  assert.match(src, /brand\.name/, 'brand.name field must be in essential view');
  assert.match(src, /brand\.handles\.instagram|instagram/i, 'Instagram handle must be in essential view');
  // Must have Save essentials path
  assert.match(src, /Save essentials|SETTINGS_ESSENTIAL_SAVE/, '"Save essentials" or its string key must appear in setup.js');
});

test('S6: setup.js onboarding chip is gated by isOnboardingComplete check', () => {
  const src = readSrc('js/views/setup.js');
  // Must have the completeness gate function or inline check
  assert.match(src, /isOnboardingComplete|onboarding.*complete/i,
    'Onboarding chip must be gated by a completeness check');
  // Must check brand.name
  assert.match(src, /brand\.name.*&&|&&.*brand\.name/, 'brand.name must be part of the completeness check');
});

test('S6: setup.js Production sub-tab wraps voice fields in details.voice-card', () => {
  const src = readSrc('js/views/setup.js');
  assert.match(src, /voice-card/, 'details.voice-card must be present in setup.js');
  // Must reference voice fields
  assert.match(src, /Voice and timing/, '"Voice and timing" must be the summary for the voice card');
});

test('S6: settings.css has .settings-mode-tabs style', () => {
  const css = readSrc('css/settings.css');
  assert.match(css, /settings-mode-tabs/, '.settings-mode-tabs CSS must be in settings.css');
});

// ---------------------------------------------------------------------------
// C2 Review findings (HIGH/MEDIUM/LOW)
// ---------------------------------------------------------------------------

test('Review HIGH S6: isOnboardingComplete must NOT check production.voice.provider (always kokoro)', () => {
  const src = readSrc('js/views/setup.js');
  // Extract the function body (single-line return, curly braces)
  const fnBody = src.match(/function isOnboardingComplete\s*\([^)]*\)\s*\{[^}]+\}/)?.[0] ?? '';
  assert.ok(fnBody, 'isOnboardingComplete function must exist in setup.js');
  // production.voice.provider defaults to 'kokoro' — always truthy; must NOT appear in the check
  assert.doesNotMatch(fnBody, /production/,
    'isOnboardingComplete must not reference production fields (voice.provider is always set)');
  // Must check at least one handle so a brand-new install (no handles) is not treated as complete
  assert.match(fnBody, /handles/,
    'isOnboardingComplete must check brand.handles (instagram or youtube)');
  // Must use OR so either handle alone is enough
  assert.match(fnBody, /\|\|/, 'must use || so either instagram or youtube is sufficient');
});

test('Review HIGH S6: isOnboardingComplete returns false when name+photo are set but handles are empty', () => {
  // This scenario: user has uploaded a photo and has brand name (both truthy in the old check) but
  // no social handles set. Old code: production.voice.provider=kokoro→true, photo→true = WRONG.
  // Fixed code: (ig||yt) empty → false = CORRECT.
  const src = readSrc('js/views/setup.js');
  const fnBody = src.match(/function isOnboardingComplete\s*\([^)]*\)\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.ok(fnBody, 'isOnboardingComplete function body must exist');
  // Evaluate the function to test actual behaviour
  // eslint-disable-next-line no-new-func
  const fn = new Function('s', fnBody);
  const s = {
    brand: { name: 'My Channel', handles: { instagram: '', youtube: '' } },
    presenter: { photoAssetId: 'photo123' },
    production: { voice: { provider: 'kokoro' } },
  };
  assert.strictEqual(fn(s), false,
    'name + voice + photo but no handles must return false (handles are the real commitment)');
  // Must return true when a handle is set
  const s2 = { ...s, brand: { ...s.brand, handles: { instagram: '@mychannel', youtube: '' } } };
  assert.strictEqual(fn(s2), true, 'name + instagram + photo must return true');
});

test('Review HIGH S6: mode detection defaults to "essential" for new users (no handles)', () => {
  const src = readSrc('js/views/setup.js');
  // Must use try/catch on localStorage (can throw in some contexts)
  assert.match(src, /try\s*\{[^}]*localStorage/, 'localStorage access must be inside try/catch');
  // Must fall back to "essential" when handles are empty (new user)
  assert.match(src, /['"]\s*essential\s*['"][\s\S]{0,200}handle|handle[\s\S]{0,200}['"]\s*essential\s*['"]/,
    'mode must default to "essential" when no instagram/youtube handle is set');
});

test('Review MEDIUM S1: tools-more dropdown: closing via button must also abort the outside-click listener', () => {
  const src = readSrc('js/views/studio.js');
  // When the dropdown is open and user clicks the button to close it,
  // the AbortController for the outside-click listener must also be aborted.
  // We check for abort() call in both the open and close paths of the toggle.
  // The toggle sets hidden = open (close) or hidden = !open (open).
  // A single abort on open isn't enough; there must be an abort when isOpen/open is truthy.
  const dropdownBlock = src.match(/toolsMoreBtn\.onclick[\s\S]{0,800}/)?.[0] ?? '';
  assert.match(dropdownBlock, /abort[\s\S]{0,50}abort/,
    'toolsMoreBtn.onclick must call abort() in at least two places (open and close)');
});

test('Review LOW S6: SETTINGS.essentialDesc is either removed from strings.js or rendered in setup.js', () => {
  const strSrc = readSrc('js/strings.js');
  const setupSrc = readSrc('js/views/setup.js');
  const inStrings = /essentialDesc/.test(strSrc);
  const inSetup   = /essentialDesc|SETTINGS\.essentialDesc/.test(setupSrc);
  assert.ok(!inStrings || inSetup,
    'essentialDesc is defined in strings.js but never used in setup.js — render it or remove it');
});

// ---------------------------------------------------------------------------
// Cross-slice: More Tab overflow label is "More" not "Aur"
// ---------------------------------------------------------------------------

test('Cross: the overflow tab button is labelled "More" not "Aur"', () => {
  const src = readSrc('js/views/studio.js');
  // moreTabsBtn must be "More ▾" (from strings.js), not "Aur ▾"
  const strSrc = readSrc('js/strings.js');
  const moreMatch = strSrc.match(/moreTabsBtn\s*:\s*['"]([^'"]+)['"]/);
  assert.ok(moreMatch, 'moreTabsBtn must be defined in strings.js');
  assert.doesNotMatch(moreMatch[1], /Aur/, 'moreTabsBtn must not say "Aur"');
  assert.match(moreMatch[1], /More/, 'moreTabsBtn must say "More"');
});
