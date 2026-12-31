// R5 P3b: what the new files import directly, and what their code must never name. A static test cannot follow imports to
// the bottom (the editor module reaches the version store anyway), so it checks (a) the direct imports against an
// allow-list per file and (b) that the propose path has no way to write a version, queue a render, apply or publish.
// The runtime side of the same promise (0 versions, 0 jobs, no audit row of kind apply) is in the run and accept tests.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-propose-job-static.test.js
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const SRC = path.join(import.meta.dirname, '..', 'src');
const DIR = path.join(SRC, 'content', 'edit-propose');
const file = (...parts) => path.join(SRC, ...parts);
const read = (f) => fs.readFileSync(f, 'utf8');
const importsOf = (f) => [...read(f).matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]).sort();
/** The code without // lines and block comments. */
const codeOf = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

/** The names an import clause brings in: '*' for a namespace, 'default' for a default import, '' for a bare `import 'x'`, else each imported name (the left of `as`). */
function namesOf(clause) {
  const braces = clause.match(/\{([^}]*)\}/);
  const named = braces ? braces[1].split(',').map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean) : [];
  const rest = clause.replace(/\{[^}]*\}/, '').replace(/,/g, ' ').trim();
  return [...(clause === '' ? [''] : []), ...(rest.startsWith('*') ? ['*'] : rest ? ['default'] : []), ...named];
}
/** { 'module path': [names] } for every import statement of a source text (comments already removed), names sorted. */
function importedNames(code) {
  return Object.fromEntries([...code.matchAll(/^import\s*(?:([^'";]*?)\s*from\s*)?['"]([^'"]+)['"]/gm)].map((m) => [m[2], namesOf((m[1] ?? '').trim()).sort()]));
}
const BANNED = ['addVersion', 'commandEditorDraft', 'commandsEditorDraft', 'applyEditorDraft', 'restoreEditorVersion', 'undoEditorDraft', 'redoEditorDraft', 'resetEditorDraft', 'prepareEditorCommand', 'publish', 'approv', 'schedul', 'content_versions', 'db\\.run', 'db\\.exec', 'db\\.audit', '\\.run\\(', 'INSERT', 'UPDATE', 'DELETE'];
/** The first banned name in a code text (the names in `except` are allowed for that file), or undefined. */
const bannedIn = (code, except = []) => code.match(new RegExp(BANNED.filter((b) => !except.includes(b)).join('|')))?.[0];

const JOB_SIDE = { 'propose.js': file('content', 'edit-propose', 'propose.js'), 'context.js': file('content', 'edit-propose', 'context.js'), 'job.js': file('content', 'edit-propose', 'job.js'), 'accept.js': file('content', 'edit-propose', 'accept.js') };
const ROUTE = file('web', 'api-editor-propose.js');

const ALLOWED = {
  'propose.js': ['../../ai/edit-ai.js', '../../ai/llm.js', '../../core/errors.js', '../../core/util.js', '../edit-drafts.js', '../his-words.js', '../store.js', './context.js', './inputs.js', './job.js', './policy.js', './prompt.js', './validate.js', 'zod'],
  'context.js': ['../../core/errors.js', '../../core/util.js', '../../media/transcript.js', '../caption-lines.js', '../edit-drafts.js', '../editor-preview.js', '../his-words.js', '../store.js'],
  'job.js': ['../../core/errors.js', '../../jobs/queue.js', '../asked-shape.js', '../edit-drafts.js', '../his-words.js', './context.js', './policy.js', 'zod'],
  'accept.js': ['../../core/errors.js', '../../core/util.js', '../../jobs/queue.js', '../edit-diff/index.js', '../edit-drafts.js', '../edit-history-context.js', '../edit-history.js', './context.js', './inputs.js', './job.js', './policy.js', './text.js', './validate.js', 'zod'],
};

test('(a) the direct imports of the job-side files are exactly their allow-lists', () => {
  for (const [name, f] of Object.entries(JOB_SIDE)) assert.deepEqual(importsOf(f), ALLOWED[name], name);
  assert.deepEqual(importsOf(ROUTE), ['../ai/edit-ai.js', '../content/caption-anchor-context.js', '../content/edit-drafts.js', '../content/edit-propose/accept.js', '../content/edit-propose/context.js', '../content/edit-propose/job.js', '../content/edit-propose/policy.js', '../content/his-words.js', '../content/store.js', './http.js']);
});

// The names, not only the paths: a path list cannot see that `commandsEditorDraft` became `commandsEditorDraft, recoverDrafts`.
const ALLOWED_NAMES = {
  'propose.js': { 'zod': ['z'], '../../ai/edit-ai.js': ['editAiSettings'], '../../ai/llm.js': ['structuredCall'], '../../core/errors.js': ['conflict'], '../../core/util.js': ['sha256'], '../edit-drafts.js': ['draftAsIs', 'getEditorDraft'], '../his-words.js': ['askedNow', 'asksOfHisWords', 'assertSamePolicy', 'assertSameReader', 'sameAnswers'], '../store.js': ['currentVersion'], './context.js': ['proposalContext'], './inputs.js': ['buildInputs'], './job.js': ['aiFailed', 'assertEnabled', 'filesChanged', 'fitResult', 'noKey', 'refused', 'stale'], './policy.js': ['refusalFor'], './prompt.js': ['buildPrompt'], './validate.js': ['validateProposal'] },
  'context.js': { '../../core/errors.js': ['conflict'], '../../core/util.js': ['parseJson'], '../../media/transcript.js': ['savedTranscript'], '../caption-lines.js': ['captionLinesFor'], '../edit-drafts.js': ['assertMovableRecording', 'trimTakeWords'], '../editor-preview.js': ['editorCaptions'], '../his-words.js': ['asksOfHisWords', 'exactWords', 'holdsHisWords'], '../store.js': ['currentVersion', 'latestRender'] },
  'job.js': { 'zod': ['z'], '../../core/errors.js': ['AppError', 'invalid'], '../../jobs/queue.js': ['enqueue'], '../asked-shape.js': ['filesShape', 'markShape'], '../edit-drafts.js': ['getEditorDraft'], '../his-words.js': ['askedNow', 'asksOfHisWords', 'assertSameReader', 'sameAnswers'], './context.js': ['baseFacts'], './policy.js': ['REQUEST_MAX', 'REQUEST_MIN', 'refusalFor'] },
  'accept.js': { 'zod': ['z'], '../../core/errors.js': ['invalid', 'notFound'], '../../core/util.js': ['canonicalJson', 'parseJson', 'sha256'], '../../jobs/queue.js': ['getJob'], '../edit-diff/index.js': ['diffProjects'], '../edit-drafts.js': ['commandsEditorDraft', 'getEditorDraft'], '../edit-history-context.js': ['historyContext'], '../edit-history.js': ['fitContext'], './context.js': ['proposalContext'], './inputs.js': ['shownCues'], './job.js': ['JOB_TYPE', 'assertEnabled', 'noLongerFits', 'notReady', 'parseBody', 'refused', 'stale', 'unreadable', 'used'], './policy.js': ['DIFF_MAX_RESULT_BYTES', 'MAX_ITEMS', 'REASON_MAX', 'REPLY_MAX', 'REQUEST_MAX', 'refusalFor'], './text.js': ['plainStrings', 'plainText'], './validate.js': ['projectAfter', 'validateProposal', 'wordsOut'] },
  'api-editor-propose.js': { './http.js': ['ok', 'readJson'], '../ai/edit-ai.js': ['editAiSettings'], '../content/edit-propose/context.js': ['baseFacts'], '../content/edit-propose/policy.js': ['REFUSAL', 'refusalFor'], '../content/caption-anchor-context.js': ['forScreen'], '../content/edit-propose/accept.js': ['acceptBody', 'acceptProposal', 'proposalView', 'skipBody', 'skipProposal'], '../content/edit-propose/job.js': ['assertEnabled', 'parseBody', 'proposeBody', 'requestProposal'], '../content/his-words.js': ['askedNow', 'readerNow'], '../content/edit-drafts.js': ['draftAsIs'], '../content/store.js': ['currentVersion'] },
};

test('(a) the NAMES each job-side file imports are exactly its allow-list: no extra name from an allowed module, no namespace, default, bare, dynamic or require import', () => {
  for (const [name, f] of [...Object.entries(JOB_SIDE), ['api-editor-propose.js', ROUTE]]) {
    const code = codeOf(f);
    assert.deepEqual(importedNames(code), Object.fromEntries(Object.entries(ALLOWED_NAMES[name]).map(([spec, names]) => [spec, [...names].sort()])), name);
    assert.ok(!/\bimport\s*\(|\brequire\s*\(/.test(code), `${name}: dynamic import or require`);
  }
});

test('(a) the import scanner sees what it should (so the test above cannot go quiet)', () => {
  const sample = ["import { a, b as c } from './x.js';", "import * as ns from './y.js';", "import def, { d } from './z.js';", "import './side.js';", 'import {', '  m,', '  n,', "} from './multi.js';"].join('\n');
  assert.deepEqual(importedNames(sample), { './x.js': ['a', 'b'], './y.js': ['*'], './z.js': ['d', 'default'], './side.js': [''], './multi.js': ['m', 'n'] });
});

test('(a) no file of the pure core imports the database, the queue or the editor store (the P3a promise stands next to the job files)', () => {
  const pure = fs.readdirSync(DIR).filter((n) => n.endsWith('.js') && !(n in JOB_SIDE));
  assert.ok(pure.length >= 9);
  for (const name of pure) {
    for (const spec of importsOf(path.join(DIR, name))) assert.ok(!/queue|store|edit-drafts|llm|presenter|publish|db\//.test(spec), `${name} imports ${spec}`);
  }
});

test('(b) the propose path (job body, context, job file) cannot apply, version, approve, publish, queue a render or write a row', () => {
  for (const name of ['propose.js', 'context.js', 'job.js']) assert.equal(bannedIn(codeOf(JOB_SIDE[name])), undefined, name);
});

test('(b) accept.js is scanned with the same banned names, except the two things it exists to do: the atomic batch and its two audit rows', () => {
  assert.equal(bannedIn(codeOf(JOB_SIDE['accept.js']), ['commandsEditorDraft', 'db\\.audit']), undefined);
  assert.equal(bannedIn("import { applyEditorDraft } from '../edit-drafts.js';", ['commandsEditorDraft', 'db\\.audit']), 'applyEditorDraft', 'the scan would see it');
  assert.equal(bannedIn('db.audit(x); commandsEditorDraft(db)', ['commandsEditorDraft', 'db\\.audit']), undefined, 'and lets its own two things through');
});

test('(b) enqueue is called in one place only (job.js), and only for the propose job type', () => {
  const all = [...Object.values(JOB_SIDE), ROUTE];
  for (const f of all) {
    const calls = [...codeOf(f).matchAll(/\benqueue\(([^)]*)/g)].map((m) => m[1]);
    if (path.basename(f) === 'job.js') {
      assert.equal(calls.length, 1);
      assert.match(calls[0], /^db, \{ type: JOB_TYPE,/);
    } else assert.equal(calls.length, 0, path.basename(f));
  }
  assert.ok(!/content\.(render|preview)|takes\.join|voice\.candidates\.join/.test(codeOf(JOB_SIDE['job.js'])), 'no render, preview or join job is named in job.js');
});

test('(b) accept.js has ONE way to change the draft, the editor\'s atomic batch, as the AI; it cannot version, apply, publish, queue or undo', () => {
  const code = codeOf(JOB_SIDE['accept.js']);
  assert.equal([...code.matchAll(/\bcommandsEditorDraft\(/g)].length, 1);
  assert.match(code, /by: 'ai'/);
  assert.ok(!/addVersion|applyEditorDraft|restoreEditorVersion|commandEditorDraft|undoEditorDraft|redoEditorDraft|resetEditorDraft|prepareEditorCommand|publish|approv|enqueue|db\.exec|content_versions|INSERT|UPDATE|DELETE/.test(code), code.match(/addVersion|applyEditorDraft|restoreEditorVersion|commandEditorDraft|publish|approv|enqueue|INSERT|UPDATE|DELETE/)?.[0]);
  assert.deepEqual([...code.matchAll(/db\.(run|audit)\(/g)].map((m) => m[0]).sort(), ['db.audit(', 'db.audit('], 'its only writes are the two audit rows (accept, skip)');
});

test('(b) the route file only reads the body and calls the job-side functions: no database write, no queue, no editor change', () => {
  const code = codeOf(ROUTE);
  assert.ok(!/addVersion|commandEditorDraft|commandsEditorDraft|applyEditorDraft|restoreEditorVersion|publish|approv|enqueue|db\.run|db\.exec|db\.audit|INSERT|UPDATE|DELETE/.test(code), code.match(/addVersion|commandsEditorDraft|applyEditorDraft|publish|approv|enqueue|db\.run|INSERT|UPDATE|DELETE/)?.[0]);
  assert.equal([...code.matchAll(/router\.(get|post)\(/g)].length, 4);
});

test('the handler, the server and nothing else import the job-side files', () => {
  const importers = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.js') && /edit-propose\/(propose|accept|context|job)\.js|api-editor-propose\.js/.test(read(full).replace(/\\/g, '/'))) importers.push(path.relative(SRC, full).replace(/\\/g, '/'));
  });
  walk(SRC);
  // content/edit-chat-draft.js (R5 P4): the AI Edit chat asks for suggestions through requestProposal and checks the version with baseFacts.
  assert.deepEqual(importers.sort(), ['content/edit-chat-draft.js', 'jobs/handlers.js', 'server.js', 'web/api-editor-propose.js']);
});

test('the AI Edit chat, the learning ledger and the UI are as before: the new job is not read by the ledger', () => {
  assert.ok(!/edit_propose|edit-propose/.test(read(file('content', 'edit-chat.js'))));
  assert.ok(!/edit_propose|edit-propose/.test(read(file('learning', 'ledger.js'))));
  assert.ok(!/edit_propose|edit-propose/.test(read(file('web', 'api-storyboard.js'))));
});
