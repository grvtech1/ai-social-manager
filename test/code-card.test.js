// A terminal/code card: commands in a monospace font (Roboto Mono, Apache 2.0, bundled with its
// licence), one line appearing per step, shrinking to fit and flagged when a line cannot fit.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freshDb, settingsFor } from './helpers.js';
import { visualSchema } from '../src/content/package-schema.js';
import { revealSteps, sceneSvg } from '../src/media/slides.js';
import { FONT_ASSETS, fontPaths } from '../src/media/fonts.js';
import { paths } from '../src/config.js';
import { toCodeCard } from '../public/js/code-card.js';

const settings = settingsFor(freshDb());
const card = { type: 'code', label: 'Terminal', lines: ['$ pip install requests', 'Successfully installed requests-2.32.3', '$ python app.py'], note: 'Same Python as the one that runs your script' };

test('conversion preserves code exactly, including indentation and semicolons, or refuses', () => {
  const lines = ['if True:', '    print("keep ; this")'];
  assert.deepEqual(toCodeCard({ text: lines.join('\n') }).lines, lines);
  assert.deepEqual(visualSchema.parse({ type: 'code', lines }).lines, lines);
  assert.throws(() => toCodeCard({ text: '$ ' + 'x'.repeat(79) }), /no text was saved or cut/);
  assert.throws(() => toCodeCard({ steps: Array(9).fill('$ ls') }), /8 lines/);
  assert.throws(() => toCodeCard({ text: '   ' }), /Add a command/);
});

test('the code card is a valid visual and its font ships with its licence', () => {
  assert.equal(visualSchema.safeParse(card).success, true);
  assert.equal(visualSchema.safeParse({ ...card, lines: [] }).success, false, 'at least one line');
  assert.equal(visualSchema.safeParse({ ...card, lines: Array(9).fill('$ ls') }).success, false, 'at most 8 lines');
  const mono = FONT_ASSETS.find((f) => f.name === 'Roboto Mono');
  assert.match(mono.license, /Apache License 2\.0/);
  assert.ok(fs.readFileSync(path.join(paths.fonts, mono.file), 'utf8').includes('Apache License'), 'licence text is next to the font');
  assert.ok(fontPaths().some((p) => /RobotoMono/.test(p) && fs.existsSync(p)));
});

test('it renders in the monospace font, one line per step, and says when a line is too long', () => {
  assert.equal(revealSteps(card, { ...settings, production: { ...settings.production, motion: 'dynamic' } }), 3);
  const r = sceneSvg({ visual: card, settings });
  assert.deepEqual(r.overflow, []);
  assert.match(r.svg, /Roboto Mono/);
  assert.match(r.svg, /pip install requests/);
  const firstOnly = sceneSvg({ visual: card, settings, reveal: 1 });
  assert.doesNotMatch(firstOnly.svg, /python app\.py/, 'later lines wait for their step');
  const long = sceneSvg({ visual: { ...card, lines: [`$ ${'x'.repeat(78)}`] }, settings });
  assert.ok(long.overflow.length, 'a line that cannot fit even at the smallest size is flagged');
});
