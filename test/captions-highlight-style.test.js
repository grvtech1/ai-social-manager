// Caption highlight styles (28 Oct 2026, the editor's Captions step): how the spoken word stands out.
// colour (default, byte-identical to before) · underline · highlighter (marker box, dark text) · box (dark box,
// white text) · none (no per-word highlight). Per video through editSettings.captions, merged by withEditSettings.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAss } from '../src/media/captions.js';
import { renderSettings } from '../src/media/render.js';
import { defaultSettings } from '../src/core/settings.js';
import { withEditSettings } from '../src/media/edit-settings.js';
import { packageSchema } from '../src/content/package-schema.js';

const FRAME = { w: 1080, captionBottom: 1500 };
const CUES = [{ start: 0, end: 1.5, text: 'hai yaar dekho', wordTimes: [{ start: 0, end: 0.5 }, { start: 0.5, end: 1.0 }, { start: 1.0, end: 1.5 }] }];

function settingsWith(captions) {
  const s = defaultSettings();
  return { ...s, production: { ...s.production, captions: { ...s.production.captions, highlightWord: true, popScale: false, ...captions } } };
}
const dialogue = (ass) => ass.split('\n').filter((l) => l.startsWith('Dialogue'));
const styles = (ass) => ass.split('\n').filter((l) => l.startsWith('Style:'));

test('the default highlight style is colour and leaves the output exactly as before', () => {
  assert.equal(defaultSettings().production.captions.highlightStyle, 'colour');
  const before = buildAss(CUES, { settings: settingsWith({ highlightStyle: undefined }), frame: FRAME }).ass;
  const colour = buildAss(CUES, { settings: settingsWith({ highlightStyle: 'colour' }), frame: FRAME }).ass;
  assert.equal(colour, before);
  assert.equal(styles(colour).length, 1);
});

test('underline marks the spoken word with \\u1 and turns it off after', () => {
  const lines = dialogue(buildAss(CUES, { settings: settingsWith({ highlightStyle: 'underline' }), frame: FRAME }).ass).filter((l) => l.startsWith('Dialogue: 0,'));
  assert.equal(lines.length, 3);
  assert.ok(lines[1].includes('{\\u1'), lines[1]);
  assert.ok(lines[1].includes('\\u0'), lines[1]);
  assert.match(lines[1], /\{\\u1[^}]*\}yaar/);
});

test('underline is written a second time above itself, without the black edges: the edge of a letter no longer cuts the line under the letter before it', () => {
  const long = 'Aaj hum dekhenge ki paudhon ko';
  const cues = [...CUES, { start: 2, end: 6, text: long }];
  const plain = (l) => l.replace('Dialogue: 1,', 'Dialogue: 0,').replace('{\\bord0\\shad0}', '').replace(/\\bord0\.75\\3c&H[0-9A-F]{8}/, '').replace('\\u0\\bord0', '\\u0');
  for (const more of [{}, { popScale: true }, { position: { x: 0.5, y: 0.6, scale: 1 } }]) {
    const lines = dialogue(buildAss(cues, { settings: settingsWith({ highlightStyle: 'underline', maxLines: 2, ...more }), frame: FRAME }).ass);
    const below = lines.filter((l) => l.startsWith('Dialogue: 0,'));
    const above = lines.filter((l) => l.startsWith('Dialogue: 1,'));
    assert.equal(below.length, 3 + long.split(' ').length);
    assert.ok(below.some((l) => l.includes('\\N')), 'a caption of two lines is among them');
    for (const l of above) {
      assert.ok(l.includes('{\\bord0\\shad0}'), 'nothing black in the line above');
      assert.equal(l.match(/\\3c(&H[0-9A-F]+)/)[1], l.match(/\\c(&H[0-9A-F]+)/)[1], 'the hairline that closes the space between two letters has the colour of the word');
    }
    assert.deepEqual(above.map(plain), below, 'the same times, words and line breaks');
  }
  for (const style of ['colour', 'highlighter', 'box', 'none']) {
    const lines = dialogue(buildAss(cues, { settings: settingsWith({ highlightStyle: style }), frame: FRAME }).ass);
    assert.ok(lines.every((l) => l.startsWith('Dialogue: 0,') && !l.includes('bord0')), `${style}: one line, as before`);
  }
});

test('a finished video with the underline look is not taken again for a new render; one with another look is, as before', () => {
  const kept = (highlightStyle) => { const { captions: _c, ...rest } = renderSettings(settingsWith({ highlightStyle }), null); return rest; };
  assert.notDeepEqual(kept('underline'), kept('colour'));
  for (const style of ['highlighter', 'box', 'none']) assert.deepEqual(kept(style), kept('colour'), style);
});

test('highlighter and box switch the spoken word into their own opaque-box style and back', () => {
  for (const [style, name] of [['highlighter', 'Highlight'], ['box', 'WordBox']]) {
    const { ass } = buildAss(CUES, { settings: settingsWith({ highlightStyle: style }), frame: FRAME });
    const def = styles(ass).find((l) => l.startsWith(`Style: ${name},`));
    assert.ok(def, `${name} style defined`);
    assert.equal(def.split(',')[15], '3', `${name} uses BorderStyle 3 (opaque box)`);
    const lines = dialogue(ass);
    assert.equal(lines.length, 3);
    assert.match(lines[2], new RegExp(`\\{\\\\r${name}[^}]*\\}dekho\\{\\\\r\\}`), lines[2]);
  }
});

test('a word with braces or a backslash cannot open an override block in any highlight style', () => {
  const hostile = [{ start: 0, end: 1, text: 'ok {\\pos(1,1)}x \\N', wordTimes: [{ start: 0, end: 0.3 }, { start: 0.3, end: 0.6 }, { start: 0.6, end: 1 }] }];
  for (const style of ['colour', 'underline', 'highlighter', 'box']) {
    for (const line of dialogue(buildAss(hostile, { settings: settingsWith({ highlightStyle: style }), frame: FRAME }).ass)) {
      const text = line.split(',').slice(9).join(',').replace(/\{\\[^}]*\}/g, '');   // drop our own tags
      assert.ok(!/[{}\\]/.test(text), `${style}: no raw brace or backslash from the word in ${line}`);
    }
  }
});

test('none shows each caption once, without a per-word highlight', () => {
  const lines = dialogue(buildAss(CUES, { settings: settingsWith({ highlightStyle: 'none' }), frame: FRAME }).ass);
  assert.equal(lines.length, 1);
  assert.ok(!/\\u1|\\r/.test(lines[0]), lines[0]);
});

test('a video can choose its own highlight style and kinetic variant; the rest of Setup stays', () => {
  const s = defaultSettings();
  const pkg = { editSettings: { captions: { highlightStyle: 'highlighter', kinetic: { variant: 'word' } } } };
  const merged = withEditSettings(s, pkg).production.captions;
  assert.equal(merged.highlightStyle, 'highlighter');
  assert.equal(merged.kinetic.variant, 'word');
  assert.equal(merged.kinetic.popMs, s.production.captions.kinetic.popMs, 'the other kinetic options stay');
  const captionsSchema = packageSchema.shape.editSettings.unwrap().shape.captions.unwrap();
  assert.ok(captionsSchema.safeParse({ highlightStyle: 'box', kinetic: { variant: 'phrase' } }).success);
  assert.ok(!captionsSchema.safeParse({ highlightStyle: 'sparkle' }).success);
});
