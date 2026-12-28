// "Show over these words", the panel (public/v5/features/edit/over.view.js): his files to choose from, and the one that is
// there with its part and its place. Made-up files; markup only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustView, chooseView, lostView, wordsView } from '../public/v5/features/edit/over.view.js';
import { partOf } from '../public/v5/features/edit/over.model.js';
import { CLIP, LAY, PICTURE, PLACES } from './v5-over-fixture.js';

const HEAD = { on: 'the third button here', seconds: 3.4 };
const count = (markup, re) => [...String(markup).matchAll(re)].length;
const text = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const drawn = { him: '/api/takes/tk1/frame?t=1', file: '/files/uploads/ast_pic001.png', size: { iw: 1600, ih: 900 }, lay: LAY, whole: false };
const adjust = (over = {}) => {
  const { item = CLIP, start = 0, need = 3.4, ...rest } = over;
  return adjustView(HEAD, { item, part: item.moving ? partOf({ seconds: item.seconds, need, start }) : null, need, places: PLACES, place: 'full', drawn, ...rest });
};

test('his files: a new one first, then each as a print he can press', () => {
  const out = chooseView(HEAD, { files: [CLIP, PICTURE] });
  assert.match(String(out), /data-ov-do="bring"[\s\S]*data-ov-file="ast_clip01"[\s\S]*data-ov-file="ast_pic001"/);
  assert.match(String(out), /aria-label="settings page\.mp4\. Clip, 30 s"/);
  assert.match(String(out), /src="\/api\/files\/ast_clip01\/still\?t=1"/, 'a clip shows a still of itself');
  assert.match(String(out), /src="\/files\/uploads\/ast_pic001\.png"/, 'a picture shows itself');
  assert.match(text(out), /Over the third button here 3\.4 s/);
  assert.equal(count(out, /\sstyle=/g), 0, 'no style attribute, ever');
});

test('names and addresses of files are never trusted', () => {
  const out = String(chooseView({ on: '<b>x</b>', seconds: 1 }, { files: [{ ...PICTURE, name: '<img src=x onerror=1>', url: 'https://elsewhere.example/a.png' }], q: '"><script>' }));
  assert.doesNotMatch(out, /<img src=x|<script|<b>x|elsewhere/);
});

test('what stands in the way of choosing is said, and helps', () => {
  assert.match(text(chooseView(HEAD, { files: [] })), /You have no clip or picture yet/);
  assert.match(text(chooseView(HEAD, { files: [], q: 'tea' })), /No file with "tea"/);
  assert.match(text(chooseView(HEAD, { busy: 'list' })), /Reading your files/);
  const failed = chooseView(HEAD, { why: 'The app does not answer.' });
  assert.match(text(failed), /could not be read\. The app does not answer\. Try again/);
  assert.doesNotMatch(text(failed), /no clip or picture yet/, 'not known is not none');
  assert.match(String(chooseView(HEAD, { files: [CLIP], next: 'c1' })), /data-ov-do="older"/);
});

test('a file that cannot be used yet says why and cannot be pressed; none can while one is being put in', () => {
  const waiting = String(chooseView(HEAD, { files: [{ ...CLIP, url: null, why: 'Look at its private parts first.' }] }));
  assert.match(waiting, /data-ov-file="ast_clip01"[^>]*aria-disabled="true"/);
  assert.match(waiting, /Look at its private parts first/);
  assert.equal(count(chooseView(HEAD, { files: [CLIP, PICTURE], busy: 'putting' }), /data-ov-file="[^"]+"[^>]*aria-disabled="true"/g), 2);
});

test('when he chooses another one, the one in use is marked and he can keep it', () => {
  const out = chooseView(HEAD, { files: [CLIP, PICTURE] }, { current: PICTURE.id });
  assert.equal(count(out, /class="ov-use"/g), 1);
  assert.match(String(out), /aria-label="receipt\.png\. Picture\. In use"/);
  assert.match(text(out), /Keep the one that is there/);
});

test('a clip longer than the words has a strip with the part that plays', () => {
  const out = String(adjust({ start: 12 }));
  assert.match(out, /role="slider"[^>]*aria-valuemin="0" aria-valuemax="26\.6" aria-valuenow="12" aria-valuetext="Starts at 0:12, ends at 0:15\.4"/);
  assert.equal(count(out, /\/still\?t=/g) >= 8, true, 'eight stills of the clip');
  assert.match(text(out), /Which part plays Starts at 0:12/);
  assert.match(out, /<rect class="in" x="40%" y="0" width="11\.33%"/);
});

test('a clip as long as the words has no strip, a picture has none either', () => {
  assert.doesNotMatch(String(adjust({ item: { ...CLIP, seconds: 3.4 } })), /role="slider"/);
  assert.doesNotMatch(String(adjust({ item: PICTURE })), /role="slider"/);
  assert.match(text(adjust({ item: PICTURE })), /Your picture Close .* The picture grows very slowly/);
});

test('a clip shorter than the words is said before the video is made, with the press that helps', () => {
  const item = { ...CLIP, seconds: 2.1 };
  const out = adjust({ item, fewer: true });
  assert.match(text(out), /This clip is 2\.1 s, the words are 3\.4 s\. Its last picture stays for 1\.3 s\. Use fewer words/);
  assert.doesNotMatch(text(adjust({ item })), /Use fewer words/, 'no press that would not help');
  assert.match(text(adjust({ start: 28 })), /The clip ends before the words do\. Its last picture stays for 1\.4 s\. Start it earlier/);
});

test('the places: small pictures, the one in use pressed, one that does not work here only with its reason', () => {
  const out = String(adjust({ item: PICTURE }));
  assert.equal(count(out, /data-ov-place=/g), 3);
  assert.match(out, /data-ov-place="full" aria-pressed="true"/);
  const less = adjust({ places: [{ key: 'full' }, { key: 'above' }, { key: 'print', why: 'There is no free space beside you at this place.' }] });
  assert.equal(count(less, /data-ov-place=/g), 2);
  assert.match(text(less), /no free space beside you/);
  // while his face is not found the reason is said once, under the button, and what the video shows in place of a print
  const unknown = [{ key: 'full' }, { key: 'above' }, { key: 'print', why: 'The app looks for your face.', say: true }];
  for (const place of ['full', 'print']) {
    const said = String(adjust({ places: unknown, place }));
    assert.equal(said.split('The app looks for your face.').length, 2, place);
    assert.ok(said.indexOf('The app looks for your face.') > said.indexOf('data-ov-do="play"'), place);
    assert.equal(said.includes('Your video shows this one above you instead.'), place === 'print');
  }
  const there = adjust({ places: [{ key: 'full' }, { key: 'above' }, { key: 'print', why: 'No free space.' }], place: 'print' });
  assert.match(String(there), /data-ov-place="print" aria-pressed="true"/, 'the one that is there stays to be seen');
});

test('over a print he stands where the finished video has him, his wall going on above him; over his half he is cut from the picture as he filmed it', () => {
  const moved = (lay) => String(adjust({ item: PICTURE, drawn: { ...drawn, lay: { ...LAY, ...lay } } })).split('data-ov-place=').slice(1);
  const [full, above, print] = moved({ shift: 102, hairAt: 589, measured: true });
  assert.match(print, /<svg x="0" y="0" width="1080" height="102" viewBox="0 0 1080 102"><g transform="translate\(0 102\) scale\(1 -1\)">/);
  assert.match(print, /<g transform="translate\(0 102\)"><image href="\/api\/takes\/tk1/);
  assert.doesNotMatch(full + above, /translate\(0 102\)/);
  const [plain, , onPaper] = moved({ shift: 0, hairAt: 589 });
  assert.doesNotMatch(plain + onPaper, /translate\(0/, 'nothing has to make room');
  // his hair near the top edge: the few rows over it go up and down again, never his head
  const [, , low] = moved({ shift: 240, hairAt: 240 + 124, measured: true });
  const strips = (drawn) => [...drawn.matchAll(/<svg x="0" y="(-?\d+)" width="1080" height="100"/g)].map((m) => Number(m[1]));
  assert.deepEqual(strips(low), [140, 40, -60]);
  assert.deepEqual(strips(moved({ shift: 240, hairAt: 240 + 2 * 124, measured: false })[2]), [140, 40, -60], 'a head nobody measured may be larger: only the upper half of what is over it goes on');
});

test('a file too tall for the half above him: which place suits it, and what it does there, before the video is made', () => {
  const tall = { size: { iw: 1080, ih: 2400 } };
  const panel = (over, more = {}) => adjust({ item: PICTURE, need: 9, ...over, drawn: { ...drawn, ...tall, ...more } });
  assert.match(text(panel()), /This picture is tall: "Fills the picture" shows it best\. Above you it goes slowly from its top to its end\./);
  assert.match(text(panel({ need: 3 })), /shows it best\. Above you only its top is seen, for these words are too short for all of it\./);
  for (const item of [{ ...CLIP, seconds: 60 }, { ...PICTURE, ai: true }]) {
    assert.match(text(panel({ item }, { whole: item.ai })), /This file is tall: "Fills the picture" shows it best\. Above you it is small\./);
  }
  assert.doesNotMatch(text(adjust({ item: PICTURE })), /is tall/);
  assert.doesNotMatch(text(panel({ places: [{ key: 'full' }, { key: 'above', why: 'Not at this point.' }] })), /is tall/, 'no word about a place he cannot choose');
  // what is said of the picture where it stands is true there
  assert.match(text(panel({ place: 'above' })), /Your voice goes on\. The picture goes down once\./);
  assert.match(text(panel({ place: 'full' })), /The picture grows very slowly/);
  // and the small picture of that place shows it so
  const above = (out) => String(out).split('data-ov-place=')[2];
  assert.match(above(panel()), /height="728" preserveAspectRatio="xMidYMin slice"/);
  assert.doesNotMatch(above(panel()), /ov-soft/);
  assert.match(above(panel({ item: { ...PICTURE, ai: true } }, { whole: true })), /ov-soft[\s\S]*height="696" preserveAspectRatio="xMidYMid meet"/);
});

test('one black button; what the video does with sound, a made picture and a clip that cannot play here is said', () => {
  assert.equal(count(adjust(), /class="btn sm k"/g), 1);
  assert.match(text(adjust()), /Play these words/);
  assert.match(text(adjust({ playing: true })), /\bStop\b/);
  assert.match(text(adjust({ item: { ...PICTURE, ai: true } })), /shows "AI-generated" on it/);
  assert.match(text(adjust({ trouble: 'still' })), /This browser cannot play this clip/);
  assert.match(text(adjust({ trouble: 'unread' })), /The app could not read this clip/);
  assert.match(text(adjust({ item: { ...CLIP, seconds: null } })), /Reading the clip/);
  assert.equal(count(adjust(), /\sstyle=/g), 0);
});

test('moving it: how, the words he chose, and the way back', () => {
  const none = wordsView({}, { move: true });
  assert.match(String(none), /data-ov-do="here" aria-disabled="true"/);
  assert.match(text(none), /press the first one and the last one/);
  const out = wordsView(HEAD, { move: true });
  assert.doesNotMatch(String(out), /aria-disabled/);
  assert.match(text(out), /Over the third button here 3\.4 s .*Put it here Leave it where it is/);
  const short = wordsView(HEAD, { move: true, why: 'These words last 0.4 s.' });
  assert.match(String(short), /data-ov-do="here" aria-disabled="true"/);
  assert.match(text(short), /These words last 0\.4 s\./);
});

test('no words yet: what to press, and why the ones he chose will not do', () => {
  const out = wordsView({}, { why: 'These words last 0.4 s.' });
  assert.match(text(out), /These words last 0\.4 s\. Choose the words in the text: .* Your files come next/);
  assert.equal(count(out, /<button/g), 1, 'only Close');
});

test('a file that is gone: only what still helps', () => {
  const out = lostView(HEAD, 'This file is not on this laptop any more.');
  assert.match(text(out), /not on this laptop any more\. Choose another Take it off/);
  assert.match(text(lostView({ on: '' }, 'All its words are cut.', { move: true })), /All its words are cut\. Put it on other words Take it off/);
});
