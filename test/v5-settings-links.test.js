// App v5 (UI3 parity, slice A): the links. A0: the two looks can reach each other (a Settings link in the new top bar, "Older screens"
// in the new Settings, "New screens" in the older page bar), and a link target is never built from text typed or sent by anyone.
// A2: every sentence that sends the creator to Settings or to Publishing tools is a real link now.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { STRINGS, fmt } from '../public/v5/strings/en.js';
import { settings as W } from '../public/v5/strings/en.settings.js';
import { topBarView, mountTopBar } from '../public/v5/ui/top-bar.js';
import { uiHref, olderSettingsHref, linked, LINKS } from '../public/v5/ui/text-links.js';
import { resolveTarget } from '../public/v5/features/settings/settings.model.js';
import { parseHash } from '../public/v2/core/route-parse.js';
import { pageBarHtml } from '../public/v2/ui/shell/page-bar.js';
import { SHELLS, parseUi } from '../src/web/ui-switch.js';
import { platformsView } from '../public/v5/features/post/post.view.js';
import { statesView } from '../public/v5/features/post/states.view.js';
import { optionsView } from '../public/v5/features/make/options.view.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { optionTiles, selectedLine } from '../public/v5/features/make/shot.model.js';
import { dockView } from '../public/v5/features/edit/dock.view.js';
import { buildDoc } from '../public/v5/features/edit/doc.model.js';
import { outputClock } from '../public/v5/features/edit/clock.model.js';
import { PKG, TAKE, RULES } from './v5-edit-fixture.js';

const text = (markup) => String(markup).replace(/<[^>]*>/g, '');
const anchors = (markup) => [...String(markup).matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map((m) => ({ href: /href="([^"]*)"/.exec(m[1])?.[1], label: m[2], attrs: m[1] }));
const unescape = (s) => s.replaceAll('&amp;', '&');

// ---------- A0: the top bar ----------
test('the new top bar has one Settings link to #/settings, next to the Results link, in plain words', () => {
  for (const needs of [0, 2]) {
    const bar = String(topBarView({ needs }));
    assert.equal((bar.match(/href="#\/settings"/g) ?? []).length, 1);
    assert.match(bar, new RegExp(`<a [^>]*class="settings-link"[^>]*href="#/settings"[^>]*>${W.link}</a>`));
    assert.ok(bar.indexOf('href="#/results"') < bar.indexOf('href="#/settings"'));
    assert.equal((bar.match(/href="#\/results"/g) ?? []).length, 1, 'the Results link is still the only one');
  }
  assert.equal(W.link, 'Settings');
});

// ---------- A0: the way between the two looks ----------
test('uiHref: only the three looks have an address; anything else is no link at all', () => {
  assert.equal(uiHref(2), '/?ui=2');
  assert.equal(uiHref('3'), '/?ui=3');
  assert.equal(uiHref(1), '/?ui=1');
  for (const odd of ['2x', '', '../x', '/?ui=2&x=1', null, undefined, 4, 0, -1, 2.5, {}, [], 'javascript:alert(1)', '2\n3']) assert.equal(uiHref(odd), null, String(odd));
});

test('uiHref gives exactly what the server accepts for the switch', () => {
  for (const n of [1, 2, 3]) assert.equal(parseUi(new URL(uiHref(n), 'http://x').searchParams.get('ui')), n);
  assert.ok(fs.existsSync(new URL(`../public/${SHELLS[2]}`, import.meta.url)) && fs.existsSync(new URL(`../public/${SHELLS[3]}`, import.meta.url)), 'both looks have a shell file');
});

test('olderSettingsHref: the older look at a known Settings section; any other name is the older look itself', () => {
  assert.equal(olderSettingsHref('accounts'), '/?ui=2#/settings/accounts');
  assert.equal(olderSettingsHref('voice', { tab: 'reel' }), '/?ui=2#/settings/voice?tab=reel');
  assert.equal(olderSettingsHref(), '/?ui=2');
  for (const odd of ['nope', '../x', 'accounts/../x', '', null, 5, 'a b', 'constructor']) assert.equal(olderSettingsHref(odd), '/?ui=2', String(odd));
  assert.equal(olderSettingsHref('voice', { tab: '"><x' }), '/?ui=2#/settings/voice', 'an odd tab is dropped');
});

test('the new Settings page says "Older screens" and links to the older look once', async () => {
  const { openModel } = await import('../public/v5/features/settings/settings.model.js');
  const { pageView } = await import('../public/v5/features/settings/settings.view.js');
  const out = String(pageView(openModel({ data: { settings: {}, memory: {}, problems: [] }, hostname: 'localhost' }), { current: 'reel-engine' }));
  const to = anchors(out).filter((a) => /ui=/.test(a.href ?? ''));
  assert.deepEqual(to.map((a) => a.href), ['/?ui=2']);
  assert.equal(to[0].label, W.olderLink);
  assert.match(out, new RegExp(W.olderTitle));
});

test('the older page bar has one "New screens" link to the new look, and it is a plain link', () => {
  const bar = pageBarHtml();
  assert.equal((bar.match(/href="\/\?ui=3"/g) ?? []).length, 1);
  assert.match(bar, /<a class="btn btn-quiet nv nv-wide" href="\/\?ui=3">New screens<\/a>/);
  assert.doesNotMatch(bar, /ui=2|ui=1/);
  assert.ok(bar.indexOf('data-action="theme"') < bar.indexOf('href="/?ui=3"') && bar.indexOf('href="/?ui=3"') < bar.indexOf('data-nav="settings"'));
});

// The text button is the widest part of the page bar's right side: at 1,100 px it pushed the Calendar and More tabs onto the status pill.
// Even at 1,440 px it put the Automations tab 29 px onto the pill, so it is drawn only from 96rem (1,536 px); below that the older look is exactly what it was before the link existed.
test('the "New screens" text button is hidden below 96rem in the Reel Pop top bar (so the bar is as wide as before the link)', async () => {
  const { parseRules } = await import('./v2-css-util.mjs');
  const rules = parseRules(fs.readFileSync(new URL('../public/v2/css/looks/reelpop.css', import.meta.url), 'utf8'));
  const hides = rules.filter((r) => /\.nv-wide\b/.test(r.sel));
  assert.equal(hides.length, 1, 'one rule for .nv-wide');
  assert.equal(hides[0].at, '@media (max-width: 95.99rem)');
  assert.match(hides[0].sel, /^:root\[data-look="reelpop"\] \.tabbar \.pagebar \.nv-wide$/);
  assert.match(hides[0].body, /^display:\s*none;?$/);
});

// ---------- A2: the sentences ----------
const P = STRINGS.post;
const ACCOUNTS = '#/settings/accounts'; // a group of the new Settings: no single field
const OLD_TOOLS = '/?ui=2#/settings/accounts?tab=tools'; // the older look's own address of Publishing tools
const SENTENCES = [
  ['not connected', fmt(P.notConnected, { name: 'YouTube' }), 'Settings, under Accounts', ACCOUNTS],
  ['Facebook not connected', P.notConnectedFacebook, 'Settings, under Accounts', ACCOUNTS],
  ['switched off for this video', P.switchedOff, 'Settings, under Publishing rules', '#/settings/rules?field=publishing.platforms'],
  ['cards are off', fmt(STRINGS.edit.cardOff, { n: 2 }), 'Settings, turn on: Show editor cards in the video', '#/settings/voice?field=production.editorCards'],
  ['3D shots are off', STRINGS.make.full.off, 'Settings, Reel engine', '#/settings/reel-engine?field=engineReels.shotPromotion'],
  ['3D reels are off', 'Turn on 3D reels in Settings.', 'Turn on 3D reels in Settings', '#/settings/reel-engine?field=engineReels.enabled'], // the server's own Fix line (src/looks/availability.js)
  ['PC not checked', STRINGS.make.notCheckedFix, 'open Settings and run the checks', '/?ui=2#/settings/voice?tab=reel'],
  ['check platform', STRINGS.postStates.needs_reconciliation.todo, 'Publishing tools', OLD_TOOLS],
  ['stuck', STRINGS.postStates.stuck, 'Publishing tools', OLD_TOOLS],
  ['stuck, approved', STRINGS.postStates.stuckApproved, 'Publishing tools', OLD_TOOLS],
];

test('each sentence becomes one link on its own words: the words are unchanged, the address is the right one', () => {
  for (const [name, sentence, phrase, href] of SENTENCES) {
    const out = String(linked(sentence));
    const found = anchors(out);
    assert.equal(found.length, 1, name);
    assert.equal(found[0].label, phrase, name);
    assert.equal(unescape(found[0].href), href, name);
    assert.equal(text(out), sentence, `${name}: the same words`);
  }
});

test('a link inside the app opens in the same tab; a link to the older look is a plain link too (it changes the look for this browser)', () => {
  for (const [, sentence, , href] of SENTENCES) {
    const [a] = anchors(linked(sentence));
    assert.match(a.attrs, /class="tlink"/);
    assert.doesNotMatch(a.attrs, /target=/, href);
  }
});

test('every in-app link goes to a real field of the new Settings screen; every older-look link is a known address', () => {
  for (const [name, , , href] of SENTENCES) {
    if (href.startsWith('#/settings')) {
      const r = parseHash(href);
      assert.equal(r.name, 'settings', name);
      const target = resolveTarget(r.rest, r.params);
      assert.ok(href === ACCOUNTS ? target.group === 'accounts' : target.field, `${name}: names a place this screen draws`);
    } else {
      assert.match(href, /^\/\?ui=2#\/settings\/(accounts\?tab=tools|voice\?tab=reel)$/, name);
    }
  }
  for (const [phrase, href] of Object.entries(LINKS)) assert.ok(href.startsWith('#/settings') || href.startsWith('/?ui=2'), phrase);
});

test('no sentence of the new screens sends him to Settings or Publishing tools without a link', () => {
  const found = [];
  const walk = (node, where) => {
    if (typeof node === 'string') { if (/\bSettings\b|Publishing tools/.test(node)) found.push([where, node]); } else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, `${where}.${k}`);
  };
  walk(STRINGS, 'STRINGS');
  assert.ok(found.length >= 9, `the scan finds the sentences (${found.length})`);
  for (const [where, sentence] of found) assert.equal(anchors(linked(sentence.replace(/\{(\w+)\}/g, '1'))).length >= 1, true, `${where}: ${sentence}`);
});

test('a sentence with no known phrase is only escaped text, and the words from the data are escaped', () => {
  assert.equal(String(linked('Nothing to do.')), 'Nothing to do.');
  assert.equal(String(linked('<b>x</b> & "y"')), '&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;');
  const mixed = String(linked('<i>Name</i> is not connected. Connect it in Settings, under Accounts.'));
  assert.match(mixed, /^&lt;i&gt;Name&lt;\/i&gt; is not connected\. Connect it in <a /);
  assert.equal(String(linked(undefined)), '');
  assert.equal(String(linked(null)), '');
});

// ---------- A2: the screens that show them ----------
test('Post: a platform that is not connected shows its sentence with the link; one that can post shows its note', () => {
  const rows = [
    { key: 'youtube', name: 'YouTube Short', on: false, canPost: false, reason: fmt(P.notConnected, { name: 'YouTube' }), note: '', fix: null },
    { key: 'instagram', name: 'Instagram Reel', on: true, canPost: true, reason: '', note: 'Goes out as a Reel', fix: null },
  ];
  const out = String(platformsView(rows));
  assert.equal(anchors(out).length, 1);
  assert.match(out, /Connect it in <a class="tlink" href="#\/settings\/accounts">Settings, under Accounts<\/a>\./);
  assert.match(out, /Goes out as a Reel/);
});

test('Post: the Your posts panel links Publishing tools', () => {
  const out = String(statesView([{ key: 'instagram', name: 'Instagram', todo: STRINGS.postStates.stuck, word: 'Queued', tone: 'warn' }]));
  assert.equal(anchors(out).length, 1);
  assert.match(out, /press Cancel for it in <a class="tlink" href="\/\?ui=2#\/settings\/accounts\?tab=tools">Publishing tools<\/a> and post it again\./);
});

test('Edit: the line that says the cards are off links to the switch', () => {
  const doc = buildDoc({ pkg: PKG, take: TAKE, rules: RULES });
  const clock = outputClock(doc, { rules: RULES, speed: 1 });
  const [first] = doc.inserts;
  const out = String(dockView({ doc, clock, selected: { insert: first.n }, notes: [{ takeId: first.takeId, fromWord: first.fromWord, code: 'off' }] }));
  assert.match(out, /<a class="tlink" href="#\/settings\/voice\?field=production\.editorCards">Settings, turn on: Show editor cards in the video<\/a>\./);
});

test('Make: the off sentence of the full-size 3D shot links to the switch; a PC that was not checked links to the older check', () => {
  const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
  const make = (change, opts = {}) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight, ...opts });
  const off = make((m) => { m.shotPromotion = false; m.shots[3] = { ...m.shots[3], saved: { verdict: 'verified', reason: null } }; return m; });
  const panel = String(detailView(off, selectedLine(off, 'l4'), {}));
  // U1a: the link remembers this video and this shot (test/v5-make-return.test.js has the whole story)
  assert.match(panel, /<a class="tlink" href="#\/settings\/reel-engine\?field=engineReels\.shotPromotion&amp;back=%23%2Fmake%2Fcnt_makefixture01%3Fshot%3Dl4%26n%3D4">Settings, Reel engine<\/a>\./);
  const unchecked = make((m) => m, { preflight: null });
  const tiles = optionsView(optionTiles(unchecked, selectedLine(unchecked, 'l4')));
  assert.match(String(tiles), /<a class="tlink" href="\/\?ui=2#\/settings\/voice\?tab=reel">open Settings and run the checks<\/a>\./);
});

test('the links carry no style attribute', () => {
  for (const [, sentence] of SENTENCES) assert.doesNotMatch(String(linked(sentence)), /\sstyle\s*=/i);
});

// ---------- fix round ----------
test('F1: Publishing tools opens the older Accounts page on its Publishing tools tab, the address the older look itself uses', () => {
  assert.equal(olderSettingsHref('accounts', { tab: 'tools' }), '/?ui=2#/settings/accounts?tab=tools');
  const own = fs.readFileSync(new URL('../public/v2/features/videos/videos.api.js', import.meta.url), 'utf8');
  assert.ok(own.includes("href: '#/settings/accounts?tab=tools'"), 'the older look links its own Publishing tools this way');
  const out = text(String(statesView([{ key: 'instagram', name: 'Instagram', todo: STRINGS.postStates.stuck, word: 'Queued', tone: 'warn' }])));
  assert.match(out, /Publishing tools/);
  for (const key of ['needs_reconciliation', 'stuck', 'stuckApproved']) assert.ok(JSON.stringify(STRINGS.postStates[key]).includes('Publishing tools'), key);
});

test('F6a: the Settings link is the current page on #/settings and on any group or field of it, and only there', () => {
  const marks = { results: new Map(), settings: new Map() };
  const link = (name) => ({ setAttribute: (k, v) => marks[name].set(k, v), removeAttribute: (k) => marks[name].delete(k) });
  const other = { addEventListener() {} };
  const links = { '.results-link': link('results'), '.settings-link': link('settings') };
  const el = { innerHTML: '', querySelector: (sel) => links[sel] ?? other };
  let onHash;
  const win = { location: { hash: '#/settings' }, addEventListener: (name, fn) => { if (name === 'hashchange') onHash = fn; } };
  mountTopBar(el, { doc: other, win });
  assert.equal(marks.settings.get('aria-current'), 'page');
  assert.equal(marks.results.has('aria-current'), false);
  for (const hash of ['#/settings/voice', '#/settings/voice?field=production.editorCards', '#/settings?x=1']) {
    win.location.hash = hash;
    onHash();
    assert.equal(marks.settings.get('aria-current'), 'page', hash);
  }
  for (const hash of ['#/results', '#/home', '', '#/settingsx', '#/post/abc']) {
    win.location.hash = hash;
    onHash();
    assert.equal(marks.settings.has('aria-current'), false, `not on ${hash}`);
  }
  win.location.hash = '#/results';
  onHash();
  assert.equal(marks.results.get('aria-current'), 'page', 'the Results link still works the same way');
});
