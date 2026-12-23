// App v5 P1A: the pure Home renderers (strings in, HTML out; no DOM). Text from the data is escaped, nothing carries a style
// attribute, the preflight band is absent when there are no rows, and the AI PICK note is one component with Undo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVideos } from '../public/v2/shared/status-model.js';
import { html, raw, esc } from '../public/v5/core/html.js';
import { bandView, looksView, boardView, promptView } from '../public/v5/features/home/home.view.js';
import { buildBoard } from '../public/v5/features/home/board.model.js';
import { LOOKS, preflightRows } from '../public/v5/features/home/home.model.js';
import { topBarView } from '../public/v5/ui/top-bar.js';
import { aiPick } from '../public/v5/ui/ai-pick.js';
import { SPRITE, icon } from '../public/v5/ui/icons.js';

const noStyle = (s) => assert.doesNotMatch(String(s), /\sstyle\s*=/i);

test('html escapes values and keeps raw() parts', () => {
  assert.equal(esc(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(String(html`<b>${'<i>'}</b>${raw('<u></u>')}${['<x>', raw('<y>')]}`), '<b>&lt;i&gt;</b><u></u>&lt;x&gt;<y>');
  assert.equal(String(html`${null}${undefined}${false}${0}`), '0');
});

test('bandView: nothing without rows; block and warn rows carry their level and the fix text', () => {
  assert.equal(String(bandView([])), '');
  const out = String(bandView(preflightRows({ checks: [{ id: 'd', level: 'warn', message: 'Disk <low>', fix: 'Free 2 GB' }, { id: 'k', level: 'block', message: 'Kaggle', fix: '' }] })));
  assert.match(out, /id="preflight"/);
  assert.ok(out.indexOf('band-row block') < out.indexOf('band-row warn'), 'block first');
  assert.match(out, /Disk &lt;low&gt;/);
  assert.match(out, /Free 2 GB/);
  noStyle(out);
});

test('bandView: one compact chip that counts the rows and opens the full list (W1.3)', () => {
  const rows = (...levels) => preflightRows({ checks: levels.map((level, i) => ({ id: `c${i}`, level, message: `Message ${i}`, fix: `Fix ${i}` })) });
  const three = String(bandView(rows('warn', 'warn', 'block')));
  assert.match(three, /^<details class="band[^"]*" id="preflight"/, 'a disclosure the top bar link can reach');
  assert.match(three, /<summary class="band-chip block"[^>]*>[\s\S]*Setup needs 3 things[\s\S]*<\/summary>/, 'the chip names the count and is strong when a row blocks');
  assert.doesNotMatch(three.split('</summary>')[0], /Message/, 'the rows are not in the chip');
  assert.equal((three.split('</summary>')[1].match(/class="band-row /g) ?? []).length, 3, 'all rows stay in the list');
  assert.match(three, /Fix 0/);
  assert.match(String(bandView(rows('warn'))), /<summary class="band-chip warn"[^>]*>[\s\S]*Setup needs 1 thing[\s\S]*<\/summary>/, 'singular, and the lighter style');
  assert.doesNotMatch(String(bandView(rows('warn'))), /1 things/);
  noStyle(three);
});

test('bandView: a screen reader hears how many rows block making videos; nothing extra for warnings only', () => {
  const rows = (...levels) => preflightRows({ checks: levels.map((level, i) => ({ id: `c${i}`, level, message: `Message ${i}`, fix: '' })) });
  const chip = (out) => out.split('</summary>')[0];
  assert.match(chip(String(bandView(rows('warn', 'warn', 'block')))), /Setup needs 3 things<\/span><span class="sr">, 1 blocks making videos<\/span>/);
  assert.match(chip(String(bandView(rows('block', 'block', 'warn')))), /<span class="sr">, 2 block making videos<\/span>/);
  assert.doesNotMatch(chip(String(bandView(rows('warn', 'warn')))), /class="sr"|block making/);
});

test('looksView: 6 looks, each frame by class (no inline picture), Paper drawing included, the text card drawn', () => {
  const out = String(looksView(LOOKS));
  assert.equal((out.match(/class="lk"/g) ?? []).length, 6);
  for (const k of ['face', '3d', 'screen', 'riso', 'clip']) assert.match(out, new RegExp(`fr look-${k}`));
  assert.match(out, /Paper drawing/);
  assert.match(out, /txtcard/);
  noStyle(out);
});

test('boardView: 4 columns with counts; titles escaped with their lang; covers as <img>; See all when more', () => {
  const items = [
    { id: 'a', title: '<script>x</script>', state: 'idea', language: 'hinglish', updated_at: '2026-12-01' },
    ...[1, 2, 3, 4].map((n) => ({ id: `p${n}`, title: `Posted ${n}`, state: 'published', updated_at: `2026-12-0${n}`, coverUrl: `/files/media/p${n}/cover.png` })),
  ];
  const out = String(boardView(buildBoard(buildVideos({ items }))));
  assert.equal((out.match(/class="col"/g) ?? []).length, 4);
  assert.match(out, /&lt;script&gt;x&lt;\/script&gt;/);
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /lang="hi-Latn"/);
  assert.match(out, /<img src="\/files\/media\/p4\/cover.png" alt=""/);
  assert.match(out, /data-more="posted"[^>]*>See all 4</);
  assert.match(out, /Nothing here yet/);
  noStyle(out);
});

test('boardView: a video in "Ready to post" links to its Post screen; other columns do not', () => {
  const items = [
    { id: 'cnt_ready&1', title: 'Approved one', state: 'approved', updated_at: '2026-12-02' },
    { id: 'cnt_idea', title: 'An idea', state: 'idea', updated_at: '2026-12-01' },
  ];
  const out = String(boardView(buildBoard(buildVideos({ items }))));
  assert.match(out, /<a class="vl" href="#\/post\/cnt_ready%261">Approved one<\/a>/);
  assert.doesNotMatch(out, /#\/post\/cnt_idea/);
  noStyle(out);
});

test('boardView: a search with no hits says so', () => {
  const out = String(boardView(buildBoard([], { search: 'zzz' }), { search: 'zzz' }));
  assert.match(out, /No video matches &quot;zzz&quot;/);
});

test('promptView: a labelled textarea and the main button; busy disables it; a message shows', () => {
  const idle = String(promptView({}));
  assert.match(idle, /<h2 id="prompt-title">What&#39;s your next video about\?<\/h2>/);
  assert.match(idle, /<textarea[^>]*aria-labelledby="prompt-title"/);
  assert.match(idle, /Write the script/);
  const busy = String(promptView({ busy: true, say: 'Starting', bad: false }));
  assert.match(busy, /disabled/);
  assert.match(String(promptView({ say: 'Nope', bad: true })), /class="say bad" role="status"[^>]*>Nope/);
  noStyle(idle);
});

test('topBarView: brand, a visible search box, the needs chip only when something needs him', () => {
  const none = String(topBarView({ needs: 0 }));
  assert.match(none, /AI PopUp/);
  assert.deepEqual([...none.matchAll(/<a class="[a-z]+-link" href="(#\/[a-z]+)">([^<]+)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`), ['#/home Home', '#/videos Videos', '#/results Results', '#/settings Settings']);
  assert.match(none, /type="search"/);
  assert.match(none, /Ctrl K/);
  assert.doesNotMatch(none, /needs you/);
  assert.match(String(topBarView({ needs: 2 })), /href="#preflight"[^>]*>2 things need you</);
  noStyle(none);
});

test('aiPick: the black AI PICK tag, one reason, and Undo (display only: a button with its id, no handler)', () => {
  const out = String(aiPick({ reason: 'Best <hook>', undoId: 'pick-1' }));
  assert.match(out, /class="pick"/);
  assert.match(out, /class="k">AI pick</);
  assert.match(out, /Best &lt;hook&gt;/);
  assert.match(out, /data-undo="pick-1"[^>]*>.*Undo/s);
  assert.doesNotMatch(String(aiPick({ reason: 'x' })), /Undo/, 'no undo id, no Undo button');
});

test('icons: one hidden sprite (class, not a style attribute) and a <use> per icon; symbol ids are prefixed so they never clash with page ids', () => {
  assert.match(SPRITE, /<svg class="sprite" aria-hidden="true"/);
  for (const id of ['search', 'warn', 'arrow', 'pen', 'film']) assert.match(SPRITE, new RegExp(`<symbol id="i-${id}"`));
  assert.equal(String(icon('pen', { small: true })), '<svg class="i s" aria-hidden="true"><use href="#i-pen"/></svg>');
  noStyle(SPRITE);
  const pageIds = [...String(topBarView()).matchAll(/id="([^"]+)"/g), ...String(promptView()).matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  for (const id of pageIds) assert.doesNotMatch(SPRITE, new RegExp(`id="${id}"`), id);
});
