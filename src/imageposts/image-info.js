// The size and type of a PNG or JPEG file, read from its own bytes. No app settings, no database: files only.
import fs from 'node:fs';

/** Width, height and type of a PNG or JPEG held in memory, or null. */
export function imageInfoOf(b) {
  try {
    return parseInfo(b);
  } catch {
    return null; // a cut-off header
  }
}

function parseInfo(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), mime: 'image/png' };
  let i = 2;
  while (b[0] === 0xff && b[1] === 0xd8 && i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i += 1;
      continue;
    }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5), mime: 'image/jpeg' };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** Width, height and type of a PNG or JPEG file, or null. */
export function imageInfo(file) {
  try {
    return imageInfoOf(fs.readFileSync(file));
  } catch {
    return null; // unreadable
  }
}
