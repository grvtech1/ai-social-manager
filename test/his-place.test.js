// Where he stands in a video built round his face: as he filmed himself, and lower only as far as something above his hair needs. Pure numbers.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { CARDS_AT, facePlacement, framedBy, hisPlace, NOTHING_ABOVE, ownFace, standsLow, wallEnds, withStamp } from '../public/v5/features/edit/place.rule.js';

const PORTRAIT = { iw: 1080, ih: 1920 };
const LANDSCAPE = { iw: 1920, ih: 1080 };
const TALL_4K = { iw: 2160, ih: 3840 };
const SIZES = { portrait: PORTRAIT, landscape: LANDSCAPE, '4K tall': TALL_4K };
const HEIGHTS = [0.25, 0.3, 0.37, 0.42, 0.5, 0.6, 0.7];
/** A head measured at `faceY`: the hair 200 px over the middle of the face and the neck 170 px under it, in the finished frame. */
const measured = (faceY) => ({ faceY, headTop: faceY - 200 / 1920, neck: faceY + 170 / 1920 });
const TITLE = { ...NOTHING_ABOVE, title: true, hair: 456 };
const POP_UP = { ...NOTHING_ABOVE, hair: 490 };
const CARD = { ...NOTHING_ABOVE, cards: true };
const BEHIND = { ...NOTHING_ABOVE, title: true, cutOut: true, hair: 456 };
const at = (size, faceY, above, face = measured(faceY)) => hisPlace({ ...size, focusY: faceY, face, above, safeTop: 220 });
const shifts = (size, above) => HEIGHTS.map((faceY) => at(size, faceY, above).shift);

for (const [name, size] of Object.entries(SIZES)) {
  test(`${name}: with nothing above him he stays where he filmed himself, to the pixel`, () => {
    assert.deepEqual(shifts(size, NOTHING_ABOVE), [0, 0, 0, 0, 0, 0, 0]);
    for (const faceY of HEIGHTS) {
      const place = at(size, faceY, NOTHING_ABOVE);
      assert.equal(place.cropY, 0);
      assert.equal(Math.round(place.faceAt * 1920), Math.round(faceY * 1920));
      assert.equal(place.hairAt, Math.round(faceY * 1920) - 200);
      assert.equal(place.neckAt, Math.round(faceY * 1920) + 170);
    }
  });

  test(`${name}: a title or a pop-up takes only the pixels that are missing above his hair`, () => {
    assert.deepEqual(shifts(size, TITLE), [176, 80, 0, 0, 0, 0, 0]);
    assert.deepEqual(shifts(size, POP_UP), [210, 114, 0, 0, 0, 0, 0]);
    for (const above of [TITLE, POP_UP]) for (const faceY of HEIGHTS) assert.ok(at(size, faceY, above).hairAt >= above.hair, `${faceY}: his hair is clear of it`);
  });

  test(`${name}: cards, and the title behind his head, keep the low place they were made for`, () => {
    for (const above of [CARD, BEHIND]) {
      assert.deepEqual(shifts(size, above), [480, 480, 364, 268, 116, 0, 0]);
      for (const faceY of HEIGHTS) {
        const { cropY, shift } = facePlacement({ ...size, faceY });
        assert.deepEqual([at(size, faceY, above).cropY, at(size, faceY, above).shift], [cropY, shift]);
      }
    }
    assert.ok(Math.abs(at(size, 0.42, CARD).faceAt - CARDS_AT) < 0.001);
  });
}

test('the title goes behind his head only with his cut-out: without it he stays', () => {
  assert.equal(standsLow({ ...NOTHING_ABOVE, title: true }), false);
  assert.equal(standsLow({ ...NOTHING_ABOVE, cutOut: true }), false);
  assert.equal(standsLow(BEHIND), true);
});

test('hair under the icons of the platform comes down to where they end, and his face never lower than 30 % for that', () => {
  const close = (faceY, headTop) => at(PORTRAIT, faceY, NOTHING_ABOVE, { faceY, headTop, neck: faceY + 0.12 });
  assert.equal(close(0.25, 180 / 1920).shift, 40, 'the 40 px that are missing');
  assert.equal(close(0.25, 60 / 1920).shift, 96, 'to 30 % and no further');
  assert.equal(close(0.35, 0).shift, 0, 'close to the camera, but not too high: as he filmed it');
});

test('a head that is cut by the edge of his picture stays at the edge of the frame, whatever is above him: lower, everybody would see the cut', () => {
  const cut = (size, above) => at(size, 0.25, above, { faceY: 0.25, headTop: 0, neck: 0.4 });
  for (const size of Object.values(SIZES)) assert.deepEqual([NOTHING_ABOVE, TITLE, POP_UP].map((above) => cut(size, above).shift), [0, 0, 0]);
  const taller = cut({ iw: 1080, ih: 2340 }, TITLE);
  assert.deepEqual([taller.shift, taller.cropY], [0, 0], 'what the cut of a taller picture took from him comes back');
});

test('his wall is made of the rows over his hair; of a head that nobody measured only of the upper half of them, for it may be larger', () => {
  const [known, guessed] = [measured(0.4), null].map((face) => at(PORTRAIT, 0.4, CARD, face));
  assert.ok(known.shift > 300 && guessed.shift > 300);
  assert.equal(wallEnds(known), 0.4 * 1920 - 200);
  assert.equal(wallEnds(guessed), (0.4 * 1920 - 330) / 2);
});

test('his place is not moved by a guess: when nobody measured his head, only a face set very high comes down', () => {
  const guessed = (faceY, above) => at(PORTRAIT, faceY, above, null);
  for (const above of [NOTHING_ABOVE, TITLE, POP_UP]) {
    assert.deepEqual([0.3, 0.37, 0.4, 0.42, 0.5].map((faceY) => guessed(faceY, above).shift), [0, 0, 0, 0, 0]);
    assert.equal(guessed(0.25, above).shift, 70);
  }
  assert.equal(guessed(0.4, NOTHING_ABOVE).neckAt, null, 'and no neck is made up');
  assert.ok(Math.abs(guessed(0.4, CARD).hairAt - (CARDS_AT * 1920 - 330)) <= 1, 'with cards the head is taken to be where it always was');
});

test('a stamp over his words: he comes down until its smallest slip lies over his hair; where nobody measured his head it keeps the low place, for it cannot get out of his way', () => {
  const STAMP = withStamp(NOTHING_ABOVE);
  assert.deepEqual(shifts(PORTRAIT, STAMP), [210, 114, 0, 0, 0, 0, 0]);
  assert.equal(at(PORTRAIT, 0.3, withStamp({ ...TITLE, hair: 600 })).hairAt, 600, 'what needs more room keeps it');
  assert.equal(at(PORTRAIT, 0.4, STAMP, null).shift, at(PORTRAIT, 0.4, CARD).shift);
  assert.equal(at(PORTRAIT, 0.4, withStamp(CARD)).shift, at(PORTRAIT, 0.4, CARD).shift);
});

test('a picture taller than the video is cut as the player cuts it; a low face comes up, a missing pixel is first taken from the cut', () => {
  const long = { iw: 1080, ih: 2160 }; // 240 rows too many
  const on = (faceY, above) => { const { cropY, shift, faceAt } = at(long, faceY, above, { faceY, headTop: faceY - 200 / 2160, neck: faceY + 170 / 2160 }); return [cropY, shift, Math.round(faceAt * 1920)]; };
  assert.deepEqual(on(0.42, NOTHING_ABOVE), [120, 0, 787], 'half above, half below');
  assert.deepEqual(on(0.6, NOTHING_ABOVE), [221, 0, 1075], 'up to 56 %');
  assert.deepEqual(on(0.7, NOTHING_ABOVE), [240, 0, 1272], 'as far as the picture reaches');
  assert.deepEqual(on(0.35, TITLE), [100, 0, 656], '20 px, from the rows that were cut');
  assert.deepEqual(on(0.25, TITLE), [0, 116, 656], 'all of them, and the rest is pushed');
  assert.deepEqual(facePlacement({ iw: 2160, ih: 4096, faceY: 0.7 }), { scale: 0.5, cropY: 128, shift: 0 });
});

test('no picture is moved by more than a quarter of the height, nor lower than the look with cards', () => {
  const far = { ...NOTHING_ABOVE, hair: 1500 };
  assert.equal(at(PORTRAIT, 0.2, far).shift, 480);
  assert.equal(Math.round(at(PORTRAIT, 0.5, far).faceAt * 100), 56);
  assert.equal(at(PORTRAIT, 0.6, far).shift, 0);
});

test('his own number of "How it looks" frames him where cards lie over him, and the rows told are still those of his real face', () => {
  const settings = { presenter: { focusY: 0.4 } };
  const face = measured(0.37);
  assert.equal(framedBy(settings, { presenter: { focusY: 0.4 } }, face), 0.37, 'the number of Setup is no choice of his');
  assert.equal(framedBy(settings, {}, null), 0.4);
  assert.equal(framedBy(settings, { presenter: { focusY: 0.3 } }, face), 0.3);
  const lower = hisPlace({ ...PORTRAIT, focusY: 0.3, face, above: CARD, safeTop: 220 });
  assert.deepEqual([lower.shift, Math.round(lower.faceAt * 1920)], [480, 1190]);
  assert.equal(hisPlace({ ...PORTRAIT, focusY: 0.3, face, above: TITLE, safeTop: 220 }).shift, 0, 'without cards he stays as he filmed himself');
});

test('what was measured in the 9:16 middle of a picture is told as shares of the whole picture', () => {
  const face = { faceY: 0.4, headTop: 0.3, neck: 0.5 };
  assert.deepEqual(ownFace(face, PORTRAIT), face);
  assert.deepEqual(ownFace(face, LANDSCAPE), face);
  assert.ok(Math.abs(ownFace(face, { iw: 1080, ih: 2160 }).faceY - (0.4 * 1920 + 120) / 2160) < 1e-9);
  assert.equal(ownFace(null, { iw: 1080, ih: 2160 }), null);
});

test('asked again about the picture it moved, it moves nothing more (the studio places him first, the frame after it)', () => {
  for (const above of [NOTHING_ABOVE, TITLE, POP_UP, CARD]) for (const faceY of HEIGHTS) {
    const once = at(PORTRAIT, faceY, above);
    const down = once.shift / 1920;
    const face = measured(faceY);
    const again = hisPlace({ ...PORTRAIT, focusY: faceY + down, face: { faceY: face.faceY + down, headTop: face.headTop + down, neck: face.neck + down }, above, safeTop: 220 });
    if (once.shift < 480) assert.ok(again.shift <= 2 && Math.abs(again.faceAt - once.faceAt) < 0.002, `${faceY} ${JSON.stringify(above)}`);
  }
});
