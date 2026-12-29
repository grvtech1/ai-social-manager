// "Show a web page": what the screen draws, without a browser. Made-up data only. The page's own words and the site's text are
// untrusted: they are escaped, and only a file of this app is ever a picture's address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGECARD as W } from '../public/v5/strings/en.pagecard.js';
import { pressWord, screenOf, startDraft, withPicture } from '../public/v5/features/pagecard/page.model.js';
import { chooseView, inkView, lineView, printView } from '../public/v5/features/pagecard/page.view.js';
import { sideView } from '../public/v5/features/pagecard/page.side.view.js';

const UI = { busy: '', source: 's1', url: '', top: '', choosing: false, captureError: '', openError: '', pickSaid: '', typed: '', frames: null, framesError: '', putError: '', ask: null, pageUrl: '' };
const WORDS = [['<img', 30, 40, 40, 20, 0], ['onerror=x>', 80, 40, 90, 20, 0]];
const PICTURE = { css: { w: 900, h: 1400 }, words: WORDS, page: { title: '<b>Club</b>', url: 'https://news.example/club' }, blurred: { pii: [[1, 2, 3, 4]], images: [[5, 6, 7, 8]], fields: [] } };
const ASSET = { id: 'ast_1', url: '/files/uploads/pages/ast_1.png', original_name: 'news.example.png', privacy_checked: 0 };
const screen = (over = {}) => Object.freeze({
  ...screenOf('cnt_1', 's1', { presenter: { mode: 'camera' }, scenes: [{ id: 's1', narration: 'Club "khula" hai <3', visualType: 'headline', clip: 'visual' }], sources: [{ id: 's1', publisher: 'Lantern <Times>', title: 'News', url: 'https://news.example/club' }], files: { pages: [] } }, { versionId: 'v', canWrite: true, video: {}, plan: {} }),
  ...over,
});
const text = (markup) => String(markup ?? '');

test('the slip offers the sources and another address; a phone has no button to take a picture', () => {
  const laptop = text(chooseView(screen(), startDraft(screen()), UI));
  assert.match(laptop, /data-act="take"/);
  assert.match(laptop, /value="url"/);
  assert.match(laptop, /Lantern &lt;Times&gt;/);
  const phone = text(chooseView(screen({ laptop: false }), startDraft(screen()), UI));
  assert.doesNotMatch(phone, /data-act="take"/);
  assert.ok(phone.includes(W.phoneCapture));
});

test('the page\'s own text never becomes markup, and only this app\'s file is shown', () => {
  const draft = pressWord(pressWord(withPicture(startDraft(screen()), ASSET), WORDS, 0, screen()).draft, WORDS, 1, screen()).draft;
  const all = [lineView(screen()), printView(draft, PICTURE, UI), sideView(screen(), draft, PICTURE, [{ start: 0, end: 2 }], UI)].map(text).join('');
  assert.doesNotMatch(all, /<img onerror|<b>Club/);
  assert.match(all, /&lt;img onerror=x&gt;/);
  assert.doesNotMatch(all, /\sstyle="/);
  assert.doesNotMatch(text(printView({ ...draft, asset: { ...ASSET, url: 'https://elsewhere.example/a.png' } }, PICTURE, UI)), /elsewhere/);
  const ink = text(inkView(PICTURE, draft, [{ start: 0, end: 2 }]));
  assert.match(ink, /viewBox="0 0 900 1400"/);
  assert.equal(ink.match(/class="gone"/g).length, 2, 'the hidden parts');
  assert.match(ink, /class="pen"/);
});

test('the two covers have their own heading; the size heading stands only where there is a size to choose', () => {
  const draft = withPicture(startDraft(screen()), ASSET);
  const both = text(sideView(screen(), draft, PICTURE, [], UI));
  assert.ok(both.includes(`>${W.big}</h3>`) && both.includes(`>${W.hiddenHead}</h3>`));
  const noSize = text(sideView(screen({ faceFirst: false }), draft, PICTURE, [], UI));
  assert.ok(!noSize.includes(W.big) && noSize.includes(`>${W.hiddenHead}</h3>`));
});

test('asked for in Edit, the page says when it comes into the video; from another screen it does not', () => {
  const draft = withPicture(startDraft(screen()), ASSET);
  const slip = (...from) => text(sideView(screen(), draft, PICTURE, [], UI, ...from));
  assert.ok(slip('edit').includes(W.whenNext));
  assert.ok(!slip('make').includes(W.whenNext) && !slip().includes(W.whenNext));
  assert.ok(!text(sideView(screen({ laptop: false }), draft, PICTURE, [], UI, 'edit')).includes(W.whenNext), 'a phone cannot put it on');
});

test('the tick is offered only while the picture is open, and is never ticked for him', () => {
  const draft = withPicture(startDraft(screen()), ASSET);
  assert.doesNotMatch(text(sideView(screen(), draft, null, null, UI)), /name="looked"/);
  const open = text(sideView(screen(), draft, PICTURE, [], UI));
  assert.match(open, /name="looked"/);
  assert.doesNotMatch(open, /name="looked"[^>]* checked/);
  assert.ok(text(sideView(screen(), { ...draft, asset: { ...ASSET, privacy_checked: 1 } }, PICTURE, [], UI)).includes(W.looked));
});
