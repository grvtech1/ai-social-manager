// 7 Dec: the old video page (public/js/views/studio.js). The "..." dropdown of its tool row is gone: every entry is an ordinary visible
// button in the same row, Cancel last. And one error is shown once: the render-failed box and the failed-job boxes no longer repeat a message
// the page already says above them. No browser here (test/studio-tools-row-browser.test.js draws the page); dependency-free.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/studio-tools-row.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { unrepeated } from '../public/js/status.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const studio = read('public', 'js', 'views', 'studio.js');
const css = read('public', 'css', 'studio.css');

/** The tool row's markup: from its opening tag to the end of the template it is in. */
const row = (() => {
  const from = studio.indexOf('<div class="production-row row">');
  return studio.slice(from, studio.indexOf('</div>`;', from));
})();

test('the tool row has no dropdown: no toggle button, no menu, no outside-click code, no styles for them', () => {
  assert.ok(row.length > 500, 'the row was found');
  assert.doesNotMatch(row, /tools-more|data-tools-more|role="menu"|role="menuitem"|aria-haspopup|aria-expanded/);
  assert.doesNotMatch(studio, /toolsMore|tools-more|toolsMoreController/);
  assert.doesNotMatch(css, /tools-more/);
  const strings = read('public', 'js', 'strings.js');
  assert.doesNotMatch(strings, /toolsMore|moreActionsLabel/, 'the strings only the dropdown used are gone');
});

test('every entry of the old dropdown is a visible button of the row, in the order it had, and Cancel item is last', () => {
  const acts = [...row.matchAll(/data-act="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts, ['aivoice', 'record', 'export', 'upload', 'prompter', 'presenter', 'aiclips', 'animated-render', 'animated-render', 'regen', 'compare', 'image', 'variant', 'publish', 'publish', 'manual', 'reschedule', 'reject', 'cancel']);
  assert.equal(acts.at(-1), 'cancel');
  assert.equal(row.lastIndexOf('data-act='), row.indexOf('data-act="cancel"'), 'nothing comes after Cancel');
  assert.ok(row.includes('<button class="btn ghost" type="button" data-act="cancel">Cancel item</button>'), 'Cancel is quiet, as it was in the dropdown');
  for (const label of ['Add narration / media', 'Teleprompter', 'Layout &amp; media', 'AI clips (free)…', 'Regenerate…', 'AI compare…', 'AI image…', 'Hinglish version', 'Publish…', 'Record manual post', 'Reschedule', 'Reject', 'Cancel item']) {
    assert.ok(row.includes(`>${label}</button>`), `${label} is a button of the row`);
  }
  assert.ok(row.includes('>Record manual post</button>'), 'the label the server hints name (fix-reel-manual-check-server.test.js)');
});

test('the rules of which button shows are the ones the dropdown had', () => {
  const guarded = (cond, act) => row.includes(`${cond} ? html\`<button class="btn" type="button" data-act="${act}"`);
  assert.ok(guarded('!LOCKED_UI.has(item.state)', 'prompter'), 'Teleprompter: not once approved, scheduled, uploading or published');
  assert.ok(guarded('!LOCKED_UI.has(item.state)', 'presenter'), 'Layout & media: the same');
  assert.ok(guarded("!['uploading', 'published', 'cancelled'].includes(item.state)", 'compare'));
  assert.ok(guarded("(item.language ?? 'en') === 'en'", 'variant'));
  assert.ok(guarded("['review_required', 'rendered', 'scripted', 'approved', 'scheduled'].includes(item.state)", 'reject'));
  assert.ok(row.includes("!['published', 'uploading', 'cancelled'].includes(item.state) ? html`<button class=\"btn ghost\" type=\"button\" data-act=\"cancel\""), 'Cancel item: not once published, uploading or cancelled');
  assert.ok(row.includes("approved && mode !== 'export_only' && d.next?.action !== 'publish'"), 'Publish');
  assert.ok(row.includes("(approved || waiting) && d.next?.action !== 'manual'"), 'Record manual post');
  assert.ok(row.includes("pkg?.presenter?.mode === 'animated' && !LOCKED_UI.has(item.state)"), 'Make animated video');
});

test('the buttons still wrap on a phone and keep their 44 px target', () => {
  assert.match(css, /\.production-row\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(fs.readFileSync(path.join(ROOT, 'public', 'css', 'app.css'), 'utf8'), /@media \(max-width: 720px\), \(pointer: coarse\) \{ \.btn\.sm \{ min-height: 44px; \} \}/);
});

// ---------- one error, shown once ----------
const NEXT = 'Something failed: Render failed: Uploaded narration is handled separately. Check job error, then retry.';
test('unrepeated: a message already inside what the page says above is dropped', () => {
  assert.deepEqual(unrepeated([NEXT], [{ id: 'render', m: 'Uploaded narration is handled separately' }], (b) => b.m), []);
  assert.deepEqual(unrepeated([NEXT], [{ id: 'job', m: 'Uploaded narration is handled separately' }], (b) => b.m), []);
});

test('unrepeated: a different message stays, and so does one the page has not said yet', () => {
  const boxes = [{ id: 'a', m: 'ffmpeg stopped at 12 s' }, { id: 'b', m: 'The disk is full' }];
  assert.deepEqual(unrepeated([NEXT], boxes, (b) => b.m), boxes);
  assert.deepEqual(unrepeated([], boxes, (b) => b.m), boxes, 'nothing said above: nothing is a repeat');
});

test('unrepeated: a short message that is only a word inside the line above is kept (a different failure), a short one that is the whole line is a repeat', () => {
  const line = 'The video failed: the voice engine timed out. Try again.';
  const boxes = [{ id: 'a', m: 'voice' }, { id: 'b', m: 'timed out' }];
  assert.deepEqual(unrepeated([line], boxes, (b) => b.m), boxes);
  assert.deepEqual(unrepeated(['The disk is full'], [{ id: 'c', m: 'The disk is full' }], (b) => b.m), []);
});

test('unrepeated: the second of two boxes with the same message is dropped too', () => {
  const same = [{ id: 'a', m: 'Quota used up for today' }, { id: 'b', m: 'Quota used up for today' }, { id: 'c', m: 'Another thing' }];
  assert.deepEqual(unrepeated([], same, (b) => b.m).map((b) => b.id), ['a', 'c']);
});

test('unrepeated: the page keeps only the first 160 characters of a failure, so the start of a longer message is enough to call it a repeat', () => {
  const long = `${'The voice engine stopped because '.repeat(8)}and then the file was missing.`;
  assert.ok(long.length > 200);
  assert.deepEqual(unrepeated([`Something failed: Render failed: ${long.slice(0, 160)}. Check job error, then retry.`], [long]), []);
});

test('unrepeated: a box with no message is kept (there is nothing in it to repeat), and the list given is not changed', () => {
  const boxes = Object.freeze([{ id: 'a', m: '' }, { id: 'b', m: null }]);
  assert.deepEqual(unrepeated([NEXT], boxes, (b) => b.m), [...boxes]);
  assert.deepEqual(unrepeated(['x'], Object.freeze([]), (b) => b.m), []);
});

test('the page says a failure once: its render-failed box and failed-job boxes go through unrepeated, after the line the page already shows', () => {
  assert.match(studio, /import \{ describeStatus, unrepeated \} from '\.\.\/status\.js'/);
  assert.match(studio, /unrepeated\(\[d\.next \? d\.next\.text : item\.state_reason\]/);
});
