// The two models of the cut-out, on this computer's processor. MODNet says where he roughly is; Background Matting V2
// compares the picture with the empty wall and cuts him out. Their files come checked from model.js.
import { createRequire } from 'node:module';
import { FINDER } from './run.js';

// The runtime that comes with transformers.js: no package of its own.
const ort = createRequire(import.meta.resolve('@huggingface/transformers'))('onnxruntime-node');

/** `finding`, `matting`: the files of the two models, `matting` null when he is only looked for. */
export async function openNets({ finding, matting = null, threads, width, height }) {
  const open = (file) => ort.InferenceSession.create(file, { intraOpNumThreads: threads, interOpNumThreads: 1, executionProviders: ['cpu'], logSeverityLevel: 3 });
  const finder = await open(finding);
  const cutter = matting ? await open(matting) : null;
  const tensor = (data, w = width, h = height) => new ort.Tensor('float32', data, [1, 3, h, w]);
  return {
    find: async (input) => (await finder.run({ input: tensor(input, FINDER.width, FINDER.height) })).output.data,
    cut: async (picture, wall) => (await cutter.run({ src: tensor(picture), bgr: tensor(wall) }, ['pha'])).pha.data,
  };
}
