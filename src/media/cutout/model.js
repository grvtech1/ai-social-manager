// The two models of the cut-out. Each is fetched once, on the first use, from its project's own address and from nowhere
// else. The size and sha256 are fixed here: another file is thrown away, and half a file never gets the name of a whole one.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../../config.js';
import { newId, sha256, sha256File } from '../../core/util.js';

/** Cuts him out: Background Matting V2 (MIT licence). */
export const MATTING = Object.freeze({
  url: 'https://github.com/PeterL1n/BackgroundMattingV2/releases/download/v1.0.0/onnx_mobilenetv2_hd.onnx',
  place: ['PeterL1n', 'BackgroundMattingV2', 'onnx_mobilenetv2_hd.onnx'],
  bytes: 20_007_646,
  sha256: '6d6c3fbecbc330d070c3d89c7542ef476f849e7d5e7e8c914f85ba5730d744dd',
});
/** Says where he roughly is: MODNet (Apache-2.0). The studio background keeps its own copy, which is used when it is this file. */
export const FINDING = Object.freeze({
  url: 'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model.onnx',
  place: ['Xenova', 'modnet-fa2fa546', 'model.onnx'],
  also: ['Xenova', 'modnet', 'onnx', 'model.onnx'],
  bytes: 25_888_640,
  sha256: '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9',
});
export const NOT_HERE = 'The cut-out file is not on this computer yet. Connect once, then make the video again.';
export const NOT_RIGHT = 'The cut-out file that came was not the right one and was thrown away. Make the video again.';
const FETCH_MS = 5 * 60_000;

/** The body of an answer, or null when it is not exactly `size` bytes long (a longer one is not read to its end). */
async function exactly(body, size) {
  const parts = [];
  let read = 0;
  for await (const part of body) {
    read += part.length;
    if (read > size) return null;
    parts.push(part);
  }
  return read === size ? Buffer.concat(parts) : null;
}

/** One model on this computer: { file }, or { failed: a sentence } when it is not here and cannot come. Throws on a cancel. */
export async function modelFile(wanted, { signal, log = () => {}, get = fetch, folder = paths.models } = {}) {
  const file = path.join(folder, ...wanted.place);
  for (const here of [file, ...(wanted.also ? [path.join(folder, ...wanted.also)] : [])]) {
    if (fs.existsSync(here) && (await sha256File(here)) === wanted.sha256) return { file: here };
  }
  if (process.env.ASM_NO_MODEL_DOWNLOADS === '1') return { failed: NOT_HERE };
  const failed = (why, sentence) => {
    log(`cut-out: ${path.basename(file)} did not come from ${new URL(wanted.url).host} (${why})`, null, 'warn');
    return { failed: sentence };
  };
  let body;
  try {
    const answer = await get(wanted.url, { signal: AbortSignal.any([AbortSignal.timeout(FETCH_MS), ...(signal ? [signal] : [])]) });
    if (!answer.ok || !answer.body) return failed(`answer ${answer.status}`, NOT_HERE);
    body = await exactly(answer.body, wanted.bytes);
  } catch (error) {
    signal?.throwIfAborted();
    return failed([error.message, error.cause?.message ?? error.cause?.code].filter(Boolean).join(': '), NOT_HERE);
  }
  if (!body || sha256(body) !== wanted.sha256) return failed('another file came', NOT_RIGHT);
  const half = `${file}.${newId('dl')}.part`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(half, body);
    fs.renameSync(half, file);
  } finally {
    fs.rmSync(half, { force: true });
  }
  return { file };
}

/** Both models: { finding, matting: their files }, or { failed: a sentence }. */
export async function cutOutModels(options) {
  const finding = await modelFile(FINDING, options);
  if (finding.failed) return finding;
  const matting = await modelFile(MATTING, options);
  return matting.failed ? matting : { finding: finding.file, matting: matting.file };
}
