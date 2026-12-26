// Editor 3a + 3b on the v5 Edit screen: the pure model (levels, steps, commands, caption place) and the view (visible
// buttons under the video, values shown, no style attribute, simple English).
import './env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mixOf, mixCommand, levelText, focusTarget, placeOf, placeCommand, soundOn, MIX_STEPS } from '../public/v5/features/edit/controls.model.js';
import { soundView, placeView } from '../public/v5/features/edit/controls.view.js';
import { captionStyle } from '../public/v5/features/edit/cap.model.js';
import { captionSpot } from '../public/v5/features/edit/cap.sample.js';
import { captionsPanel } from '../public/v5/features/edit/cap.view.js';
import { soundPanel } from '../public/v5/features/edit/sound.view.js';
import { screenState } from '../public/v5/features/edit/edit.data.js';
import { MIX_RANGE } from '../src/media/mix-range.js';
import { CAPTION_PLACES } from '../src/content/edit-controls.js';
import { CAPTION_PLACES as UI_PLACES, MIX_LIMITS } from '../public/v5/features/edit/controls.model.js';

const pkg = (editSettings) => (editSettings ? { editSettings } : {});
const SETTINGS = { production: { music: { enabled: true, assetId: 'ast_music', volumeDb: -22 }, sfx: { enabled: true } } };

test('the browser copies of the ranges and caption places match the server', () => {
  assert.deepEqual(MIX_LIMITS, MIX_RANGE);
  assert.deepEqual(UI_PLACES, CAPTION_PLACES);
  assert.deepEqual(MIX_STEPS, { voice: 2, music: 3, sfx: 3 });
});

test('mixOf: 0 = as made for every level not stored; values are read as stored', () => {
  assert.deepEqual(mixOf(pkg()), { voice: 0, music: 0, sfx: 0 });
  assert.deepEqual(mixOf(pkg({ mix: { voiceDb: 2, musicDb: -12 } })), { voice: 2, music: -12, sfx: 0 });
  assert.ok(Object.isFrozen(mixOf(pkg())));
});

test('mixCommand: Quieter / Louder step by 2 dB (voice) and 3 dB (music, effects), stop at the limits', () => {
  assert.deepEqual(mixCommand(mixOf(pkg()), 'voice', 'up'), { type: 'mix.set', voiceDb: 2 });
  assert.deepEqual(mixCommand(mixOf(pkg()), 'music', 'down'), { type: 'mix.set', musicDb: -3 });
  assert.deepEqual(mixCommand({ voice: 0, music: -9, sfx: 0 }, 'music', 'down'), { type: 'mix.set', musicDb: -12 });
  assert.deepEqual(mixCommand({ voice: 5, music: 0, sfx: 0 }, 'voice', 'up'), { type: 'mix.set', voiceDb: 6 }, 'clamped to the top');
  assert.equal(mixCommand({ voice: 6, music: 0, sfx: 0 }, 'voice', 'up'), null, 'at the top: nothing to send');
  assert.equal(mixCommand({ voice: 0, music: -24, sfx: 0 }, 'music', 'down'), null);
  assert.equal(mixCommand(mixOf(pkg()), 'bass', 'up'), null);
  assert.equal(mixCommand(mixOf(pkg()), 'voice', 'sideways'), null);
});

test('levelText: "As made" at 0, otherwise whole steps louder or quieter (a step is 2 dB for the voice, 3 dB for the rest)', () => {
  assert.equal(levelText(0, 'voice'), 'As made');
  assert.equal(levelText(2, 'voice'), '1 step louder');
  assert.equal(levelText(4, 'voice'), '2 steps louder');
  assert.equal(levelText(6, 'voice'), '3 steps louder');
  assert.equal(levelText(-6, 'voice'), '3 steps quieter');
  assert.equal(levelText(-3, 'music'), '1 step quieter');
  assert.equal(levelText(-12, 'sfx'), '4 steps quieter');
  assert.equal(levelText(3, 'music'), '1 step louder');
  assert.equal(levelText(1, 'music'), '1 step louder', 'a value between steps still reads as a step, never as dB');
  for (const c of ['voice', 'music', 'sfx']) for (const db of [-24, -6, 0, 6]) assert.doesNotMatch(levelText(db, c), /dB|[+-]\d/);
});

test('placeOf / placeCommand: Auto when no position; a button position by its place; a hand-set position is none of them', () => {
  assert.equal(placeOf(pkg()), 'auto');
  assert.equal(placeOf(pkg({ captions: { position: { x: 0.5, y: 0.34, scale: 1 } } })), 'top');
  assert.equal(placeOf(pkg({ captions: { position: { x: 0.5, y: 1, scale: 1.2 } } })), 'bottom');
  assert.equal(placeOf(pkg({ captions: { position: { x: 0.3, y: 0.6, scale: 1 } } })), '');
  assert.deepEqual(placeCommand('top', 'auto'), { type: 'caption.place', place: 'top' });
  assert.equal(placeCommand('top', 'top'), null, 'the place he has: nothing to send');
  assert.equal(placeCommand('left', 'auto'), null);
});

test('soundOn: music only when this video has music (Setup or his choice, not muted); effects unless switched off', () => {
  assert.deepEqual(soundOn(pkg(), SETTINGS), { music: true, sfx: true });
  assert.deepEqual(soundOn(pkg(), {}), { music: false, sfx: true });
  assert.deepEqual(soundOn(pkg({ music: { mute: true }, sfx: { enabled: false } }), SETTINGS), { music: false, sfx: false });
  assert.deepEqual(soundOn(pkg({ music: { enabled: true, assetId: 'ast_m2' }, sfx: { mute: true } }), {}), { music: true, sfx: false });
});

test('soundView: three rows, each with Quieter, the value and Louder; off at a limit; no music = a note and off buttons', () => {
  const html = String(soundView({ mix: { voice: 6, music: -12, sfx: 0 }, on: { music: false, sfx: true } }));
  assert.match(html, /<p>Sound<\/p>/);
  for (const name of ['Your voice', 'Music', 'Sound effects']) assert.ok(html.includes(`<span class="mixname">${name}</span>`), name);
  assert.match(html, /data-mix="voice-up"[^>]*disabled/, 'voice at +6: Louder is off');
  assert.doesNotMatch(html, /data-mix="voice-down"[^>]*disabled/);
  assert.match(html, /data-mix="music-down"[^>]*disabled/, 'no music: off');
  assert.match(html, /This video has no music\./);
  assert.match(html, /<output class="mixval"[^>]*>3 steps louder<\/output>/);
  assert.match(html, /<output class="mixval"[^>]*>As made<\/output>/);
  assert.match(html, /aria-label="Your voice louder"/);
  assert.doesNotMatch(html, /style=/);
});

test('placeView: Auto / Top / Middle / Bottom as pressed buttons, with the always-clear note', () => {
  const html = String(placeView('middle'));
  assert.match(html, /<p>Caption place<\/p>/);
  assert.deepEqual([...html.matchAll(/data-place="(\w+)"/g)].map((m) => m[1]), ['auto', 'top', 'middle', 'bottom']);
  assert.match(html, /data-place="middle" aria-pressed="true"/);
  assert.match(html, /data-place="auto" aria-pressed="false"/);
  assert.match(html, /Captions always stay clear of your face and the app buttons\./);
  assert.doesNotMatch(html, /style=/);
});

test('the Sound panel holds the three levels, the Captions panel the caption place', () => {
  assert.match(String(soundPanel({ mix: { voice: 2, music: 0, sfx: 0 }, on: { music: true, sfx: true } })), /data-mix="voice-down"[\s\S]*data-mix="music-up"[\s\S]*data-mix="sfx-up"/);
  const captions = String(captionsPanel({ look: captionStyle({}, SETTINGS), place: 'top', rows: [], sample: { words: [{ text: 'Do' }, { text: 'more' }], spot: captionSpot({}, SETTINGS) } }));
  assert.match(captions, /data-place="top" aria-pressed="true"/);
  assert.doesNotMatch(captions, /data-mix/);
});

test('screenState carries the mix, the caption place and which sounds this video has', () => {
  const s = screenState({ detail: { item: { id: 'c1' }, version: { package: { editSettings: { mix: { musicDb: -12 }, captions: { position: { x: 0.5, y: 0.6, scale: 1 } } } } } }, settings: SETTINGS, editor: null, takes: null });
  assert.deepEqual(s.mix, { voice: 0, music: -12, sfx: 0 });
  assert.equal(s.place, 'middle');
  assert.deepEqual(s.sound, { music: true, sfx: true });
});

test('soundView: with neither music nor effects the voice buttons are off, with a plain note (a louder voice lowers the others)', () => {
  const none = String(soundView({ mix: { voice: 0, music: 0, sfx: 0 }, on: { music: false, sfx: false } }));
  assert.match(none, /data-mix="voice-up"[^>]*disabled/);
  assert.match(none, /data-mix="voice-down"[^>]*disabled/);
  assert.match(none, /No music or effects to balance your voice against\./);
  const music = String(soundView({ mix: { voice: 0, music: 0, sfx: 0 }, on: { music: true, sfx: false } }));
  assert.doesNotMatch(music, /data-mix="voice-(up|down)"[^>]*disabled/);
  assert.doesNotMatch(music, /to balance your voice against/);
});

test('soundView: with no music or effects a stored voice level can still be taken back toward As made, not moved further away', () => {
  const view = (voice) => String(soundView({ mix: { voice, music: 0, sfx: 0 }, on: { music: false, sfx: false } }));
  const quiet = view(-3);
  assert.doesNotMatch(quiet, /data-mix="voice-up"[^>]*disabled/, 'voice at -3: Louder moves toward 0, so it stays on');
  assert.match(quiet, /data-mix="voice-down"[^>]*disabled/, 'voice at -3: Quieter moves away, so it is off');
  const loud = view(2);
  assert.doesNotMatch(loud, /data-mix="voice-down"[^>]*disabled/, 'voice at +2: Quieter moves toward 0, so it stays on');
  assert.match(loud, /data-mix="voice-up"[^>]*disabled/, 'voice at +2: Louder moves away, so it is off');
  assert.match(loud, /No music or effects to balance your voice against\./, 'the note stays');
});

// A DOM-like slot: querySelector over a list of { sel, disabled, dataset } buttons.
const fakeSlot = (buttons) => ({ querySelector: (sel) => buttons.find((b) => b.sel === sel) ?? null });
const btn = (mix, disabled) => ({ sel: `[data-mix="${mix}"]`, disabled, dataset: { mix } });

test('focusTarget: a Quieter / Louder button that went off at its limit hands the focus to the other button of its row', () => {
  const slot = fakeSlot([btn('voice-down', false), btn('voice-up', true), btn('music-down', false), btn('music-up', false)]);
  assert.equal(focusTarget(slot, '[data-mix="voice-up"]'), slot.querySelector('[data-mix="voice-down"]'));
  assert.equal(focusTarget(slot, '[data-mix="music-up"]'), slot.querySelector('[data-mix="music-up"]'), 'still on: stays');
  const both = fakeSlot([btn('sfx-down', true), btn('sfx-up', true)]);
  assert.equal(focusTarget(both, '[data-mix="sfx-up"]'), null, 'both off (no such sound): nothing to focus');
  assert.equal(focusTarget(fakeSlot([]), '[data-place="top"]'), null, 'gone: null');
  const place = fakeSlot([{ sel: '[data-place="top"]', disabled: false, dataset: { place: 'top' } }]);
  assert.equal(focusTarget(place, '[data-place="top"]'), place.querySelector('[data-place="top"]'));
});
