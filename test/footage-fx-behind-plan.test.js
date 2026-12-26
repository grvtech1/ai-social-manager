// The plan of the effects that put something behind him: what a part asks the render for, and what is refused.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, WORDS, anchor, clip, zoom } from './footage-fx-helpers.js';
import { HIM } from './footage-fx-behind.js';

const of = (effect, params = {}, more = {}) => (id, first, last = first) => ({ id, effect, v: 1, anchor: anchor(first, last), params, by: 'owner', ...more });
const wallword = (params) => of('wallword', { word: 'FREE', ...params });
const wallpage = of('wallpage', {}, ON_PAGE);
const freeze = of('freeze');
const stampOf = of('stamp', { word: 'NEW', size: 'medium' });
const facts = (more = {}) => clip({ cutOut: true, him: { boxes: HIM }, ...more });
const plan = (effects, more) => planFootage({ clip: facts(more), words: WORDS, effects });
const why = (result, id = 'fx1') => result.notes.find((n) => n.id === id && !n.drawn)?.message;

test('switched off: refused with a sentence, and every other effect is planned as before', () => {
  const effects = [wallword()('fx1', 10), zoom('fx2', 20)];
  const off = plan(effects, { cutOut: false });
  assert.equal(why(off), 'Effects that put things behind you are switched off, so this is left out.');
  assert.deepEqual(off.parts, planFootage({ clip: clip({ him: { boxes: HIM } }), words: WORDS, effects: [zoom('fx2', 20)] }).parts);
});

test('without his outline nothing is put behind him', () => {
  for (const effect of [wallword(), freeze]) {
    assert.equal(why(plan([effect('fx1', 10)], { him: undefined })), 'Your outline could not be measured in this video, so nothing can be put behind you.');
  }
});

test('a word on the wall: him for every frame of the part and the empty wall, and each word as he says it', () => {
  const [part] = plan([wallword({ word: 'GO UP' })('fx1', 10, 11)]).parts;
  assert.deepEqual(part.inputs, { a: { role: 'presenter', first: part.startFrame, count: part.frames, holdLast: false }, him: { frames: 'part', wall: true, box: part.inputs.him.box } });
  const { behind } = part.scene;
  assert.equal(behind.kind, 'word');
  assert.equal(behind.letters.map((l) => l.ch).join(''), 'GOUP');
  assert.deepEqual(behind.ups.map((up) => up + part.startFrame), [90, 99]);
  assert.equal(behind.colour, '#1F2A5C');
  assert.deepEqual([behind.at, behind.frames, behind.standing], [0, part.frames, false]);
});

test('a word said at the very start is up on the first frame and stands still', () => {
  const [part] = plan([wallword()('fx1', 0)]).parts;
  assert.equal(part.startFrame, 0);
  assert.deepEqual([part.scene.behind.standing, part.scene.behind.ups], [true, [0, 0]]);
});

test('a zoom and a word on the same words make one part, and the word stays up only for its own frames', () => {
  const result = plan([wallword()('fx1', 10), zoom('fx2', 10)]);
  assert.equal(result.parts.length, 1, JSON.stringify(result.notes));
  const [part] = result.parts;
  assert.ok(part.scene.camera.length === 1 && part.scene.behind);
  assert.ok(part.scene.behind.at >= 0 && part.scene.behind.at + part.scene.behind.frames <= part.frames);
});

test('a page on the wall asks for the page picture and for him, and carries where its words lie', () => {
  const [part] = plan([wallpage('fx1', 10)]).parts;
  assert.equal(part.inputs.page.ref, 'report');
  assert.deepEqual(part.inputs.him, { frames: 'part', wall: true, box: part.inputs.him.box });
  const { behind } = part.scene;
  assert.equal(behind.kind, 'sheet');
  assert.ok(behind.scale > 0 && behind.scale <= 1 && behind.sheet.w > 500 && behind.printed.tiles.length);
  assert.ok(Math.abs(behind.swing) > 0, 'it swings once when it lands');
  assert.equal(why(plan([of('wallpage')('fx1', 10)])), 'Pick a page for your wall.');
});

test('the photo print: the picture stops on the stress for a second and is live again on the exact frame', () => {
  const [part] = plan([freeze('fx1', 10)]).parts;
  const stop = part.scene.print;
  const at = part.startFrame + stop.at;
  assert.equal(at, 92, 'the stress of word 10');
  assert.deepEqual([stop.frames, part.frames - stop.at, stop.still], [30, 30, stop.at]);
  assert.deepEqual(part.inputs.him, { frames: [at], among: [part.startFrame, at], wall: true });
  assert.ok(at - part.startFrame >= 1 && at - part.startFrame <= 8);
  assert.equal(part.inputs.a.count, part.frames, 'his voice and the video never stop');
});

test('what cannot be on screen with them is refused with a sentence', () => {
  const two = plan([wallword()('fx1', 10), freeze('fx2', 10)]);
  assert.equal(why(two, two.notes.find((n) => !n.drawn).id), 'Another effect behind you is already on screen here.');
  assert.equal(why(plan([freeze('fx1', 10), zoom('fx2', 10)]), 'fx2') ?? why(plan([freeze('fx1', 10), zoom('fx2', 10)]), 'fx1'), 'The picture stops here, so this cannot run with it.');
  const stamped = plan([wallword()('fx1', 10), stampOf('fx2', 11)]);
  assert.equal(stamped.notes.find((n) => !n.drawn).message, 'Something on your wall is already here.');
});

test('the picture stops only where nothing else changes it', () => {
  assert.equal(why(plan([freeze('fx1', 10)], { cuts: [110] })), 'The picture changes too soon after this word to stop it.');
  assert.equal(why(plan([freeze('fx1', 40)])), undefined);
  assert.equal(why(plan([freeze('fx1', 48)])), 'This is too close to the end of the video to stop the picture.');
});

test('a second word that reaches the first only through a zoom is refused, not lost', () => {
  const result = plan([wallword({ word: 'ONE' })('fx1', 10), zoom('fx2', 11, 25), wallword({ word: 'TWO' })('fx3', 18)]);
  assert.equal(why(result, 'fx3'), 'Another effect behind you is already on screen here.');
  assert.deepEqual(result.parts.map((p) => p.id), ['fx1+fx2']);
  assert.equal(result.parts[0].scene.behind.letters.map((l) => l.ch).join(''), 'ONE');
});

test('a room that is replaced or softened refuses them with the sentence the video gives, and nothing else', () => {
  const result = plan([wallword()('fx1', 10), zoom('fx2', 30)], { ownRoom: false });
  assert.equal(why(result), 'This effect needs your own wall in the picture. Choose the plain background for this video and make it again.');
  assert.deepEqual(result.parts.map((p) => p.id), ['fx2']);
});

test('the Edit screen lays a word out without any outline, and from the true one once it has it', () => {
  const blind = plan([wallword()('fx1', 10)], { him: undefined, outlines: {} });
  assert.equal(why(blind), undefined);
  assert.equal(blind.parts[0].inputs.him.frames, 'part');
  const told = plan([wallword()('fx1', 10)], { him: undefined, outlines: { fx1: HIM } });
  assert.deepEqual(told.parts[0].scene.behind.letters, plan([wallword()('fx1', 10)]).parts[0].scene.behind.letters);
  for (const effect of [wallpage, freeze]) assert.equal(why(plan([effect('fx1', 10)], { him: undefined, outlines: {} })), undefined);
});

function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('the cut-out is told where the effect is, so it is checked there; a print shows all of him', () => {
  const holds = (box, spot) => box.x <= spot.x && box.y <= spot.y && box.x + box.width >= spot.x + spot.w && box.y + box.height >= spot.y + spot.h;
  const inPicture = (box) => box.x >= 0 && box.y >= 0 && box.x + box.width <= 1080 && box.y + box.height <= 1920;
  for (const [effect, spotsOf] of [[wallword({ word: 'GO UP' }), (b) => b.letters], [wallpage, (b) => [b.sheet]]]) {
    const [part] = plan([effect('fx1', 10, 11)]).parts;
    const { box } = part.inputs.him;
    assert.ok(inPicture(box), JSON.stringify(box));
    assert.ok(spotsOf(part.scene.behind).every((spot) => holds(box, spot)), JSON.stringify(box));
    assert.ok(box.height < 1400, 'the place of the effect, not the whole picture');
  }
  const [printed] = plan([freeze('fx1', 10)]).parts;
  assert.equal(printed.inputs.him.box, undefined);
});

test('200 random stacks with other effects: each is drawn or says why, and one thing at most is behind him', () => {
  const tally = { word: 0, sheet: 0, print: 0, merged: 0 };
  for (let seed = 1; seed <= 200; seed += 1) {
    const rnd = random(seed);
    const upTo = (n) => Math.floor(rnd() * n);
    const kinds = [wallword(), wallpage, freeze, zoom, stampOf];
    const effects = Array.from({ length: 1 + upTo(6) }, (_, i) => {
      const [kind, first] = [kinds[upTo(kinds.length)], upTo(45)];
      return kind(`fx${i + 1}`, first, kind === zoom ? Math.min(47, first + upTo(14)) : first); // long zooms join parts
    });
    const cuts = Array.from({ length: upTo(3) }, () => 20 + upTo(410)).sort((a, b) => a - b);
    const result = plan(effects, { cuts });
    for (const effect of effects) {
      const drawn = result.parts.filter((p) => p.id.split('+').includes(effect.id)).length;
      assert.equal(drawn + result.notes.filter((n) => n.id === effect.id && !n.drawn).length, 1, `seed ${seed}: ${effect.id}`);
    }
    for (const part of result.parts) {
      const { behind, print } = part.scene;
      assert.ok(!(behind && print), `seed ${seed}: one behind him at a time`);
      const held = part.id.split('+').filter((id) => ['wallword', 'wallpage', 'freeze'].includes(effects.find((e) => e.id === id).effect));
      assert.ok(held.length <= 1, `seed ${seed}: ${part.id} holds ${held}: at most one wall or print a part`);
      assert.equal(Boolean(part.inputs.him), Boolean(behind || print));
      const thing = behind ?? print;
      if (thing) assert.ok(thing.at >= 0 && thing.at + thing.frames <= part.frames, `seed ${seed}: inside its part`);
      if (print) assert.ok(print.still >= 0 && print.still <= print.at);
      const clash = result.parts.find((o) => o !== part && o.hook === part.hook && o.startFrame < part.startFrame + part.frames && part.startFrame < o.startFrame + o.frames);
      assert.equal(clash, undefined, `seed ${seed}: two parts on the same frames`);
      tally.word += behind?.kind === 'word' ? 1 : 0;
      tally.sheet += behind?.kind === 'sheet' ? 1 : 0;
      tally.print += print ? 1 : 0;
      tally.merged += thing && part.id.includes('+') ? 1 : 0;
    }
  }
  assert.ok(tally.word > 30 && tally.sheet > 30 && tally.print > 30 && tally.merged > 5, `the stacks reach every case: ${JSON.stringify(tally)}`);
});
