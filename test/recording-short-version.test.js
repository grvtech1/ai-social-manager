// The short version in the package of a recording (takePlan.short) and the one command that goes between it and the full one: lines.decision
// with `short`. Going back to the full version brings back exactly what the short one took out. Made-up words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings } from './helpers.js';
import { makeFirstEdit } from '../src/content/first-edit-make.js';
import { placeholderPackage } from '../src/content/recording-package.js';
import { applyEditorCommand } from '../src/content/edit-project.js';
import { withoutEmptyPoints } from '../src/content/empty-points.js';
import { settleMarks } from '../src/content/story-plan.js';
import { validatePackage } from '../src/content/package-schema.js';
import { withDelivery } from '../src/content/delivery.js';
import { DRIP, DRIP_ANSWER } from './short-version-fixture.js';

const RATE = { seconds: 28, pause: 1, speed: 1 };
function made({ answer = DRIP_ANSWER, rate = RATE, takes = DRIP } = {}) {
  const { next } = makeFirstEdit({ pkg: placeholderPackage({ title: 'The tap', language: 'hinglish', settings: defaultSettings() }), takes, answer, rate });
  const checked = validatePackage(withDelivery(next));
  assert.ok(checked.ok, JSON.stringify(checked.issues?.slice(0, 3)));
  return checked.value;
}
const run = (pkg, ...commands) => commands.reduce((p, c) => applyEditorCommand({ package: p }, c, {}).project.package, pkg);
const decide = (lineIds, decision, more = {}) => ({ type: 'lines.decision', lineIds, decision, ...more });
const kept = (pkg) => pkg.takePlan.lines.filter((l) => l.status === 'kept').map((l) => l.id);
const outOf = (pkg) => pkg.takePlan.short.out.map((o) => o.lineId);
const PKG = made();

test('the full version is what is made; the short one names the lines it leaves out', () => {
  assert.equal(PKG.takePlan.short.cut, undefined);
  const out = outOf(PKG);
  assert.ok(out.length >= 5 && out.every((id) => kept(PKG).includes(id)), 'each of them is in the video now');
  const text = new Map(PKG.takePlan.lines.map((l) => [l.id, l.text]));
  assert.ok(PKG.takePlan.short.out.some((o) => o.once && /Shop wala/.test(text.get(o.lineId))));
});

test('one command takes the short one, one brings the full one back, and his own cut and the questions stay as they were', () => {
  const his = kept(PKG).find((id) => !outOf(PKG).includes(id) && id !== kept(PKG)[0]);
  const cut = run(PKG, decide([his], 'drop'));
  const short = run(cut, decide(outOf(PKG), 'drop', { short: true }));
  assert.deepEqual(short.takePlan.short.cut.map((c) => c.lineId), outOf(PKG));
  assert.deepEqual(kept(short), kept(cut).filter((id) => !outOf(PKG).includes(id)));
  assert.deepEqual(short.takePlan.marks, PKG.takePlan.marks, 'nothing is answered by it');
  const full = run(short, decide(short.takePlan.short.cut.map((c) => c.lineId), null, { short: true }));
  assert.deepEqual(kept(full), kept(cut));
  assert.deepEqual([full.takePlan.short, full.takePlan.marks], [PKG.takePlan.short, PKG.takePlan.marks]);
});

test('a line he puts back stays in when he goes to Full and to Short again; all of them put back at once is only the full version', () => {
  const short = run(PKG, decide(outOf(PKG), 'drop', { short: true }));
  const [his, ...rest] = outOf(PKG);
  const back = run(short, { type: 'line.decision', lineId: his, decision: null });
  const again = run(back, decide(rest, null, { short: true }));
  assert.deepEqual(outOf(again), rest);
  assert.ok(kept(run(again, decide(outOf(again), 'drop', { short: true }))).includes(his));
  assert.deepEqual(outOf(run(short, decide(outOf(PKG), null))), outOf(PKG));
  const one = run(PKG, decide(outOf(PKG).slice(0, 1), 'drop', { short: true }));
  assert.deepEqual(outOf(run(one, decide([his], null))), rest);
});

test('a line he puts back or cuts himself is no longer the short version\'s', () => {
  const short = run(PKG, decide(outOf(PKG), 'drop', { short: true }));
  const [first, second] = outOf(PKG);
  assert.ok(!run(short, { type: 'line.decision', lineId: first, decision: null }).takePlan.short.cut.some((c) => c.lineId === first));
  assert.ok(!run(short, decide([second], 'drop')).takePlan.short.cut.some((c) => c.lineId === second));
});

test('a point that is empty in the short version leaves with its lines, which are still found by their new names', () => {
  const short = run(PKG, decide(outOf(PKG), 'drop', { short: true }));
  const words = (pkg) => { const at = new Map(pkg.takePlan.lines.map((l) => [l.id, l.text])); return [pkg.takePlan.short.out, pkg.takePlan.short.cut].map((list) => list.map((x) => at.get(x.lineId))); };
  const gone = PKG.scenes[1].id;
  const emptied = run(short, decide(short.takePlan.lines.filter((l) => l.sceneId === gone && l.status === 'kept').map((l) => l.id), 'drop'));
  const saved = withoutEmptyPoints(emptied);
  assert.ok(saved.scenes.length < PKG.scenes.length);
  assert.deepEqual(words(saved), words(emptied));
});

test('a line whose words changed is no longer part of it; without any it is gone', () => {
  const changed = { ...PKG, takePlan: { ...PKG.takePlan, lines: PKG.takePlan.lines.map((l) => (l.id === outOf(PKG)[0] ? { ...l, text: 'Kuch aur.' } : l)) } };
  assert.deepEqual(outOf(settleMarks(PKG, changed)), outOf(PKG).slice(1));
  const all = { ...PKG, takePlan: { ...PKG.takePlan, lines: PKG.takePlan.lines.map((l) => ({ ...l, text: 'Kuch aur.' })) } };
  assert.equal(settleMarks(PKG, all).takePlan.short, undefined);
});

test('longer than a post may be: it opens on the short version, and the full one is one command away', () => {
  const slow = DRIP.map((t) => ({ ...t, words: t.words.map((w) => ({ ...w, start: w.start * 5, end: w.end * 5 })) }));
  const pkg = made({ takes: slow, rate: { ...RATE, seconds: 110 } });
  const { short } = pkg.takePlan;
  assert.deepEqual(short.cut.map((c) => c.lineId), short.out.map((o) => o.lineId));
  assert.ok(short.cut.every((c) => !kept(pkg).includes(c.lineId)));
  assert.ok(pkg.scenes.every((s) => pkg.takePlan.lines.some((l) => l.sceneId === s.id && l.status === 'kept')), 'every point says something');
  const full = run(pkg, decide(short.cut.map((c) => c.lineId), null, { short: true }));
  assert.equal(kept(full).length, kept(PKG).length);
});

test('an answer with no good short version says so; the rules alone say nothing of one', () => {
  assert.deepEqual(made({ answer: DRIP_ANSWER.map((a, i) => ({ ...a, short: i === 0 })) }).takePlan.short, { none: true });
  assert.equal(made({ answer: null }).takePlan.short, undefined);
});
