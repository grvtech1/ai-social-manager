// Instagram-safe check on real footage (fix/after-render-fb-ig).
//
// Runs the QC check "Instagram Reel format" (src/qc/ig-safe.js) on the two real files from the 2 Nov 2026 publish:
//   - the GitHub VP video, which Instagram refused ("Instagram could not process the video: ERROR"), and
//   - the MacBook video, which Instagram took,
// then lists every fact that differs between them. With --published it also reads the Reels the app has already
// published to Instagram from a COPY of the live database (VACUUM INTO a temp file: the live data is never opened
// for writing) and prints the same facts for each, so a difference can be told from a normal variation.
//
// Run by hand, NOT part of the automated test suite:
//   node scripts/acceptance/ig-safe-live.mjs
//   node scripts/acceptance/ig-safe-live.mjs <refused.mp4> <accepted.mp4> [--published]
// Exit: 0 when both files were checked, 1 when a file is missing or cannot be read.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeMp4 } from '../../src/media/ffmpeg.js';
import { withReadOnlyCopy } from './db-copy.mjs';
import { readMp4Layout, instagramSafeFacts, instagramSafeFindings, instagramSafeCheck } from '../../src/qc/ig-safe.js';
import { REVIEW_DIR } from '../owner-paths.mjs';

const REVIEW = REVIEW_DIR;
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const showPublished = process.argv.includes('--published');
const FILES = [
  { name: 'GitHub VP (Instagram refused it)', file: args[0] ?? `${REVIEW}/206-VIDEO-github-vp/206-github-vp-FINAL-v44.mp4` },
  { name: 'MacBook (Instagram took it)', file: args[1] ?? `${REVIEW}/200-VOICE-macbook-proled/FINAL/macbook-proled_FINAL.mp4` },
];
const SETTINGS = { publishing: { platforms: ['instagram'] } };

async function inspect(file) {
  const p = await probeMp4(file); // read as MP4/MOV only, local file only: these are files from outside the app
  const size = fs.statSync(file).size;
  const layout = readMp4Layout(file);
  const facts = instagramSafeFacts({ probe: p, size, layout });
  return { facts, layout, findings: instagramSafeFindings(facts), check: instagramSafeCheck({ settings: SETTINGS, probe: p, file, size, layout }) };
}

/** The facts as flat label -> text pairs, for printing and for finding what differs. */
function flat({ facts: f, layout }) {
  const v = f.video;
  const a = f.audio;
  const edits = layout.editLists.map((e) => `track ${e.track}: media_time ${e.mediaTimes.join(',')}`).join(' | ') || 'none';
  const x = layout.x264;
  return {
    'container': f.container,
    'moov at the front': String(f.moovBeforeMdat),
    'video codec / profile / level': `${v.codec} / ${v.profile} / ${v.level}`,
    'pixel format / scan': `${v.pixFmt} / ${v.fieldOrder}`,
    'picture': `${v.width}x${v.height}`,
    'frame rate': v.fps ? v.fps.toFixed(3) : '?',
    'video bitrate': v.bitrateBps ? `${(v.bitrateBps / 1e6).toFixed(2)} Mbps` : '?',
    'audio': a.present ? `${a.codec} ${a.sampleRate} Hz ${a.channels} ch ${a.bitrateBps ? Math.round(a.bitrateBps / 1000) : '?'} kbps` : 'none',
    'duration': f.durationS === null ? '?' : `${f.durationS.toFixed(3)} s`,
    'audio vs video length': f.avDiffS === null ? '?' : `${f.avDiffS.toFixed(3)} s apart`,
    'file size': `${(f.sizeBytes / 1e6).toFixed(1)} MB`,
    'edit lists': edits,
    'x264 B-frames / keyint / open GOP': x ? `${x.bframes} / ${x.keyint} / ${x.openGop}` : 'not an x264 stream',
  };
}

function show(title, rows) {
  console.log(`\n${title}`);
  const width = Math.max(...Object.keys(rows).map((k) => k.length));
  for (const [k, val] of Object.entries(rows)) console.log(`  ${k.padEnd(width)}  ${val}`);
}

let exit = 0;
const done = [];
for (const { name, file } of FILES) {
  if (!fs.existsSync(file)) {
    console.error(`MISSING: ${file}`);
    exit = 1;
    continue;
  }
  try {
    const r = await inspect(file);
    done.push({ name, file, ...r, rows: flat(r) });
    console.log(`\n=== ${name}\n${file}`);
    console.log(`QC check instagram.safe: ${r.check.status.toUpperCase()}`);
    console.log(`  ${r.check.detail}`);
    if (r.findings.length) for (const f of r.findings) console.log(`  - [${f.rule}] ${f.detail}`);
    show('Facts', flat(r));
  } catch (err) {
    console.error(`COULD NOT CHECK ${file}: ${err.message}`);
    exit = 1;
  }
}

if (done.length === 2) {
  const [a, b] = done;
  console.log(`\n=== Differences (${a.name}  vs  ${b.name})`);
  let n = 0;
  for (const k of Object.keys(a.rows)) {
    if (a.rows[k] !== b.rows[k]) {
      n += 1;
      console.log(`  ${k}:\n      ${a.rows[k]}\n      ${b.rows[k]}`);
    }
  }
  console.log(`\n${n} fact(s) differ. The check found ${a.findings.length} broken published rule(s) in the first file and ${b.findings.length} in the second.`);
}

if (showPublished) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  let dir = path.resolve(here, '..', '..');
  let liveDb = null;
  for (let i = 0; i < 6 && !liveDb; i += 1, dir = path.dirname(dir)) if (fs.existsSync(path.join(dir, 'data', 'app.db'))) liveDb = path.join(dir, 'data', 'app.db');
  if (process.env.ASM_DATA_DIR) liveDb = path.join(process.env.ASM_DATA_DIR, 'app.db');
  if (!liveDb || !fs.existsSync(liveDb)) {
    console.error('\nLive DB not found: set ASM_DATA_DIR or run from the app folder.');
    exit = 1;
  } else {
    // The copy is made inside a folder of its own and removed in every case, also on Ctrl-C (review L1, 4 Nov 2026).
    let cleanup = () => {};
    const stop = () => { cleanup(); process.exit(130); };
    process.on('SIGINT', stop);
    try {
      await withReadOnlyCopy(liveDb, async (db) => {
        const rows = db.prepare(`SELECT p.state, p.id AS post, r.video_path FROM posts p JOIN approvals a ON a.id = p.approval_id JOIN renders r ON r.id = a.render_id
                                 WHERE p.platform = 'instagram' AND p.state IN ('published', 'failed') ORDER BY p.created_at`).all();
        console.log(`\n=== Instagram posts in the app (${rows.length}): the same facts, one line each`);
        for (const row of rows) {
          if (!row.video_path || !fs.existsSync(row.video_path)) { console.log(`  ${row.state.padEnd(9)} ${row.post.slice(-6)}  (file gone)`); continue; }
          const r = await inspect(row.video_path);
          const f = flat(r);
          console.log(`  ${row.state.padEnd(9)} ${row.post.slice(-6)}  check ${r.check.status.padEnd(4)}  ${f['video codec / profile / level']}  ${f['video bitrate']}  ${f['file size']}  ${f['duration']}  B/keyint/open ${f['x264 B-frames / keyint / open GOP']}  edits [${r.layout.editLists.map((e) => e.mediaTimes.join(',')).join('][')}]`);
        }
      }, { onFolder: (fn) => { cleanup = fn; } });
    } catch (err) {
      console.error(`\nCould not read the published posts: ${err.message}`);
      exit = 1;
    } finally {
      process.off('SIGINT', stop);
    }
  }
}
process.exit(exit);
