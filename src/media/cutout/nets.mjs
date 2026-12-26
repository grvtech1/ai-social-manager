// The two models of the cut-out, on this computer's processor. MODNet (Apache-2.0, the studio background already uses it)
// says where he roughly is; Background Matting V2 (MIT) compares the picture with the empty wall and cuts him out.
import { createRequire } from 'node:module';
import { AutoModel, env, Tensor } from '@huggingface/transformers';
import { FINDER } from './run.js';

// The runtime that comes with transformers.js, so both models run in one: no package of its own.
const ort = createRequire(import.meta.resolve('@huggingface/transformers'))('onnxruntime-node');

/** `models`: the app's model folder; `matting`: the file of the big model, null when he is only looked for. */
export async function openNets({ models, matting = null, threads, width, height }) {
  env.cacheDir = models;
  env.allowRemoteModels = process.env.ASM_NO_MODEL_DOWNLOADS !== '1';
  const options = { intraOpNumThreads: threads, interOpNumThreads: 1 };
  const finder = await AutoModel.from_pretrained('Xenova/modnet', { dtype: 'fp32', device: 'cpu', session_options: options }).catch((error) => {
    throw Object.assign(error, { missing: /locally|fetch|network|load file/i.test(error.message) }); // not on this computer, and it cannot come
  });
  const cutter = matting ? await ort.InferenceSession.create(matting, { ...options, executionProviders: ['cpu'], logSeverityLevel: 3 }) : null;
  const tensor = (data) => new ort.Tensor('float32', data, [1, 3, height, width]);
  return {
    find: async (input) => (await finder({ input: new Tensor('float32', input, [1, 3, FINDER.height, FINDER.width]) })).output.data,
    cut: async (picture, wall) => (await cutter.run({ src: tensor(picture), bgr: tensor(wall) }, ['pha'])).pha.data,
  };
}
