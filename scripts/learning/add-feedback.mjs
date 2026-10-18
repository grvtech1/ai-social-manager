// His feedback given outside the app (in a chat about a video edited by hand, a review note), kept in the app's
// ledger like the feedback box (src/learning/ledger.js): sorted locally, never sent to any AI. Run it only with
// his words, for his video.
//   node scripts/learning/add-feedback.mjs --content <content id> [--render <render id>] [--rating up|meh|down] --text "speed thodi off"
import { openDatabase } from '../../src/db/database.js';
import { paths } from '../../src/config.js';
import { addFeedback, RATINGS } from '../../src/learning/ledger.js';

function parseArgs(argv) {
  const a = { content: null, render: null, rating: null, text: null };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === '--content') a.content = argv[++i];
    else if (k === '--render') a.render = argv[++i];
    else if (k === '--rating') a.rating = argv[++i];
    else if (k === '--text') a.text = argv[++i];
    else throw new Error(`Unknown argument: ${k}`);
  }
  if (!a.content || !/^cnt_[a-z0-9]+$/.test(a.content)) throw new Error('Give the video as --content cnt_…');
  if (a.render && !/^rnd_[a-z0-9]+$/.test(a.render)) throw new Error('--render must be a render id (rnd_…)');
  if (a.rating && !RATINGS.includes(a.rating)) throw new Error(`--rating is one of ${RATINGS.join(', ')}`);
  if (!a.rating && !(a.text && a.text.trim())) throw new Error('Give --text, --rating or both');
  return a;
}

try {
  const a = parseArgs(process.argv.slice(2));
  const db = openDatabase(paths.db);
  try {
    const item = db.get('SELECT id, current_version_id FROM content_items WHERE id = ?', a.content);
    if (!item) throw new Error(`No video ${a.content}`);
    if (a.render && !db.get('SELECT id FROM renders WHERE id = ? AND content_id = ?', a.render, a.content)) throw new Error(`Render ${a.render} is not of ${a.content}`);
    const fb = addFeedback(db, { source: 'cli', contentId: a.content, versionId: item.current_version_id, renderId: a.render, rating: a.rating, text: a.text });
    console.log(JSON.stringify({ id: fb.id, tags: fb.tags.map((t) => t.tag), ask: fb.ask?.question ?? null }));
  } finally {
    db.close();
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
