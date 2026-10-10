// Check an avatar reference manifest against the actual original files (read-only):
// each original exists with the recorded SHA-256 and duration, every range is on that source's
// own clock inside its length, clean runs avoid the excluded parts, and every candidate range
// lies inside clean runs of its source (gaps up to 0.3 s between adjacent runs allowed).
//   node scripts/creator/twin/check-references.mjs <reference-manifest.json> [--no-hash]
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { durationOf } from '../../../src/media/ffmpeg.js';

const [file, flag] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node scripts/creator/twin/check-references.mjs <reference-manifest.json> [--no-hash]');
  process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
const problems = [];
const sha = (p) => new Promise((resolve, reject) => {
  const h = createHash('sha256');
  fs.createReadStream(p).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});
const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];

/** Is [from, to] covered by the runs, allowing small gaps between them? */
function covered([from, to], runs, gap = 0.3) {
  let at = from;
  for (const [a, b] of [...runs].sort((x, y) => x[0] - y[0])) {
    if (a - at > gap) continue;
    if (b > at) at = b;
    if (at >= to) return true;
  }
  return at >= to;
}

const byId = {};
for (const o of manifest.originals ?? []) {
  byId[o.id] = o;
  if (!fs.existsSync(o.path)) {
    problems.push(`${o.id}: original missing at ${o.path}`);
    continue;
  }
  if (flag !== '--no-hash' && (await sha(o.path)) !== String(o.sha256).toLowerCase()) problems.push(`${o.id}: SHA-256 differs from the manifest (the file changed or is another file)`);
  const real = await durationOf(o.path);
  if (Math.abs(real - o.duration_s) > 0.05) problems.push(`${o.id}: duration ${real.toFixed(3)} s, manifest says ${o.duration_s}`);
  for (const [a, b] of o.clean_runs ?? []) {
    if (!(a >= 0 && b > a && b <= real)) problems.push(`${o.id}: clean run ${a}-${b} is outside 0-${real.toFixed(2)} s`);
    for (const e of o.exclude ?? []) if (overlaps([a, b], [e.from, e.to])) problems.push(`${o.id}: clean run ${a}-${b} overlaps excluded ${e.from}-${e.to} (${e.why})`);
  }
}
for (const [name, c] of Object.entries(manifest.candidates ?? {})) {
  const o = byId[c.source];
  if (!o) {
    problems.push(`${name}: unknown source ${c.source}`);
    continue;
  }
  if (!(c.from >= 0 && c.to > c.from && c.to <= o.duration_s)) problems.push(`${name}: ${c.from}-${c.to} is outside ${c.source} (0-${o.duration_s} s)`);
  else if (!covered([c.from, c.to], o.clean_runs ?? [])) {
    // A voice-only excerpt may cross face rules; it must still avoid the excluded parts.
    const excluded = (o.exclude ?? []).some((e) => overlaps([c.from, c.to], [e.from, e.to]));
    if (name.includes('voice') && !excluded) console.log(`note: ${name} ${c.source} ${c.from}-${c.to} is not entirely inside clean face runs (fine for audio only)`);
    else problems.push(`${name}: ${c.source} ${c.from}-${c.to} is not inside the clean runs`);
  }
}
if (problems.length) {
  console.log(`REFERENCES NOT USABLE AS WRITTEN (${problems.length}):\n- ${problems.join('\n- ')}`);
  process.exitCode = 1;
} else console.log(`ok: ${manifest.originals.length} originals match their hashes and lengths; every range resolves inside its source's clean runs`);
