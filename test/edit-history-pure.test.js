// edit-history.js is pure: the command log (commands_json) as data in, data out. No database, clock or randomness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/core/errors.js';
import {
  AUTHORS, MAX_BATCH, MAX_DRAFT_BYTES, MAX_HISTORY, MAX_WHY, appendEntries, batchEntry, checkBatch, checkEntries, cleanWhy,
  failedAt, fitBytes, groupSteps, historyItems, moveCursor, stepDetail,
} from '../src/content/edit-history.js';
import { diffProjects } from '../src/content/edit-diff/index.js';
import { afterCommands, baseContext, baseProject } from './edit-diff-helpers.js';

const AT = '2026-11-24T10:00:00.000Z';
const proj = (tag) => ({ package: { tag } });
// A plain (old-format) entry whose snapshots are labelled so a test can tell which one it got.
const plain = (n, type = 'style.set') => ({ command: { type, cardStyle: 'blue' }, before: proj(`s${n}`), after: proj(`s${n + 1}`), at: AT });
// A batch as the plan stores it: ONE entry, first command, first before, last after, batch { id, commands, kinds }.
const oneBatch = (id, n, size, by = 'ai') => {
  const commands = Array.from({ length: size }, (_, i) => ({ type: 'style.set', cardStyle: ['blue', 'pink', 'neo'][i % 3] }));
  return { command: commands[0], before: proj(`s${n}`), after: proj(`s${n + size}`), at: AT, by, batch: { id, commands, kinds: commands.map((c) => c.type) } };
};
// A batch as the first build of this phase stored it: N plain entries sharing a batch id (no batch.commands).
const legacyRun = (id, n, size, by = 'ai') => Array.from({ length: size }, (_, i) => ({ ...plain(n + i), by, batch: { id } }));
const entryCommand = (e) => e.command.type;

test('constants: today\'s limits are kept and a batch is at most the plan\'s 12 items', () => {
  assert.equal(MAX_HISTORY, 60);
  assert.equal(MAX_DRAFT_BYTES, 8 * 1024 * 1024);
  assert.equal(MAX_BATCH, 12);
  assert.equal(MAX_WHY, 160);
  assert.deepEqual([...AUTHORS], ['owner', 'rules', 'ai']);
});

test('cleanWhy: no markup, no control characters, one line, at most 160 characters', () => {
  assert.equal(cleanWhy(undefined), null);
  assert.equal(cleanWhy(null), null);
  assert.equal(cleanWhy('   '), null);
  assert.equal(cleanWhy('repeated word'), 'repeated word');
  assert.equal(cleanWhy('<img src=x onerror=alert(1)>cut the slip'), 'cut the slip');
  assert.equal(cleanWhy('<script>alert(1)</script>fix <b>spelling</b>'), 'alert(1) fix spelling');
  assert.equal(cleanWhy('a < b and c > d'), 'a b and c d');
  assert.equal(cleanWhy('unclosed <script src=x'), 'unclosed script src=x');
  assert.equal(cleanWhy('line one\nline\ttwo\u0000\u007f  end'), 'line one line two end');
  assert.equal(cleanWhy('x'.repeat(500)).length, MAX_WHY);
  assert.equal([...cleanWhy('\u{1F600}'.repeat(300))].length, MAX_WHY, 'cut by characters, never in the middle of one');
  assert.equal(cleanWhy('&lt;b&gt; stays text'), '&lt;b&gt; stays text', 'entities are left alone: the page escapes text itself');
  for (const bad of [42, {}, ['a'], true]) assert.throws(() => cleanWhy(bad), (e) => e.status === 422 && /plain text/.test(e.message));
});

test('cleanWhy: bidi overrides and zero-width characters are removed, and a reason with nothing left is null', () => {
  assert.equal(cleanWhy('\u202egnp.exe\u202c'), 'gnp.exe', 'the right-to-left override cannot reverse what he reads');
  for (const mark of ['\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069', '\u200e', '\u200f', '\u061c']) assert.equal(cleanWhy(`a${mark}b`), 'ab', `U+${mark.codePointAt(0).toString(16)}`);
  for (const zero of ['\u200b', '\u200c', '\u200d', '\u2060', '\ufeff', '\u180e']) assert.equal(cleanWhy(`ig${zero}nore`), 'ignore', `U+${zero.codePointAt(0).toString(16)}`);
  assert.equal(cleanWhy('\u202e\u200b\u2066 \ufeff\u202c'), null, 'nothing visible is left');
  assert.equal(cleanWhy('\u202e <b></b> \u200b'), null);
  assert.equal(cleanWhy('cut  \u200b  slip'), 'cut slip', 'invisible characters do not leave a double space');
  assert.equal([...cleanWhy(`${'x'.repeat(100)}${'\u200b'.repeat(100)}${'y'.repeat(100)}`)].length, MAX_WHY, 'the cap counts what is left');
  assert.equal(cleanWhy('x'.repeat(100) + '\u202e'.repeat(500)), 'x'.repeat(100));
});

test('groupSteps: every entry is a step, and a batch is one entry', () => {
  assert.deepEqual(groupSteps([]), []);
  assert.deepEqual(groupSteps([plain(0), plain(1)]), [{ id: null, start: 0, end: 1 }, { id: null, start: 1, end: 2 }]);
  const log = [plain(0), oneBatch('b1', 1, 3), oneBatch('b1', 4, 2), plain(6)];
  assert.deepEqual(groupSteps(log).map(({ start, end }) => [start, end]), [[0, 1], [1, 2], [2, 3], [3, 4]], 'even the same id twice never merges entries that carry their commands');
});

test('groupSteps (legacy read): a run of neighbours sharing a batch id and having no batch.commands is one step', () => {
  const log = [plain(0), ...legacyRun('b1', 1, 3), ...legacyRun('b2', 4, 2), plain(6), ...legacyRun('b1', 7, 1)];
  assert.deepEqual(groupSteps(log).map(({ start, end }) => [start, end]), [[0, 1], [1, 4], [4, 6], [6, 7], [7, 8]]);
  assert.equal(groupSteps(log).length, 5, 'the same id again after another entry is a new step: only neighbours group');
});

test('groupSteps: a batch id that is not a non-empty string means a plain entry', () => {
  const odd = [{ ...plain(0), batch: { id: 7 } }, { ...plain(1), batch: {} }, { ...plain(2), batch: null }, { ...plain(3), batch: { id: '' } }];
  assert.equal(groupSteps(odd).length, 4);
});

test('moveCursor on plain entries is exactly the old one-step undo and redo', () => {
  const log = [plain(0), plain(1), plain(2)];
  assert.deepEqual(moveCursor(log, 3, -1), { cursor: 2, project: log[2].before });
  assert.deepEqual(moveCursor(log, 1, -1), { cursor: 0, project: log[0].before });
  assert.deepEqual(moveCursor(log, 0, 1), { cursor: 1, project: log[0].after });
  assert.deepEqual(moveCursor(log, 2, 1), { cursor: 3, project: log[2].after });
  assert.equal(moveCursor(log, 0, -1), null);
  assert.equal(moveCursor(log, 3, 1), null);
  assert.equal(moveCursor([], 0, -1), null);
  assert.equal(moveCursor([], 0, 1), null);
});

test('moveCursor: a batch is one entry, so undo and redo move over it like over any entry', () => {
  const log = [plain(0), oneBatch('b', 1, 4), plain(5)];
  assert.deepEqual(moveCursor(log, 3, -1), { cursor: 2, project: log[2].before });
  assert.deepEqual(moveCursor(log, 2, -1), { cursor: 1, project: log[1].before }, 'undo gives the project before the whole batch');
  assert.deepEqual(moveCursor(log, 1, 1), { cursor: 2, project: log[1].after }, 'redo gives the project after the whole batch');
  assert.deepEqual(moveCursor(log, 1, -1), { cursor: 0, project: log[0].before });
});

test('moveCursor (legacy read): a run of entries sharing a batch id is one step in both directions', () => {
  const log = [plain(0), ...legacyRun('b', 1, 4), plain(5)];
  assert.deepEqual(moveCursor(log, 6, -1), { cursor: 5, project: log[5].before });
  assert.deepEqual(moveCursor(log, 5, -1), { cursor: 1, project: log[1].before }, 'undo jumps over all four entries');
  assert.deepEqual(moveCursor(log, 1, 1), { cursor: 5, project: log[4].after }, 'redo lands after the last entry of the batch');
});

test('moveCursor (legacy read): a cursor inside a run undoes to its start and redoes to its end', () => {
  const log = [plain(0), ...legacyRun('b', 1, 4), plain(5)];
  assert.deepEqual(moveCursor(log, 3, -1), { cursor: 1, project: log[1].before });
  assert.deepEqual(moveCursor(log, 3, 1), { cursor: 5, project: log[4].after });
});

test('appendEntries: a new step drops the redo branch, never mutates, and keeps the old entries before it', () => {
  const log = [plain(0), oneBatch('b', 1, 3), plain(4)];
  const frozen = Object.freeze([...log]);
  const added = [oneBatch('c', 5, 2)];
  const next = appendEntries(frozen, 2, added);
  assert.equal(next.length, 3);
  assert.deepEqual(next.slice(0, 2), log.slice(0, 2), 'the entry after the cursor (the redo branch) is gone');
  assert.deepEqual(next.slice(2), added);
  assert.equal(frozen.length, 3);
  assert.deepEqual(appendEntries([], 0, [plain(0)]).map(entryCommand), ['style.set']);
});

test('appendEntries: over 60 entries the oldest whole steps go; one plain entry at a time is today\'s slice(-60)', () => {
  const sixty = Array.from({ length: 60 }, (_, i) => plain(i));
  const next = appendEntries(sixty, 60, [plain(60)]);
  assert.equal(next.length, 60);
  assert.deepEqual(next, [...sixty.slice(1), plain(60)]);
});

test('appendEntries: a batch takes one slot of the 60: the oldest entry goes, whatever it is', () => {
  const old = [oneBatch('old', 0, 12), ...Array.from({ length: 59 }, (_, i) => plain(20 + i))];
  assert.equal(old.length, 60);
  const next = appendEntries(old, 60, [oneBatch('new', 100, 12)]);
  assert.equal(next.length, 60);
  assert.ok(next.every((e) => e.batch?.id !== 'old'));
  assert.equal(next.at(-1).batch.id, 'new');
  assert.equal(appendEntries(old.slice(0, 59), 59, [oneBatch('new', 100, 12)]).length, 60, 'under the limit nothing goes');
});

test('appendEntries (legacy read): a run of entries sharing a batch id is never cut in half by the 60-entry limit', () => {
  const old = [...legacyRun('old', 0, 6), ...Array.from({ length: 52 }, (_, i) => plain(10 + i))];
  assert.equal(old.length, 58);
  const next = appendEntries(old, 58, legacyRun('new', 100, 4));
  assert.equal(next.length, 56, 'the whole 6-entry run went, not 2 entries of it');
  assert.ok(next.every((e) => e.batch?.id !== 'old'));
  assert.deepEqual(next.slice(-4).map((e) => e.batch.id), ['new', 'new', 'new', 'new']);
});

test('appendEntries: the newest step always stays', () => {
  const huge = legacyRun('big', 0, MAX_HISTORY + 5);
  assert.equal(appendEntries([], 0, huge).length, MAX_HISTORY + 5, 'one step cannot be dropped to make room for itself');
});

test('fitBytes: nothing changes when the log fits; otherwise the oldest whole steps go, never the newest', () => {
  const pad = (n) => ({ package: { pad: 'x'.repeat(n) } });
  const heavy = (id, n) => ({ ...plain(n), before: pad(1000), after: pad(1000), batch: { id } });
  const log = [heavy('a', 0), heavy('a', 1), heavy('b', 2), heavy('b', 3), heavy('c', 4)];
  // A saved log is "[" + entries joined by "," + "]": each entry costs its own bytes plus one comma, plus one byte for the brackets.
  const one = Buffer.byteLength(JSON.stringify(log[0])) + 1;
  assert.deepEqual(fitBytes(log, 100), log);
  assert.deepEqual(fitBytes(log, MAX_DRAFT_BYTES - 5 * one - 1), log, 'exactly at the limit still fits');
  assert.equal(fitBytes(log, MAX_DRAFT_BYTES - 5 * one).length < 5, true, 'one byte over drops a step');
  const tight = fitBytes(log, MAX_DRAFT_BYTES - 3 * one - 1);
  assert.deepEqual(tight.map((e) => e.batch.id), ['b', 'b', 'c'], 'step a (2 entries) went whole');
  const alone = fitBytes(log, MAX_DRAFT_BYTES - 1);
  assert.deepEqual(alone.map((e) => e.batch.id), ['c'], 'only the newest step is left, even if it still does not fit');
  assert.deepEqual(fitBytes([], 10), []);
});

test('fitBytes is pinned to the real saved size: project + commands_json of exactly 8 MB fits, one byte more drops the oldest whole batch (multi-byte text)', () => {
  // The oracle is not entryBytes: it is what is really written, project_json + JSON.stringify(log), compared by persist() with MAX_DRAFT_BYTES.
  const saved = (entries) => Buffer.byteLength(JSON.stringify(entries));
  const heavy = (id, n, text) => ({ ...oneBatch(id, n, 3), before: { package: { text } }, after: { package: { text: `${text}!` } }, why: `${text.slice(0, 5)} é日😀` });
  const [a, b, c] = [heavy('a', 0, 'é日😀'.repeat(2000)), heavy('b', 10, 'ü€x'.repeat(1500)), heavy('c', 20, '😀😀ab'.repeat(900))];
  assert.notEqual(saved([a]), JSON.stringify([a]).length, 'the text really is multi-byte');
  const room = (entries) => MAX_DRAFT_BYTES - saved(entries); // the largest project that still fits next to this log
  const log = [a, b, c];
  assert.deepEqual(fitBytes(log, room(log)), log, 'exactly 8 MB: nothing goes');
  assert.deepEqual(fitBytes(log, room(log) + 1).map((e) => e.batch.id), ['b', 'c'], 'one byte more: the oldest whole batch goes, and only it');
  assert.deepEqual(fitBytes([b, c], room([b, c])), [b, c]);
  assert.deepEqual(fitBytes(log, room([b, c])).map((e) => e.batch.id), ['b', 'c']);
  assert.deepEqual(fitBytes(log, room([b, c]) + 1).map((e) => e.batch.id), ['c']);
  for (const extra of [0, 1, 2, 50000]) {
    const kept = fitBytes(log, room(log) + extra);
    assert.ok(room(log) + extra + saved(kept) <= MAX_DRAFT_BYTES || kept.length === 1, `+${extra}: the kept log really fits`);
  }
  assert.deepEqual(fitBytes([c], room([c]) + 10).map((e) => e.batch.id), ['c'], 'the newest stays even when it does not fit');
  assert.deepEqual(fitBytes([], room([])), [], 'the empty log is "[]": two bytes');
  assert.equal(saved([]), 2);
});

test('historyItems: old entries read as the owner, with no reason, and keep type, at, applied', () => {
  const log = [plain(0, 'captions.set'), plain(1, 'style.set'), plain(2, 'music.set')];
  assert.deepEqual(historyItems(log, 2), [
    { type: 'captions.set', at: AT, applied: true, by: 'owner', why: null, commandKinds: ['captions.set'] },
    { type: 'style.set', at: AT, applied: true, by: 'owner', why: null, commandKinds: ['style.set'] },
    { type: 'music.set', at: AT, applied: false, by: 'owner', why: null, commandKinds: ['music.set'] },
  ]);
  assert.deepEqual(historyItems([], 0), []);
});

test('historyItems: a batch is one item whose type is its first command and whose commandKinds list every command', () => {
  const kinds = ['pace.set', 'music.set', 'captions.set'];
  const entry = { ...plain(0, 'pace.set'), by: 'ai', why: 'tidy up', batch: { id: 'b', commands: kinds.map((type) => ({ type })), kinds } };
  const items = historyItems([plain(9, 'style.set'), entry], 2);
  assert.equal(items.length, 2);
  assert.deepEqual(items[1], { type: 'pace.set', at: AT, applied: true, by: 'ai', why: 'tidy up', commandKinds: kinds });
  assert.equal(historyItems([entry], 0)[0].applied, false);
  assert.equal(historyItems([entry], 1)[0].applied, true);
});

test('historyItems: stored kinds that are not a list of strings fall back to the entry\'s own command; at most 12 are shown', () => {
  const withKinds = (kinds) => ({ ...plain(0, 'pace.set'), batch: { id: 'b', commands: [], kinds } });
  for (const bad of [null, 'pace.set', [], [1, 2], ['a', 5], { 0: 'a' }]) assert.deepEqual(historyItems([withKinds(bad)], 1)[0].commandKinds, ['pace.set'], JSON.stringify(bad));
  assert.equal(historyItems([withKinds(Array.from({ length: 40 }, () => 'style.set'))], 1)[0].commandKinds.length, MAX_BATCH);
});

test('historyItems (legacy read): a run of entries sharing a batch id is one item listing each command', () => {
  const entries = ['pace.set', 'music.set', 'captions.set'].map((type, i) => ({ ...plain(i, type), by: 'ai', why: 'tidy up', batch: { id: 'b' } }));
  const items = historyItems([plain(9, 'style.set'), ...entries], 4);
  assert.equal(items.length, 2);
  assert.deepEqual(items[1], { type: 'pace.set', at: AT, applied: true, by: 'ai', why: 'tidy up', commandKinds: ['pace.set', 'music.set', 'captions.set'] });
  assert.equal(historyItems(entries, 2)[0].applied, false, 'a run counts as applied only when all of it is');
  assert.equal(historyItems(entries, 3)[0].applied, true);
});

test('historyItems never refuses a log for its new fields: odd by, why and batch values are read safely', () => {
  const odd = [
    { ...plain(0), by: 'root', why: '<b>x</b>', batch: 'nope' },
    { ...plain(1), by: 5, why: 99 },
    { ...plain(2), why: 'y'.repeat(900) },
  ];
  const items = historyItems(odd, 3);
  assert.deepEqual(items.map((i) => i.by), ['owner', 'owner', 'owner']);
  assert.deepEqual(items.map((i) => i.why), ['x', null, 'y'.repeat(MAX_WHY)]);
  assert.equal(items.length, 3);
  assert.doesNotThrow(() => checkEntries(odd));
});

test('historyItems does no diff work: it never reads the snapshots', () => {
  const log = [{ command: { type: 'style.set', cardStyle: 'blue' }, before: null, after: null, at: AT }];
  assert.doesNotThrow(() => historyItems(log, 1));
  assert.deepEqual(Object.keys(historyItems(log, 1)[0]), ['type', 'at', 'applied', 'by', 'why', 'commandKinds']);
});

test('checkEntries is the old decode check, entry by entry', () => {
  assert.doesNotThrow(() => checkEntries([]));
  assert.doesNotThrow(() => checkEntries([{ command: { type: 'style.set', cardStyle: 'neo' }, before: { package: {} }, after: { package: {} }, at: AT }]));
  const good = { command: { type: 'style.set', cardStyle: 'neo' }, before: { package: {} }, after: { package: {} }, at: AT };
  assert.throws(() => checkEntries([{ ...good, before: {} }]), /invalid history/);
  assert.throws(() => checkEntries([{ ...good, after: null }]), /invalid history/);
  assert.throws(() => checkEntries([{ ...good, at: 5 }]), /invalid history/);
  assert.throws(() => checkEntries([null]), /invalid history/);
  assert.throws(() => checkEntries([{ ...good, command: { type: 'style.set', cardStyle: 'purple' } }]), (e) => e.status === 422);
  assert.throws(() => checkEntries([{ ...good, command: { type: 'batch', commands: [] } }]), (e) => e.status === 422, 'only the 24 command kinds are entries');
});

test('checkBatch: 1 to 12 commands, a known author, a clean reason; every command is parsed by the editor schema', () => {
  const ok = checkBatch({ commands: [{ type: 'style.set', cardStyle: 'neo' }], by: 'ai', why: '<i>hi</i>' });
  assert.deepEqual(ok, { commands: [{ type: 'style.set', cardStyle: 'neo' }], by: 'ai', why: 'hi' });
  assert.equal(checkBatch({ commands: [{ type: 'style.set', cardStyle: 'neo' }], by: 'rules' }).why, null);
  const twelve = Array.from({ length: MAX_BATCH }, () => ({ type: 'style.set', cardStyle: 'neo' }));
  assert.equal(checkBatch({ commands: twelve, by: 'owner' }).commands.length, MAX_BATCH);
  for (const commands of [[], [...twelve, twelve[0]], null, undefined, 'x', {}]) assert.throws(() => checkBatch({ commands, by: 'ai' }), (e) => e.status === 422 && /between 1 and 12/.test(e.message));
  for (const by of [undefined, '', 'admin', 'AI', 7]) assert.throws(() => checkBatch({ commands: twelve.slice(0, 1), by }), (e) => e.status === 422 && /owner, rules or ai/.test(e.message));
  assert.throws(() => checkBatch({ commands: twelve.slice(0, 1), by: 'ai', why: 5 }), (e) => e.status === 422);
  assert.throws(() => checkBatch(undefined), (e) => e.status === 422);
});

test('checkBatch names the failing command: number, of how many, and the zero-based index in details', () => {
  const commands = [{ type: 'style.set', cardStyle: 'neo' }, { type: 'style.set', cardStyle: 'blue' }, { type: 'style.set', cardStyle: 'purple' }];
  assert.throws(() => checkBatch({ commands, by: 'ai' }), (e) => e instanceof AppError && e.status === 422 && /^Command 3 of 3 failed: /.test(e.message) && e.details.commandIndex === 2 && Array.isArray(e.details.cause));
});

test('checkBatch refuses scene.clip and asset.relink up front: they need a file check made by the server, one command at a time', () => {
  const neo = { type: 'style.set', cardStyle: 'neo' };
  const clip = { type: 'scene.clip', sceneId: 'p2', clipStart: 1 };
  const relink = { type: 'asset.relink', assetId: 'ast_a', replacementAssetId: 'ast_b' };
  const refused = (e, place, total) => e instanceof AppError && e.status === 422 && e.details.commandIndex === place - 1
    && e.message === `Command ${place} of ${total} failed: A change that needs its file checked (trim a clip or relink a file) cannot be part of a batch. Send it on its own.`;
  assert.throws(() => checkBatch({ commands: [neo, relink], by: 'ai' }), (e) => refused(e, 2, 2));
  assert.throws(() => checkBatch({ commands: [clip], by: 'ai' }), (e) => refused(e, 1, 1));
  assert.throws(() => checkBatch({ commands: [neo, neo, clip, relink], by: 'rules' }), (e) => refused(e, 3, 4), 'the first one is named');
  assert.throws(() => checkBatch({ commands: [neo, { ...clip, extra: 1 }], by: 'ai' }), (e) => /^Command 2 of 2 failed/.test(e.message) && !/cannot be part of a batch/.test(e.message), 'a malformed one is reported by the schema first');
});

test('failedAt keeps the error\'s code, status and hint and adds the position; other errors pass through', () => {
  const original = new AppError('not_found', 'Point not found', { status: 404, hint: 'try again' });
  const wrapped = failedAt(1, 4, original);
  assert.ok(wrapped instanceof AppError);
  assert.equal(wrapped.message, 'Command 2 of 4 failed: Point not found');
  assert.equal(wrapped.code, 'not_found');
  assert.equal(wrapped.status, 404);
  assert.equal(wrapped.hint, 'try again');
  assert.deepEqual(wrapped.details, { commandIndex: 1, cause: null });
  const internal = new TypeError('boom');
  assert.equal(failedAt(0, 1, internal), internal);
});

test('batchEntry: ONE entry: the first command, the first before, the last after, and the batch with every command and kind', () => {
  const steps = [
    { command: { type: 'style.set', cardStyle: 'neo' }, before: proj('a'), after: proj('b') },
    { command: { type: 'music.set', volumeDb: -20 }, before: proj('b'), after: proj('c') },
    { command: { type: 'pace.set', speed: 1.02 }, before: proj('c'), after: proj('d') },
  ];
  const entry = batchEntry(steps, { by: 'ai', why: 'because', at: AT, batchId: 'bat_1' });
  assert.deepEqual(entry, {
    command: steps[0].command, before: proj('a'), after: proj('d'), at: AT, by: 'ai', why: 'because',
    batch: { id: 'bat_1', commands: steps.map((s) => s.command), kinds: ['style.set', 'music.set', 'pace.set'] },
  });
  assert.equal('why' in batchEntry(steps, { by: 'rules', why: null, at: AT, batchId: 'b' }), false, 'no reason, no key');
  assert.doesNotThrow(() => checkEntries([entry]), 'the old decode check accepts the entry: it reads command, before, after and at only');
  assert.equal(batchEntry(steps.slice(0, 1), { by: 'owner', why: null, at: AT, batchId: 'b' }).batch.kinds.length, 1, 'a batch of one is still a batch');
});

test('batchEntry never changes its input', () => {
  const steps = Object.freeze([Object.freeze({ command: Object.freeze({ type: 'style.set', cardStyle: 'neo' }), before: proj('a'), after: proj('b') })]);
  const entry = batchEntry(steps, { by: 'ai', why: null, at: AT, batchId: 'b' });
  assert.deepEqual(entry.batch.commands, [steps[0].command], 'frozen inputs: any write would have thrown');
});

test('stepDetail: the summary is the P1 diff between the first before and the last after of the step', () => {
  const start = baseProject();
  const mid = afterCommands(start, { type: 'pace.set', speed: 1.03 });
  const end = afterCommands(mid, { type: 'music.set', volumeDb: -30 });
  const entries = [batchEntry([
    { command: { type: 'pace.set', speed: 1.03 }, before: start, after: mid },
    { command: { type: 'music.set', volumeDb: -30 }, before: mid, after: end },
  ], { by: 'ai', why: 'calmer', at: AT, batchId: 'b' })];
  const detail = stepDetail([plain(0), ...entries], 1, 2, {});
  assert.equal(detail.index, 1);
  assert.deepEqual({ ...detail, summary: undefined }, { index: 1, type: 'pace.set', at: AT, applied: true, by: 'ai', why: 'calmer', commandKinds: ['pace.set', 'music.set'], summary: undefined });
  assert.deepEqual(detail.summary.items, diffProjects(start, end, {}));
  assert.deepEqual(detail.summary.kinds, { timing: 1, audio: 1 });
  assert.equal(detail.summary.total, 2);
});

test('stepDetail: a step that changed nothing in the end has an empty summary; a bad index is null', () => {
  const start = baseProject();
  const up = afterCommands(start, { type: 'music.set', volumeDb: -30 });
  const entries = [batchEntry([
    { command: { type: 'music.set', volumeDb: -30 }, before: start, after: up },
    { command: { type: 'music.set', volumeDb: -20 }, before: up, after: start },
  ], { by: 'owner', why: null, at: AT, batchId: 'b' })];
  assert.deepEqual(stepDetail(entries, 0, 1, {}).summary, { total: 0, kinds: {}, items: [] });
  for (const i of [-1, 1, 99, 0.5, NaN]) assert.equal(stepDetail(entries, i, 1, {}), null);
});

test('stepDetail: a render context with a point the step\'s before no longer has is left out instead of refused', () => {
  const base = baseProject();
  const removed = afterCommands(base, { type: 'point.remove', sceneId: 's3' });
  const slower = afterCommands(removed, { type: 'pace.set', speed: 1.03 });
  const late = [{ command: { type: 'pace.set', speed: 1.03 }, before: removed, after: slower, at: AT }];
  const detail = stepDetail(late, 0, 1, baseContext());
  assert.ok(detail.summary.total >= 1);
  assert.ok(detail.summary.items.every((i) => i.oldRange == null && i.newRange == null), 'no render clock for this step');
  assert.deepEqual(detail.summary.items, diffProjects(removed, slower, {}), 'the same as a diff without the render points');
  const early = [{ command: { type: 'point.remove', sceneId: 's3' }, before: base, after: removed, at: AT }];
  assert.ok(stepDetail(early, 0, 1, baseContext()).summary.items.some((i) => i.oldRange), 'a step made on the base project keeps the render clock');
  assert.throws(() => stepDetail([{ ...late[0], before: { package: {} } }], 0, 1, baseContext()), (e) => e.status === 422 && /not a valid editor project/.test(e.message), 'a damaged snapshot still gets its own clear error');
});

test('stepDetail never changes its input', () => {
  const start = baseProject();
  const end = afterCommands(start, { type: 'music.set', volumeDb: -30 });
  const entries = Object.freeze([batchEntry([{ command: { type: 'music.set', volumeDb: -30 }, before: start, after: end }], { by: 'ai', why: null, at: AT, batchId: 'b' })]);
  const copy = structuredClone(entries);
  stepDetail(entries, 0, 1, {});
  assert.deepEqual(entries, copy);
});
