// The big shader takes seconds to build on a small graphics chip. load() asks the chip to build it aside and comes back
// when it is ready, so the page stays alive meanwhile. A stand-in graphics context that only counts the questions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCompositor } from '../src/footage-fx/runtime/index.js';

const DONE = 0x91b1;
const LINKED = 0x8b82;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

function chip() {
  const state = { ready: false, linked: 0, asked: 0, lost: false };
  const own = {
    COMPLETION: DONE, LINK_STATUS: LINKED,
    getExtension: (name) => (name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR: DONE } : null),
    getProgramParameter: (program, what) => {
      if (what === DONE) { state.asked += 1; return state.ready; }
      state.linked += 1; // this question makes the page wait for the build
      return true;
    },
    getParameter: () => 'a small chip',
    isContextLost: () => state.lost,
  };
  const gl = new Proxy(own, { get: (target, name) => (name in target ? target[name] : /^[A-Z_0-9]+$/.test(String(name)) ? 1 : () => ({})) });
  return { state, canvas: { getContext: () => gl } };
}

const made = (canvas) => createCompositor(canvas, { width: 270, height: 480 });
const PART = { scene: { v: 1 }, moments: 4 };

test('the page is not made to wait while the chip builds the shader', async () => {
  const { state, canvas } = chip();
  let loaded = false;
  const loading = made(canvas).load(PART).then(() => { loaded = true; });
  await pause(60);
  assert.equal(loaded, false, 'not ready yet');
  assert.equal(state.linked, 0, 'no question that blocks');
  assert.ok(state.asked > 1, 'asked again and again');
  state.ready = true;
  await loading;
  assert.equal(state.linked, 1);
});

test('a chip that is lost while it builds ends the wait with the reason', async () => {
  const { state, canvas } = chip();
  const loading = made(canvas).load(PART);
  await pause(20);
  state.lost = true;
  await assert.rejects(loading, /lost/);
});
