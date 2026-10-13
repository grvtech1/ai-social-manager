// The exciting cover looks (14 Oct): blast and depth keep his cut-out's own pixels (only moved down, never scaled),
// keep the words inside the safe area, and say what they could not do.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXCITING_LOOKS, excitingThumbnailSvg, personShift, wordsBlock } from '../src/media/thumb-looks.js';
import { SAFE, parseLine } from '../src/media/thumbnail.js';
import { svgToPng } from '../src/media/slides.js';
import { PROP_NAMES, THEMES } from '../src/media/thumb-props.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asm-looks-'));
const png = (name, body) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">${body}</svg>`));
  return file;
};
const still = (face, extra = {}) => ({ file: png('still.png', '<rect width="1080" height="1920" fill="#567"/>'), width: 1080, height: 1920, face, ...extra });
const cutout = { file: png('cut.png', '<ellipse cx="540" cy="700" rx="260" ry="330" fill="#a87"/>'), outline: png('outline.png', '<ellipse cx="540" cy="700" rx="270" ry="340" fill="#fff"/>') };
const FACE = { cx: 560, cy: 588, h: 400 };

test('he moves down only as far as the grid crop needs, never up, and not at all when his hair touches the top', () => {
  assert.equal(personShift({ face: { cx: 540, cy: 588, h: 396 } }), 0, 'hair already inside the grid crop');
  assert.equal(personShift({ face: { cx: 540, cy: 488, h: 420 } }), 77, 'moved just enough');
  assert.equal(personShift({ face: { cx: 540, cy: 1100, h: 400 } }), 0, 'never up');
  assert.equal(personShift({ face: { cx: 540, cy: 300, h: 600 }, topTouch: true }), 0, 'a cut head stays where it is');
  const low = personShift({ face: { cx: 540, cy: 200, h: 700 } });
  assert.ok(200 + low + 350 <= SAFE.bottom - 24 - 230, 'two lines of words still fit under his chin');
});

test('both looks draw his cut-out at its own size, words inside the safe area', () => {
  for (const look of EXCITING_LOOKS) {
    const { svg, issues, shift } = excitingThumbnailSvg({ still: still(FACE), cutout, line: 'ChatGPT *BHOOL* gaya?', badge: '1 FIX', prop: 'chat', look });
    assert.match(svg, new RegExp(`<g transform="translate\\(0 ${shift}\\)"><image [^>]*width="1080" height="1920"`), `${look}: moved, never scaled`);
    assert.doesNotMatch(svg, /scale\(1\.[0-9]*[1-9]/, `${look}: no enlargement`);
    const ys = [...svg.matchAll(/<text x="\d+" y="(\d+)"[^>]*font-size="(\d+)"[^>]*>(?:ChatGPT|BHOOL|gaya\?)</g)].map((m) => Number(m[1]));
    assert.ok(ys.length >= 3, `${look}: all three words drawn`);
    assert.ok(Math.max(...ys) <= SAFE.bottom, `${look}: words above the safe bottom`);
    assert.equal(issues.filter((i) => /line too long/.test(i)).length, 0);
  }
});

test('blast rings the prop and puts the accent word on a slab; depth puts the word huge behind him', () => {
  const blast = excitingThumbnailSvg({ still: still(FACE), cutout, line: 'AI ka *FAKE* source?', prop: 'paper', look: 'blast' }).svg;
  assert.match(blast, /<ellipse[^>]*stroke="#FF2D2D"/, 'red ring');
  assert.match(blast, /<rect[^>]*fill="#FFD400"[^>]*\/><text[^>]*fill="#111111">FAKE</, 'slab under the accent word');
  const depth = excitingThumbnailSvg({ still: still(FACE), cutout, line: 'AI ka *FAKE* source?', prop: 'paper', look: 'depth' }).svg;
  const giant = depth.indexOf('font-weight="900"');
  assert.ok(giant > 0 && giant < depth.indexOf('<g transform="translate(0'), 'the big word is drawn before (behind) him');
  assert.match(depth, />FAKE<\/text>/);
  assert.doesNotMatch(depth, /stroke="#FF2D2D"/, 'no ring in depth');
});

test('what a look cannot do is named, not hidden', () => {
  const small = excitingThumbnailSvg({ still: still({ cx: 540, cy: 700, h: 250 }), cutout, line: 'Short *line*', look: 'blast' });
  assert.ok(small.issues.some((i) => /face is small/.test(i)));
  const cut = excitingThumbnailSvg({ still: still({ cx: 540, cy: 380, h: 600 }, { topTouch: true }), cutout, line: 'Short *line*', look: 'depth' });
  assert.ok(cut.issues.some((i) => /hair touches the top/.test(i)));
  assert.equal(cut.shift, 0);
  assert.throws(() => excitingThumbnailSvg({ still: still(FACE), cutout: null, line: 'x y', look: 'blast' }), /cut-out/);
  assert.throws(() => excitingThumbnailSvg({ still: { ...still(FACE), width: 720 }, cutout, line: 'x y', look: 'blast' }), /1080×1920/);
  assert.throws(() => excitingThumbnailSvg({ still: still(FACE), cutout, line: 'x y', look: 'neon' }), /Unknown look/);
  assert.throws(() => excitingThumbnailSvg({ still: still(FACE), cutout, line: '   ', look: 'blast' }), /line of text/);
});

test('every topic picture has its own colours and draws in both looks', () => {
  const themes = new Set();
  for (const prop of PROP_NAMES) {
    assert.ok(THEMES[prop], `${prop} has a colour theme`);
    themes.add(THEMES[prop].inner);
    for (const look of EXCITING_LOOKS) {
      const { svg, issues } = excitingThumbnailSvg({ still: still(FACE), cutout, line: 'AI se *paise*?', badge: 'SACH', prop, look });
      assert.ok(svg.includes(`translate(`) && svg.length > 2000, `${prop}/${look}`);
      assert.equal(issues.filter((i) => /prop/.test(i)).length, 0, `${prop}/${look}: ${issues.join('; ')}`);
    }
  }
  assert.equal(themes.size, PROP_NAMES.length, 'no two topics share a background');
  assert.ok(PROP_NAMES.length >= 7);
});

test('the sticker edge fades below his chest; the big word needs letters; a badge never sits on his face', () => {
  const { svg } = excitingThumbnailSvg({ still: still(FACE), cutout, line: 'Kya *?*', look: 'depth' });
  assert.match(svg, /<image [^>]*mask="url\(#pedge\)"/, 'the white edge is masked');
  assert.match(svg, /<image [^>]*mask="url\(#pbottom\)"/, 'the bottom of the cut-out fades');
  assert.match(svg, />KYA<\/text>/, 'a punctuation accent gives way to a real word');
  const none = excitingThumbnailSvg({ still: still(FACE), cutout, line: '*?* !!', look: 'depth' });
  assert.ok(none.issues.some((i) => /big word/.test(i)));
  const big = { cx: 540, cy: 900, h: 900 };
  const crowded = excitingThumbnailSvg({ still: still(big), cutout, line: 'AI *BIG*', badge: '3 CHECKS', look: 'blast' });
  assert.doesNotMatch(crowded.svg, />3 CHECKS</, 'no room away from his face: no badge');
  assert.ok(crowded.issues.some((i) => /left out/.test(i)));
});

test('words are escaped and a long line is reported', () => {
  const { svg } = excitingThumbnailSvg({ still: still(FACE), cutout, line: 'AI <b>&</b> *you*', look: 'blast' });
  assert.doesNotMatch(svg, /<b>/);
  const long = wordsBlock(parseLine('one two three four five six seven eight nine ten eleven twelve thirteen fourteen'), { top: 1000, maxWidth: 960, maxHeight: 200, slab: true });
  assert.equal(long.overflow, true);
});
