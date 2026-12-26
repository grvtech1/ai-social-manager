// A raw upload whose first `headBytes` bytes are a small note (a timeline) and whose rest is one file (P08 C5). The note is kept in memory, the file goes straight to
// disk, and the size limit is enforced on the file. As http.js streamToFile: a failure removes the half-written file and the request is never left hanging.
//   streamWithHead(req, { headBytes, file, limit, log? }) -> { head: Buffer, size }   `size` = the bytes of the file (0: the body held only the note, or nothing)
// A failure is reported only when the write stream has closed and the file is removed: the stream opens the file after the call, so a file removed at once can come
// back when the open finishes. The request is resumed so its rest is read and dropped, never left paused. The errors say nothing of this PC (no path, no system message).
// `log` = where a file that could not be removed is said (the error code only).
import fs from 'node:fs';
import { AppError } from '../core/errors.js';
import { dropFile } from '../looks/reuse-media.js';
import { noRoom } from './upload-room.js';

export function streamWithHead(req, { headBytes, file, limit, log }) {
  return new Promise((resolve, reject) => {
    const full = noRoom(req, file);
    if (full) {
      req.on('error', () => {});
      req.resume();
      reject(full);
      return;
    }
    const out = fs.createWriteStream(file, { flags: 'wx' });
    const parts = [];
    let have = 0;
    let size = 0;
    let settled = false;
    const abort = (err) => {
      if (settled) return;
      settled = true;
      const done = () => {
        dropFile(log, file); // a file a reader holds (EBUSY) is a warning: the upload still ends with its own error
        reject(err);
      };
      req.resume(); // a request paused for a full write buffer would stay paused for ever
      if (out.closed) {
        done();
        return;
      }
      out.once('close', done);
      out.destroy();
    };
    req.on('error', () => abort(new AppError('upload_aborted', 'The upload was interrupted.', { status: 400, hint: 'Try again.' })));
    out.on('error', () => abort(new AppError('upload_failed', 'The file could not be saved.', { status: 500, hint: 'Try again.' })));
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
