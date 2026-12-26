// The model that cuts him out, Background Matting V2 (MIT licence). It is fetched once, on the first use, from the
// project's own release and from nowhere else. Its size and sha256 are fixed here: another file is thrown away.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../../config.js';
import { newId, sha256, sha256File } from '../../core/util.js';

export const MATTING = Object.freeze({
  url: 'https://github.com/PeterL1n/BackgroundMattingV2/releases/download/v1.0.0/onnx_mobilenetv2_hd.onnx',
  bytes: 20_007_646,
  sha256: '6d6c3fbecbc330d070c3d89c7542ef476f849e7d5e7e8c914f85ba5730d744dd',
});
export const NOT_HERE = 'The cut-out file is not on this computer yet. Connect once, then make the video again.';
export const NOT_RIGHT = 'The cut-out file that came was not the right one and was thrown away. Make the video again.';
const FETCH_MS = 5 * 60_000;

export const mattingPlace = () => path.join(paths.models, 'PeterL1n', 'BackgroundMattingV2', path.basename(MATTING.url));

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

/** The model on this computer: { file }, or { failed: a sentence } when it is not here and cannot come. Throws on a cancel. */
export async function mattingModel({ signal, get = fetch, wanted = MATTING, file = mattingPlace() } = {}) {
  if (fs.existsSync(file) && (await sha256File(file)) === wanted.sha256) return { file };
  if (process.env.ASM_NO_MODEL_DOWNLOADS === '1') return { failed: NOT_HERE };
  let body;
  try {
    const answer = await get(wanted.url, { signal: AbortSignal.any([AbortSignal.timeout(FETCH_MS), ...(signal ? [signal] : [])]) });
    if (!answer.ok || !answer.body) return { failed: NOT_HERE };
    body = await exactly(answer.body, wanted.bytes);
  } catch {
    signal?.throwIfAborted();
    return { failed: NOT_HERE };
  }
  if (!body || sha256(body) !== wanted.sha256) return { failed: NOT_RIGHT };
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
