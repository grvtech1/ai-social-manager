// Minimal POSIX ustar writer: regular files only, enough to ship a render job folder to a Linux
// machine as one file. Streams each file, so a large camera clip never sits in memory.
import fs from 'node:fs';
import { once } from 'node:events';

const BLOCK = 512;
const MAX_SIZE = 8 * 1024 ** 3 - 1; // 11 octal digits

function put(buf, offset, length, text) {
  const bytes = Buffer.from(text, 'ascii');
  if (bytes.length > length) throw new Error(`tar field too long: ${text}`);
  bytes.copy(buf, offset);
}

function octal(buf, offset, length, value) {
  put(buf, offset, length, `${value.toString(8).padStart(length - 1, '0')}\0`);
}

/** Split a path into the ustar prefix (≤155) and name (≤100) at a slash. */
function splitName(name) {
  if (name.length <= 100) return { prefix: '', base: name };
  for (let i = name.length - 101; i < name.length; i += 1) {
    if (name[i] === '/' && i <= 155 && name.length - i - 1 <= 100) return { prefix: name.slice(0, i), base: name.slice(i + 1) };
  }
  throw new Error(`Path too long for the job file: ${name}`);
}

export function tarHeader(name, size, mtimeSeconds) {
  if (!/^[\w.\-/]+$/.test(name) || name.startsWith('/') || name.split('/').includes('..')) throw new Error(`Unsafe name in the job file: ${name}`);
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_SIZE) throw new Error(`File too large for the job file: ${name}`);
  const { prefix, base } = splitName(name);
  const h = Buffer.alloc(BLOCK, 0);
  put(h, 0, 100, base);
  octal(h, 100, 8, 0o644);
  octal(h, 108, 8, 0);
  octal(h, 116, 8, 0);
  octal(h, 124, 12, size);
  octal(h, 136, 12, Math.max(0, Math.floor(mtimeSeconds)));
  h.fill(0x20, 148, 156); // checksum is computed with this field as spaces
  h[156] = 0x30; // '0' = regular file
  put(h, 257, 6, 'ustar\0');
  put(h, 263, 2, '00');
  put(h, 345, 155, prefix);
  let sum = 0;
  for (const b of h) sum += b;
  put(h, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
  return h;
}

async function write(out, chunk) {
  if (!out.write(chunk)) await once(out, 'drain');
}

/**
 * Write `entries` ([{ name, file }]) as an uncompressed tar at `target`. Returns the byte size.
 * A file that changes size while it is copied makes the archive invalid, so that is an error.
 */
export async function writeTar(target, entries) {
  const out = fs.createWriteStream(target);
  const failed = new Promise((_, reject) => out.once('error', reject));
  const work = (async () => {
    for (const { name, file } of entries) {
      const st = fs.statSync(file);
      await write(out, tarHeader(name, st.size, st.mtimeMs / 1000));
      let copied = 0;
      for await (const chunk of fs.createReadStream(file)) {
        copied += chunk.length;
        await write(out, chunk);
      }
      if (copied !== st.size) throw new Error(`${name} changed while it was being packed`);
      const pad = (BLOCK - (st.size % BLOCK)) % BLOCK;
      if (pad) await write(out, Buffer.alloc(pad, 0));
    }
    await write(out, Buffer.alloc(BLOCK * 2, 0));
    out.end();
    await once(out, 'finish');
  })();
  try {
    await Promise.race([work, failed]);
  } catch (err) {
    work.catch(() => {}); // a write error may also surface here after the stream is gone
    out.destroy();
    fs.rmSync(target, { force: true });
    throw err;
  }
  return fs.statSync(target).size;
}
