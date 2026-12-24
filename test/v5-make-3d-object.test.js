// The Make screen on a 3D line whose shot is a checked gauge or comparison (P10 E1): it is never shown as "Word". Pure views and the data layer; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromMake } from '../public/v5/features/make/make.data.js';
import { detailView } from '../public/v5/features/make/detail.view.js';
import { selectedLine } from '../public/v5/features/make/shot.model.js';

globalThis.document = { querySelector: () => null, addEventListener() {} };
globalThis.window = { addEventListener() {}, location: { hash: '' } };

const FIX = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-make.json', import.meta.url), 'utf8'));
const make = (shot) => fromMake({ ...structuredClone(FIX.make), shots: structuredClone(FIX.make.shots).map((s, i) => (i === 3 ? { ...s, ...shot } : s)) }, { estimates: {} });
const view = (state, ui = {}) => String(detailView(state, selectedLine(state, 'l4'), ui));
const button = (markup, act) => new RegExp(`<button[^>]*data-act="${act}"[^>]*>`).exec(markup)?.[0] ?? '';

test('a gauge or comparison shot keeps its kind, neither Word nor Repair is pressed, and the screen says what it shows', () => {
  for (const action of ['gauge', 'compare']) {
    const state = make({ state: 'ready', action });
    assert.equal(state.shots.find((s) => s.lineId === 'l4').action, action);
    const markup = view(state);
    assert.match(button(markup, 'three-word'), /aria-pressed="false"/, action);
    assert.match(button(markup, 'three-repair'), /aria-pressed="false"/, action);
    assert.match(markup, /checked gauge or comparison/, action);
  }
});

test('Word and Repair shots are as before: one is pressed and there is no gauge note', () => {
  const markup = view(make({ state: 'ready', action: 'repair' }));
  assert.match(button(markup, 'three-repair'), /aria-pressed="true"/);
  assert.doesNotMatch(markup, /checked gauge or comparison/);
  assert.match(button(view(make({ state: 'ready' })), 'three-word'), /aria-pressed="true"/);
});
