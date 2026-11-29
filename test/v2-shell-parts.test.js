// R4-V2 P3-B3: the shell parts as pure builders (plan 3.3). Dependency-free: node built-ins only, no DOM, no server.
// The parts return escaped HTML strings and small view objects; what needs a browser (focus, Tab, widths) is in
// test/v2-shell-browser.test.js, v2-phone-gates-browser.test.js and v2-keys-browser.test.js (run by the merge captain).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NAV } from '../public/v2/core/routes.js';
import { STRINGS as S } from '../public/v2/strings/en.js';
import { esc, fill, railNav, countView } from '../public/v2/ui/shell/rail.js';
import { bottomNav } from '../public/v2/ui/shell/bottom-nav.js';
import { systemState, systemPill, backupLine, SYSTEM_HREF } from '../public/v2/ui/shell/system-pill.js';
import { pageBarHtml, topbarActionsHtml } from '../public/v2/ui/shell/page-bar.js';
import { commandItems, filterItems, resultsText, tabWrapTarget, shouldLeave, listHtml, videoItems } from '../public/v2/ui/pp-command.js';
import { KEYS, BOUND_KEYS } from '../public/v2/core/keys.js';
import { keysSheetHtml, keysSheetBox } from '../public/v2/ui/keys-sheet.js';

const V2 = path.resolve(import.meta.dirname, '..', 'public', 'v2');
const count = (s, re) => (s.match(re) ?? []).length;
const attrOf = (html, re) => re.exec(html)?.[1] ?? null;

// ── helpers ─────────────────────────────────────────────────────────────────
test('esc escapes the five HTML characters; fill replaces {name} and leaves unknown names', () => {
  assert.equal(esc('<b a="1">&\'x'), '&lt;b a=&quot;1&quot;&gt;&amp;&#39;x');
  assert.equal(fill('{n} videos need {who}', { n: 12, who: 'you' }), '12 videos need you');
  assert.equal(fill('{n} {missing}', { n: 1 }), '1 {missing}');
});

// ── count badges ────────────────────────────────────────────────────────────
test('countView: hidden at 0 and while unknown; words for the screen reader; 99+ on the face only', () => {
  for (const n of [0, null, undefined, -1, Number.NaN, 1.5, '7']) assert.equal(countView('videos', n).hidden, true, `hidden for ${String(n)}`);
  assert.deepEqual(countView('videos', 12), { hidden: false, text: '12', label: '12 videos need you' });
  assert.equal(countView('videos', 1).label, '1 video needs you');
  assert.equal(countView('problems', 3).label, '3 problems on Today');
  assert.equal(countView('inbox', 2).label, '2 comments are waiting');
  assert.deepEqual(countView('videos', 150), { hidden: false, text: '99+', label: '150 videos need you' });
  assert.equal(countView('nope', 5).hidden, true, 'an unknown badge key shows nothing');
});

// ── tab bar ─────────────────────────────────────────────────────────────────
test('railNav: one link per tab of NAV in order, then More; classes and hooks of F2 kept', () => {
  const html = railNav({});
  const tabs = NAV.filter((n) => n.tab !== null);
  const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, tabs.map((n) => n.hash));
  for (const n of tabs) {
    assert.match(html, new RegExp(`data-nav="${n.key}"`));
    assert.ok(html.includes(`<span class="lbl">${S.nav[n.key]}</span>`), `label of ${n.key}`);
  }
  assert.match(html, /<a class="t-cal" href="#\/calendar"/);
  assert.equal(count(html, /class="t-x"/g), 3, 'posts, stats, automations are the three t-x tabs');
  assert.match(html, /<button class="nav-more" type="button" data-shell="more" data-nav="more" aria-haspopup="dialog">/);
  assert.ok(html.lastIndexOf('nav-more') > html.lastIndexOf('data-nav="automations"'), 'More is last');
});

test('railNav: aria-current on the current tab; a page inside More marks More too; no aria-keyshortcuts on the tabs', () => {
  const v = railNav({ route: 'videos' });
  assert.equal(count(v, /aria-current="page"/g), 1);
  assert.match(v, /data-nav="videos"[^>]*aria-current="page"|aria-current="page"[^>]*data-nav="videos"/);
  const stats = railNav({ route: 'stats' });
  assert.equal(count(stats, /aria-current="page"/g), 2, 'the Stats tab and the More button');
  assert.equal(count(railNav({}), /aria-keyshortcuts/g), 0, 'ARIA reads "G T" as G or T: the G-then-letter keys are documented in the keys sheet, not on the tabs');
});

test('railNav: every badge is in the markup (hidden until a count arrives) with words, on the four badge tabs only', () => {
  const html = railNav({});
  for (const k of ['problems', 'videos', 'inbox', 'posts']) assert.equal(count(html, new RegExp(`data-count="${k}"`, 'g')), 1, k);
  assert.equal(count(html, /data-count="ideas"/g), 0, 'plan 2.1: Ideas has no badge');
  assert.match(html, /class="count c-bad" data-count="problems" role="img" hidden/);
  assert.match(html, /class="count c-you" data-count="videos" role="img" hidden/);
  const full = railNav({ counts: { problems: 3, videos: 12 } });
  assert.match(full, /data-count="problems" role="img" aria-label="3 problems on Today">3</);
  assert.match(full, /data-count="videos" role="img" aria-label="12 videos need you">12</);
  assert.match(full, /data-count="inbox" role="img" hidden/);
});

// ── phone bottom bar and the More sheet ─────────────────────────────────────
test('bottomNav: four bar items then More, F2 hooks kept, badges, current page', () => {
  const html = bottomNav({ route: 'inbox', counts: { inbox: 4 } });
  const bar = NAV.filter((n) => n.phone === 'bar');
  assert.deepEqual([...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]), bar.map((n) => n.hash));
  assert.match(html, /<button type="button" data-shell="more" data-nav="more-p" aria-haspopup="dialog">/);
  assert.equal(count(html, /class="pill"/g), 5);
  assert.equal(count(html, /aria-current="page"/g), 1);
  assert.match(html, /aria-label="4 comments are waiting">4</);
  assert.equal(count(bottomNav({ route: 'posts' }), /aria-current="page"/g), 1, 'a page in More marks the More button');
});

// ── system pill and backup line ─────────────────────────────────────────────
test('systemState: stopped beats paused beats running; no data means running', () => {
  assert.equal(systemState({ emergencyStop: true, paused: { worker: true } }), 'stopped');
  assert.equal(systemState({ paused: { worker: false, scheduler: true } }), 'paused');
  assert.equal(systemState({ paused: { worker: false } }), 'running');
  for (const v of [null, undefined, {}]) assert.equal(systemState(v), 'running');
});

test('systemPill: a link to Automations with the state in words; hidden until the state is known', () => {
  assert.equal(SYSTEM_HREF, NAV.find((n) => n.key === 'automations').hash);
  for (const st of ['running', 'paused', 'stopped']) {
    const html = systemPill(st);
    assert.ok(html.includes(`href="${SYSTEM_HREF}"`));
    assert.ok(html.includes(`>${S.system[st].text}<`), `${st} word`);
    assert.ok(html.includes(`aria-label="${S.system[st].label}"`));
    assert.match(html, new RegExp(`data-state="${st}"`));
    assert.doesNotMatch(html, / hidden/, 'a known state is shown');
  }
  const unknown = systemPill();
  assert.match(unknown, /data-sys hidden/);
  assert.match(unknown, /<span class="dot" aria-hidden="true">/);
});

test('backupLine: the time in the app timezone, a plain words for failed and none', () => {
  assert.equal(backupLine({ ok: true, at: '2026-11-05T21:01:00.000Z' }, 'Asia/Kolkata'), 'Backup OK at 02:31');
  assert.equal(backupLine({ ok: true, at: '2026-11-05T21:01:00.000Z' }, 'UTC'), 'Backup OK at 21:01');
  assert.equal(backupLine({ ok: true }), 'Backup OK');
  assert.equal(backupLine({ ok: true, at: 'not a date' }, 'UTC'), 'Backup OK');
  assert.equal(backupLine({ ok: false, problem: 'x' }), 'Last backup failed');
  assert.equal(backupLine(null), 'No backup yet');
  assert.equal(backupLine(undefined), 'No backup yet');
});

// ── page bar and phone top bar ──────────────────────────────────────────────
test('pageBarHtml: DOM order is the visual order: pill, search, New video, keys, theme, Settings gear', () => {
  const html = pageBarHtml();
  const at = (s) => html.indexOf(s);
  const order = ['data-sys', 'data-action="cmd"', 'data-action="newvideo"', 'data-action="keys"', 'data-action="theme"', 'data-nav="settings"'].map(at);
  assert.ok(order.every((i) => i >= 0), `all six present: ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'increasing = the order they are drawn');
  assert.match(html, /<button class="searchbtn" type="button" data-action="cmd" aria-keyshortcuts="Control\+K" aria-label="Search or do anything">/);
  assert.match(html, /<kbd>Ctrl K<\/kbd>/);
  assert.match(html, /<button class="btn" type="button" data-action="newvideo" aria-keyshortcuts="N" aria-label="New video">.*<span class="nv-lbl">New video<\/span>/s);
  assert.doesNotMatch(html, /aria-keyshortcuts="G /, "no G-sequence in aria-keyshortcuts");
  assert.match(html, /<button class="btn btn-icon nv" type="button" data-action="keys" aria-keyshortcuts="\?" aria-label="Keyboard shortcuts">/);
  assert.match(html, /<button class="btn btn-icon nv" type="button" data-action="theme" aria-label="Change theme">/);
  assert.match(html, /<a class="btn btn-icon gear" href="#\/settings" data-nav="settings" aria-label="Settings">/);
  assert.equal(count(html, /<svg/g), count(html, /<svg [^>]*aria-hidden="true"/g), 'every icon is hidden from the screen reader');
});

test('topbarActionsHtml: search and New video as 44 px icon buttons with names', () => {
  const html = topbarActionsHtml();
  assert.equal(count(html, /<button class="btn btn-icon"/g), 2);
  assert.match(html, /data-action="cmd" aria-label="Search and actions"/);
  assert.match(html, /data-action="newvideo" aria-label="New video"/);
  assert.ok(html.indexOf('data-action="cmd"') < html.indexOf('data-action="newvideo"'));
});

// ── command bar: the pure part ──────────────────────────────────────────────
test('commandItems: Do first, then Go to (every page in NAV), then the six Settings sections', () => {
  const items = commandItems({});
  const groups = [...new Set(items.map((i) => i.group))];
  assert.deepEqual(groups, ['do', 'go', 'settings']);
  assert.ok(items.some((i) => i.group === 'do' && i.label === 'New video'));
  const go = items.filter((i) => i.group === 'go');
  assert.deepEqual(go.map((i) => i.hash), NAV.map((n) => n.hash));
  assert.deepEqual(go.map((i) => i.label), NAV.map((n) => S.nav[n.key]));
  assert.deepEqual(items.filter((i) => i.group === 'settings').map((i) => i.hash), ['accounts', 'brand', 'voice', 'ai', 'rules', 'system'].map((s) => `#/settings/${s}`));
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, 'ids are unique');
  assert.ok(Object.isFrozen(items[0]), 'items are frozen');
});

test('commandItems: extra Do verbs from the caller come first in the Do group', () => {
  const run = () => {};
  const items = commandItems({ extraDo: [{ id: 'do-resume', label: 'Resume work', run }] });
  assert.equal(items[0].id, 'do-resume');
  assert.equal(items[0].group, 'do');
  assert.equal(items[0].run, run);
});

test('filterItems: empty query keeps all; case-insensitive; trims; no match is []; the input is not changed', () => {
  const items = commandItems({});
  const before = JSON.stringify(items.map((i) => i.id));
  assert.equal(filterItems(items, '').length, items.length);
  assert.equal(filterItems(items, '   ').length, items.length);
  assert.deepEqual(filterItems(items, ' IMAGE ').map((i) => i.label), ['Image posts']);
  assert.ok(filterItems(items, 'new').some((i) => i.label === 'New video'));
  assert.deepEqual(filterItems(items, 'zzzz'), []);
  assert.notEqual(filterItems(items, ''), items, 'a new array');
  assert.equal(JSON.stringify(items.map((i) => i.id)), before);
});

test('commandItems: a Do item turns single-key shortcuts off or on, by the state it is given', () => {
  const off = commandItems({ singleKeysOn: true }).find((i) => i.action === 'toggleSingleKeys');
  assert.equal(off.label, 'Turn single-key shortcuts off');
  assert.equal(off.group, 'do');
  assert.equal(commandItems({ singleKeysOn: false }).find((i) => i.action === 'toggleSingleKeys').label, 'Turn single-key shortcuts on');
  assert.equal(commandItems({}).find((i) => i.action === 'toggleSingleKeys').label, 'Turn single-key shortcuts off', 'on by default');
});

test('shouldLeave: only a command that changes the page leaves focus to the router', () => {
  assert.equal(shouldLeave({ hash: '#/videos' }, '#/today'), true);
  assert.equal(shouldLeave({ hash: '#/today' }, '#/today'), false, 'same page: focus goes back to the opener');
  assert.equal(shouldLeave({ action: 'toggleSingleKeys' }, '#/today'), false);
  assert.equal(shouldLeave({ run() {} }, '#/today'), false);
  assert.equal(shouldLeave(undefined, '#/today'), false);
});

test('listHtml: one labelled group per heading, options inside the group, no presentation rows, the active option marked', () => {
  const entries = [
    { group: 'do', label: 'New video' }, { group: 'go', label: 'Today' }, { group: 'go', label: 'Videos' },
  ];
  const html = listHtml(entries, 1);
  assert.equal(count(html, /role="group" aria-labelledby="pp-cmd-g-(do|go)"/g), 2);
  assert.match(html, /<div class="pp-cmd-group" id="pp-cmd-g-go">Go to<\/div>/);
  assert.equal(count(html, /role="option"/g), 3);
  assert.match(html, /id="pp-cmd-o-1"[^>]*aria-selected="true">Today/);
  assert.equal(count(html, /aria-selected="true"/g), 1);
  assert.doesNotMatch(html, /role="presentation"/);
  assert.match(listHtml([], 0), /No results/);
});

test('listHtml: a video title or id from the server cannot break out of the markup', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const html = listHtml([{ group: 'videos', label: evil, hash: '#/videos/1' }, { group: 'videos', label: '"><script>alert(2)</script>', hash: '#/videos/2' }], 0);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /<script/i);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(count(html, /role="option"/g), 2, 'still exactly the two options');
  assert.doesNotMatch(html, /onerror=alert(1)>/, 'the attribute text is inert escaped text');
});

test('videoItems: matches the title, at most 5, and a video id with quotes or slashes is URL-encoded in its link', () => {
  const videos = [{ id: '"x"/<y>', title: 'Alpha video' }, ...Array.from({ length: 8 }, (_, i) => ({ id: String(i), title: `Beta ${i}` })), { id: 'n', title: null }];
  const found = videoItems(videos, ' ALPHA ');
  assert.equal(found.length, 1);
  assert.equal(found[0].hash, '#/videos/%22x%22%2F%3Cy%3E');
  assert.equal(found[0].group, 'videos');
  assert.equal(videoItems(videos, 'beta').length, 5, 'at most five');
  assert.deepEqual(videoItems(videos, ''), [], 'nothing until something is typed');
});

test('resultsText: one, many and none, in words', () => {
  assert.equal(resultsText(1), '1 result');
  assert.equal(resultsText(7), '7 results');
  assert.equal(resultsText(0), 'No results');
});

test('tabWrapTarget: Tab on the last control wraps to the first, Shift+Tab on the first wraps to the last, focus outside comes in', () => {
  const [a, b, c] = ['a', 'b', 'c'];
  const items = [a, b, c];
  assert.equal(tabWrapTarget(items, c, false), a, 'last -> first');
  assert.equal(tabWrapTarget(items, a, true), c, 'first, shifted -> last');
  assert.equal(tabWrapTarget(items, b, false), null, 'the middle moves on its own');
  assert.equal(tabWrapTarget(items, b, true), null);
  assert.equal(tabWrapTarget(items, 'body', false), a, 'focus left the dialog: back to the first');
  assert.equal(tabWrapTarget(items, 'body', true), c, 'focus left the dialog, shifted: the last');
  assert.equal(tabWrapTarget([a], a, false), a, 'one control: stay on it');
  assert.equal(tabWrapTarget([a], a, true), a);
  assert.equal(tabWrapTarget([], 'body', false), null, 'nothing to focus');
});

// ── keys table and the keys sheet ───────────────────────────────────────────
test('KEYS: unique ids, every row has words, every Go-to key leads to a NAV page', () => {
  assert.ok(KEYS.length >= 15, `rows: ${KEYS.length}`);
  assert.equal(new Set(KEYS.map((r) => r.id)).size, KEYS.length);
  for (const r of KEYS) {
    assert.ok(S.keys.rows[r.id], `words for ${r.id}`);
    assert.ok(S.keys.scopes[r.scope], `scope ${r.scope}`);
    assert.ok(Array.isArray(r.keys) && r.keys.every((alt) => Array.isArray(alt) && alt.length > 0));
  }
  assert.ok(Object.isFrozen(KEYS));
  for (const id of ['goToday', 'goVideos', 'goIdeas', 'goInbox', 'goStats']) assert.ok(KEYS.some((r) => r.id === id && r.seq), id);
});

test('keysSheetHtml: a real table, every row once, keys in <kbd>, sequences say "then"', () => {
  const html = keysSheetHtml();
  assert.match(html, /<table class="pp-keys-table">/);
  assert.match(html, /<caption class="u-sr-only">Keyboard shortcuts<\/caption>/);
  assert.equal(count(html, /<tr>/g), BOUND_KEYS.length + 1, 'a header row and one row for each key that does something today');
  for (const r of BOUND_KEYS) assert.ok(html.includes(esc(S.keys.rows[r.id])), r.id);
  for (const r of KEYS.filter((k) => !k.bound)) assert.ok(!html.includes(esc(S.keys.rows[r.id])), `${r.id} is not in the sheet until its owner binds it`);
  assert.match(html, /<kbd>G<\/kbd> then <kbd>T<\/kbd>/);
  assert.match(html, /<kbd>Ctrl<\/kbd>\+<kbd>K<\/kbd> or <kbd>\/<\/kbd>/);
  assert.doesNotMatch(html, /style=/);
});

test('KEYS: wave 2 bound the list keys (Videos, Inbox, Ideas, Posts) and the queue keys (Inbox, Ideas): every row answers to something now', () => {
  const unbound = KEYS.filter((r) => !r.bound).map((r) => r.id);
  assert.deepEqual(unbound, [], 'a key stays unbound only until its page lands; none is left');
  for (const id of ['next', 'previous', 'keep', 'later', 'drop', 'edit', 'undo', 'search', 'goToday', 'goVideos', 'goIdeas', 'goInbox', 'goStats', 'newVideo', 'keys', 'tabs', 'close']) assert.equal(KEYS.find((r) => r.id === id).bound, true, id);
  assert.deepEqual(BOUND_KEYS.map((r) => r.id), KEYS.filter((r) => r.bound).map((r) => r.id));
  assert.ok(Object.isFrozen(BOUND_KEYS));
});

test('keysSheetBox: the scrolling table is a labelled, focusable region; the switch is inside the sheet; a status line for changes', () => {
  const html = keysSheetBox();
  assert.match(html, /<div class="pp-keys-scroll" tabindex="0" role="region" aria-labelledby="pp-keys-title">/);
  assert.match(html, /<h2 id="pp-keys-title">Keyboard shortcuts<\/h2>/);
  assert.match(html, /<label[^>]*><input type="checkbox" data-single-keys>[^<]*Single-key shortcuts/);
  assert.equal(count(html, /role="status"/g), 1, 'one status element in the sheet');
  assert.ok(html.includes(keysSheetHtml()));
});

// ── static rules for these files ────────────────────────────────────────────
const OWN = ['ui/shell/rail.js', 'ui/shell/bottom-nav.js', 'ui/shell/system-pill.js', 'ui/shell/page-bar.js', 'ui/pp-command.js', 'core/keys.js', 'ui/keys-sheet.js', 'css/components/shell.css'];
const read = (f) => fs.readFileSync(path.join(V2, f), 'utf8');
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');

test('my files: under 400 lines, no confirm( no style attribute, no console, no on*= handler', () => {
  for (const f of OWN) {
    const src = read(f);
    assert.ok(src.split('\n').length <= 400, `${f} lines`);
    if (!f.endsWith('.js')) continue;
    const code = stripJs(src);
    assert.doesNotMatch(code, /\bconfirm\(/, `${f}: confirm(`);
    assert.doesNotMatch(code, /(?<![\w-])style=|setAttribute\(\s*['"]style/, `${f}: style`);
    assert.doesNotMatch(code, /console\.(log|debug)/, `${f}: console`);
    assert.doesNotMatch(code, /\son[a-z]+=["'`]/, `${f}: inline handler`);
  }
});

test('commandItems: when settingsIndex is passed, one item per field appears (label = "field · section", hash = fieldHref)', () => {
  const index = {
    'publishing.postTimes.youtube': { section: 'rules', tab: 'publishing', label: 'Usual posting time' },
    'system.kaggle.enabled': { section: 'system', tab: 'advanced', label: 'Render on a free Kaggle GPU' },
  };
  const items = commandItems({ settingsIndex: index });
  const fieldItems = items.filter((i) => i.group === 'field');
  assert.equal(fieldItems.length, 2, 'one item per field');
  const posting = fieldItems.find((i) => i.id === 'field-publishing.postTimes.youtube');
  assert.ok(posting, '"posting" field item exists');
  assert.match(posting.label, /Usual posting time/);
  assert.match(posting.label, /rules/i);
  assert.ok(posting.hash.includes('publishing.postTimes.youtube'), 'hash is the deep link');
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, 'no duplicate ids');
});

test('commandItems: "posting" query finds "Usual posting time"; "kaggle" finds Kaggle GPU field', () => {
  const index = {
    'publishing.postTimes.youtube': { section: 'rules', tab: 'publishing', label: 'Usual posting time' },
    'system.kaggle.enabled': { section: 'system', tab: 'advanced', label: 'Render on a free Kaggle GPU' },
  };
  const items = commandItems({ settingsIndex: index });
  assert.ok(filterItems(items, 'posting').some((i) => i.label.includes('Usual posting time')));
  assert.ok(filterItems(items, 'kaggle').some((i) => i.label.includes('Kaggle')));
});

test('boot budget: the boot modules never import the command bar or the keys sheet statically; the glue imports them lazily', () => {
  for (const f of ['ui/shell/rail.js', 'ui/shell/bottom-nav.js', 'ui/shell/system-pill.js', 'ui/shell/page-bar.js', 'core/keys.js']) {
    const code = stripJs(read(f));
    assert.doesNotMatch(code, /^\s*(?:import|export)\b[^;]*from\s+['"][^'"]*(pp-command|keys-sheet)/m, `${f}: static import of a lazy part`);
  }
  const glue = stripJs(read('ui/shell/page-bar.js'));
  assert.match(glue, /import\(\s*['"]\.\.\/pp-command\.js['"]\s*\)/);
  assert.match(glue, /import\(\s*['"]\.\.\/keys-sheet\.js['"]\s*\)/);
});
