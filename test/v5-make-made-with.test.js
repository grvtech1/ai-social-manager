// The Make screen: what made a shot (one quiet line in the shot's own panel), and the picked drawing or clip itself as the
// thumbnail where a sample picture of the style stood before. Views are pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { madeLine, optionTiles } from '../public/v5/features/make/shot.model.js';
import { shotCards } from '../public/v5/features/make/board.model.js';
import { shotCardView } from '../public/v5/features/make/board.view.js';

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const URL_PICK = '/api/content/cnt_makefixture01/clips/ast_pick1';
const DAY = '2026-12-26T12:00:00.000Z';
const make = (change = (m) => m) => fromMake(change(structuredClone(FIX.make)), { estimates: structuredClone(FIX.estimates), preflight: FIX.preflight });
const textOf = (markup) => String(markup).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** The second line has `look`, and one shot with `over`. */
const withShot = (look, over = {}, line = {}) => make((m) => {
  Object.assign(m.lines[1], { look, frame: { kind: 'sample', url: `/v5/looks/${look === '3d' ? 'd3a' : look}.jpg`, text: null, real: false } }, line);
  m.availability[look] = { available: true, reason: 'Ready.', fix: '', waits: 'none' };
  m.shots = [...m.shots.filter((s) => s.lineId !== m.lines[1].lineId), {
    lineId: m.lines[1].lineId, look, state: 'ready', progress: null, minutesLeft: null, position: null, ahead: [], previewUrl: null, seconds: null, error: null, ...over,
  }];
  return m;
});
const said = (state) => madeLine(state, state.lines[1]);
const rec = (engine, id, newer = false, date = DAY) => ({ madeWith: { engine, id, date, newer } });

test('one quiet line says what made the shot, in the shot panel', () => {
  const state = withShot('riso', rec('Paper', 'c00e11ff0a12'));
  assert.equal(said(state), 'Made with Paper engine c00e11ff0a12, 26 Dec.');
  const panel = String(detailView(state, state.lines[1], {}));
  assert.match(panel, /<p class="mk-why mk-made">Made with Paper engine c00e11ff0a12, 26 Dec\.<\/p>/);
  assert.equal(panel.match(/mk-made/g).length, 1);
});

test('a newer engine is said as information; nothing is off because of it', () => {
  const old = withShot('riso', rec('Paper', 'c00e11ff0a12'));
  const now = withShot('riso', rec('Paper', 'c00e11ff0a12', true));
  assert.equal(said(now), 'Made with Paper engine c00e11ff0a12, 26 Dec. The engine is newer now. Make this shot again to use it.');
  const offs = (s) => String(detailView(s, s.lines[1], {})).match(/ disabled|aria-disabled="true"/g)?.length ?? 0;
  assert.equal(offs(now), offs(old), 'no button turns off');
});

test('what is not known is said as not recorded, never guessed', () => {
  assert.equal(said(withShot('3d', rec('3D', null))), 'Made with 3D engine, version not recorded, 26 Dec.');
  assert.equal(said(withShot('clip', rec('AI clip', null))), 'AI clip model not recorded, 26 Dec.');
  assert.equal(said(withShot('screen', rec('Page', null, false, null))), 'Page capture date not recorded.');
  assert.equal(said(withShot('riso', { ...rec('Paper', null), pick: { route: 'riso-still', url: URL_PICK } })), 'Your own drawing, engine version not recorded, added 26 Dec.');
  assert.equal(said(withShot('3d', { ...rec('Stage', null), pick: { route: 'stage-range', url: URL_PICK } })), 'A clip from your Stage reel, engine version not recorded, added 26 Dec.');
});

test('an AI clip names its model, a page the day it was captured, a 3D shot its kit', () => {
  assert.equal(said(withShot('clip', rec('AI clip', 'ltx-2.3'))), 'Made with ltx-2.3, 26 Dec.');
  assert.equal(said(withShot('screen', rec('Page', null))), 'Page captured 26 Dec.');
  assert.equal(said(withShot('3d', rec('3D', 'ab12cd34ef56'))), 'Made with 3D engine ab12cd34ef56, 26 Dec.');
});

test('a shot nothing made, and a damaged record, say nothing', () => {
  assert.equal(said(withShot('riso')), '');
  assert.equal(said(withShot('riso', { madeWith: { engine: '<b>x</b>', id: 'a', date: DAY } })), '');
  assert.equal(said(withShot('riso', { madeWith: { engine: 'Paper', id: '<img src=x>', date: 'soon', newer: 'yes' } })), 'Made with Paper engine, version not recorded.');
  assert.doesNotMatch(String(detailView(make(), make().lines[0], {})), /mk-made/);
});

// ---- the picked drawing or clip is the picture ----
const videoTag = new RegExp(`<video class="mk-vt" src="${URL_PICK}#t=0\\.1" muted playsinline preload="metadata"`);
const tile = (state, look) => optionTiles(state, state.lines[1]).find((t) => t.key === look);

test('a picked drawing is the thumbnail on the board, in the panel and in "Show this line as", never a sample', () => {
  const state = withShot('riso', { pick: { route: 'riso-still', url: URL_PICK }, saved: { verdict: 'verified', reason: null } });
  const card = shotCards(state)[1];
  assert.equal(card.video, URL_PICK);
  assert.equal(card.sample, false);
  const board = String(shotCardView(card));
  assert.match(board, videoTag);
  assert.doesNotMatch(board, /riso\.jpg|Sample of this style/);
  const panel = String(detailView(state, state.lines[1], {}));
  assert.match(panel, videoTag);
  assert.doesNotMatch(panel, /riso\.jpg/);
  assert.equal(tile(state, 'riso').video, URL_PICK);
  assert.equal(tile(state, 'text').video, null, 'only the look that has the file');
});

test('a picked drawing beats the drawing the app made for the line, when it is of the words now', () => {
  const previewUrl = '/api/content/cnt_makefixture01/shots/x/preview?look=riso';
  const state = withShot('riso', { previewUrl, pick: { route: 'riso-segment', url: URL_PICK }, saved: { verdict: 'verified', reason: null } });
  assert.equal(shotCards(state)[1].video, URL_PICK);
});

test('a picked file that is gone falls back to the sample, and says it is one', () => {
  const state = withShot('riso', { pick: { route: 'riso-still', url: URL_PICK }, saved: { verdict: 'gone', reason: 'file_missing' } });
  const card = shotCards(state)[1];
  assert.equal(card.video, null);
  assert.equal(card.sample, true);
  assert.equal(tile(state, 'riso').video, null);
});

test('a picked Stage clip on a 3D line is its picture too', () => {
  const state = withShot('3d', { pick: { route: 'stage-range', url: URL_PICK }, saved: { verdict: 'verified', reason: null } });
  assert.equal(shotCards(state)[1].video, URL_PICK);
  assert.equal(tile(state, '3d').video, URL_PICK);
});

test('a made AI clip is its own thumbnail, also after it went into the video', () => {
  for (const [over, line] of [[{ state: 'ready', previewUrl: URL_PICK }, {}], [{ state: 'none', previewUrl: URL_PICK }, { inVideo: true }]]) {
    const state = withShot('clip', over, line);
    const card = shotCards(state)[1];
    assert.equal(card.kind, 'ready');
    assert.equal(card.video, URL_PICK);
    assert.match(String(shotCardView(card)), videoTag);
    assert.equal(tile(state, 'clip').video, URL_PICK);
    assert.doesNotMatch(String(detailView(state, state.lines[1], {})), /clip\.jpg/);
  }
});

test('a captured page stays a picture', () => {
  const previewUrl = `/api/content/cnt_makefixture01/shots/${FIX.make.lines[1].lineId}/preview?look=screen`;
  const card = shotCards(withShot('screen', { previewUrl }))[1];
  assert.equal(card.video, null);
  assert.equal(card.img, previewUrl);
});

test('a drawing chosen for other words gives way to the drawing made after it', () => {
  const previewUrl = `/api/content/cnt_makefixture01/shots/${FIX.make.lines[1].lineId}/preview?look=riso`;
  const state = withShot('riso', { previewUrl, pick: { route: 'riso-still', url: URL_PICK }, saved: { verdict: 'stale', reason: 'words_changed' }, ...rec('Paper', 'c00e11ff0a12') });
  const card = shotCards(state)[1];
  assert.equal(card.video, null);
  assert.equal(card.img, previewUrl);
  assert.equal(tile(state, 'riso').video, null);
  assert.equal(said(state), 'Made with Paper engine c00e11ff0a12, 26 Dec.');
});

test('a saved full-size shot cannot be made again from here: the newer engine is said without asking for it', () => {
  const state = withShot('3d', { saved: { verdict: 'verified', reason: null }, ...rec('3D', 'ab12cd34ef56', true) });
  assert.equal(said(state), 'Made with 3D engine ab12cd34ef56, 26 Dec. The engine is newer now. The saved full-size shot was made with the earlier one.');
});
