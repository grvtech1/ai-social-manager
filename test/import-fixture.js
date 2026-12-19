// Synthetic fixtures for the imported-carousel tests (A5): a flat-colour PNG made with zlib, a minimal JPEG, and the
// T4 post (9 slides + the Sources slide the app adds = 10 pictures). Nothing here is real design work or a real source.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const SLIDE_W = 1080;
export const SLIDE_H = 1350;

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A PNG whose picture data is exactly `raw` (any size; the header says width x height). */
export function pngFromRaw(raw, width = SLIDE_W, height = SLIDE_H) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The raw picture-data size of an 8-bit RGB PNG of this size (one filter byte per row). */
export const rawSize = (width = SLIDE_W, height = SLIDE_H) => height * (1 + width * 3);

/** A 1080x1350 PNG of one flat colour (rgb 0-255 each). */
export function flatPng([r, g, b]) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(SLIDE_W * 3)]);
  for (let x = 0; x < SLIDE_W; x += 1) row.set([r, g, b], 1 + x * 3);
  return pngFromRaw(Buffer.concat(Array.from({ length: SLIDE_H }, () => row)));
}

/** A minimal JPEG (start, one frame header of the slide size, a little scan data, end). `seed` makes each one differ. */
export function minimalJpeg(seed = 0) {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, SLIDE_H >> 8, SLIDE_H & 0xff, SLIDE_W >> 8, SLIDE_W & 0xff, 1, 1, 0x11, 0]);
  const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, sos, Buffer.from([seed & 0x7f, 1, 2, 3, 0xff, 0xd9])]);
}

const COLOURS = [[200, 30, 30], [30, 200, 30], [30, 30, 200], [200, 200, 30], [30, 200, 200], [200, 30, 200], [90, 90, 90], [160, 120, 60], [60, 120, 160], [250, 250, 250]];

/** The T4 post as a tool input: nine slides (the Sources slide makes ten pictures). Slide 5 lists three items. */
export function t4Post() {
  const fact = (heading, body) => ({ type: 'point', heading, body, sourceIds: ['s1'] });
  return {
    kind: 'news', template: 'classic', language: 'en', title: 'Synthetic shopping note',
    slides: [
      { type: 'cover', badge: 'TEST NEWS', hook: 'A *synthetic* list to check', sub: null },
      fact('First fact', 'Plain words for the first fact.'),
      fact('Second fact', 'Plain words for the second fact.'),
      fact('Third fact', 'Plain words for the third fact.'),
      { type: 'list', heading: 'Three things', items: ['milk', 'bread', 'eggs'], sourceIds: ['s1'] },
      { type: 'stat', value: '42', label: 'a made-up number for tests', sourceIds: ['s1'] },
      fact('Sixth fact', 'Plain words for the sixth fact.'),
      fact('Seventh fact', 'Plain words for the seventh fact.'),
      { type: 'cta', headline: 'Save this', sub: null },
    ],
    caption: 'A synthetic caption used only by the import tests.',
    hashtags: ['#test'],
    sources: [{ id: 's1', url: 'https://example.com/synthetic', publisher: 'Example Wire', title: 'A synthetic note' }],
  };
}

/** Writes `count` PNG + JPEG pairs into `dir` and returns the art list a tool input carries (one entry each). */
export function writeArt(dir, count = 10) {
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: count }, (_, i) => {
    const png = path.join(dir, `${i + 1}.png`);
    const jpg = path.join(dir, `${i + 1}.jpg`);
    fs.writeFileSync(png, flatPng(COLOURS[i % COLOURS.length]));
    fs.writeFileSync(jpg, minimalJpeg(i));
    return { png, jpg, caption: `Picture ${i + 1}`, visible: [] };
  });
}

/** T4 with one real photo as its seventh slide, so an import carries an asset too. */
export function t4WithPhoto(dir, bytes = flatPng([10, 20, 30])) {
  const photo = path.join(dir, 'photo.png');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(photo, bytes);
  const post = t4Post();
  post.slides[6] = { type: 'shot', assetId: '@photo', heading: 'A photo', caption: 'A synthetic photo.', credit: 'Photo: Test, CC BY 2.0', sourceIds: ['s1'] };
  return { ...post, assets: { photo: { file: photo, kind: 'image', usage_rights: 'cc', license: 'CC BY 2.0', attribution: 'Photo: Test, CC BY 2.0' } } };
}
