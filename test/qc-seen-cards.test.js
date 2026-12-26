// "Have I shown this before?" slice 2 (src/qc/seen-cards.js with seen.js): the same clip, the same card words, and a picture
// twice inside one video. Made-up words and file keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { markOf, compare } from '../src/qc/seen.js';

const big = (value, extra = {}) => ({ kind: 'motion', motion: { type: 'big', value, sub: 'har mahine', ...extra } });
const clip = (assetId, extra = {}) => ({ kind: 'stock', assetId, ...extra });
let openings = 0;
/** A video whose opening and title line are its own, so only the cards can match. points: one b-roll per 8 s point. */
function video(id, points, { inserts, takePlan, timings, extra = {} } = {}) {
  openings += 1;
  const pkg = {
    cover: { text: `u${openings} v${openings} w${openings}` },
    scenes: points.map((broll, i) => ({ id: `s${i}`, narration: `a${openings} b${openings} c${openings} d${openings}`, visual: { type: 'list' }, ...(broll ? { broll } : {}) })),
    ...(inserts ? { editSettings: { inserts } } : {}), ...(takePlan ? { takePlan } : {}),
  };
  const scenes = points.map((_, i) => ({ sceneId: `s${i}`, start: i * 8, end: i * 8 + 8 }));
  return markOf({ contentId: id, title: `Video ${id}`, date: '2026-12-10T10:00:00.000Z', pkg, timings: timings ?? { scenes, ...extra }, fileKey: (assetId) => `sha-of-${assetId.replace(/^copy-/, '')}` });
}
const found = (mine, olders) => compare(mine, olders).findings;

test('the same clip file in an older video, with the time in both', () => {
  const [f, ...rest] = found(video('me', [null, null, clip('a1')]), [video('o1', [null, clip('copy-a1')])]);
  assert.equal(rest.length, 0);
  assert.deepEqual([f.kind, f.card, f.here.at, f.there.at, f.there.contentId], ['card', 'clip', 16, 8, 'o1']);
  assert.equal(f.here.shot, 16.6);
});

test('the same motion card words are found whatever the letters and marks; other words are silent', () => {
  const older = video('o1', [null, big('₹1 lakh!')]);
  const [f] = found(video('me', [null, big('₹1 LAKH', { chip: 'another chip', sourceId: 's2' })]), [older]);
  assert.deepEqual([f.card, f.here.words, f.there.words], ['motion', '₹1 LAKH · har mahine', '₹1 lakh! · har mahine']);
  assert.ok(f.here.shot > 12 && f.here.shot < 16, 'a motion card is shown late enough to be built');
  assert.deepEqual(found(video('me', [null, big('18 July')]), [older]), []);
});

test('the same words on another card type are another card', () => {
  const quote = { kind: 'motion', motion: { type: 'quote', text: 'har mahine', who: 'x' } };
  const end = { kind: 'motion', motion: { type: 'end', question: 'har mahine', cta: 'x' } };
  assert.deepEqual(found(video('me', [quote]), [video('o1', [end])]), []);
});

test('a card found in 5 or more older videos is part of his style: said, not found', () => {
  const older = [1, 2, 3, 4, 5].map((n) => video(`o${n}`, [null, clip('endcard')]));
  const out = compare(video('me', [null, clip('endcard')]), older);
  assert.deepEqual([out.findings, out.usual], [[], [{ kind: 'card', card: 'clip', count: 5, words: '' }]]);
  assert.deepEqual(found(video('me', [null, clip('endcard')]), older.slice(1)).map((f) => [f.kind, f.more]), [['card', 3]]);
  assert.deepEqual(found(video('me', [clip('endcard'), null, clip('endcard')]), older).map((f) => f.kind), ['twice'], 'a repeat inside this video is never left out');
});

test('the same picture in two points of this video, with both times', () => {
  const [f, ...rest] = found(video('me', [null, big('18 July'), clip('a1'), big('18 July')]), []);
  assert.equal(rest.length, 0);
  assert.deepEqual([f.kind, f.times, f.here.at, f.there.at, f.there.contentId], ['twice', 2, 8, 24, 'me']);
});

test('one long recording used from two places, or a page with other lines marked, is not the same picture twice', () => {
  const rec = (clipStart) => ({ kind: 'recording', assetId: 'r1', clipStart });
  assert.deepEqual(found(video('me', [rec(0), rec(30)]), []), []);
  assert.equal(found(video('me', [rec(30), rec(31.5)]), []).length, 1, 'within 2 seconds it is the same part');
  // the same across videos: another part of the recording is another picture
  assert.deepEqual(found(video('me', [rec(0)]), [video('o1', [rec(30)])]), []);
  assert.equal(found(video('me', [rec(30)]), [video('o1', [rec(29)])]).length, 1);
  const page = (text) => ({ kind: 'page', assetId: 'p1', page: { marks: [{ text }] } });
  assert.deepEqual(found(video('me', [page('first line'), page('second line')]), []), []);
  assert.equal(found(video('me', [page('first line'), page('first line')]), [])[0].card, 'page');
  // ... but across videos the same captured page is the same picture, whatever was marked
  assert.equal(found(video('me', [page('first line')]), [video('o1', [page('second line')])])[0].card, 'page');
});

test('a text card over his words is compared from the second the render drew it', () => {
  const insert = { takeId: 't1', fromWord: 3, toWord: 5, from: 12, to: 14, look: 'text', by: 'owner', text: 'Band karo' };
  const drawn = (at) => ({ insertCards: [{ takeId: 't1', fromWord: 3, ...(at === undefined ? {} : { at }) }] });
  const mine = video('me', [null, null], { inserts: [insert], extra: drawn(13.5) });
  const [f] = found(mine, [video('o1', [null, null], { inserts: [insert], extra: drawn() })]);
  // an older render did not note the second: the finding stays, without a time
  // a text card is often gone within a second: it is pictured 0.1 s after it comes up
  assert.deepEqual([f.card, f.here.at, f.here.shot, f.there.at, f.there.shot], ['insert', 13.5, 13.6, null, null]);
  assert.equal(video('me', [null, null], { inserts: [insert] }).cards.length, 0, 'not drawn, not compared');
});

test('what the render did not put on screen is not compared: your face opens the video, and a point kept on your face shows no clip', () => {
  const points = (...list) => ({ scenes: list.map((extra, i) => ({ sceneId: `s${i}`, start: i * 8, end: i * 8 + 8, ...extra })) });
  const hook = { role: 'hook', layout: 'face' };
  const cards = (broll, ...list) => video('me', broll, { timings: points(...list) }).cards.map((c) => c.sceneId);
  assert.deepEqual(cards([big('18 July')], { ...hook, clip: 'motion' }), []);
  assert.deepEqual(cards([clip('a1')], { role: 'hook', layout: 'split', clip: 'ai' }), [], 'an AI clip never opens a face video');
  assert.deepEqual(cards([clip('a1')], { role: 'hook', layout: 'split', clip: 'stock' }), ['s0']);
  assert.deepEqual(cards([null, clip('a1')], hook, { layout: 'face', clip: 'stock' }), []);
  assert.deepEqual(cards([null, clip('a1')], hook, { layout: 'face', clip: 'stock', shot: 'cutaway' }), ['s1']);
  assert.deepEqual(cards([null, clip('a1'), big('x y')], hook, { layout: 'face', clip: 'ai' }, { layout: 'face', clip: 'motion', shot: 'cutaway' }), ['s1', 's2']);
  assert.deepEqual(cards([clip('a1')], { role: 'hook', clip: 'stock' }), ['s0'], 'without a presenter the opening point shows its clip');
});

test('the cards of an imported reel are not known: its package is not read for pictures', () => {
  assert.deepEqual(video('o1', [clip('a1')], { timings: { imported: {}, scenes: [] } }).cards, []);
});

const prompt = (text) => ({ type: 'prompt', label: 'Copy this', text });
/** A face video whose points are visuals: the first is the opening hook. */
function faceVideo(id, visuals, clipKind = 'visual') {
  openings += 1;
  // each video's own title line, so only the cards can match
  const scenes = visuals.map((v, i) => ({ id: `s${i}`, narration: `a${openings} b${openings} c${openings}`, visual: v.type === 'title' ? { ...v, headline: `h${openings} i${openings}` } : v }));
  const times = visuals.map((_, i) => ({ sceneId: `s${i}`, start: i * 8, end: i * 8 + 8, layout: 'face', clip: clipKind, role: i ? 'point' : 'hook' }));
  return markOf({ contentId: id, title: id, date: null, pkg: { cover: { text: `u${openings} v${openings}` }, scenes }, timings: { scenes: times }, fileKey: (a) => a });
}
const title = { type: 'title', headline: 'Hello' };

test('prompt, code and compare cards in a face video are compared by their exact words; list cards are not', () => {
  const older = faceVideo('o1', [title, prompt('Act as my editor. Cut 20 percent.')]);
  const [f] = found(faceVideo('me', [title, prompt('Act as my editor. Cut 20 percent.')]), [older]);
  assert.deepEqual([f.kind, f.card, f.here.at, f.here.words], ['card', 'card', 8, 'Copy this · Act as my editor. Cut 20 percent.']);
  assert.ok(f.here.shot > 12, 'a card that fills in step by step is pictured late');
  assert.deepEqual(found(faceVideo('me', [title, prompt('act as my editor. cut 20 percent.')]), [older]), [], 'exact words only');
  const code = { type: 'code', lines: ['$ npm test'] };
  assert.equal(found(faceVideo('me', [title, code, code]), [])[0].kind, 'twice');
  const vs = { type: 'compare', leftLabel: 'Old', leftText: 'slow', rightLabel: 'New', rightText: 'fast' };
  assert.equal(found(faceVideo('me', [title, vs]), [faceVideo('o1', [title, vs])])[0].card, 'card');
  const list = { type: 'bullets', heading: 'Three things', items: ['a'] };
  assert.deepEqual(found(faceVideo('me', [title, list, list]), [faceVideo('o1', [title, list])]), []);
  assert.deepEqual(faceVideo('me', [prompt('x')]).cards, [], 'your face opens: the hook point shows no card');
  assert.deepEqual(faceVideo('me', [title, prompt('x')], 'stock').cards, [], 'a clip took its place');
  assert.deepEqual(video('me', [null]).cards, []);
});

test('no render: no cards; a point with no time keeps the finding without one', () => {
  const none = markOf({ contentId: 'me', title: 't', date: null, pkg: { scenes: [{ id: 's0', broll: clip('a1') }] }, timings: null, fileKey: (a) => a });
  assert.deepEqual(none.cards, []);
  const [f] = found(video('me', [clip('a1')], { timings: { scenes: [] } }), [video('o1', [clip('a1')])]);
  assert.deepEqual([f.here.at, f.here.shot], [null, null]);
});

test('at most 5 findings, and it says how many more there were', () => {
  const ids = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
  const out = compare(video('me', ids.map((id) => clip(id))), [video('o1', ids.map((id) => clip(id)))]);
  assert.deepEqual([out.findings.length, out.moreRepeats], [5, 2]);
});
