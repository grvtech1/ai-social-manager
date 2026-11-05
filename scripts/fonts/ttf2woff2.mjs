// R4-V2 F3: a DEV TOOL, never a runtime dependency (the app serves the .woff2 files it wrote; nothing imports this script).
// Zero-dependency TTF -> WOFF2 (null transform) with node:zlib Brotli. Proof for the R4 plan, phase P2.
// usage: node ttf2woff2.mjs <in.ttf> <out.woff2>
// The five files in public/v2/fonts were made with (run from the app folder; test/v2-fonts-budget.test.js decodes each one and
// compares every table with its TTF):
//   node scripts/fonts/ttf2woff2.mjs assets/fonts/Inter_400Regular.ttf         public/v2/fonts/Inter-400.woff2
//   node scripts/fonts/ttf2woff2.mjs assets/fonts/Inter_700Bold.ttf            public/v2/fonts/Inter-700.woff2
//   node scripts/fonts/ttf2woff2.mjs public/fonts/Inter_900Black.ttf           public/v2/fonts/Inter-900.woff2
//   node scripts/fonts/ttf2woff2.mjs assets/fonts/InstrumentSerif_400Italic.ttf public/v2/fonts/InstrumentSerif-Italic.woff2
//   node scripts/fonts/ttf2woff2.mjs assets/fonts/RobotoMono_400Regular.ttf    public/v2/fonts/RobotoMono-400.woff2
import fs from 'node:fs'; import zlib from 'node:zlib';
const KNOWN = ['cmap','head','hhea','hmtx','maxp','name','OS/2','post','cvt ','fpgm','glyf','loca','prep','CFF ','VORG','EBDT','EBLC','gasp','hdmx','kern','LTSH','PCLT','VDMX','vhea','vmtx','BASE','GDEF','GPOS','GSUB','EBSC','JSTF','MATH','CBDT','CBLC','COLR','CPAL','SVG ','sbix','acnt','avar','bdat','bloc','bsln','cvar','fdsc','feat','fmtx','fvar','gvar','hsty','just','lcar','mort','morx','opbd','prop','trak','Zapf','Silf','Glat','Gloc','Feat','Sill'];
const b128 = (n) => { const o = []; do { o.unshift(n & 0x7f); n = Math.floor(n / 128); } while (n > 0); for (let i = 0; i < o.length - 1; i++) o[i] |= 0x80; return Buffer.from(o); };
const [src, dst] = process.argv.slice(2);
const f = fs.readFileSync(src); const flavor = f.readUInt32BE(0); const num = f.readUInt16BE(4);
const tables = []; for (let i = 0; i < num; i++) { const o = 12 + i * 16; tables.push({ tag: f.toString('latin1', o, o + 4), off: f.readUInt32BE(o + 8), len: f.readUInt32BE(o + 12) }); }
tables.sort((a, b) => (a.tag < b.tag ? -1 : 1));
const li = tables.findIndex((t) => t.tag === 'loca');
if (li >= 0) { const loca = tables.splice(li, 1)[0]; tables.splice(tables.findIndex((t) => t.tag === 'glyf') + 1, 0, loca); }
const dir = [], data = [];
for (const t of tables) {
  const k = KNOWN.indexOf(t.tag); const xf = (t.tag === 'glyf' || t.tag === 'loca') ? 3 : 0; // 3 = null transform for glyf/loca
  dir.push(Buffer.from([(k >= 0 ? k : 63) | (xf << 6)])); if (k < 0) dir.push(Buffer.from(t.tag, 'latin1'));
  dir.push(b128(t.len)); data.push(f.subarray(t.off, t.off + t.len));
}
const dirBuf = Buffer.concat(dir);
const comp = zlib.brotliCompressSync(Buffer.concat(data), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT } });
const sfnt = 12 + 16 * num + tables.reduce((s, t) => s + ((t.len + 3) & ~3), 0);
const body = 48 + dirBuf.length + comp.length; const total = (body + 3) & ~3;
const h = Buffer.alloc(48); h.write('wOF2', 0, 'latin1'); h.writeUInt32BE(flavor, 4); h.writeUInt32BE(total, 8); h.writeUInt16BE(num, 12);
h.writeUInt32BE(sfnt, 16); h.writeUInt32BE(comp.length, 20); h.writeUInt16BE(1, 24);
fs.writeFileSync(dst, Buffer.concat([h, dirBuf, comp, Buffer.alloc(total - body)]));
console.log(src.split(/[\/]/).pop(), f.length, '->', total);
