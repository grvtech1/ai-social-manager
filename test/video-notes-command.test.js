// node scripts/video-notes.mjs <content id> [--json]: the maker's brief from outside the app. It only reads.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { addNote } from '../src/content/video-notes.js';
import { finishedVideo } from './video-notes-helpers.js';

const ROOT = path.join(import.meta.dirname, '..');
const run = (...args) => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', path.join('scripts', 'video-notes.mjs'), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function seed() {
  ensureDataDirs();
  const db = openDatabase(paths.db); // the throw-away data folder of this test run
  try {
    const v = finishedVideo(db);
    addNote(db, v.contentId, { versionId: v.versionId, second: 3.2, text: 'The button should be green', key: 'press-key-0001' });
    const bare = finishedVideo(db, { title: 'Nothing noted' });
    return { ...v, bare: bare.contentId };
  } finally { db.close(); }
}

const made = seed();

test('the brief as text: the note, its second, the sentence, the file and the version; the database is left as it was', () => {
  const before = hash(paths.db);
  const out = run(made.contentId);
  assert.equal(out.status, 0, out.stderr);
  for (const part of [`id ${made.contentId}`, 'At 0:03 (3.2 s)', 'Change: The button should be green', 'Said then: "Open the settings page."', 'Version 1 (the video on Check now)', `File: ${made.file}`]) {
    assert.ok(out.stdout.includes(part), `${part}\n${out.stdout}`);
  }
  assert.equal(hash(paths.db), before);
});

test('--json gives the same notes as data', () => {
  const out = run(made.contentId, '--json');
  assert.equal(out.status, 0, out.stderr);
  const data = JSON.parse(out.stdout);
  assert.deepEqual([data.contentId, data.title, data.version, data.open], [made.contentId, 'Made-up video', 1, 1]);
  const [note] = data.notes;
  assert.deepEqual(note, { id: note.id, second: 3.2, at: '0:03', text: 'The button should be green', said: 'Open the settings page.', saidHow: 'script', version: 1, current: true, video: made.file, length: 24 });
  assert.equal(data.text, undefined, 'the words for reading are not repeated in the data');
});

test('a video with no open note says so; an unknown id and a missing id are errors', () => {
  const none = run(made.bare);
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /No open notes\./);
  const unknown = run('cnt_nothing');
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /No video with the id cnt_nothing/);
  assert.equal(unknown.stdout, '');
  for (const args of [[], ['--json'], [made.contentId, '--yaml'], [made.contentId, made.bare]]) {
    const wrong = run(...args);
    assert.equal(wrong.status, 2, args.join(' '));
    assert.match(wrong.stderr, /node scripts\/video-notes\.mjs <content id>/);
  }
});
