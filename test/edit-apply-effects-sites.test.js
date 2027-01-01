// R5 P6: the effects carry covers ALL addVersion callers (25 in src/ on 24 Nov 2026; 26 since 3 Dec: riso/file/import-finished.js files a finished riso episode; 29 since 25 Dec: content/line-edit-save.js saves a hand-edited line and content/finished-reel.js a caption edit that api-content.js made before; 32 with the held picture plan, 25 Dec: content/approval-step.js twice and cloud/ai-clips-import.js once more; 28 since 10 Dec: content/recording-start.js makes a recording-first video and its lines), not only Apply and restore. 30 since 27 Dec: web/api-cold-open.js writes its three choices through one call,
// because the hook sits inside addVersion's own transaction and addVersion is the only writer of content_versions.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addVersion } from '../src/content/store.js';
import { fixture, moveAt, putTimeline, timelineOf } from './edit-apply-effects-helpers.js';

const SRC = path.resolve(import.meta.dirname, '..', 'src');
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(m?js)$/.test(e.name) ? [path.join(dir, e.name)] : []));
const rel = (file) => path.relative(SRC, file).split(path.sep).join('/');
const sources = files(SRC).map((file) => ({ file: rel(file), text: fs.readFileSync(file, 'utf8') }));
const STORE = sources.find((s) => s.file === 'content/store.js').text;
const body = STORE.slice(STORE.indexOf('export function addVersion'), STORE.indexOf('export function listContent'));

test('addVersion is the only code that writes a version, and it has the carry hook inside its transaction, around the insert', () => {
  assert.deepEqual(sources.filter((s) => /INSERT\s+INTO\s+content_versions/i.test(s.text)).map((s) => s.file), ['content/store.js']);
  const at = (needle) => body.indexOf(needle);
  assert.ok(at('db.tx(') > 0);
  assert.ok(at('db.tx(') < at('planEffectsCarry('), 'planned inside the transaction');
  assert.ok(at('planEffectsCarry(') < at('INSERT INTO content_versions'), 'planned before the insert, so its note is in the version');
  assert.ok(at('INSERT INTO content_versions') < at('saveEffectsCarry('), 'saved after the version row exists');
  assert.ok(at('saveEffectsCarry(') < at("db.audit(actor, 'content.version'"), 'saved before the transaction ends');
});

test('every one of the 32 callers uses that addVersion (imported from store.js); none has its own copy', () => {
  const callers = sources.filter((s) => s.file !== 'content/store.js' && /\baddVersion\(/.test(s.text));
  assert.ok(callers.length >= 17, `${callers.length} files call addVersion`);
  const count = (s) => (s.text.match(/\baddVersion\(/g) ?? []).length;
  assert.equal(callers.reduce((n, s) => n + count(s), 0), 32, 'a new caller is covered too; update this number when one is added');
  assert.equal(count(sources.find((s) => s.file === 'cloud/workspace.js')), 2, 'the trial seeds samples and saves edits through the same store');
  // A caller may get addVersion injected (appMods) instead of importing it: then the file that builds
  // appMods must import the real one from store.js and hand that same function in.
  const INJECTED = { 'riso/file/import-finished.js': 'jobs/handlers.js' };
  const importsStore = (text) => /import\s*\{[^}]*\baddVersion\b[^}]*\}\s*from\s*'[./]+(content\/)?store\.js'/.test(text);
  for (const { file, text } of callers) {
    if (INJECTED[file]) {
      assert.match(text, /const\s*\{[^}]*\baddVersion\b[^}]*\}\s*=\s*appMods/, `${file} takes addVersion from the injected appMods`);
      const wiring = sources.find((s) => s.file === INJECTED[file]).text;
      assert.ok(importsStore(wiring), `${INJECTED[file]} imports addVersion from store.js`);
      assert.match(wiring, /appMods\s*=\s*\{[^}]*\baddVersion\b/, `${INJECTED[file]} hands that addVersion in through appMods`);
    } else {
      assert.ok(importsStore(text), `${file} imports addVersion from store.js`);
    }
    assert.doesNotMatch(text, /function\s+addVersion\b|const\s+addVersion\b/, `${file} has no copy of addVersion`);
  }
});

// The creators the call sites pass (P0 report 7.1): editor, takes, script edit, chat, storyboard, voice, AI scripts, auto-DM (plus the baked riso import, createdBy import).
const CREATORS = ['owner', 'user', 'system', 'takes', 'storyboard', 'fullai', 'auto-dm', 'claude', 'manual-editor', 'ai:gemini-3.5-flash', 'ai:openrouter/nemotron'];

test('whoever makes the version, the effects go with it (all creators except the baked ones)', () => {
  for (const createdBy of CREATORS) {
    const f = fixture();
    putTimeline(f.db, f.item.id, f.version.id, { status: 'approved', moves: [moveAt('mv_a', 'Point 3 begins', 18)] });
    const v2 = addVersion(f.db, f.item.id, { ...f.pkg, cardStyle: 'neo' }, { createdBy });
    assert.equal(timelineOf(f.db, v2.id)?.status, 'approved', createdBy);
  }
});
