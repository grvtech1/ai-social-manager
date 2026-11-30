// R4-V2 P7-S2: Settings part 2 in a real browser (Voice and video, Brand and look, Publishing rules, the save bar, the section menu).
// INTEGRATION WORKTREE ONLY (the merge captain): it boots the real server and Chrome through v2-shell-browser-util.mjs, and needs the captain's
// route row for `settings` (kind: 'v2') and the css import line from the P7-S2 report. It skips itself without them. The builder PC only runs
// `node --check` on this file (machine rules: no browser, no server).
// Limits come from plan 5.8 and 5.7: each section <= 2,500 px at 390, targets >= 44 px, no sideways scroll, ONE primary button, keyboard first.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootShell, shellSkip } from './v2-shell-browser-util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => (fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), 'utf8') : '');
const routed = /key:\s*'settings'[\s\S]{0,400}kind:\s*'v2'/.test(read('public/v2/core/routes.js'));
const styled = read('public/v2/css/v2.css').includes('features/settings-rules.css');
const skip = shellSkip ?? (!routed ? 'needs the settings row of core/routes.js to be kind: v2 (P7-S2 report)' : !styled ? 'needs the settings-rules.css import in v2.css (P7-S2 report)' : undefined);

const SECTIONS = { brand: ['creator', 'look', 'presenter', 'memory'], voice: ['voice', 'captions', 'video', 'sound', 'recordings', 'reel'], rules: ['publishing', 'platforms', 'auto', 'automation', 'comment-dm'] };
const MAX_PHONE_HEIGHT = 2500;
const MIN_TARGET = 44;

let shell = null;
const need = async (t) => {
  if (skip) { t.skip(skip); return null; }
  shell ??= await bootShell();
  return shell;
};
test.after(async () => { if (shell) await shell.close(); });

const countPrimary = '[...document.querySelectorAll("#view .btn-primary, #view .btn-neo")].filter((b) => b.getClientRects().length).length';

async function visitSettingsTabs(page, width, verify) {
  await page.open('#/settings/brand', { width });
  await page.wait('location.hash.startsWith("#/settings/brand") && Boolean(document.querySelector("#view .pp-tabs"))');
  for (const [section, tabs] of Object.entries(SECTIONS)) {
    const sectionLink = `.pps-nav-link[href="#/settings/${section}"]`;
    await page.wait(`Boolean(document.querySelector(${JSON.stringify(sectionLink)}))`);
    await page.evalJs(`document.querySelector(${JSON.stringify(sectionLink)}).click()`);
    await page.wait(`Boolean(document.querySelector(${JSON.stringify(`${sectionLink}[aria-current="page"]`)})) && !document.getElementById('view').hasAttribute('aria-busy')`);
    for (const tab of tabs) {
      const tabButton = `#view [role="tab"][data-tab="${tab}"]`;
      await page.wait(`Boolean(document.querySelector(${JSON.stringify(tabButton)}))`);
      await page.evalJs(`document.querySelector(${JSON.stringify(tabButton)}).click()`);
      await page.wait(`Boolean(document.querySelector(${JSON.stringify(`#view [role="tabpanel"][data-tab="${tab}"]:not([hidden])`)}))`);
      await verify(section, tab);
    }
  }
}

test('browser 1440: the frame (header, six-link menu, tabs) and exactly one primary button once something changed', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice');
  await s.wait('document.querySelector("#view .pps-ctl") !== null');
  assert.equal(await s.evalJs('document.querySelector("#view h1").textContent'), 'Voice and video');
  assert.equal(await s.evalJs('document.querySelectorAll(".pps-nav-link").length'), 6);
  assert.equal(await s.evalJs('document.querySelector(".pps-nav-link[aria-current=page]").textContent'), 'Voice and video');
  assert.equal(await s.evalJs('document.querySelectorAll("#view [role=tab]").length'), 6);
  assert.equal(await s.evalJs('document.querySelectorAll("#view .savebar").length'), 0, 'no change yet: no save bar');
  assert.equal(await s.evalJs(countPrimary), 0, 'nothing is primary before a change');
  // PC layout: the menu sits beside the form, not above it
  assert.equal(await s.evalJs('document.querySelector(".pps-nav").getBoundingClientRect().right <= document.querySelector(".pps-main").getBoundingClientRect().left + 1'), true);
  assert.equal(await s.evalJs('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways scroll');
});

test('browser 1440: every control has a label that points at it, and every aria-describedby points at something that exists', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await visitSettingsTabs(s, 1440, async (section, tab) => {
    const bad = await s.evalJs(`JSON.stringify([...document.querySelectorAll('#view .pp-tabs__panel:not([hidden]) :is(input:not([type=radio]):not([type=checkbox]):not([type=file]), select, textarea)')].flatMap((el) => {
      const out = [];
      if (!el.labels || el.labels.length === 0) out.push(el.id + ': no label');
      for (const id of (el.getAttribute('aria-describedby') || '').split(' ').filter(Boolean)) if (!document.getElementById(id)) out.push(el.id + ': missing ' + id);
      return out;
    }))`);
    assert.deepEqual(JSON.parse(bad), [], `${section}/${tab}`);
  });
});

test('browser 1440: the save bar appears after a change, says the count, and goes when the old value is typed back', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/brand?tab=creator');
  await s.wait('document.getElementById("pps-brand-name") !== null');
  const original = await s.evalJs('document.getElementById("pps-brand-name").value');
  await s.evalJs('document.getElementById("pps-brand-name").focus(); document.getElementById("pps-brand-name").select()');
  await s.type(`${original} 2`);
  await s.wait('document.querySelector("#view .savebar") !== null');
  assert.match(await s.evalJs('document.querySelector("#view .savebar").textContent'), /1 unsaved change/);
  assert.match(await s.evalJs('document.querySelector("#view .savebar [data-action=save]").textContent'), /Save 1 change/);
  assert.equal(await s.evalJs(countPrimary), 1, 'exactly one primary: Save');
  await s.evalJs('document.getElementById("pps-brand-name").select()');
  await s.type(original);
  await s.wait('document.querySelector("#view .savebar") === null');
});

test('browser 1440: Ctrl+S saves, the bar goes, the result is on screen and focus stays where it was', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/brand?tab=creator');
  await s.wait('document.getElementById("pps-brand-tone") !== null');
  const before = await s.evalJs('document.getElementById("pps-brand-tone").value');
  await s.evalJs('document.getElementById("pps-brand-tone").focus(); document.getElementById("pps-brand-tone").select()');
  await s.type(`${before} .`);
  await s.wait('document.querySelector("#view .savebar") !== null');
  await s.press('s', { ctrl: true });
  await s.wait('document.querySelector("#view .savebar") === null');
  assert.equal(await s.evalJs('document.getElementById("pps-status").textContent'), 'Saved 1 change.');
  assert.equal(await s.evalJs('document.activeElement.id'), 'pps-brand-tone');
  // put it back so the test leaves the data as it found it
  await s.evalJs('document.getElementById("pps-brand-tone").select()');
  await s.type(before);
  await s.press('s', { ctrl: true });
  await s.wait('document.querySelector("#view .savebar") === null');
});

test('browser 1440: a number that is not a number blocks the save, names the field and puts focus on it', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=voice');
  await s.wait('document.getElementById("pps-production-voice-kokoroSpeed") !== null');
  await s.evalJs('const e = document.getElementById("pps-production-voice-kokoroSpeed"); e.focus(); e.select()');
  await s.type('9');
  await s.press('s', { ctrl: true });
  await s.wait('document.getElementById("pps-status").textContent.length > 0');
  assert.match(await s.evalJs('document.getElementById("pps-status").textContent'), /Fix 1 field first: Kokoro speed/);
  assert.equal(await s.evalJs('document.activeElement.id'), 'pps-production-voice-kokoroSpeed');
  assert.equal(await s.evalJs('document.getElementById("pps-production-voice-kokoroSpeed").getAttribute("aria-invalid")'), 'true');
  assert.match(await s.evalJs('document.getElementById("pps-production-voice-kokoroSpeed-err").textContent'), /0\.7 to 1\.4/);
  // leave the page clean: an unsaved change makes the page ask before the browser navigates away (beforeunload), which would block the next test's navigation
  await s.evalJs('document.querySelector("#view .savebar [data-action=discard]").click()');
  await s.wait('document.querySelector("#view .savebar") === null');
});

test('browser 1440: the tabs work by keyboard and keep ?tab= in the address; an old v1 tab name opens its tab', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/rules');
  await s.wait('document.querySelector("#view [role=tab]") !== null');
  assert.equal(await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").dataset.tab'), 'publishing');
  await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").focus()');
  await s.press('ArrowRight');
  assert.equal(await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").dataset.tab'), 'platforms');
  assert.match(await s.evalJs('location.hash'), /tab=platforms/);
  await s.open('#/setup?tab=comment-dm'); // the v1 address: F2 maps the old tab to rules and keeps ?tab=
  await s.wait('document.querySelector("#view [role=tab]") !== null');
  assert.equal(await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").dataset.tab'), 'comment-dm');
  await s.open('#/setup?tab=theme');
  await s.wait('document.querySelector("#view [role=tab]") !== null');
  assert.equal(await s.evalJs('document.querySelector("#view h1").textContent'), 'Brand and look');
  assert.equal(await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").dataset.tab'), 'look', '?tab=theme legacy alias opens the look tab');
});

test('browser 1440: leaving with unsaved changes asks first; Esc stays and keeps the value', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/brand?tab=creator');
  await s.wait('document.getElementById("pps-brand-name") !== null');
  await s.evalJs('const e = document.getElementById("pps-brand-name"); e.focus(); e.select()');
  await s.type('A different name');
  await s.wait('document.querySelector("#view .savebar") !== null');
  await s.evalJs('document.querySelector(".pps-nav-link[href=\\"#/settings/voice\\"]").click()');
  await s.wait('document.querySelector("dialog[open]") !== null');
  assert.match(await s.evalJs('document.querySelector("dialog[open]").textContent'), /Leave without saving/);
  assert.equal(await s.evalJs('document.activeElement.textContent'), 'Stay here', 'the default answer is to stay');
  await s.press('Escape');
  await s.wait('document.querySelector("dialog[open]") === null');
  assert.equal(await s.evalJs('document.getElementById("pps-brand-name").value'), 'A different name');
  assert.match(await s.evalJs('location.hash'), /settings\/brand/);
  await s.evalJs('document.querySelector("#view .savebar [data-action=discard]").click()');
  await s.wait('document.querySelector("#view .savebar") === null');
});

test('browser 1440: a change of address without a click (as G+letter or Ctrl+K do) is held too: the page, the typed value and the old address stay, and the question opens', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/brand?tab=creator');
  await s.wait('document.getElementById("pps-brand-name") !== null');
  await s.evalJs('const e = document.getElementById("pps-brand-name"); e.focus(); e.select()');
  await s.type('Typed but not saved');
  await s.wait('document.querySelector("#view .savebar") !== null');
  await s.evalJs('location.hash = "#/videos"');
  await s.wait('document.querySelector("dialog[open]") !== null');
  assert.match(await s.evalJs('location.hash'), /settings\/brand/, 'the old address was put back');
  assert.equal(await s.evalJs('document.getElementById("pps-brand-name").value'), 'Typed but not saved');
  await s.press('Escape');
  await s.wait('document.querySelector("dialog[open]") === null');
  assert.equal(await s.evalJs('document.getElementById("pps-brand-name").value'), 'Typed but not saved');
  await s.evalJs('document.querySelector("#view .savebar [data-action=discard]").click()');
  await s.wait('document.querySelector("#view .savebar") === null');
});

test('browser 1440: a section that S1 has not delivered yet still opens (the earlier Settings page at the matching tab)', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  for (const section of ['accounts', 'ai', 'system']) {
    await s.open(`#/settings/${section}`);
    await s.wait('document.querySelector("#pps-body") !== null && document.querySelector("#pps-body").children.length > 0');
    assert.equal(await s.evalJs('document.querySelectorAll(".pps-nav-link").length'), 6, section);
  }
});

test('browser 1440: the page-bar theme button cycles the theme at once', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/brand');
  await s.wait('document.querySelector("[data-action=theme]") !== null');
  const before = await s.evalJs('document.documentElement.getAttribute("data-theme")');
  await s.evalJs('document.querySelector("[data-action=theme]").click()');
  const after = await s.evalJs('document.documentElement.getAttribute("data-theme")');
  assert.notEqual(after, before, 'theme changed after the page-bar button click');
  // restore: click until we get back to the original value (auto → light → dark → auto)
  for (let i = 0; i < 3; i++) {
    if (await s.evalJs('document.documentElement.getAttribute("data-theme")') === before) break;
    await s.evalJs('document.querySelector("[data-action=theme]").click()');
  }
});

test('browser: ?tab=theme on the brand section opens the look tab (LEGACY_TAB alias)', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/brand?tab=theme');
  await s.wait('document.querySelector("#view [role=tab]") !== null');
  assert.equal(await s.evalJs('document.querySelector("#view h1").textContent'), 'Brand and look');
  assert.equal(await s.evalJs('document.querySelector("#view [role=tab][aria-selected=true]").dataset.tab'), 'look', '?tab=theme falls through to the look tab');
});

test('browser: switching voice engine from Kokoro to VoxCPM2 hides the sample card and shows the clip card', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=voice');
  await s.wait('document.querySelector("#pps-production-voice-provider") !== null');
  // initial state: kokoro is the saved engine — sample card visible, clip card hidden
  assert.equal(await s.evalJs('document.querySelector("[aria-labelledby=pps-sample-h]")?.hidden ?? true'), false, 'sample card visible for kokoro');
  assert.equal(await s.evalJs('document.querySelector("[aria-labelledby=pps-ref-h]")?.hidden ?? false'), true, 'clip card hidden for kokoro');
  // switch to VoxCPM2
  await s.evalJs('const sel = document.querySelector("#pps-production-voice-provider"); sel.value = "voxcpm2"; sel.dispatchEvent(new Event("change", { bubbles: true }))');
  await s.sleep(60);
  assert.equal(await s.evalJs('document.querySelector("[aria-labelledby=pps-sample-h]")?.hidden ?? false'), true, 'sample card hidden after switch to voxcpm2');
  assert.equal(await s.evalJs('document.querySelector("[aria-labelledby=pps-ref-h]")?.hidden ?? true'), false, 'clip card shown after switch to voxcpm2');
  // The Kokoro-only fields hide at once too (they keep their saved values), and come back on Kokoro.
  const kokoroHidden = 'document.querySelector(".pps-ctl[data-path=\\"production.voice.kokoroSpeed\\"]")?.hidden';
  assert.equal(await s.evalJs(kokoroHidden), true, 'Kokoro speed hidden for voxcpm2');
  await s.evalJs('{ const pick = document.querySelector("#pps-production-voice-provider"); pick.value = "kokoro"; pick.dispatchEvent(new Event("change", { bubbles: true })); }');
  await s.sleep(60);
  assert.equal(await s.evalJs(kokoroHidden), false, 'Kokoro speed back for kokoro');
  await s.evalJs('document.querySelector("#view .savebar [data-action=discard]")?.click()');
  await s.sleep(60);
});

test('browser 1440: the Reel engine tab asks the real status route: a fresh app has the switch off, and says so without a path of this PC', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=reel');
  await s.wait('document.querySelector("#pps-reel-status .pp-set-chip") !== null');
  assert.equal(await s.evalJs('document.getElementById("pps-engineReels-enabled").getAttribute("aria-checked")'), 'false');
  assert.equal(await s.evalJs('document.querySelector("#pps-reel-status .pp-set-chip").textContent.trim()'), 'Switch is off');
  assert.doesNotMatch(await s.evalJs('document.querySelector("#view").innerText'), /[A-Za-z]:\\/);
});

test('browser 390: each tab of each section stays under 2,500 px, has no sideways scroll, and every control is at least 44 px', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  const tall = [];
  const small = [];
  await visitSettingsTabs(s, 390, async (section, tab) => {
    await s.sleep(250);
    const m = JSON.parse(await s.evalJs(`JSON.stringify({
        h: document.getElementById('view').scrollHeight,
        wide: document.documentElement.scrollWidth > window.innerWidth,
        small: [...document.querySelectorAll('#view .pp-tabs__panel:not([hidden]) :is(.input, select, button, summary, .switch, .opt), #view .pps-nav-link, #view [role=tab]')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < ${MIN_TARGET} - 0.5).map((e) => (e.id || e.className || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().height)),
    })`));
    if (m.h > MAX_PHONE_HEIGHT) tall.push(`${section}/${tab}: ${m.h} px`);
    assert.equal(m.wide, false, `${section}/${tab}: sideways scroll at 390`);
    small.push(...m.small.map((x) => `${section}/${tab}: ${x}`));
  });
  assert.deepEqual(tall, [], 'sections taller than the plan allows (report the numbers)');
  assert.deepEqual(small, [], 'targets under 44 px');
});

// ---------- Phase 5: phone selects (Section + Part) ----------

test('browser 390 (Phase 5): a "Section" select and a "Part" select are present, labelled, 44 px and not sideways-scrolling', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=captions', { width: 390 });
  await s.wait('document.querySelector("#view .pp-tabs") !== null && !document.getElementById("view").hasAttribute("aria-busy")');
  const r = JSON.parse(await s.evalJs(`JSON.stringify((() => {
    const sectionSel = document.querySelector('.pps-nav select, .pps-nav-select');
    const partSel = document.querySelector('.pps-part-select, [data-phone-nav="part"]');
    const h = (el) => el ? Math.round(el.getBoundingClientRect().height) : 0;
    const label = (el) => {
      if (!el) return null;
      const id = el.id;
      const ar = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (ar && !ar.includes(' ')) { const lel = document.getElementById(ar); return lel ? lel.textContent : ar; }
      return ar || (id && document.querySelector('label[for="' + id + '"]')?.textContent) || null;
    };
    return {
      sectionExists: sectionSel !== null,
      partExists: partSel !== null,
      sectionLabel: label(sectionSel),
      partLabel: label(partSel),
      sectionH: h(sectionSel),
      partH: h(partSel),
      sectionOptions: sectionSel ? sectionSel.options.length : 0,
      over: document.documentElement.scrollWidth > window.innerWidth,
    };
  })())`));
  assert.equal(r.sectionExists, true, 'Section select must exist at 390');
  assert.equal(r.partExists, true, 'Part select must exist at 390');
  assert.ok(r.sectionLabel && /section/i.test(r.sectionLabel), `Section select must be labelled "Section" (got: ${r.sectionLabel})`);
  assert.ok(r.partLabel && /part/i.test(r.partLabel), `Part select must be labelled "Part" (got: ${r.partLabel})`);
  assert.ok(r.sectionH >= 44, `Section select height must be >= 44 px (got ${r.sectionH})`);
  assert.ok(r.partH >= 44, `Part select height must be >= 44 px (got ${r.partH})`);
  assert.ok(r.sectionOptions >= 6, `Section select must have >= 6 options (got ${r.sectionOptions})`);
  assert.equal(r.over, false, 'no sideways scroll at 390');
});

test('browser 390 (Phase 5): the selects REPLACE the sideways rows: the section links and the tab row are not shown on a phone', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=voice', { width: 390 });
  await s.wait('document.querySelector("#view .pp-tabs") !== null && !document.getElementById("view").hasAttribute("aria-busy")');
  const r = JSON.parse(await s.evalJs(`JSON.stringify({
    linksShown: [...document.querySelectorAll('.pps-nav-link')].some((el) => el.getClientRects().length > 0),
    tabRowShown: [...document.querySelectorAll('#view .pp-tabs__list')].some((el) => el.getClientRects().length > 0),
    selectsShown: ['.pps-nav-select', '.pps-part-select'].every((q) => document.querySelector(q)?.getClientRects().length > 0),
  })`));
  assert.deepEqual(r, { linksShown: false, tabRowShown: false, selectsShown: true }, 'one way to move on a phone: the two selects');
});

test('browser 390 (Phase 5): selecting a part navigates to that tab panel', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=voice', { width: 390 });
  await s.wait('document.querySelector("#view .pp-tabs") !== null && !document.getElementById("view").hasAttribute("aria-busy")');
  // Change the Part select to 'captions' and verify the captions tab panel becomes visible
  await s.evalJs(`
    const partSel = document.querySelector('.pps-part-select, [data-phone-nav="part"]');
    if (partSel) { partSel.value = 'captions'; partSel.dispatchEvent(new Event('change', { bubbles: true })); }
  `);
  await s.wait('document.querySelector("#view [role=tabpanel][data-tab=captions]:not([hidden])") !== null');
  assert.ok(true, 'captions tab panel became visible after Part select change');
});

test('browser 1440 (Phase 5): selects are hidden, section nav links and tab row are visible', { skip }, async (t) => {
  const s = await need(t);
  if (!s) return;
  await s.open('#/settings/voice?tab=voice', { width: 1440 });
  await s.wait('document.querySelector("#view .pp-tabs") !== null && !document.getElementById("view").hasAttribute("aria-busy")');
  const r = JSON.parse(await s.evalJs(`JSON.stringify({
    sectionSelectHidden: !document.querySelector('.pps-nav select, .pps-nav-select')?.getClientRects().length,
    partSelectHidden: !document.querySelector('.pps-part-select, [data-phone-nav="part"]')?.getClientRects().length,
    navLinksVisible: document.querySelectorAll('.pps-nav-link').length > 0 && [...document.querySelectorAll('.pps-nav-link')].some(el => el.getClientRects().length > 0),
    tabsVisible: document.querySelectorAll('#view [role=tab]').length > 0,
  })`));
  assert.equal(r.sectionSelectHidden, true, 'Section select must be hidden at 1440 (or not exist)');
  assert.equal(r.partSelectHidden, true, 'Part select must be hidden at 1440 (or not exist)');
  assert.equal(r.navLinksVisible, true, 'Nav links must be visible at 1440');
  assert.equal(r.tabsVisible, true, 'Tab row must be visible at 1440');
});
