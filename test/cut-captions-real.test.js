// A real section preview with made-up takes (a test picture, a tone exactly where each word is, the words he cuts on a
// tone of their own): the cut words are in neither the clip's sound and words nor the burned-in and exported captions.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { newId, parseJson } from '../src/core/util.js';
import { ffmpeg, ffmpegVersion } from '../src/media/ffmpeg.js';
import { renderContent } from '../src/media/render.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { renderEditorWindowPreview } from '../src/content/editor-window-preview.js';
import { windowFixture, LINES } from './editor-window-fixture.js';

const CUT = ['fake', 'di.', 'ye'];
const RATE = 48000;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** The three points, 0.3 s a word with a 0.12 s gap, a pause between sentences. */
function said() {
  let t = 0.5;
  return LINES.join(' ').split(' ').map((text) => {
    const w = { text, start: r3(t), end: r3(t + 0.3) };
    t += /[.?!]$/.test(text) ? 1.1 : 0.42;
    return w;
  });
}

/** A tiny take: the kept words are a 330 Hz tone, the words he will cut a 1500 Hz one. */
async function takeFile(words, seconds) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const file = path.join(paths.uploads, `${newId('take')}.mp4`);
  const on = (list) => list.map((w) => `between(t,${w.start},${w.end})`).join('+') || '0';
  const sound = `0.4*sin(2*PI*330*t)*(${on(words.filter((w) => !CUT.includes(w.text)))})+0.4*sin(2*PI*1500*t)*(${on(words.filter((w) => CUT.includes(w.text)))})`;
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=180x320:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `aevalsrc='${sound}':s=48000:d=${seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  return file;
}

/** The strongest 1500 Hz over any 50 ms of the file (dB of full scale): a click at a word's edge is far below a tone. */
async function cutToneDb(file) {
  const raw = `${file}.f32`;
  await ffmpeg(['-v', 'error', '-y', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', raw]);
  const bytes = fs.readFileSync(raw);
  fs.rmSync(raw, { force: true });
  const n = RATE / 20;
  let best = 0;
  for (let from = 0; from + n * 4 <= bytes.length; from += n * 2) {
    let re = 0;
    let im = 0;
    for (let k = 0; k < n; k += 1) {
      const v = bytes.readFloatLE(from + k * 4);
      re += v * Math.cos((2 * Math.PI * 1500 * k) / RATE);
      im += v * Math.sin((2 * Math.PI * 1500 * k) / RATE);
    }
    best = Math.max(best, (Math.hypot(re, im) * 2) / n);
  }
  return 20 * Math.log10(best + 1e-9);
}

test('section preview made for real: a cut word is in neither the sound nor the captions', { skip: !ffmpegVersion() && 'FFmpeg not installed', timeout: 600_000 }, async (t) => {
  const words = said();
  const seconds = Math.ceil(words.at(-1).end + 1);
  const a = { file: await takeFile(words, seconds), words, sha: 'sha-cut-a' };
  const b = { file: await takeFile([{ text: 'x', start: 0.1, end: 0.4 }], 1), words: [{ text: 'x', start: 0.1, end: 0.4 }], sha: 'sha-cut-b' };
  const f = windowFixture({ files: { a, b }, settingsPatch: { production: { voice: { provider: 'upload' }, motion: 'none' }, hardware: { x264Preset: 'ultrafast' } } });
  const pkg = currentVersion(f.db, f.item.id).package;
  const ranges = CUT.map((text) => words.findIndex((w) => w.text === text)).map((i) => ({ firstWord: i, lastWord: i, from: words[i].start, to: words[i].end }));
  addVersion(f.db, f.item.id, { ...pkg, takePlan: { ...pkg.takePlan, wordCuts: [{ takeId: f.takeA, ranges }] } }, { createdBy: 'test' });
  f.db.run('DELETE FROM edit_drafts WHERE content_id = ?', f.item.id);
  const rev = getEditorDraft(f.db, f.item.id).rev;
  const seen = {};
  const render = async (args) => {
    const meta = parseJson(args.presenterOverride.meta_json, {});
    Object.assign(seen, { soundWords: meta.transcript.words.map((w) => w.text), lines: meta.joinedFrom.lines, clipDb: await cutToneDb(args.presenterOverride.path) });
    const made = await renderContent(args);
    const { dir } = f.db.get('SELECT dir FROM renders WHERE id = ?', made.renderId);
    Object.assign(seen, { srt: fs.readFileSync(path.join(dir, 'captions.srt'), 'utf8'), ass: fs.readFileSync(path.join(dir, 'captions.ass'), 'utf8') });
    return made;
  };
  try {
    assert.ok((await cutToneDb(a.file)) > -15, 'the take holds the cut words\' tone');
    const out = await renderEditorWindowPreview({ db: f.db, secrets: null, settings: f.settings, contentId: f.item.id, rev, from: 0, length: 10, deps: { render } });
    const kept = path.join(paths.media, f.item.id, 'window-preview', `${out.key}.mp4`);
    const burned = seen.ass.split('\n').filter((l) => l.startsWith('Dialogue:')).map((l) => l.split(',').slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, ' '));
    const shownWords = (text) => text.split(/\s+/).map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
    for (const word of CUT) {
      assert.ok(!seen.soundWords.includes(word), `"${word}" is not in the sound words: ${seen.soundWords.join(' ')}`);
      assert.ok(!shownWords(burned.join(' ')).includes(word.replace('.', '')), `"${word}" is not burned in: ${burned.join(' | ')}`);
      assert.ok(!shownWords(seen.srt).includes(word.replace('.', '')), `"${word}" is not in the subtitle file: ${seen.srt}`);
    }
    assert.ok(shownWords(burned.join(' ')).includes('police'), burned.join(' | '));
    assert.match(seen.srt, /tip bhej\b/, 'the words round the cut stay');
    assert.ok(seen.clipDb < -30, `the cut words' tone is not in the joined clip (${seen.clipDb} dB)`);
    t.diagnostic(`captions: ${burned.join(' | ')}`);
    t.diagnostic(`cut tone: take ${await cutToneDb(a.file)} dB, joined clip ${seen.clipDb} dB, preview ${await cutToneDb(kept)} dB`);
    if (process.env.CUT_KEEP) fs.copyFileSync(kept, process.env.CUT_KEEP);
  } finally {
    for (const x of [a.file, b.file]) fs.rmSync(x, { force: true });
  }
});
