// Drawn parts are kept in the store of the render stages: a second render draws nothing, a changed input draws again,
// and a part drawn with something missing is never kept. Made-up pictures only. Software drawing is asked for, so that a
// machine without a graphics chip keeps them too.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { renderFootageParts } from '../src/media/footage-render.js';
import { cachedStage, stageDir } from '../src/media/stage-cache.js';
import { launchBrowser } from '../src/media/cdp.js';
import { ensureDataDirs } from '../src/config.js';
import { planFootage } from '../src/footage-fx/index.js';
import { ON_PAGE, WORDS, anchor, clip } from './footage-fx-helpers.js';
import { dir, ff, files, noBrowser as skip, numbered, planes, ROOMY, still, video, worst } from './footage-render-helpers.js';

Object.assign(process.env, { ASM_STAGE_CACHE: 'on', ASM_STAGE_MARGIN_BYTES: '0' });
ensureDataDirs();
const out = fs.mkdtempSync(path.join(dir, 'render-'));
const store = (name, inputs, make, fileName) => cachedStage({ name, dir: out, inputs, out: path.join(out, fileName) }, make);

const pagePicture = (name, colour) => {
  const made = path.join(dir, name);
  ff(['-f', 'lavfi', '-i', `color=c=${colour}:s=1800x1800,format=rgb24`, '-frames:v', '1', made]);
  return made;
};
const [white, grey] = [pagePicture('white.png', 'white'), pagePicture('grey.png', '0x777777')];
const closeUp = planFootage({
  clip: clip({ cuts: [] }),
  words: WORDS,
  effects: [{ id: 'fx1', effect: 'page', v: 1, anchor: anchor(10, 20), params: {}, by: 'owner', ...ON_PAGE }],
}).parts[0].scene.page;
const paged = () => {
  const part = still({ startFrame: 40 });
  return { ...part, scene: { ...part.scene, page: { ...closeUp, at: 2, frames: 4 } }, inputs: { ...part.inputs, page: { ref: 'report' } } };
};

let drawn = 0; // pictures drawn by the last render
const draw = (parts, { page = white, source = video(90).file, ...more } = {}) => {
  drawn = 0;
  return renderFootageParts({ ...ROOMY, parts, files: { ...files(90), presenter: source, pages: { report: page } }, dir: out, stage: store, forceSoftware: true, beforeFrame: () => { drawn += 1; }, ...more });
};
const bytes = (made) => made.map((done) => {
  assert.equal(done.failed, undefined, done.failed);
  return fs.readFileSync(done.file);
});

test('a second render draws not one picture, opens no browser, and gives the same pictures', { skip, timeout: 160_000 }, async () => {
  const parts = [still(), paged()];
  const first = bytes(await draw(parts));
  assert.equal(drawn, 12);
  const again = await draw(parts, { launch: () => assert.fail('no browser for parts drawn before'), freeMb: async () => 100, memoryWaitMs: 40, memoryPollMs: 10 });
  assert.equal(drawn, 0);
  assert.deepEqual(again.map((done) => done.kept), [true, true]);
  assert.deepEqual(bytes(again), first);

  await draw(parts, { page: grey });
  assert.equal(drawn, 6, 'only the part with the page');
  const other = numbered('other.mp4', 90);
  await draw([{ ...parts[0], scene: { ...parts[0].scene, seed: 3 } }]);
  assert.equal(drawn, 6, 'another plan');
  const changed = path.join(dir, 'changed.mp4');
  ff(['-i', other, '-vf', 'negate', '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '0', '-pix_fmt', 'yuv420p', changed]);
  const [from] = await draw([parts[0]], { source: changed });
  assert.equal(drawn, 6, 'another video');
  assert.ok(worst(planes(from.file)[0], planes(changed)[5]) <= 1, 'and it shows that video');
});

test('a kept file without its frames is drawn again', { skip, timeout: 120_000 }, async () => {
  const part = still({ startFrame: 60 });
  await draw([part]);
  const short = numbered('three.mp4', 3);
  for (const name of fs.readdirSync(stageDir())) fs.copyFileSync(short, path.join(stageDir(), name));
  const [done] = await draw([part]);
  assert.equal(drawn, 6);
  assert.equal(planes(done.file).length, 6);
});

test('a part that failed, was stopped, or was drawn without him is never kept', { skip, timeout: 160_000 }, async () => {
  const lose = ({ k, js }) => (k === 2 ? js('host.canvas.getContext("webgl2").getExtension("WEBGL_lose_context").loseContext()') : null);
  const lost = still({ startFrame: 20 });
  const [failed] = await draw([lost], { beforeFrame: lose });
  assert.match(failed.failed, /graphics chip/);
  await draw([lost]);
  assert.equal(drawn, 6, 'the failed one is drawn');

  const stopped = still({ startFrame: 30 });
  const stop = new AbortController();
  await assert.rejects(draw([stopped], { signal: stop.signal, beforeFrame: ({ k }) => { if (k === 3) stop.abort(new Error('stopped')); } }), /stopped/);
  await draw([stopped]);
  assert.equal(drawn, 6, 'the stopped one is drawn');

  const plain = still({ startFrame: 50 });
  const behind = { ...plain, id: 'fx1+fx2', behindId: 'fx2', inputs: { ...plain.inputs, him: { frames: 'part' } } };
  const nobody = { files: { ...files(90), him: async () => ({ failed: 'You could not be cut out.' }) } };
  for (const time of ['first', 'second']) {
    const [bare] = await draw([behind], nobody);
    assert.equal(bare.without.id, 'fx2');
    assert.equal(drawn, 6, `without him, the ${time} time`);
  }
});

test('a part the processor drew although the chip was asked for is not kept', { skip, timeout: 120_000 }, async () => {
  const part = still({ startFrame: 70 });
  const emulated = (options) => launchBrowser({ ...options, extraArgs: [...options.extraArgs.filter((a) => !/^--use-(gl|angle)=/.test(a)), '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] });
  const [first] = await draw([part], { forceSoftware: false, launch: emulated });
  assert.equal(first.software, true);
  await draw([part], { forceSoftware: false, launch: emulated });
  assert.equal(drawn, 6);
});
