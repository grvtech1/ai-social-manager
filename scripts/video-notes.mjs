// The maker's brief for one video: every open note with its second, the sentence said then, the video file and the version.
//   node scripts/video-notes.mjs <content id> [--json]
// It only reads: the database is opened read-only (no migration, no write; the app may keep running).
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../src/config.js';
import { notesBrief } from '../src/content/video-notes-brief.js';

const USAGE = 'Use: node scripts/video-notes.mjs <content id> [--json]';

/** get / all over node:sqlite, the shape the app's own readers take. */
const readOnly = (file) => {
  const raw = new DatabaseSync(file, { readOnly: true });
  return {
    get: (sql, ...args) => raw.prepare(sql).get(...args),
    all: (sql, ...args) => raw.prepare(sql).all(...args),
    close: () => raw.close(),
  };
};

function main(argv) {
  const json = argv.includes('--json');
  const ids = argv.filter((a) => a !== '--json');
  if (ids.length !== 1 || !/^[\w-]{1,80}$/.test(ids[0]) || ids[0].startsWith('-')) return { code: 2, error: USAGE };
  if (!fs.existsSync(paths.db)) return { code: 1, error: 'There is no app database here yet.' };
  const db = readOnly(paths.db);
  try {
    const { text, ...data } = notesBrief(db, ids[0]);
    return { code: 0, out: json ? JSON.stringify(data, null, 2) : text };
  } catch (err) {
    return { code: 1, error: err.code === 'not_found' ? `No video with the id ${ids[0]}.` : `The notes could not be read: ${err.message}` };
  } finally {
    db.close();
  }
}

const { code, out, error } = main(process.argv.slice(2));
if (out) process.stdout.write(`${out}\n`);
if (error) process.stderr.write(`${error}\n`);
process.exitCode = code;
