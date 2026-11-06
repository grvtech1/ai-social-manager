// R4-V2 F3 (D5', gate v2-fonts-budget): five local WOFF2 faces (Inter 400/700/900, Instrument Serif Italic, Roboto Mono 400)
// under a 470,000 byte budget, every @font-face points to an existing local file, no web font, and each WOFF2 really is
// its TTF (an independent decoder below: the Brotli stream is unpacked and every table compared byte for byte).
// Dependency-free: node:zlib only. Converter: scripts/fonts/ttf2woff2.mjs (a dev tool, never a runtime dependency).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT, CSS_DIR, FONT_DIR, V2, cssFiles, parseRules, declarations, stripComments } from './v2-css-util.mjs';

const BUDGET = 470_000;
const SOURCES = {
  'Inter-400.woff2': 'assets/fonts/Inter_400Regular.ttf',
  'Inter-700.woff2': 'assets/fonts/Inter_700Bold.ttf',
  'Inter-900.woff2': 'public/fonts/Inter_900Black.ttf',
  'InstrumentSerif-Italic.woff2': 'assets/fonts/InstrumentSerif_400Italic.ttf',
  'RobotoMono-400.woff2': 'assets/fonts/RobotoMono_400Regular.ttf',
};
const LICENCES = ['OFL-Inter.txt', 'OFL-InstrumentSerif.txt', 'LICENSE-RobotoMono-Apache-2.0.txt'];
// WOFF2 spec table of known tag indexes (flags bits 0-5); 63 = a 4-byte tag follows.
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];

function base128(buf, off) {
  let v = 0;
  for (let i = 0; i < 5; i++) {
    const b = buf[off + i];
    v = v * 128 + (b & 0x7f);
    if (!(b & 0x80)) return [v, off + i + 1];
  }
  throw new Error('bad UIntBase128');
}

function decodeWoff2(buf) {
  assert.equal(buf.toString('latin1', 0, 4), 'wOF2', 'signature');
  const head = { flavor: buf.readUInt32BE(4), length: buf.readUInt32BE(8), num: buf.readUInt16BE(12), sfnt: buf.readUInt32BE(16), packed: buf.readUInt32BE(20) };
  let off = 48;
  const tables = [];
  for (let i = 0; i < head.num; i++) {
    const flags = buf[off++];
    let tag = KNOWN[flags & 0x3f];
    if ((flags & 0x3f) === 63) { tag = buf.toString('latin1', off, off + 4); off += 4; }
    const version = flags >> 6;
    let len;
    [len, off] = base128(buf, off);
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    let stored = len;
    if (transformed) [stored, off] = base128(buf, off);
    tables.push({ tag, len, stored, transformed });
  }
  const data = zlib.brotliDecompressSync(buf.subarray(off, off + head.packed));
  let p = 0;
  for (const t of tables) { t.data = data.subarray(p, p + t.stored); p += t.stored; }
  assert.equal(p, data.length, 'the decompressed stream holds exactly the listed tables');
  return { head, tables };
}

function ttfTables(buf) {
  const num = buf.readUInt16BE(4);
  const map = new Map();
  for (let i = 0; i < num; i++) {
    const o = 12 + i * 16;
    const off = buf.readUInt32BE(o + 8);
    map.set(buf.toString('latin1', o, o + 4), buf.subarray(off, off + buf.readUInt32BE(o + 12)));
  }
  return { flavor: buf.readUInt32BE(0), map };
}

test('the five WOFF2 files and the three licence files are in public/v2/fonts', () => {
  for (const name of [...Object.keys(SOURCES), ...LICENCES]) assert.ok(fs.existsSync(path.join(FONT_DIR, name)), `${name} exists`);
});

test(`the five WOFF2 files total at most ${BUDGET} bytes`, (t) => {
  const sizes = Object.keys(SOURCES).map((n) => [n, fs.statSync(path.join(FONT_DIR, n)).size]);
  const total = sizes.reduce((s, [, n]) => s + n, 0);
  t.diagnostic(`fonts: ${sizes.map(([n, b]) => `${n} ${b}`).join(', ')}; total ${total} of ${BUDGET}`);
  assert.ok(total <= BUDGET, `${total} bytes`);
});

test('every WOFF2 decodes to exactly the tables of its TTF source', () => {
  for (const [name, src] of Object.entries(SOURCES)) {
    const woff = fs.readFileSync(path.join(FONT_DIR, name));
    const w = decodeWoff2(woff);
    const ttf = ttfTables(fs.readFileSync(path.join(ROOT, src)));
    assert.equal(w.head.length, woff.length, `${name}: header length equals the file size`);
    assert.equal(w.head.flavor, ttf.flavor, `${name}: same sfnt flavor`);
    assert.deepEqual(w.tables.map((x) => x.tag).sort(), [...ttf.map.keys()].sort(), `${name}: same table set`);
    for (const tb of w.tables) {
      assert.equal(tb.transformed, false, `${name}/${tb.tag}: stored untransformed`);
      assert.ok(tb.data.equals(ttf.map.get(tb.tag)), `${name}/${tb.tag}: bytes equal the TTF table`);
    }
    const sfnt = 12 + 16 * w.tables.length + w.tables.reduce((s, x) => s + ((x.len + 3) & ~3), 0);
    assert.equal(w.head.sfnt, sfnt, `${name}: totalSfntSize`);
  }
});

test('@font-face: five local WOFF2 faces, swap, Inter 900 declared once, no TTF and no network', () => {
  const faces = [];
  for (const f of cssFiles()) {
    for (const r of parseRules(f.text).filter((x) => x.sel === '@font-face')) faces.push({ file: f.file, d: Object.fromEntries(declarations(r.body).map((x) => [x.prop, x.value])) });
  }
  assert.equal(faces.length, 5, 'exactly five @font-face rules');
  const key = (x) => `${x.d['font-family'].replace(/['"]/g, '')} ${x.d['font-weight']} ${x.d['font-style']}`;
  assert.deepEqual(faces.map(key).sort(), ['Inter 400 normal', 'Inter 700 normal', 'Inter 900 normal', 'Instrument Serif 400 italic', 'Roboto Mono 400 normal'].sort());
  for (const x of faces) {
    assert.equal(x.d['font-display'], 'swap', `${key(x)}: font-display swap`);
    const m = x.d.src.match(/^url\(\s*['"]?([^'")]+)['"]?\s*\)\s*format\(\s*['"]woff2['"]\s*\)$/);
    assert.ok(m, `${key(x)}: src is one local url() with format("woff2"), got ${x.d.src}`);
    const url = m[1];
    assert.ok(!/^(?:[a-z]+:)?\/\//i.test(url) && !url.startsWith('data:'), `${key(x)}: ${url} is local`);
    const target = url.startsWith('/') ? path.join(ROOT, 'public', url) : path.resolve(CSS_DIR, path.dirname(x.file), url);
    assert.ok(target.startsWith(V2), `${key(x)}: ${url} stays inside public/v2`);
    assert.ok(fs.existsSync(target), `${key(x)}: ${url} exists`);
    assert.ok(Object.hasOwn(SOURCES, path.basename(target)), `${key(x)}: ${path.basename(target)} is one of the five`);
  }
});

test('no v2 stylesheet fetches anything from the network (url(), @import)', () => {
  const hits = cssFiles().filter((f) => /(?:url\(\s*['"]?|@import\s+(?:url\(\s*)?['"]?)(?:https?:)?\/\//i.test(stripComments(f.text))).map((f) => f.file);
  assert.deepEqual(hits, []);
});
