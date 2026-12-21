// A raw upload whose first `headBytes` bytes are a small note (a timeline) and whose rest is one file (P08 C5). The note is kept in memory, the file goes straight to
// disk, and the size limit is enforced on the file. As http.js streamToFile: a failure removes the half-written file and the request is never left hanging.
//   streamWithHead(req, { headBytes, file, limit }) -> { head: Buffer, size }   `size` = the bytes of the file (0: the body held only the note, or nothing)
import fs from 'node:fs';
import { AppError } from '../core/errors.js';

export function streamWithHead(req, { headBytes, file, limit }) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file, { flags: 'wx' });
    const parts = [];
    let have = 0;
    let size = 0;
    let settled = false;
    const abort = (err) => {
      if (settled) return;
      settled = true;
      out.destroy();
      fs.rmSync(file, { force: true });
      reject(err);
    };
    req.on('error', (e) => abort(new AppError('upload_aborted', `Upload interrupted: ${e.message}`, { status: 400 })));
    out.on('error', abort);
    req.on('data', (chunk) => {
      if (settled) return;
      let rest = chunk;
      if (have < headBytes) {
        const take = rest.subarray(0, headBytes - have);
        parts.push(take);
        have += take.length;
        rest = rest.subarray(take.length);
      }
      if (!rest.length) return;
      size += rest.length;
      if (size > limit) {
        abort(new AppError('payload_too_large', `File larger than ${Math.round(limit / 1e6)} MB`, { status: 413 }));
        req.resume();
        return;
      }
      if (!out.write(rest)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });
    req.on('end', () => {
      if (settled) return;
      if (have < headBytes) {
        abort(new AppError('invalid', 'The timeline file did not arrive whole.', { status: 400, hint: 'Choose the clip and its timeline file again.' }));
        return;
      }
      out.end(() => {
        if (settled) return;
        settled = true;
        resolve(Object.freeze({ head: Buffer.concat(parts), size }));
      });
    });
  });
}
