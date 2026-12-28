// Before a press that starts the hearing, the page says where the sound goes and who then reads the words: "Write down its words" on Takes,
// "Add files" to a recording that is there, and "Hear it again" on Edit. The same sentences as "Find my words". Pure views and fake calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TRUTH } from '../public/v5/strings/en.record.truth.js';
import { takesModel } from '../public/v5/features/takes/takes.model.js';
import { bodyView } from '../public/v5/features/takes/takes.view.js';
import { whereView } from '../public/v5/features/add/add.view.js';
import { createNoWords } from '../public/v5/features/edit/nowords.route.js';

const { sound, words, change } = TRUTH.fresh;
const text = (markup) => String(markup).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, '\'').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim();
const says = (markup, line) => assert.ok(text(markup).includes(line), `"${line}" in: ${text(markup)}`);
const saysNot = (markup, ...lines) => { for (const line of lines) assert.ok(!text(markup).includes(line), `no "${line}" in: ${text(markup)}`); };

// ── Takes ─────────────────────────────────────────────────────────────────────

const quiet = { id: 'ast_a', name: 'a.mp4', url: '/files/uploads/a.mp4', proxyUrl: null, createdAt: '2026-12-20T10:00:00.000Z', seconds: 42, clipped: false, measured: true, transcript: null, exclude: [], unheard: null };
const heard = { ...quiet, transcript: { words: 5, source: 'Whisper', text: 'x' } };
const takesPage = (takes, over = {}, ui = {}, jobs = []) => bodyView(
  takesModel({ answer: { takes, total: takes.length, maxTakes: 30, plan: null, joined: null, jobs: {}, kaggle: true, offlineSpeech: false, ...over }, words: { lines: 0, takes: [] }, jobs, video: {}, changed: null }),
  { id: 'cnt_1', open: null, ask: null, busy: false, marking: null, said: null, ...ui },
);
const LAPTOP = { kaggle: false, offlineSpeech: true };

test('Takes, "Write down its words": where the sound goes and that Google\'s AI reads the words, also with the take open', () => {
  for (const ui of [{}, { open: 'ast_a' }]) {
    const here = takesPage([quiet], { ...LAPTOP, reader: 'google' }, ui);
    says(here, `${sound.pc} ${words.google}`);
    saysNot(here, 'This happens on your laptop.');
    says(takesPage([quiet], { reader: 'google' }, ui), `${sound.kaggle} ${words.google} ${change}`);
  }
});

test('Takes: no word about the words when no AI reads them, and none for a video with a script', () => {
  for (const reader of ['none', undefined]) saysNot(takesPage([quiet], { ...LAPTOP, reader }), words.google, words.here, words.none);
});

test('Takes: the question before a second hearing says the same, and so does the line about the work', () => {
  says(takesPage([heard], { ...LAPTOP, reader: 'google' }, { ask: { kind: 'hear', take: 'ast_a' } }), `${sound.pc} ${words.google}`);
  const running = takesPage([quiet], { reader: 'google', jobs: { transcribe: { status: 'running' } } });
  says(running, `${sound.kaggle} ${words.google}`);
  saysNot(running, change);
});

// ── Files added to a video that is there ──────────────────────────────────────

const truth = (over = {}) => ({ soundGoes: 'pc', rendersInCloud: false, voiceHeard: 'pc', voiceMakes: true, keys: { camera: 'pc|false', voice: 'pc|false|true' }, why: null, ...over });
const add = (over) => whereView({ fresh: false, truth: truth(over), known: true });

test('"Add files" to a recording: who reads the words of the new files', () => {
  says(add({ reader: 'google' }), `${TRUTH.cameraPc} ${words.google}`);
  says(add({ reader: 'here' }), words.here);
  for (const reader of ['none', undefined]) saysNot(add({ reader }), words.google, words.here, words.none);
  saysNot(add({ reader: 'google', soundGoes: 'nowhere', why: 'phone' }), words.google);
});

// ── "Hear it again" ───────────────────────────────────────────────────────────

const row = (takes) => createNoWords({ calls: {}, id: 'cnt_1', draw() {}, load() {}, reopen() {}, signal: new AbortController().signal,
  state: () => ({ raw: { takes: { withoutWords: { files: 2, without: [{ id: 'ast_a', name: 'a.mp4', why: 'It has no sound.' }] }, jobs: {}, takes: [], ...takes } } }) }).row();

test('"Hear it again": where the sound goes now and who reads the words, beside the button', () => {
  says(row({ kaggle: true, reader: 'google' }), `${sound.kaggle} ${words.google} ${change}`);
  says(row({ kaggle: false, reader: 'here' }), `${sound.pc} ${words.here}`);
  saysNot(row({ kaggle: false, reader: 'none' }), words.none);
});

test('while the app hears the file there is nothing to press, so nothing about where it goes', () => {
  saysNot(row({ kaggle: true, reader: 'google', jobs: { transcribe: { status: 'running' } } }), sound.kaggle);
});
