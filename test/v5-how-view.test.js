// "How it looks": the markup of the choices, the drawing and the strip with the press. Pure; made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, chooseLine, screenOf, startDraft } from '../public/v5/features/how/how.model.js';
import { sketchOf } from '../public/v5/features/how/sketch.model.js';
import { sketchView } from '../public/v5/features/how/how.sketch.js';
import { ownFrame, stillOf } from '../public/v5/features/how/how.still.js';
import { cardsView, firstView, himView, linesView, pressView, sayPress, topView, whoView } from '../public/v5/features/how/how.view.js';
import { editHeadView } from '../public/v5/features/edit/edit.view.js';
import { html } from '../public/v5/core/html.js';
import { REMAKE } from '../public/v5/strings/en.remake.js';

const scene = (id, clip) => ({ id, narration: `<b>${id}</b>`, clip, layout: null, shot: null });
const screen = ({ canWrite = true } = {}) => screenOf('cnt_1', {
  presenter: {
    presenter: { mode: 'camera', assetId: 'cam1', focusY: 0.4 },
    defaults: { focusY: 0.4, presenterHeight: 820, background: 'original', look: 'polish', cameraLayout: 'face' },
    scenes: [scene('s1', 'visual'), scene('s2', 'page'), scene('s3', 'stock')],
    files: { camera: [{ id: 'cam1', original_name: 'made-up-cam.mp4', url: '/files/made-up/cam1' }], photo: [{ id: 'p1', original_name: 'made-up-photo.jpg', url: '/files/made-up/p1' }], avatar: [] },
  },
  plan: { versionId: 'ver_1', canWrite, video: {}, splitOrder: { now: 'faceTop' }, cardStyle: { chosen: 'auto', autoLabel: 'Blue & White' } },
  cold: { coValue: 'off', mode: 'auto', suggestion: null, options: [{ sceneId: 's3' }] },
});
const UI = Object.freeze({ check: { changed: ['cardStyle'], waitingFor: null }, checkError: '', saving: false, saveError: '', asking: false, done: null });
const still = { url: '/files/made-up/still.jpg', w: 1080, h: 1920 };

const noStyle = (markup) => assert.doesNotMatch(String(markup), /\sstyle=/);

test('the choices: "Nobody" last, only what has a file, the chosen one checked, no style attribute', () => {
  const s = screen();
  const d = startDraft(s);
  const who = String(whoView(s, d));
  assert.deepEqual([...who.matchAll(/value="([a-z]+)"/g)].map((m) => m[1]), ['camera', 'photo', 'none']);
  assert.match(who, /value="camera" data-focus="mode-camera" checked/);
  for (const markup of [who, himView(s, d), linesView(s, d), cardsView(s, d), firstView(s, d)]) noStyle(markup);
  assert.doesNotMatch(String(linesView(s, d)), /<b>s2<\/b>/, 'the words of a line are text, never markup');
  assert.equal([...String(cardsView(s, d)).matchAll(/name="cardStyle"/g)].length, 4);
  assert.deepEqual([...String(firstView(s, d)).matchAll(/name="coldOpen" value="([a-z0-9]+)"/g)].map((m) => m[1]), ['off', 'auto', 's3']);
});

test('the look is not offered in the studio or for a photo', () => {
  const s = screen();
  assert.match(String(himView(s, startDraft(s))), /name="look"/);
  assert.doesNotMatch(String(himView(s, choose(s, startDraft(s), 'background', 'studio'))), /name="look"/);
  assert.doesNotMatch(String(himView(s, choose(s, startDraft(s), 'mode', 'photo'))), /name="look"|name="background"/);
});

test('the drawing holds his still, says in one sentence what it shows, and needs no style attribute', () => {
  const s = screen();
  const drawn = String(sketchView(sketchOf(s, startDraft(s), still), still));
  assert.match(drawn, /<image [^>]*href="\/files\/made-up\/still\.jpg"/);
  assert.match(drawn, /role="img" aria-label="Line 2: You on top, the page below\."/);
  noStyle(drawn);
  const soft = String(sketchView(sketchOf(s, choose(s, startDraft(s), 'look', 'depth'), still), still));
  assert.match(soft, /<clipPath id="hs-cut"><path [^>]*\/><ellipse /, 'the cut-out is made of shapes, with no group');
  assert.match(soft, /class="hs-soft"/);
  assert.match(String(sketchView(sketchOf(s, startDraft(s)), null)), /class="hs-figure"/, 'no still: a drawn figure stands in');
  assert.doesNotMatch(String(sketchView(sketchOf(s, chooseLine(startDraft(s), 's2', 'full'), still), still)), /<image /, 'a full page hides his face');
});

test('the line before the press says what starts and what ends', () => {
  const s = screen();
  const d = choose(s, startDraft(s), 'cardStyle', 'pink');
  assert.deepEqual(sayPress(s, d, { ...UI, check: { waitingFor: 'your voice recording', appVoice: true, endsPlanOk: true, approvalId: 'apr_1', waitingPostIds: ['pst_1'] } }, true), [
    'This makes one new version. The video then waits for your voice recording.', "The app's voice will speak the words, not you.", 'Your OK on the picture plan ends.',
    'Your OK on this video ends and the waiting posts are cancelled. You check the video again after.']);
  assert.deepEqual(sayPress(s, d, { ...UI, check: null }, true), ['Checking what this starts...']);
  assert.deepEqual(sayPress(s, d, UI, false), ['Nothing changed yet.']);
});

test('one main button; off until the choices are checked; left out on a phone and with nothing changed', () => {
  const s = screen();
  const d = choose(s, startDraft(s), 'cardStyle', 'pink');
  const press = (ui, moved = true, sc = s) => String(pressView(sc, d, ui, moved));
  assert.equal([...press(UI).matchAll(/class="btn y"/g)].length, 1);
  assert.doesNotMatch(press(UI), /data-act="use"[^>]*aria-disabled/);
  for (const off of [press({ ...UI, check: null }), press({ ...UI, checkError: 'No.' })]) assert.match(off, /data-act="use"[^>]*aria-disabled="true"/);
  // a button that cannot be pressed is no next step: the sentence says why instead
  for (const [none, why] of [[press(UI, false), /Nothing changed yet\./], [press(UI, true, screen({ canWrite: false })), /laptop/]]) {
    assert.doesNotMatch(none, /data-act="use"/);
    assert.match(none, why);
  }
  assert.match(press({ ...UI, done: 'Saved.' }, false), /<a class="btn k" href="#\/review\/cnt_1">/, 'after a save the way to Check is the one black button');
  const asking = press({ ...UI, check: { ...UI.check, approvalId: 'apr_1', waitingPostIds: [] }, asking: true });
  assert.match(asking, /role="alertdialog"[\s\S]*Your OK on this video ends\./);
  const stopped = press({ ...UI, saveError: 'You have changes in Edit that are not saved.', toEdit: true });
  assert.match(stopped, /role="alert"[\s\S]*href="#\/edit\/cnt_1"/, 'unsaved work on Edit: the sentence and the way there');
});

test('Edit offers How it looks under More', () => {
  const out = String(editHeadView({ summary: 'Ready', videoId: 'cnt_1' }));
  assert.match(/<details[\s\S]*?<\/details>/.exec(out)[0], /href="#\/how\/cnt_1\?from=edit">How it looks</);
});

test('the money and auto-post warnings of Check stand beside the button and in the question', () => {
  const s = screen();
  const d = choose(s, startDraft(s), 'cardStyle', 'pink');
  const check = { changed: ['cardStyle'], waitingFor: null, autoPost: true, paidVoice: true };
  const beside = String(pressView(s, d, { ...UI, check }, true));
  const asking = String(pressView(s, d, { ...UI, check, asking: true }, true));
  for (const markup of [beside, asking]) assert.ok(markup.includes(String(html`${REMAKE.paid}`)) && markup.includes(String(html`${REMAKE.autoOn}`)), markup);
});

test('"Who is on screen" names the file that will be used', () => {
  const s = screen();
  assert.match(String(whoView(s, startDraft(s))), /File: made-up-cam\.mp4/);
  assert.match(String(whoView(s, choose(s, startDraft(s), 'mode', 'photo'))), /File: made-up-photo\.jpg/);
  assert.doesNotMatch(String(whoView(s, choose(s, startDraft(s), 'mode', 'none'))), /File:/);
});

test('the still of his recording is drawn from that file, never from another take', async () => {
  const asked = [];
  const video = { set src(url) { asked.push(url); queueMicrotask(() => this.onerror()); }, removeAttribute() {}, load() {} };
  const s = { ...screen(), take: { id: 't1', seconds: 8 } };
  await stillOf(s, 'camera', { createElement: () => video, defaultView: { Image: class { set src(url) { asked.push(url); queueMicrotask(() => this.onerror()); } } } });
  assert.deepEqual(asked, ['/files/made-up/cam1']);
});

// Release 11: the drawing shows this video, and the page has the step bar of the others.
test('the step bar stands here too, with step 2 lit', () => {
  const top = String(topView({ back: { href: '#/make/cnt_1', label: 'Make' }, title: 'Made up', lang: 'en', id: 'cnt_1' }));
  assert.match(top, /<li class="st now" aria-current="step"><b>2<\/b>/);
  assert.match(top, /<a class="st-link" href="#\/script\/cnt_1">/);
  assert.match(top, /<a class="st-link" href="#\/edit\/cnt_1">/);
});

/** A document whose video and picture load at once; `asked` collects the addresses. */
function fakeDoc(asked) {
  const video = {
    set src(url) { asked.push(url); queueMicrotask(() => { Object.assign(this, { videoWidth: 720, videoHeight: 1280, duration: 4 }); this.onloadeddata(); }); },
    set currentTime(t) { queueMicrotask(() => this.onseeked()); },
    removeAttribute() {}, load() {},
  };
  const canvas = { getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/jpeg;base64,made' };
  class Image { set src(url) { asked.push(url); Object.assign(this, { naturalWidth: 1080, naturalHeight: 1920 }); queueMicrotask(() => this.onload()); } }
  return { createElement: (tag) => (tag === 'canvas' ? canvas : video), defaultView: { Image } };
}

test("this video's own first frame: of the made video, else of a take that has stills, else none", async () => {
  const asked = [];
  const made = await ownFrame({ urls: { video: '/files/made-up/final.mp4' } }, async () => { throw new Error('the takes are not asked for'); }, fakeDoc(asked));
  assert.deepEqual([made.url, made.w, made.h], ['data:image/jpeg;base64,made', 720, 1280]);
  const take = await ownFrame({ urls: null }, async () => ({ takes: [{ id: 't0', measured: false }, { id: 't1', measured: true }] }), fakeDoc(asked));
  assert.equal(take.url, '/api/takes/t1/frame?t=0.5');
  assert.equal(await ownFrame({ urls: null }, async () => ({ takes: [] }), fakeDoc(asked)), null);
  assert.equal(await ownFrame(null, async () => { throw new Error('no answer'); }, fakeDoc(asked)), null);
});

test('a video with nobody in the picture is drawn with its own first frame; its captions are not drawn twice', () => {
  const s = screenOf('cnt_1', { presenter: { presenter: { mode: 'none' }, defaults: {}, scenes: [scene('s1', 'visual')], files: {} }, plan: { versionId: 'ver_1', canWrite: true, video: {}, splitOrder: { now: 'faceTop' }, cardStyle: { chosen: 'auto', autoLabel: 'Blue & White' } }, cold: { options: [] } });
  const sketch = sketchOf(s, startDraft(s));
  assert.equal(sketch.kind, 'alone');
  const drawn = String(sketchView(sketch, null, still));
  assert.match(drawn, /<image class="hs-scene" href="\/files\/made-up\/still\.jpg"/);
  assert.doesNotMatch(drawn, /hs-sheet|hs-cap/);
  assert.match(String(sketchView(sketch, null)), /hs-sheet/, 'no frame: the blocks stand in');
  noStyle(drawn);
});
