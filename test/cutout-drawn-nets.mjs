// Stands in for the cut-out's two models inside its own process (worker.mjs). CUTOUT_TEST says what goes wrong.
import { setTimeout as sleep } from 'node:timers/promises';
import { FINDER } from '../src/media/cutout/run.js';
import { drawnNets } from './cutout-helpers.js';

const mode = process.env.CUTOUT_TEST;

/** His cut-out `dx` pixels to the right of him. */
const moved = (alpha, dx, width) => alpha.map((v, i) => (i % width >= dx ? alpha[i - dx] : 0));

export async function openNets({ width, height }) {
  if (mode === 'no memory') throw new Error('Failed to allocate memory for the requested buffer');
  if (mode === 'broken') throw new Error('the model file is broken');
  const nets = drawnNets({ width, height }, FINDER);
  let asked = 0;
  return {
    ...nets,
    cut: async (picture, wall) => {
      asked += 1;
      if (mode === 'slow' || (mode === 'hangs at the second' && asked === 2)) await sleep(60_000);
      if (mode === 'a second each') await sleep(1000);
      const alpha = await nets.cut(picture, wall);
      return mode === 'beside him' ? moved(alpha, 3, width) : alpha;
    },
  };
}
