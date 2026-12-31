// "Captions and sound" (pure parts): what the screen is for which video, what Save costs and takes, the still drawn from the server's lines,
// and the two ways in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CD } from '../public/v5/strings/en.captions.js';
import { pageTitle } from '../public/v5/core/page-title.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { captionMarks, cutSvg, stillSvg, lookPrint } from '../public/v5/features/captions/captions.draw.js';
import { makesLine, postOnItsWay, saveCost, screenOf, timeLine, timeText } from '../public/v5/features/captions/captions.model.js';
import { awayView, captionsSheet, savedView, soundSheet, stillView } from '../public/v5/features/captions/captions.view.js';
import { captionsLink } from '../public/v5/features/captions/way-in.view.js';

const look = { look: 'colour', style: 'colour', size: 76, sizeName: 'made', moving: false, colours: { text: '#FFFFFF', active: '#FFD400', key: '#FFD400' }, keys: null };
const caption = { lines: [['Do', 'not'], ['ask', 'twice']], size: 76, x: 501, bottom: 1450 };
const detail = (item = {}, extra = {}) => ({ item: { id: 'cnt_1', title: 'Made up', language: 'hinglish', state: 'scripted', current_version_id: 'v1', ...item }, version: { package: { scenes: [] } }, ...extra });
const editor = (extra = {}) => ({ rev: 1, dirty: false, stale: false, takes: [], project: { package: { scenes: [], disclosures: { syntheticVoice: true } } }, ...extra });
const page = (d, e) => screenOf({ detail: d, editor: e, settings: {} }).page;
const count = (markup, re) => String(markup).match(re)?.length ?? 0;

test('which video gets the screen: only one that speaks with the app\'s voice and can still change', () => {
  assert.equal(page(detail(), editor()), 'ready');
  assert.equal(page(detail({ state: 'approved' }), editor()), 'ready');
  assert.equal(page(detail({ state: 'published' }), editor()), 'locked');
  assert.equal(page(detail({ state: 'uploading' }), editor()), 'locked');
  assert.equal(page(detail({ state: 'cancelled' }), editor()), 'locked');
  assert.equal(page(detail(), editor({ takes: [{ id: 't1' }] })), 'onEdit');
  assert.equal(page(detail(), editor({ project: { package: { generation: { method: 'manual', provider: 'recording' } } } })), 'onEdit');
  assert.equal(page(detail(), editor({ bakedWarning: true })), 'finished');
  for (const [state, to] of [['locked', 'post'], ['onEdit', 'edit'], ['finished', 'review']]) {
    const out = String(awayView({ page: state, state: 'published', id: 'a b' }));
    assert.ok(out.includes(`href="#/${to}/a%20b"`), out);
    assert.ok(!out.includes('cd-save'), 'no Save there');
  }
});

test('Save costs: his OK and a waiting post; a post on its way stops it', () => {
  assert.deepEqual(saveCost(detail()), { asks: false, scheduled: false });
  assert.deepEqual(saveCost(detail({ approved_version_id: 'v1' })), { asks: true, scheduled: false });
  assert.deepEqual(saveCost(detail({}, { approvals: [{ decision: 'approved', version_id: 'v1' }] })), { asks: true, scheduled: false });
  assert.deepEqual(saveCost(detail({}, { approvals: [{ decision: 'approved', version_id: 'v1', revoked_at: 'x' }] })), { asks: false, scheduled: false });
  for (const state of ['pending', 'scheduled', 'missed']) assert.deepEqual(saveCost(detail({}, { posts: [{ state }] })), { asks: true, scheduled: true }, state);
  for (const state of ['uploading', 'needs_reconciliation', 'scheduled_remote', 'processing_remote']) assert.equal(postOnItsWay(detail({}, { posts: [{ state }] })), true, state);
  assert.equal(postOnItsWay(detail({}, { posts: [{ state: 'published' }] })), false);
});

test('how long it takes is said only from a time the app has', () => {
  assert.equal(timeText(20), CD.halfMinute);
  assert.equal(timeText(60), CD.oneMinute);
  assert.ok(timeText(600).includes('10'));
  assert.equal(timeLine({ preview: null, detail: detail() }), CD.timeNone);
  assert.ok(timeLine({ preview: { preview: { renderSeconds: 240 } }, detail: detail() }).includes('4'));
  assert.ok(timeLine({ preview: null, detail: detail({}, { render: { timings: { renderSeconds: 420 } } }) }).includes('7'));
  assert.equal(makesLine({ preview: { allowed: false }, detail: detail() }), CD.noPreview);
});

test('the still writes the server\'s own lines, at its place, and says it in words', () => {
  const marks = String(captionMarks({ caption, look }));
  for (const word of ['Do', 'not', 'ask', 'twice']) assert.ok(marks.includes(`>${word}<`), word);
  assert.equal(count(marks, /<text /g), 4, 'two lines, each with its edge and its letters');
  assert.ok(marks.includes('x="501"'), marks);
  const frame = String(stillSvg({ picture: '/files/media/a/scene_0.png', caption, look, label: 'x' }));
  assert.ok(frame.includes('viewBox="0 0 1080 1920"') && frame.includes('href="/files/media/a/scene_0.png"'));
  assert.ok(!String(stillSvg({ picture: 'https://example.com/a.png', caption, look, label: 'x' })).includes('example.com'), 'only the app\'s own files');
  assert.ok(String(lookPrint({ picture: null, caption, look })).includes('cd-print'));
});

test('the piece that stands large in a low window: as wide as the picture, the caption in its middle third at every place; the small whole picture is light just there', () => {
  for (const bottom of [320, 652.8, 1152, 1450, 1710]) {
    for (const lines of [[['Do', 'not']], caption.lines]) {
      const his = { ...caption, lines, bottom };
      const cut = String(cutSvg({ picture: '/files/a.png', caption: his, look }));
      const [x, y, w, h] = cut.match(/viewBox="(\d+) (\d+) (\d+) (\d+)"/).slice(1).map(Number);
      const middle = bottom - (lines.length * caption.size) / 2;
      assert.deepEqual([x, w], [0, 1080], 'the whole width');
      assert.ok(y >= 0 && y + h <= 1920, `${bottom}: inside the picture (${y} to ${y + h})`);
      assert.ok(middle > y + h / 3 && middle < y + (h * 2) / 3, `${bottom}, ${lines.length} lines: the caption at ${middle} in ${y} to ${y + h}`);
      assert.ok(cut.includes('href="/files/a.png"') && cut.includes(String(captionMarks({ caption: his, look }))), 'the same picture and the same caption');
      assert.ok(cut.includes('aria-hidden="true"'), 'said once, by the whole picture');
      assert.ok(String(stillSvg({ picture: null, caption: his, look, label: 'x' })).includes(`M0 ${y}V${y + h}H1080V${y}Z`), 'the light part');
    }
  }
  assert.ok(String(cutSvg({ picture: null, caption: null, look })).includes('viewBox="0 1142 1080 540"'), 'without a caption: where one would stand');
});

test('the note under the still says what it is: a picture of this video, or a paper frame', () => {
  const still = { caption, picture: null, kinetic: false, hand: false, presenter: false, faceMeasured: false };
  assert.ok(String(stillView({ still, look })).includes(CD.stillPaper));
  assert.ok(String(stillView({ still: { ...still, picture: '/files/a.png' }, look })).includes(CD.stillReal));
  assert.ok(String(stillView({ still: { ...still, caption: null, kinetic: true }, look })).includes(CD.stillMoving));
});

test('eight looks, three sizes, four places; tunes can be heard or taken out; no control changes a word', () => {
  const caps = String(captionsSheet({ look, place: 'auto', still: null }));
  assert.equal(count(caps, /data-cap="/g), 8);
  assert.equal(count(caps, /data-cs="size:/g), 3);
  assert.equal(count(caps, /data-place="/g), 4);
  const sound = String(soundSheet({ tunes: [{ id: 'm1', name: 'Calm', url: '/files/a.wav', now: true, about: '' }, { id: 'm2', name: 'Fast', url: '/files/b.wav', now: false, about: '' }], failed: false, playing: null, say: '', mix: { voice: 0, music: 0, sfx: 0 }, on: { music: true, sfx: true }, fades: { in: 'short', out: 'short' }, more: false }));
  assert.equal(count(sound, /data-cs="hear:/g), 2);
  assert.ok(sound.includes('data-cs="use:m2"') && sound.includes('data-cs="use:"'));
  assert.equal(count(sound, /data-mix="/g), 6);
  assert.equal(count(`${caps}${sound}`, /<textarea|type="text"/g), 0);
});

test('after Save: what is being made; a video that waits for something leads to Check', () => {
  const done = String(savedView({ saved: { waitingFor: '', previewable: true, time: CD.timeNone }, full: { state: 'no' }, id: 'cnt_1' }));
  assert.ok(done.includes(CD.savedPreview) && done.includes('data-cs="full"') && done.includes('href="#/review/cnt_1"'));
  const waits = String(savedView({ saved: { waitingFor: 'the voice', previewable: true, time: '' }, full: { state: 'no' }, id: 'cnt_1' }));
  assert.ok(waits.includes('the voice') && !waits.includes('data-cs="full"'));
});

test('the ways in and the screen itself are registered', () => {
  assert.ok(String(captionsLink('a b', 'check')).includes('href="#/captions/a%20b?from=check"'));
  assert.ok(String(captionsLink('a', 'make')).includes(CD.title));
  assert.equal(typeof ROUTES.captions, 'function');
  assert.ok(pageTitle('captions').startsWith(CD.title));
});

test('the sentences are true: the full video is his own press, and the picture is from the last time it was made', () => {
  assert.doesNotMatch(CD.makes, /full video is made after/i);
  assert.match(CD.makes, /you make the full video/i);
  assert.match(CD.stillReal, /last time/i);
  assert.doesNotMatch(CD.stillPaper, /no picture of this video yet/i);
});
