// Shared builders for the R5 P3b tests (test/edit-propose-job-*.test.js): a video with an open draft, a take with measured
// words, caption cues, a fake free-AI call that records what it was sent, and row counters. No network, no real AI.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { getEditorDraft } from '../src/content/edit-drafts.js';
import { paths } from '../src/config.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { JOB_TYPE, aboutNow } from '../src/content/edit-propose/job.js';
import { proposeEdits } from '../src/content/edit-propose/propose.js';
import { askedNow } from '../src/content/his-words.js';
import { claimNext, complete, enqueue } from '../src/jobs/queue.js';
import { nowIso } from '../src/core/util.js';
import { TAKE_ID, item, makeCues, makeProject, makeWords } from './edit-propose-fixture.js';

export const SECRET_KEY = 'gm-SECRET-CANARY-9f3a';
export const fakeSecrets = { has: (name) => name === 'gemini_api_key', get: async () => SECRET_KEY };
export const noGeminiKey = { has: () => false, get: async () => null };

/** Valid suggestions on the fixture video (alias form, as the model writes them). */
export const GOOD = {
  cut: item({ type: 'take.exclude', takeId: 't1', firstWord: 25, lastWord: 26 }, 'The word matlab is said twice'),
  pace: item({ type: 'pace.set', speed: 1.03 }, 'A little faster keeps people watching'),
  music: item({ type: 'music.set', volumeDb: -30 }, 'Music is too loud under the voice'),
  caption: item({ type: 'caption.override', cueIndex: 0, text: 'Gemini is the free AI' }, 'Spelling of Gemini'),
  layout: item({ type: 'scene.layout', sceneId: 'p4', layout: 'face' }, 'Only his face is needed on this point'),
  move: item({ type: 'point.move', sceneId: 'p3', toIndex: 1 }, 'The second point explains the first'), // the editor refuses a move while the project holds custom caption times: use withCues: false
};
export const answer = (...items) => ({ items, reply: 'Here are some changes.' });

/** The fixture's package cut point by point (no sentences): its captions are the render's own. */
export const byPoint = ({ takePlan: { engine: _engine, lines: _lines, ...takePlan }, ...pkg }) => ({ ...pkg, takePlan });

/** One content item with a saved version (`createdBy`), a take of 120 measured words, 8 caption cues and an open draft. */
export function jobFixture({ createdBy = 'owner', proposals = true, aiPatch = {}, withCues = true, patch = (pkg) => pkg } = {}) {
  const db = freshDb('edit-propose-job');
  const settings = settingsFor(db, { aiEdit: { proposals, ...aiPatch } });
  const content = createContentItem(db, { title: 'Suggest fixture', series: 'ai-in-30', pillar: 'tutorial' });
  const base = makeProject().package;
  const cues = makeCues().map((cue, i) => ({ id: `c${i}`, ...cue }));
  const pkg = patch(withCues ? { ...base, editSettings: { ...base.editSettings, captions: { cues } } } : base);
  const version = addVersion(db, content.id, pkg, { createdBy });
  const meta = { takeLook: { seconds: 60 }, transcript: { source: 'fixture', method: 'manual', clock: 'file', words: makeWords() } };
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, content_id, created_at, meta_json) VALUES (?, 'take_video', ?, ?, 'h', 'user_upload', 'owned', ?, ?, ?)", TAKE_ID, 'take.mp4', 'take.mp4', content.id, nowIso(), JSON.stringify(meta));
  getEditorDraft(db, content.id); // the editor was opened: its draft row exists
  return { db, settings, content, version, secrets: fakeSecrets, contentId: content.id };
}

/** The settings as they are now, after a patch. */
export const withSettings = (f, patch) => settingsFor(f.db, patch);

/** A stand-in for structuredCall: answers `reply` (a value or a function of the call) and keeps every call it was sent. */
export function mockAi(reply, { provider = 'gemini', model = 'gemini-test' } = {}) {
  const calls = [];
  const call = async (args) => {
    calls.push(args);
    const data = typeof reply === 'function' ? await reply(args, calls.length) : reply;
    return { data, provider, model, cached: false, usd: 0 };
  };
  return { call, calls };
}

/** A stand-in that throws `error` instead of answering. */
export function failingAi(error) {
  const calls = [];
  return { call: async (args) => { calls.push(args); throw error; }, calls };
}

/** What the page says of the edit it shows, read from the tables: a draft that was never opened begins with number 0. */
export function shown(f) {
  const { v } = f.db.get('SELECT current_version_id AS v FROM content_items WHERE id = ?', f.contentId);
  const draft = f.db.get('SELECT base_version_id, rev FROM edit_drafts WHERE content_id = ?', f.contentId);
  const { reader, files, takes } = askedNow(f.db, settingsFor(f.db), f.contentId);
  return { baseVersionId: draft?.base_version_id ?? v, draftRev: draft?.rev ?? 0, reader, files, takes };
}

/** The arguments of a propose job for fixture `f`. */
export const runArgs = (f, ai, extra = {}) => ({ db: f.db, secrets: f.secrets, settings: settingsFor(f.db), contentId: f.contentId, about: { ...aboutNow(f.db, extra.settings ?? settingsFor(f.db), f.contentId), told: true }, request: 'cut the slips in point 2 and fix caption spelling', jobId: 'job_test', aiCall: ai.call, ...extra });

/**
 * A finished propose job for fixture `f`, made the way the worker makes one: queued, claimed, run with a fake AI that answers
 * `items`, completed with the result. Returns { jobId, result, ai }.
 */
export async function storeProposal(f, items, { request = 'cut the slips in point 2 and fix caption spelling', reply } = {}) {
  const job = enqueue(f.db, { type: JOB_TYPE, payload: { contentId: f.contentId, request }, maxAttempts: 1 });
  claimNext(f.db, 'test-worker', 60_000);
  const ai = mockAi(reply ?? answer(...items));
  const result = await proposeEdits(runArgs(f, ai, { jobId: job.id, request }));
  complete(f.db, job.id, result);
  return { jobId: job.id, result, ai };
}

/** The same commands applied one by one with the editor's pure function and the contexts the editor gives them: the oracle for "equals the dry run". */
export function applyByHand(project, commands, { words = makeWords(), cues = makeCues(), duration = null, captionSource = 'project' } = {}) {
  const contexts = { 'words.cut': { takeWords: words }, 'caption.override': { cues, duration, captionSource } };
  return commands.reduce((current, command) => applyEditorCommand(current, command, contexts[command.type] ?? {}).project, project);
}

/** A succeeded render of 41.5 s with a captions file (two cues) for a fixture made with withCues: false; returns the cues as the editor reads them. */
export function addSrtRender(f) {
  const dir = path.join(paths.media, f.contentId, 'captions');
  fs.mkdirSync(dir, { recursive: true });
  const srt = path.join(dir, 'captions.srt');
  fs.writeFileSync(srt, ['1', '00:00:01,000 --> 00:00:02,200', 'Gemni is the free AI', '', '2', '00:00:02,600 --> 00:00:03,800', 'it costs 20 dollars a month', ''].join('\n'));
  f.db.run("INSERT INTO renders (id, content_id, version_id, status, duration_s, srt_path, created_at) VALUES ('rnd_srt', ?, ?, 'succeeded', 41.5, ?, ?)", f.contentId, f.version.id, srt, nowIso());
  return [{ start: 1, end: 2.2, text: 'Gemni is the free AI' }, { start: 2.6, end: 3.8, text: 'it costs 20 dollars a month' }];
}

/** Replace what a finished job stored (the tampering a hand on the database file could do). */
export function tamper(db, jobId, change) {
  const stored = JSON.parse(db.get('SELECT result_json FROM jobs WHERE id = ?', jobId).result_json);
  db.run('UPDATE jobs SET result_json = ? WHERE id = ?', JSON.stringify(change(stored)), jobId);
}

/** Row counters that must not move when only a suggestion is asked for. */
export function counts(db, contentId) {
  const n = (sql, ...params) => db.get(sql, ...params).n;
  const row = db.get('SELECT state, current_version_id, approved_version_id FROM content_items WHERE id = ?', contentId);
  return {
    versions: n('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', contentId),
    renders: n('SELECT COUNT(*) AS n FROM renders WHERE content_id = ?', contentId),
    otherJobs: n("SELECT COUNT(*) AS n FROM jobs WHERE type != 'content.edit_propose'"),
    approvals: n('SELECT COUNT(*) AS n FROM approvals WHERE content_id = ?', contentId),
    editorAudit: n("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'editor.%'"),
    rev: db.get('SELECT rev, cursor FROM edit_drafts WHERE content_id = ?', contentId),
    state: row.state, current: row.current_version_id, approved: row.approved_version_id,
  };
}

/** Everything the request handlers of a router do, called like the server does: ({ status, data, error }). */
export async function callRoute(router, method, pathname, body) {
  const route = router.match(method, pathname);
  if (!route) return { status: 'no-route' };
  let status; let payload;
  const res = { writeHead(code) { status = code; }, end(value) { payload = JSON.parse(value); } };
  const req = Readable.from(body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
  req.viaPhone = false;
  try {
    await route.handler(req, res, route.params, new URL('http://127.0.0.1'));
  } catch (error) {
    return { status: error.status ?? 500, error };
  }
  return { status, data: payload.data };
}
