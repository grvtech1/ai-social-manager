// Shared by the riso-from-content tests: a timeline as build-timeline.mjs estimates one.
import fs from 'node:fs';
import path from 'node:path';
export function timelineOf(texts, step = 0.4) {
  let t = 0.1;
  const lines = [];
  const words = [];
  for (const [i, text] of texts.entries()) {
    const s = t;
    for (const w of text.split(' ')) {
      words.push({ line: i + 1, w, s: t, e: t + step });
      t += step;
    }
    lines.push({ n: i + 1, s, e: t, text });
    t += 0.35;
  }
  return { source: 'estimate', dur: t + 0.4, lines, words };
}

/** A tiny engine pack in `dir`: the scripts this feature runs, each one a few lines. Nothing here draws. */
export function fakeEngine(dir) {
  const engineDir = path.join(dir, 'pack');
  const risoWorkDir = path.join(dir, 'work');
  const put = (rel, text) => {
    const file = path.join(engineDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  put('sync.mjs', `import fs from 'node:fs'; import path from 'node:path';
fs.copyFileSync(path.join(import.meta.dirname, 'build-timeline.mjs'), path.join(process.argv[2], 'build-timeline.mjs'));`);
  put('build-timeline.mjs', `import fs from 'node:fs'; import path from 'node:path';
const { SCRIPT_FILE } = await import('./timeline-config.mjs');
const texts = fs.readFileSync(path.join(import.meta.dirname, SCRIPT_FILE), 'utf8').split('--NL--').map((l) => /^([0-9]+)[.] (.*)$/.exec(l)).filter(Boolean).map((m) => m[2]);
let t = 0.1; const lines = [], words = [];
texts.forEach((text, i) => { const s = t; for (const w of text.split(' ')) { words.push({ line: i + 1, w, s: t, e: t + 0.4 }); t += 0.4; } lines.push({ n: i + 1, s, e: t, text }); t += 0.35; });
fs.writeFileSync(path.join(import.meta.dirname, 'timeline.json'), JSON.stringify({ source: 'estimate', args: process.argv.length - 2, rig: process.env.RISO_RIG_DIR, dur: t + 0.4, lines, words }));
fs.writeFileSync(path.join(import.meta.dirname, 'mouth.json'), '{}');`.replace('--NL--', String.fromCharCode(92) + 'n'));
  put('test/canvas-stub.mjs', '');
  put('objects-format-picture.js', `export const PICTURE_KINDS = Object.freeze(['book', 'chat']);`);
  put('package.json', '{"type":"module"}');
  put('episode-from-card.mjs', `import fs from 'node:fs'; import path from 'node:path';
export function episodeFromCard(card) {
  if (card.throws) throw new Error(card.throws);
  return { report: { fit: { problems: card.fit ?? [] }, warnings: card.warnings ?? [] } };
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [cardFile, , stage] = process.argv.slice(2);
  const card = JSON.parse(fs.readFileSync(cardFile, 'utf8'));
  if (card.exit === 2) { console.error('scene 1 is bad'); process.exit(2); }
  fs.writeFileSync(path.join(stage, 'episode.js'), '// episode');
  fs.writeFileSync(path.join(stage, 'card.v1.json'), '{}');
  process.exit(card.exit ?? 0);
}`);
  fs.mkdirSync(path.join(risoWorkDir, 'presenter', 'rig', 'muse'), { recursive: true });
  fs.writeFileSync(path.join(risoWorkDir, 'presenter', 'rig', 'muse', 'muse-rig.json'), '{}');
  return { engineDir, engineSha: 'abcdef012345', risoWorkDir };
}

const NOW = '2026-12-08T06:00:00.000Z';
export const SCRIPT = ['Aap ChatGPT ko expert bolte ho?', 'Ye trick ab kaam nahi karti.', 'Poori baat batao, tab jawab sahi aata hai.', 'Comment mein batao kya puchhte ho.'];
/** A Hinglish video with a script, ready for the Riso button; { id, versionNo } adds a newer script to one. */
export function hinglishVideo(db, { id = null, versionNo = 1, title = 'Meri video', narrations = SCRIPT } = {}) {
  const contentId = id ?? `cnt_${crypto.randomUUID().slice(0, 8)}`;
  if (!id) db.run("INSERT INTO content_items (id, title, language, state, created_at, updated_at) VALUES (?, ?, 'hinglish', 'scripted', ?, ?)", contentId, title, NOW, NOW);
  const versionId = `${contentId}_ver${versionNo}`;
  const pkg = { language: 'hinglish', scenes: narrations.map((narration) => ({ narration })) };
  db.run("INSERT INTO content_versions (id, content_id, version_no, package_json, content_hash, created_by, created_at) VALUES (?, ?, ?, ?, 'h', 'test', ?)", versionId, contentId, versionNo, JSON.stringify(pkg), NOW);
  db.run('UPDATE content_items SET current_version_id = ? WHERE id = ?', versionId, contentId);
  return { id: contentId, versionId };
}
export const setState = (db, id, state) => db.run('UPDATE content_items SET state = ? WHERE id = ?', state, id);
export const post = (db, id, state) => db.run(
  "INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, created_at, updated_at) VALUES (?, ?, 'youtube', 'v', 'a', ?, 'auto', ?, ?)",
  crypto.randomUUID(), id, state, NOW, NOW);
