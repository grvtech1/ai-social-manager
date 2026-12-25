// A lost graphics chip or a closed browser: one more try, then a sentence and no file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderFootagePart } from '../src/media/footage-render.js';
import { dir, files, noBrowser as skip, nothingLeft, planes, ROOMY, still } from './footage-render-helpers.js';

const render = (part, more) => renderFootagePart({ ...ROOMY, part, files: files(90), dir, ...more });
const lose = (js) => js('host.canvas.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()');

test('footage render: a lost chip is tried once more, twice lost gives a reason and no file', { skip }, async () => {
  const once = await render(still({ startFrame: 30 }), { beforeFrame: ({ k, attempt, js }) => (attempt === 1 && k === 2 ? lose(js) : null) });
  assert.equal(once.failed, undefined, once.failed);
  assert.equal(once.attempts, 2);
  assert.equal(planes(once.file).length, 6);
  const twice = await render(still({ startFrame: 40 }), { beforeFrame: ({ k, js }) => (k === 2 ? lose(js) : null) });
  assert.match(twice.failed, /graphics chip/);
  assert.equal(twice.file, undefined);
  nothingLeft('fx-under-40-');
});

test('footage render: a browser that closes is tried once more, then gives a reason', { skip }, async () => {
  const once = await render(still({ startFrame: 50 }), { beforeFrame: ({ k, attempt, browser }) => (attempt === 1 && k === 1 ? browser.close() : null) });
  assert.equal(once.failed, undefined, once.failed);
  assert.equal(once.attempts, 2);
  const twice = await render(still({ startFrame: 60 }), { beforeFrame: ({ browser }) => browser.close() });
  assert.match(twice.failed, /browser/);
  nothingLeft('fx-under-60-');
});
