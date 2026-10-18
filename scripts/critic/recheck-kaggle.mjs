// Critic v2, the re-hearing: the finished video's voice transcribed again on Kaggle (Whisper large-v3, the app's own
// transcription job: only the sound goes up, as a private dataset; dataset and notebook are deleted afterwards and
// the deletion is checked), then every script line looked for in what was heard (src/critic/heard.js). A word not
// heard right at a cut (a clipped word) is reported; a line the recogniser could not read is judged by the sound:
// his voice there = unclear (check by ear), silence there = missing. The voice alone is re-heard when there is one
// (the render's voice_16k.flac, or --voice): music and whooshes under a voice make Whisper lose Hinglish lines.
//
//   ASM_DATA_DIR=<the app's data folder> node scripts/critic/recheck-kaggle.mjs --content <contentId> \
//     --token-dpapi <his DPAPI token file> --expect-owner <kaggle user> [--edl <edl.json>] [--cuts 1.2,3.4] [--out <dir>]
//   node scripts/critic/recheck-kaggle.mjs --video <final.mp4> --scenes <scenes.json> ... (no database)
//
// The account: only the token file he named, decrypted in memory (Windows DPAPI, his user) and never printed; the
// owner is checked before anything is uploaded. The app's database is opened read-only: nothing in it changes.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../../src/config.js';
import { createKaggleClient } from '../../src/cloud/kaggle.js';
import { romanisedWords, transcribeOnKaggle } from '../../src/cloud/asr-kaggle.js';
import { heardStory } from '../../src/critic/heard.js';
import { takeLevels } from '../../src/edit/levels.js';
import { speechGate } from '../../src/edit/cut.js';
import { VOICE_FILE } from '../../src/critic/index.js';

const { values } = parseArgs({ options: {
  content: { type: 'string' }, video: { type: 'string' }, voice: { type: 'string' }, scenes: { type: 'string' },
  edl: { type: 'string' }, cuts: { type: 'string' }, out: { type: 'string' },
  'token-dpapi': { type: 'string' }, 'expect-owner': { type: 'string' },
} });
const say = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const fail = (m) => { console.error(m); process.exit(2); };
if (!values['token-dpapi'] || !values['expect-owner']) fail('Name the Kaggle account: --token-dpapi <file> --expect-owner <user>');
if (!values.content && !(values.video && values.scenes)) fail('Give --content <id> (read from the app) or --video <file> --scenes <json>');

/** The video, its script and what he left out: from the app's database (read-only), or from files. */
function subject() {
  if (values.video) return { video: path.resolve(values.video), scenes: JSON.parse(fs.readFileSync(values.scenes, 'utf8')), cuts: [], leftOut: [], label: path.basename(values.video, path.extname(values.video)) };
  const db = new DatabaseSync(paths.db, { readOnly: true });
  try {
    const one = (sql, ...a) => db.prepare(sql).get(...a);
    const item = one('SELECT id, title, current_version_id FROM content_items WHERE id = ?', values.content);
    if (!item) fail(`No video ${values.content} in ${paths.db}`);
    // The render he approved (the one that is published), else the newest finished one of the current version.
    const approval = one("SELECT version_id, render_id FROM approvals WHERE content_id = ? AND decision = 'approved' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1", item.id);
    const render = approval ? one('SELECT * FROM renders WHERE id = ?', approval.render_id)
      : one("SELECT * FROM renders WHERE version_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1", item.current_version_id);
    if (!render?.video_path) fail('That video has no finished render');
    const pkg = JSON.parse(one('SELECT package_json FROM content_versions WHERE id = ?', approval?.version_id ?? item.current_version_id).package_json);
    const timings = JSON.parse(render.timings_json || '{}');
    const leftOut = (pkg.takePlan?.lines ?? []).filter((l) => l.decision === 'leave').map((l) => l.id);
    const ownVoice = render.dir ? path.join(render.dir, VOICE_FILE) : null;
    return { video: render.video_path, voice: ownVoice && fs.existsSync(ownVoice) ? ownVoice : null, scenes: pkg.scenes, cuts: Array.isArray(timings.cutTimes) ? timings.cutTimes : [], leftOut, label: item.id, title: item.title, renderId: render.id, approved: Boolean(approval) };
  } finally {
    db.close();
  }
}

/** Cut times from an edit list (review 104's edl.json: chunks with out_f0 at its fps), or a list of seconds. */
function cutTimes(fallback) {
  if (values.cuts) return values.cuts.split(',').map(Number).filter(Number.isFinite);
  if (!values.edl) return fallback;
  const edl = JSON.parse(fs.readFileSync(values.edl, 'utf8'));
  const fps = edl.fps ?? 30;
  return (edl.chunks ?? []).slice(1).map((c) => Math.round((c.out_f0 / fps) * 1000) / 1000);
}

/** The token in his DPAPI file, in memory only (as tools/lipmodel/run-job.mjs reads it). */
function dpapiToken(file) {
  const ps = `$s = Get-Content -Raw -LiteralPath '${file.replace(/'/g, "''")}' | ConvertTo-SecureString; [System.Net.NetworkCredential]::new('', $s).Password`;
  const t = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true }).trim();
  if (!t || /\s/.test(t) || t.length < 20) throw new Error('the DPAPI token file did not decrypt to a token');
  return t;
}

const s = subject();
if (!fs.existsSync(s.video)) fail(`The video file is missing: ${s.video}`);
// What is re-heard: the voice he names, else the render's own voice track, else the finished mix.
const heardFile = values.voice ? path.resolve(values.voice) : s.voice ?? s.video;
if (!fs.existsSync(heardFile)) fail(`The voice file is missing: ${heardFile}`);
const cuts = cutTimes(s.cuts);
const out = path.resolve(values.out ?? path.join(path.dirname(s.video), `recheck-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)}`));
if (fs.existsSync(out) && fs.readdirSync(out).length) fail(`${out} is not empty: choose a new folder`);
fs.mkdirSync(out, { recursive: true });
say(`re-hearing ${s.title ?? s.label}: ${heardFile === s.video ? `${s.video} (the finished mix: music under the voice makes recognition weaker)` : `the voice alone, ${heardFile}`} (${cuts.length} cut(s) known)`);

const kaggle = createKaggleClient({ token: dpapiToken(values['token-dpapi']), timeoutMs: 600_000 });
const owner = await kaggle.whoami();
if (owner !== values['expect-owner']) fail(`The token belongs to ${owner}, not ${values['expect-owner']}: nothing uploaded`);
say(`Kaggle account ${owner}: only the video's sound goes up, deleted afterwards`);
// A note of what this run makes on Kaggle, kept until the deletion is confirmed (to clean up by hand if cut short).
const notePath = path.join(out, 'kaggle-note.json');
const { results, cleanup } = await transcribeOnKaggle({
  kaggle,
  files: [{ name: 'final', path: heardFile }],
  prompt: s.scenes.map((x) => x.narration).join(' '),
  log: (m) => say(m),
  track: (note) => fs.writeFileSync(notePath, `${JSON.stringify({ ...note, state: 'made' }, null, 2)}\n`),
  untrack: (note) => fs.writeFileSync(notePath, `${JSON.stringify({ ...note, state: 'deleted (checked)' }, null, 2)}\n`),
});
const words = romanisedWords(results.final);
fs.writeFileSync(path.join(out, 'heard-words.json'), `${JSON.stringify(words, null, 1)}\n`);
// The voice's own 10 ms levels: where a line the recogniser could not read should be, is his voice there?
const levels = await takeLevels(heardFile);
const report = heardStory({ scenes: s.scenes, words, cuts, leftOut: s.leftOut, levels, gate: speechGate(levels) });
const doc = { video: s.video, heard: heardFile, renderId: s.renderId ?? null, approved: s.approved ?? null, account: owner, heardWords: words.length, cuts, ...report, cleanup: cleanup ? { allVerified: cleanup.allVerified, pending: cleanup.pending } : null, at: new Date().toISOString() };
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(doc, null, 2)}\n`);
const sum = report.summary;
say(`heard ${words.length} words; lines: ${sum.heard} heard, ${sum.partly} mostly heard, ${sum.unclear} unclear (voice there, not read: check by ear), ${sum.missing} MISSING (silence where they should be), ${sum.notHeard} not heard, ${sum.leftOut} left out by you; ${sum.nearCut} word(s) not heard at a cut`);
for (const l of report.lines.filter((x) => x.status !== 'heard' && x.status !== 'left_out')) {
  const detail = l.status === 'unclear' || l.status === 'missing' ? ` — voice in ${Math.round((l.voiced ?? 0) * 100)}% of ${l.span?.[0]}-${l.span?.[1]} s` : l.missing.length ? ` — not heard: ${l.missing.map((m) => `${m.word}${m.at !== undefined ? ` @${m.at}s` : ''}${m.nearCut !== undefined ? ` (CUT ${m.nearCut}s)` : ''}`).join(', ')}` : '';
  say(`  ${l.status.padEnd(9)} ${l.id} (${Math.round(l.coverage * 100)}%): "${l.text.slice(0, 70)}"${detail}`);
}
say(`Kaggle cleanup ${cleanup?.allVerified ? 'verified' : JSON.stringify(cleanup?.pending ?? 'unknown')}; report: ${path.join(out, 'report.json')}`);
