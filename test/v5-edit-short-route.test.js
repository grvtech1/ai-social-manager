// The two versions of one recording on the real Edit route (stand-in page and server of v5-edit-route-kit.js, which runs the real commands):
// the tabs, one press on Short and back, Undo, his own cut, and what is said without an answer of the free AI. Made-up talk only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ID, open, fakeVideo } from './v5-edit-route-kit.js';
import { editorTakes, takesAnswer } from './v5-edit-first-fixture.js';
import { DRIP } from './short-version-fixture.js';
import { STRINGS } from '../public/v5/strings/en.js';
import { FIRST } from '../public/v5/strings/en.first.js';
import { slipView } from '../public/v5/features/edit/first.view.js';
import { BAD_ANSWER, ONE_TAKE, dripPackage } from './v5-edit-short-fixture.js';

const E = STRINGS.edit;
const PKG = dripPackage();
const openDrip = (t, over = {}) => open(t, { editorTakes: editorTakes(DRIP), pkg: PKG, video: fakeVideo(), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(DRIP) }, ...over });
const plain = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const slip = (page) => plain(page.shown('#e-first'));
const keptOf = (pkg) => pkg.takePlan.lines.filter((l) => l.status === 'kept').map((l) => l.id);
const kept = (page) => keptOf(page.truth());
const OUT = PKG.takePlan.short.out.map((o) => o.lineId);
const ONCE = PKG.takePlan.short.out.filter((o) => o.once).length;
const openTab = (page) => [...page.shown('#e-first').matchAll(/data-first="version:(\w+)" aria-pressed="true"/g)].map((m) => m[1]);

test('it opens on the full version, and says what the short one leaves out before he presses', async (t) => {
  const page = await openDrip(t);
  assert.deepEqual(openTab(page), ['full']);
  assert.match(slip(page), /^First edit Short about \d:\d\d Full (about )?\d:\d\d /);
  assert.match(slip(page), new RegExp(`${keptOf(PKG).length} of 18 lines\\. The short one leaves out ${OUT.length} more\\. You said ${ONCE} of them only once\\.`));
});

test('a short version he should look at says so beside its tab', async (t) => {
  const page = await openDrip(t, { pkg: { ...PKG, takePlan: { ...PKG.takePlan, short: { ...PKG.takePlan.short, check: 'early' } } } });
  assert.ok(slip(page).includes(FIRST.shortCheck.early));
});

test('"Show the line" goes to it: in the text while it is in the video, among what is out while it is not', async (t) => {
  const at = OUT.at(-1);
  const page = await openDrip(t, { pkg: { ...PKG, takePlan: { ...PKG.takePlan, short: { ...PKG.takePlan.short, check: 'left', at } } } });
  const doc = () => page.shown('#e-doc');
  const text = PKG.takePlan.lines.find((l) => l.id === at).text.split(' ').slice(0, 2).join(' ');
  const chosen = () => plain(/<p class="ln[^"]* focus".*?<\/p>/s.exec(doc())?.[0] ?? '');
  assert.ok(!chosen().includes(text));
  await page.click({ first: `see:${at}` });
  assert.ok(chosen().includes(text), 'the sentence is chosen in the text');
  await page.click({ first: 'version:short' });
  assert.ok(!doc().includes(`<p data-lineid="${at}"`));
  await page.click({ first: `see:${at}` });
  assert.ok(doc().includes(`<p data-lineid="${at}"`), 'its place among what is out stands open');
  assert.equal(page.writes.length, 1, 'looking changes nothing');
  await page.click({ tab: 'inserts' });
  assert.ok(!doc().includes(text));
  await page.click({ first: `see:${at}` });
  assert.ok(doc().includes(text), 'also from a tab that does not show every line');
});

test('one press on Short is one request and one step; nothing is asked there, and each line it left out says why', async (t) => {
  const page = await openDrip(t);
  await page.click({ first: 'version:short' });
  assert.deepEqual(page.writes.map((w) => [w.path.split('/').pop(), w.body.command?.type, w.body.command?.short]), [['command', 'lines.decision', true]]);
  assert.deepEqual(kept(page), keptOf(PKG).filter((id) => !OUT.includes(id)));
  assert.deepEqual(openTab(page), ['short']);
  assert.match(slip(page), new RegExp(`The short version: ${OUT.length} lines out\\. ${kept(page).length} of 18 lines\\. ${ONCE} of the lines that are out you said only once\\..* Undo ${FIRST.shortCheck.unknown}$`));
  assert.equal(page.shown('#e-first').includes('data-ask'), false);
  const place = /data-first="(open:[^"]+)"/.exec(page.shown('#e-doc'));
  await page.click({ first: place[1] });
  assert.match(plain(page.shown('#e-doc')), /not needed for the short one/);
  assert.doesNotMatch(plain(page.shown('#e-doc')), /cut by you/);
  await page.click({ first: 'undo' });
  assert.deepEqual([kept(page), openTab(page)], [keptOf(PKG), ['full']]);
});

test('a line of the short version that Full asks about is asked in Full only, and is still asked when he comes back', async (t) => {
  const stays = keptOf(PKG).find((id) => !OUT.includes(id));
  const page = await openDrip(t, { pkg: { ...PKG, takePlan: { ...PKG.takePlan, marks: [{ lineId: stays, ask: 'side' }] } } });
  const asks = () => page.shown('#e-first').includes('data-ask="side"');
  assert.equal(asks(), true);
  await page.click({ first: 'version:short' });
  assert.equal(asks(), false);
  await page.click({ first: 'version:full' });
  assert.equal(asks(), true);
});

test('back to Full puts back what Short took out, not the line he cut himself; the open tab does nothing', async (t) => {
  const page = await openDrip(t);
  await page.click({ first: 'version:full' });
  assert.equal(page.writes.length, 0);
  await page.click({ first: 'version:short' });
  const his = page.truth().takePlan.lines.findIndex((l) => l.id === kept(page)[2]);
  const { applyEditorCommand } = await import('../src/content/edit-project.js');
  const cut = applyEditorCommand({ package: page.truth() }, { type: 'lines.decision', lineIds: [page.truth().takePlan.lines[his].id], decision: 'drop' }, {}).project.package;
  const next = await openDrip(t, { pkg: cut });
  assert.deepEqual(openTab(next), ['short']);
  await next.click({ first: 'version:full' });
  assert.deepEqual(kept(next), keptOf(PKG).filter((id) => id !== cut.takePlan.lines[his].id));
  assert.match(slip(next), new RegExp(`The full version: ${OUT.length} lines back in\\.`));
});

test('longer than the app may post: it opens on Short', async (t) => {
  const pkg = { ...PKG, takePlan: { ...PKG.takePlan } };
  const { applyEditorCommand } = await import('../src/content/edit-project.js');
  const page = await openDrip(t, { pkg: applyEditorCommand({ package: pkg }, { type: 'lines.decision', lineIds: OUT, decision: 'drop', short: true }, {}).project.package });
  assert.deepEqual(openTab(page), ['short']);
  assert.match(slip(page), /^First edit Short (about )?\d:\d\d Full about \d:\d\d \d+ of 18 lines\./);
});

test('an answer that fails the checks: only the full version, and one line says so', async (t) => {
  const page = await openDrip(t, { pkg: dripPackage({ answer: BAD_ANSWER }) });
  assert.deepEqual(openTab(page), []);
  assert.match(slip(page), /The AI found no good short version this time\. This is the full one\./);
  const again = await openDrip(t, { pkg: dripPackage({ answer: BAD_ANSWER }), editorExtra: { firstEdit: { takes: 2, ai: 'google', short: true } } });
  assert.match(slip(again), /This is the full one\..*Only your words go there\. Make a short version/, 'and he may ask again');
});

test('asked again, one message at a time: not "no good short version" beside what the second press says', () => {
  const m = { before: 60, now: 50, takes: 2, versions: { none: true }, questions: [], out: { n: 0, mine: 0, parts: 0, pauses: 0, hear: 0, ks: [] } };
  const says = (ask) => ['found no good short version', 'gave no clear answer', 'is reading your words', 'could not'].filter((text) => plain(String(slipView(m, { ask: { ai: 'google', making: false, error: '', note: '', ...ask } }))).includes(text));
  assert.deepEqual(says({}), ['found no good short version']);
  assert.deepEqual(says({ note: FIRST.shortNoAnswer }), ['gave no clear answer']);
  assert.deepEqual(says({ making: true }), ['is reading your words']);
  assert.deepEqual(says({ error: 'It could not be made.' }), ['could not']);
});

test('one long take of which nothing was cut, made by rules: only what a short version needs, never the offer of a first edit from "all 1 takes"', async (t) => {
  const pkg = dripPackage({ answer: null, takes: ONE_TAKE });
  assert.equal(pkg.takePlan.cuts ?? pkg.takePlan.marks, undefined);
  const offer = { takes: 1, ai: 'google', short: true };
  const page = await openDrip(t, { pkg, editorTakes: editorTakes(ONE_TAKE), reads: { [`/api/content/${ID}/takes`]: () => takesAnswer(ONE_TAKE), '/api/jobs/j1': () => ({ job: { id: 'j1', status: 'succeeded' } }) }, editorExtra: { firstEdit: offer } });
  assert.equal(slip(page), "First edit For a short version the app asks Google's free AI. Only your words go there. Make a short version");
  assert.equal(page.shown('#e-first').includes('make:rules'), false);
  await page.click({ first: 'make:ai' });
  assert.match(slip(page), /The AI is reading your words\./);
});

test('a draft that takes no change before a Reset: the tabs stand, but are off, with the reason', async (t) => {
  const page = await openDrip(t, { stale: true });
  assert.equal([...page.shown('#e-first').matchAll(/class="fe-ver"[^>]*aria-disabled="true"/g)].length, 2);
  assert.match(slip(page), new RegExp(E.resetFirst.replace(/[.?]/g, '\\$&')));
  await page.click({ first: 'version:short' });
  assert.equal(page.writes.length, 0);
});

test('without an answer: the full version, what a short one needs, and the press for it where a free AI is there', async (t) => {
  const rules = dripPackage({ answer: null });
  for (const [ai, says, button] of [['google', /the app asks Google's free AI\. Only your words go there\. Make a short version/, true], ['here', /the AI on this computer reads your words\. Nothing is sent\./, true], ['none', /needs a free AI\. It has none now/, false]]) {
    const page = await openDrip(t, { pkg: rules, editorExtra: { firstEdit: { takes: 2, ai, short: true } } });
    assert.deepEqual(openTab(page), []);
    assert.match(slip(page), says);
    assert.equal(page.shown('#e-first').includes('data-first="make:ai"'), button);
  }
});
