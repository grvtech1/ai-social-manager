// The cut-outs of a run on disk: packed pictures one after the other in one file, and where each begins. Lossless, and any
// one of them is read without the others.
import fs from 'node:fs';
import zlib from 'node:zlib';

/** Writes pictures into `file`: add(bytes), then end() -> where each begins, and where the last one ends. */
export function packer(file) {
  const fd = fs.openSync(file, 'w');
  const at = [0];
  return {
    add(bytes) {
      const packed = zlib.deflateRawSync(bytes, { level: 1 });
      fs.writeSync(fd, packed);
      at.push(at.at(-1) + packed.length);
    },
    end() {
      fs.closeSync(fd);
      return at;
    },
  };
}

/** Picture k of a packed file. */
export function unpack(file, at, k) {
  const packed = Buffer.alloc(at[k + 1] - at[k]);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, packed, 0, packed.length, at[k]);
  } finally {
    fs.closeSync(fd);
  }
  return zlib.inflateRawSync(packed);
}
