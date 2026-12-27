// What a video plans above his head, from its package alone, before anything is encoded: the title, the pop-ups, a print of his own file, cards.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { aboveHim } from '../src/media/above-him.js';
import { leastBeatZone } from '../src/media/beats.js';
import { hookBoxSvg } from '../src/media/slides.js';
import { hisPlace, standsLow } from '../public/v5/features/edit/place.rule.js';

const scene = (id, over = {}) => ({ id, role: 'explanation', narration: 'Aaj ki baat bilkul seedhi hai.', visual: { type: 'title', headline: 'A long headline that is no pop-up at all' }, claimIds: [], layout: 'face', ...over });
const HOOK = scene('hook', { role: 'hook' });
const video = (scenes, over = {}) => ({ language: 'hinglish', scenes, sources: [], claims: [], cover: { text: 'AI ne police ko jhoothi tips di' }, presenter: { mode: 'camera', assetId: 'ast_none', layout: 'face' }, ...over });
const above = (scenes, over = {}, extra = {}) => {
  const db = freshDb();
  return aboveHim({ db, settings: settingsFor(db), pkg: video(scenes, over), ...extra });
};
const media = (db, id, kind) => db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, created_at) VALUES (?, ?, 'x', 'x', ?, 'user_upload', '', '', 'owned', '2026-12-01')", id, kind, id);

test('a person who talks and nothing else: nothing stands above him', () => {
  assert.deepEqual(above([scene('p1'), scene('p2')]), { cards: false, title: false, hair: 0, zone: 0 });
});

test('the opening title needs its smallest box and a gap over his hair; a video that opens without a hook has none', () => {
  const found = above([HOOK, scene('p1')]);
  const least = hookBoxSvg(video([]).cover.text, 0).h;
  assert.deepEqual(found, { cards: false, title: true, hair: 290 + least + 16, zone: 0 });
  assert.equal(above([scene('p1'), HOOK]).title, false, 'only the first point is the opening');
});

test('a pop-up needs the lowest zone its letters still read in: a number less than a list of four', () => {
  const number = above([scene('p1', { narration: 'Yeh 3 baar chala.' })]);
  assert.equal(number.zone, leastBeatZone({ kind: 'number', text: '3 baar' }, { w: 936 }));
  assert.equal(number.hair, 260 + number.zone + 30);
  assert.ok(number.hair < 490, 'less than the zone they had before');
  const items = ['Naam likho', 'File kholo', 'Button dabao', 'Save karo'];
  const list = above([scene('p1', { narration: `${items.join('. ')}.`, beats: items.map((text) => ({ word: text.split(' ')[0], text, kind: 'check' })) })]);
  assert.equal(list.zone, Math.ceil(4 * 1.35 * 44 + 20), 'four lines of 44 px letters');
  assert.equal(list.cards, false);
});

test('cards over him and split points with a card, a page or a drawn visual keep the look they were made for; footage beside or over him does not', () => {
  const db = freshDb();
  for (const [id, kind] of [['clip', 'stock_video'], ['rec', 'screen_recording'], ['page', 'web_page'], ['shot', 'image']]) media(db, id, kind);
  const cards = (second) => aboveHim({ db, settings: settingsFor(db), pkg: video([scene('p1'), second]) }).cards;
  const prompt = { type: 'prompt', text: 'Write a mail', label: 'Prompt' };
  assert.equal(cards(scene('p2', { visual: prompt })), true, 'a prompt over him');
  assert.equal(cards(scene('p2', { visual: { type: 'media', assetId: 'shot' } })), true, 'a picture as a card');
  assert.equal(cards(scene('p2', { visual: prompt, shot: 'cutaway' })), false, 'over the whole frame: he is not seen');
  assert.equal(cards(scene('p2', { layout: 'split' })), true, 'a split point with a drawn visual');
  assert.equal(cards(scene('p2', { layout: undefined, broll: { kind: 'page', assetId: 'page' } })), true, 'a split point with a page');
  assert.equal(cards(scene('p2', { layout: undefined, broll: { kind: 'page', assetId: 'page' }, shot: 'cutaway' })), false, 'the page over the whole frame');
  assert.equal(cards(scene('p2', { layout: undefined, broll: { kind: 'stock', assetId: 'clip' } })), false, 'a clip in the other half');
  assert.equal(cards(scene('p2', { layout: undefined, broll: { kind: 'recording', assetId: 'rec' } })), false, 'his screen in the other half');
  assert.equal(aboveHim({ db, settings: settingsFor(db), pkg: video([scene('p1')]), cards: true }).cards, true, 'cards that are not in the points (the editor\'s, approved moves)');
});

test('a print of his own file above his head needs 300 px; a file in the upper half or over the whole frame needs nothing of him', () => {
  const file = (place) => ({ editSettings: { inserts: [{ look: 'file', takeId: 't', fromWord: 0, toWord: 3, file: { assetId: 'a', start: 0, place } }] } });
  assert.equal(above([scene('p1')], file('print')).hair, 260 + 300 + 30);
  assert.equal(above([scene('p1')], file('above')).hair, 0);
  assert.equal(above([scene('p1')], file('full')).hair, 0);
});

test('his own measured takes, a title and a number: he stays where he filmed himself', () => {
  const plan = above([HOOK, scene('p1', { narration: 'Yeh 3 baar chala.' })]);
  assert.equal(standsLow({ ...plan, cutOut: false }), false);
  for (const [faceY, hair] of [[0.37, 518], [0.42, 595]]) {
    const place = hisPlace({ iw: 1080, ih: 1920, focusY: 0.4, face: { faceY, headTop: hair / 1920, neck: faceY + 0.1 }, above: { ...plan, cutOut: false }, safeTop: 220 });
    assert.deepEqual([place.cropY, place.shift], [0, 0]);
  }
});
