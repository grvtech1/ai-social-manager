// App v5 P1B (PR B5): the Script screen's stylesheet. Every class the views draw has a rule, the page links it, the layout follows the
// approved mock (380px | 1fr, line row 26 46 1fr 150, 40x56 frames, hot line, chosen hook), and the 390 px phone layout exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromLooks } from '../public/v5/features/script/script.data.js';
import { scriptView } from '../public/v5/features/script/script.view.js';
import { OLD_QUIET, videoOf } from '../public/v5/features/script/versions.model.js';
import { WAYS_QUIET } from '../public/v5/features/script/ways.model.js';
import { TELL_QUIET } from '../public/v5/features/script/tell.model.js';
import { TWO_QUIET } from '../public/v5/features/script/two.model.js';

const DATA = JSON.parse(fs.readFileSync(new URL('./fixtures/v5-script-looks.json', import.meta.url), 'utf8')).data;
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const CSS = ['tokens', 'base', 'components', 'home', 'post', 'edit', 'script', 'line-edit', 'script-tries'].map((f) => strip(fs.readFileSync(new URL(`../public/v5/css/${f}.css`, import.meta.url), 'utf8'))).join('\n');
const SCRIPT = strip(fs.readFileSync(new URL('../public/v5/css/script.css', import.meta.url), 'utf8'));

const classesOf = (markup) => new Set([...String(markup).matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
const hasRule = (cls) => new RegExp(`\\.${cls.replace(/-/g, '\\-')}(?![\\w-])`).test(CSS);

const screens = () => {
  const ready = fromLooks(DATA, { approved: true, scheduled: false });
  const open = scriptView(ready, { menu: { lineId: ready.lines[1].lineId, active: 'screen' }, editLine: ready.lines[1].lineId, editText: 'x', editError: 'e', hookStep: 0, askStep: 'warn', planning: true, noteMessage: 'm', noteError: 'e', lineErrors: { [ready.lines[2].lineId]: 'x' }, hookMessage: 'm', hookError: 'e', askError: 'e', askBusy: true, undone: true }, { id: 'cnt_1' });
  const none = scriptView(fromLooks({ ...DATA, script: { state: 'none', error: null, jobId: null }, lines: [] }), { fixStep: 'warn', stateError: 'x' }, { id: 'cnt_1' });
  const phone = scriptView(fromLooks({ ...DATA, canWrite: false }), {}, { id: 'cnt_1' });
  // the pile of earlier versions spread out, one old script open with its question
  const versions = ['ver_fixture01', 'ver_1', 'ver_2'].map((id, i) => ({ id, version_no: 3 - i, created_by: ['owner', 'ai:x/y', 'system'][i], change_note: 'x', created_at: '2026-12-26T15:44:00.000Z' }));
  const video = videoOf({ item: { state: 'scripted' }, versions, approvals: [{ version_id: 'ver_1', decision: 'approved' }, { version_id: 'ver_2', decision: 'rejected' }] });
  const script = { id: 'ver_1', lines: [DATA.lines[0].narration, DATA.lines[1].narration.replace('Tasks', 'Actions'), 'Ek alag line thi yahan.'] };
  const old = (over) => scriptView(fromLooks(DATA, { video }), { old: { ...OLD_QUIET, open: true, id: 'ver_1', script, message: 'm', error: 'e', toEdit: true, ...over } }, { id: 'cnt_1' });
  // other ways for line 4: before he asks, why it cannot run, the wait, the answers with a question, what the last take did
  const plan = { canRun: true, calls: 2, notice: 'x', providers: [{ name: 'A1', eligible: true }, { name: 'B1', eligible: false, whyCode: 'no_key' }] };
  const run = { subject: { before: DATA.lines[3].narration }, entries: [{ label: 'A', outcome: 'ok', factProblems: 1, checks: ['fact', 'phrase → other'], preview: { narration: `${DATA.lines[3].narration} Aur ek baat.` } }, { label: 'B', outcome: 'ok', factProblems: 0, checks: [], preview: { narration: DATA.lines[3].narration } }, { label: 'C', outcome: 'failed', error: 'x' }] };
  const ways = (over) => scriptView(fromLooks(DATA, { video: videoOf({ item: { state: 'scripted' }, version: { package: { scenes: [{ id: 's3', visual: { type: 'media' } }] } } }) }), { ways: { ...WAYS_QUIET, line: 's4', plan, run, error: 'e', ...over } }, { id: 'cnt_1' });
  const asked = [...['loading', 'cannot', 'ready', 'writing', 'results', 'slow', 'failed', 'laptop'].map((phase) => ways({ phase })), ways({ phase: 'results', take: 'A', busy: true }), ways({ line: 's5', phase: 'results' }), ways({ line: null, done: { line: 's4', versionId: DATA.versionId, message: 'm', undo: true } })];
  // "What was wrong?" under a line: the question, its subject, the rules it suggests in each state
  const rule = (state) => ({ key: 'x', text: 'a rule', note: 'n', state, message: 'm' });
  const told = ['ask', 'sort', 'rules'].map((step) => scriptView(fromLooks(DATA, { video }), { tell: { ...TELL_QUIET, at: 's4', step, error: 'e', busy: true, rules: ['open', 'yes', 'no', 'had'].map(rule) } }, { id: 'cnt_1' }));
  // two new scripts beside his: every phase, and the sheets with a question
  const pair = { createdAt: '2026-12-26T15:44:00.000Z', entries: [{ label: 'A', outcome: 'ok', factProblems: 2, checks: ['phrase → other'], preview: { title: 't', lines: [DATA.lines[0].narration, `${DATA.lines[1].narration} Aur ek baat.`, 'Ek alag line thi yahan.'] } }, { label: 'B', outcome: 'failed', error: 'x' }] };
  const two = (over) => scriptView(fromLooks(DATA, { video }), { two: { ...TWO_QUIET, plan: { ...plan, extraCalls: 2 }, run: pair, error: 'e', message: 'm', ...over } }, { id: 'cnt_1' });
  const scripts = [...['', 'loading', 'cannot', 'ready', 'writing', 'results', 'slow', 'failed', 'laptop'].map((phase) => two({ phase })), two({ phase: 'results', take: 'A', busy: true })];
  return [open, none, phone, old({}), old({ step: 'warn', busy: 'back' }), old({ script: null, busy: 'look', error: '' }), ...asked, ...told, ...scripts];
};

test('every class the Script views draw has a rule in the v5 styles (nothing is left unstyled)', () => {
  const used = new Set(screens().flatMap((s) => [...classesOf(s)]));
  const frames = classesOf('<span class="fr none"></span><span class="frw"><small class="smp"></small></span><span class="fr txtcard"></span>');
  const missing = [...used, ...frames].filter((c) => !hasRule(c));
  assert.deepEqual(missing, []);
});

test('the page links script.css', () => {
  assert.match(fs.readFileSync(new URL('../public/v5/index.html', import.meta.url), 'utf8'), /<link rel="stylesheet" href="\/v5\/css\/script\.css">/);
});

test('every selector of script-tries.css starts with .script-page too', () => {
  const body = strip(fs.readFileSync(new URL('../public/v5/css/script-tries.css', import.meta.url), 'utf8')).replace(/@media[^{]*\{/g, '');
  const selectors = [...body.matchAll(/(^|[}\n])\s*([^{}@\n][^{}]*)\{/g)].flatMap((m) => m[2].split(',').map((s) => s.trim()).filter(Boolean));
  assert.ok(selectors.length > 40, `found the rules (${selectors.length})`);
  assert.deepEqual(selectors.filter((s) => !/^\.script-page\s/.test(s)), []);
});

test('the layout follows the approved mock', () => {
  assert.match(SCRIPT, /\.sgrid\s*\{[^}]*grid-template-columns:\s*380px minmax\(0,\s*1fr\)/);
  assert.match(SCRIPT, /\.ln\s*\{[^}]*grid-template-columns:\s*26px 46px minmax\(0,\s*1fr\) minmax\(150px,\s*max-content\)/);
  assert.match(SCRIPT, /\.lk \.fr\s*\{[^}]*width:\s*40px;[^}]*height:\s*56px/);
  assert.match(SCRIPT, /\.hk\.on\s*\{[^}]*border:\s*2\.5px solid var\(--ink\)/);
  assert.match(SCRIPT, /\.ln\.hot\s*\{[^}]*var\(--yellow\)/);
});

test('a 390 px phone layout: one column, the look block under the words, no horizontal overflow from the menu', () => {
  const phone = SCRIPT.slice(SCRIPT.indexOf('@media (max-width: 640px)'));
  assert.match(phone, /\.sgrid|\.script-page/);
  assert.match(SCRIPT, /@media \(max-width: 860px\)\s*\{\s*\.script-page \.sgrid\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(phone, /\.ln\s*\{[^}]*grid-template-columns:\s*22px minmax\(0,\s*1fr\)/);
  assert.match(SCRIPT, /\.lmenu\s*\{[^}]*max-width:\s*calc\(100vw - 32px\)/);
});

test('every selector of script.css starts with .script-page: the class names it shares with Home, Post and Edit (.lk, .fr, .tag, .ask ...) are not touched', () => {
  const selectors = [];
  const body = SCRIPT.replace(/@media[^{]*\{/g, '');
  for (const m of body.matchAll(/(^|[}\n])\s*([^{}@\n][^{}]*)\{/g)) selectors.push(...m[2].split(',').map((s) => s.trim()).filter(Boolean));
  assert.ok(selectors.length > 60, `found the rules (${selectors.length})`);
  assert.deepEqual(selectors.filter((s) => !/^\.script-page(\s|:|\.|$)/.test(s)), []);
});

test('this sheet has no violet or lilac, no inline-style leftovers and only colours from the tokens or the pale greys', () => {
  assert.doesNotMatch(SCRIPT, /lilac|violet|purple/i);
  assert.doesNotMatch(SCRIPT, /!important/);
  assert.doesNotMatch(SCRIPT, /\.t-text\b/, 'the Text card colour stays in components.css (yellow)');
  for (const s of screens()) assert.doesNotMatch(String(s), /style=/);
});
