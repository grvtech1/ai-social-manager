// R5 P4: what the new chat files import and may never name, and the proof that with the switch OFF edit-chat.js is the code it was:
// the only lines added to it are the import and the branch that returns before anything else runs.
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/edit-chat-rewire-static.test.js
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const ROOT = path.join(import.meta.dirname, '..');
const file = (name) => path.join(ROOT, 'src', 'content', name);
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const importsOf = (f) => [...read(f).matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]).sort();
const codeOf = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');

const ALLOWED = {
  'edit-chat-commands.js': ['./edit-chat-takes.js', './story-plan.js'],
  'edit-chat-draft.js': ['../analytics/edit-learning.js', '../core/errors.js', '../core/util.js', '../research/evidence.js', '../scripting/storyboard.js', './edit-chat-commands.js', './edit-chat-takes.js', './edit-drafts.js', './edit-propose/context.js', './edit-propose/job.js', './edit-propose/policy.js', './presenter-actions.js', './story-plan.js'],
};

test('the direct imports of the two new files are exactly their allow-lists (presenter-actions only for editablePackage; no store, no queue; edit-chat.js is not imported back)', () => {
  for (const [name, allowed] of Object.entries(ALLOWED)) assert.deepEqual(importsOf(file(name)), allowed, name);
});

test('the draft path cannot save a version, apply the draft, render, join, approve, publish or queue anything itself', () => {
  const banned = /addVersion|saveAndRender|saveJoinedChange|applyEditorDraft|restoreEditorVersion|undoEditorDraft|redoEditorDraft|resetEditorDraft|prepareEditorCommand|commandEditorDraft\b|publish|approv|schedul|content_versions|content\.render|content\.preview|takes\.join|\benqueue\b|structuredCall|db\.run|\.run\(|INSERT|UPDATE|DELETE/;
  for (const name of Object.keys(ALLOWED)) {
    const code = codeOf(file(name));
    assert.ok(!banned.test(code), `${name}: ${code.match(banned)?.[0]}`);
  }
});

test('the batch is always written by the rules, against the revision read, and the propose job is queued only through requestProposal', () => {
  const code = codeOf(file('edit-chat-draft.js'));
  assert.deepEqual([...code.matchAll(/\b(editablePackage|saveAndRender|waitingFor|holdIfWaiting|setPresenter)\b/g)].map((m) => m[1]), ['editablePackage', 'editablePackage'], 'of presenter-actions only editablePackage (its import and its one call)');
  assert.match(code, /commandsEditorDraft\(db, contentId, \{ commands, by: 'rules', why, expectedRev: draft\.rev \}\)/);
  assert.equal([...code.matchAll(/\bcommandsEditorDraft\(/g)].length, 1, 'one write, in applyToDraft');
  assert.equal([...code.matchAll(/\brequestProposal\(/g)].length, 1);
});

const OLD_COMMIT = 'e516db2'; // the tip this phase started from
let before = null;
try {
  before = execFileSync('git', ['show', `${OLD_COMMIT}:src/content/edit-chat.js`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024 }).replace(/\r\n/g, '\n');
} catch { /* a clone without that commit: the identity proof below is skipped */ }

test('FLAG OFF IDENTITY: edit-chat.js differs from the code before this phase by the import, the one early return and the unchanged-plan answer (Dec 2026), and what keeps his spoken words here (his-words.js), nothing else', { skip: before === null && `git or commit ${OLD_COMMIT} is not available here` }, () => {
  const now = read(file('edit-chat.js')).split('\n');
  const was = before.split('\n');
  assert.deepEqual(now.filter((line) => !was.includes(line)), [
    "import { assertUnchanged, editablePackage, noteChange, samePlan, saveAndRender } from './presenter-actions.js';",
    "import { chatToDraft } from './edit-chat-draft.js';",
    "import { askedCheck, assertSameWords, saidPackage, sameTakesCheck } from './his-words.js';",
    '  if (samePlan(pkg, next)) return { changed, errors, saved: { unchanged: true } };', // Picture plan: a chat request that changes nothing takes back no approval
    'export async function chatChange({ db, secrets, settings, settingsNow = () => settings, contentId, asked = null, text, jobId = null, log = () => {}, call = structuredCall, capture = capturePageAsset, listModels }) {',
    '  assertSameWords(db, contentId, asked?.versionId);',
    '  // R5 P4: with the switch on, the request goes into the editor draft or becomes a proposal: no version, no render (edit-chat-draft.js).',
    '  if (settings.aiEdit?.proposals === true) return chatToDraft({ db, settings, contentId, request, asked, parseRequest });',
    '    const asAsked = askedCheck({ db, contentId, asked, settings, settingsNow, heard: true });',
    '    asAsked();',
    '    const sameTakes = sameTakesCheck(db, contentId);',
    '    const { system, user } = chatPrompts(saidPackage(db, contentId, pkg), request);',
    "    const res = await call({ db, secrets, settings: ai.settings, task: 'edit_chat', system, user, schema: opsSchema, schemaName: 'edit-chat.v1', jobId, contentId, check: () => { asAsked(); sameTakes(); } });",
  ]);
  assert.deepEqual(was.filter((line) => !now.includes(line)), [
    "import { assertUnchanged, editablePackage, noteChange, saveAndRender } from './presenter-actions.js';",
    'export async function chatChange({ db, secrets, settings, contentId, text, jobId = null, log = () => {}, call = structuredCall, capture = capturePageAsset, listModels }) {',
    '    const { system, user } = chatPrompts(pkg, request);',
    "    const res = await call({ db, secrets, settings: ai.settings, task: 'edit_chat', system, user, schema: opsSchema, schemaName: 'edit-chat.v1', jobId, contentId });",
  ], 'only the import line of the old file changed');
  assert.equal(now.length, was.length + 9, 'nine lines added, none moved out');
  const branch = now.findIndex((l) => l.includes('chatToDraft({'));
  const guard = now.findIndex((l) => l.includes('request.length < 3'));
  const firstWork = now.findIndex((l, i) => i > guard && l.includes('editablePackage(db, contentId)') && l.includes('const pkg'));
  assert.ok(guard < branch && branch < firstWork, 'the branch is after the length check and before anything the old chat does');
});
