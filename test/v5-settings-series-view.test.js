// App v5 (UI3 Settings B3 fix round): the Series list card as markup (state in, HTML out; no DOM). Every value is escaped, nothing carries a style attribute
// (the CSP blocks it), every control has a name tied to it, every id and focus name is used once, a question starts with Cancel, and a phone gets words only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeriesController } from '../public/v5/features/settings/series.ctl.js';
import { seriesSkeletonView, seriesRegionViews, itemsKey } from '../public/v5/features/settings/series.view.js';
import { series as S } from '../public/v5/strings/en.series.js';
import { defaultSettings } from '../src/core/settings.js';

const HOSTILE = '"><img src=x onerror=alert(1)>';
const SAVED = () => structuredClone(defaultSettings().series);
const make = (initial = SAVED()) => createSeriesController({ request: async () => ({ settings: { series: SAVED() } }), initial });
const draw = (state, phone = false) => Object.fromEntries(Object.entries(seriesRegionViews(state, { phone })).map(([k, v]) => [k, String(v)]));
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/\s([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? true]));
const idsOf = (markup) => [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const fidsOf = (markup) => [...markup.matchAll(/\sdata-fid="([^"]+)"/g)].map((m) => m[1]);
const TAG = /<([a-z][a-z0-9]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*>/gi;
/** Every "<" starts a real tag of this card; no tag is a script or a picture; no tag has an on-event or a style attribute (the CSP blocks both). */
const noStyle = (markup) => {
  const rest = markup.replace(/<\/[a-z0-9]+>/gi, '').replace(TAG, '');
  assert.equal(rest.includes('<'), false, 'a value never made a tag of its own');
  for (const m of markup.matchAll(TAG)) {
    assert.doesNotMatch(m[1], /^(script|img|iframe|object|embed|style|link)$/i);
    for (const a of m[2].matchAll(/\s([\w:-]+)(?:="[^"]*")?/g)) assert.doesNotMatch(a[1], /^(on|style$)/i, `${m[1]} has no ${a[1]}`);
  }
  assert.doesNotMatch(markup, /javascript:/i);
};
const text = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

test('the frame is one card with a heading and three regions; it has no control (the controls are in the regions, drawn again when the list changes)', () => {
  const frame = String(seriesSkeletonView());
  assert.match(frame, /<section class="set-card [^"]*ser-card" id="ser-card" aria-labelledby="ser-h" tabindex="-1">/);
  assert.match(frame, /<h3 id="ser-h">Series list<\/h3>/);
  assert.deepEqual([...frame.matchAll(/data-region="([\w-]+)"/g)].map((m) => m[1]), ['ser-top', 'ser-items', 'ser-foot']);
  assert.doesNotMatch(frame, /<(input|select|textarea|button)\b/);
  assert.ok(frame.includes(S.sub));
  noStyle(frame);
  assert.deepEqual(Object.keys(draw(make().state())), ['ser-top', 'ser-items', 'ser-foot'], 'one markup for each region of the frame');
});

test('a laptop gets one small form for each series: every box has its own label tied to it, its hint, and the limits of the app', () => {
  const state = make().state();
  const out = draw(state);
  const items = out['ser-items'];
  assert.equal([...items.matchAll(/<li class="ser-item"/g)].length, SAVED().length);
  assert.equal([...items.matchAll(/<fieldset class="ser-fs"/g)].length, SAVED().length);
  assert.deepEqual([...items.matchAll(/<legend class="ser-legend">([^<]*)<\/legend>/g)].map((m) => m[1]), SAVED().map((_, i) => `Series ${i + 1}`));
  const uid = state.draft[0].uid;
  const input = (field) => attrs(items.match(new RegExp(`<(?:input|select)[^>]*id="ser-in-${uid}-${field}"[^>]*>`))[0]);
  assert.deepEqual([input('id').type, input('id').maxlength, input('id').value, input('id').autocapitalize, input('id').spellcheck], ['text', '40', 'ai-in-30', 'off', 'false']);
  // the browser counts an emoji as two, the app as one: a box may not stop typing earlier than the app would, so the name and format boxes hold twice the limit (the page checks the real limit)
  assert.deepEqual([input('name').type, input('name').maxlength, input('name').value], ['text', '120', 'AI in Under a Minute']);
  assert.deepEqual([input('format').type, input('format').maxlength, input('format').value], ['text', '80', 'explainer']);
  const seconds = input('durationSeconds');
  assert.deepEqual([seconds.type, seconds.min, seconds.max, seconds.step, seconds.inputmode, seconds.value], ['number', '10', '180', '1', 'numeric', '40']);
  assert.match(items, new RegExp(`<select[^>]*id="ser-in-${uid}-pillar"[^>]*>\\s*<option value="tutorial" selected>Tutorial</option><option value="news">News</option><option value="experiment">Experiment</option></select>`));
  assert.match(items, new RegExp(`<input[^>]*type="checkbox"[^>]*id="ser-in-${uid}-needsDemo"(?![^>]*checked)`));
  const withDemo = state.draft.find((d) => d.needsDemo);
  assert.match(items, new RegExp(`<input[^>]*type="checkbox"[^>]*id="ser-in-${withDemo.uid}-needsDemo"[^>]*checked`));
  for (const d of state.draft) {
    for (const field of ['id', 'name', 'pillar', 'format', 'durationSeconds', 'needsDemo']) {
      assert.match(items, new RegExp(`<label[^>]*for="ser-in-${d.uid}-${field}"`), `${field} has a label tied to it`);
      assert.match(items, new RegExp(`id="ser-in-${d.uid}-${field}"[^>]*data-ser-in[^>]*data-uid="${d.uid}"[^>]*data-field="${field}"`), `${field} is named for the page`);
    }
  }
  for (const m of items.matchAll(/aria-describedby="([^"]+)"/g)) for (const id of m[1].split(' ')) assert.ok(idsOf(items).includes(id), `described by ${id} exists`);
  assert.ok(items.includes('2 to 40 small letters, numbers or dashes'));
  assert.ok(items.includes('A whole number from 10 to 180.'));
  assert.equal(text(items).includes('{'), false, 'no template left unfilled');
  noStyle(items);
});

test('every id and every focus name is used once; each series has its own Remove with a name that says which series', () => {
  const state = make().state();
  const items = draw(state)['ser-items'];
  const ids = idsOf(items);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  const fids = fidsOf(items);
  assert.equal(new Set(fids).size, fids.length, 'focus names are unique');
  const removes = [...items.matchAll(/<button[^>]*data-ser="remove"[^>]*>/g)].map((m) => attrs(m[0]));
  assert.equal(removes.length, SAVED().length);
  assert.deepEqual(removes.map((r) => r['data-uid']), state.draft.map((d) => d.uid));
  assert.equal(removes[0]['aria-label'], 'Remove Series 1 (&quot;AI in Under a Minute&quot;)');
  assert.ok(removes.every((r) => r.type === 'button' && /^remove:/.test(r['data-fid'])));
  assert.doesNotMatch(items, /data-ser="(confirm|cancel)"/, 'no question is open');
});

test('what is typed or saved is escaped everywhere it is drawn: boxes, labels, the Remove name, the question and the message', () => {
  const evil = SAVED().map((s) => ({ ...s, id: s.id, name: HOSTILE, format: HOSTILE }));
  const ctl = make(evil);
  const state0 = ctl.state();
  const out = draw(state0);
  assert.doesNotMatch(out['ser-items'], /<img/);
  noStyle(out['ser-items']);
  assert.ok(out['ser-items'].includes('&lt;img'));
  ctl.askRemove(state0.draft[1].uid);
  const asked = draw(ctl.state());
  assert.doesNotMatch(asked['ser-items'], /<img/);
  assert.ok(text(asked['ser-items']).includes(`Remove Series 2 ("${HOSTILE}") from the list?`), 'the question names the series, as words');
  ctl.cancel();
  ctl.edit(state0.draft[0].uid, 'name', 'x');
  return ctl.save().then(() => {
    const err = draw(ctl.state());
    assert.doesNotMatch(Object.values(err).join(''), /<img/);
    assert.ok(text(err['ser-foot']).includes(`Series 2 ("${HOSTILE}")`) || ctl.state().message.kind === 'refused', 'the message names the series by its typed name');
    noStyle(Object.values(err).join(''));
  });
});

test('a question about a removal: an alert dialog named by its title and its text, Cancel first, then the one button that removes; only the asked series has it', () => {
  const ctl = make();
  const target = ctl.state().draft[2];
  ctl.askRemove(target.uid);
  const items = draw(ctl.state())['ser-items'];
  assert.equal([...items.matchAll(/role="alertdialog"/g)].length, 1);
  assert.match(items, /role="alertdialog" aria-labelledby="ser-cf-t" aria-describedby="ser-cf-d"/);
  assert.ok(text(items).includes('Remove Series 3 ("AI News: What Actually Changed?") from the list?'));
  assert.ok(text(items).includes(S.removeBody));
  const buttons = [...items.matchAll(/<button[^>]*data-ser="(cancel|confirm)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(buttons, [['cancel', 'Cancel'], ['confirm', 'Remove from the list']], 'Cancel is first');
  const li = items.split('<li class="ser-item"').find((chunk) => chunk.includes(`data-uid="${target.uid}"`) && chunk.includes('alertdialog'));
  assert.ok(li, 'the question is inside the asked series');
  const fids = fidsOf(items);
  assert.equal(new Set(fids).size, fids.length);
  noStyle(items);
});

test('the foot has Add, Save series and Discard changes with their own focus names, the count in words, and a message that is an alert only when it is an error', async () => {
  const ctl = make();
  let foot = draw(ctl.state())['ser-foot'];
  assert.deepEqual([...foot.matchAll(/<button[^>]*data-ser="(\w+)"[^>]*data-fid="([\w:-]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2], m[3]]), [['add', 'add', 'Add a series'], ['save', 'save', 'Save series'], ['revert', 'revert', 'Discard changes']]);
  assert.ok(text(foot).includes(`${SAVED().length} series in the list`));
  assert.doesNotMatch(foot, /role="(alert|status)"/, 'no message yet');
  ctl.add();
  foot = draw(ctl.state())['ser-foot'];
  assert.match(foot, /<p class="acc-msg" role="status" data-tone="info" data-kind="added">/);
  await ctl.save();
  foot = draw(ctl.state())['ser-foot'];
  assert.match(foot, /<p class="acc-msg" role="alert" data-tone="error" data-kind="refused">/, 'a series with no code and no name is named, and it is an alert');
  assert.ok(text(foot).includes('Series 8: Code: use 2 to 40 small letters, numbers or dashes.'));
  assert.ok(text(foot).includes(`${SAVED().length + 1} series in the list`));
  noStyle(foot);
});

test('while a save runs the Save button says so (aria-busy, not clickable) and the message is a status; a failure to read offers Try again, a stale page offers Reload page', async () => {
  let release;
  const hold = new Promise((r) => { release = r; });
  const ctl = createSeriesController({ request: async (m) => { if (m === 'PUT') await hold; return { settings: { series: SAVED() } }; }, initial: SAVED() });
  ctl.edit(ctl.state().draft[0].uid, 'name', 'Changed name');
  const saving = ctl.save();
  const busy = draw(ctl.state())['ser-foot'];
  assert.match(busy, /data-ser="save"[^>]*aria-disabled="true"[^>]*aria-busy="true"/);
  assert.match(busy, /role="status"[^>]*data-kind="saving"/);
  release();
  await saving;
  const failedRead = createSeriesController({ request: async () => { throw Object.assign(new Error('x'), { code: 'offline' }); }, initial: null });
  await failedRead.load();
  const top = draw(failedRead.state());
  assert.match(top['ser-top'], /role="alert"/);
  assert.ok(text(top['ser-top']).includes(S.readFailed));
  assert.match(top['ser-top'], /data-ser="retry" data-fid="retry:part"/);
  assert.equal(top['ser-items'], '');
  assert.doesNotMatch(top['ser-foot'], /data-ser="(save|add|revert)"/, 'nothing can be added or saved to a list that is not known');
  const stale = createSeriesController({ request: async () => { throw Object.assign(new Error('x'), { code: 'csrf' }); }, initial: null });
  await stale.load();
  assert.match(draw(stale.state())['ser-top'], /data-ser="reload"/);
  assert.doesNotMatch(draw(stale.state())['ser-top'], /data-ser="retry"/);
});

test('a phone gets words only: no box, no button, no question; the phone line; each series read as a sentence; the text escaped', async () => {
  const evil = SAVED().map((s, i) => (i === 0 ? { ...s, name: HOSTILE, format: HOSTILE } : s));
  const ctl = make(evil);
  const out = draw(ctl.state(), true);
  const all = Object.values(out).join('');
  assert.doesNotMatch(all, /<(input|select|textarea|button|form|label)\b/);
  assert.doesNotMatch(all, /data-ser=|data-fid=|aria-describedby/);
  assert.doesNotMatch(all, /<img/);
  assert.ok(text(out['ser-top']).includes(S.phoneLine));
  const words = text(out['ser-items']);
  assert.ok(words.includes(`Series 1 ("${HOSTILE}") Tutorial, ${HOSTILE}, 40 seconds, no demo needed`), words.slice(0, 200));
  assert.ok(words.includes('Series 2 ("One Tool, One Useful Task") Tutorial, screen demo, 45 seconds, needs a demo on screen'));
  assert.ok(words.includes(`${SAVED().length} series in the list`) || text(out['ser-foot']).includes(`${SAVED().length} series in the list`));
  noStyle(all);
});

test('the page draws the items again only when the list itself changes (adding, removing, a question, discarding, reading), never for typing or a message', () => {
  const ctl = make();
  const base = itemsKey(ctl.state(), false);
  ctl.edit(ctl.state().draft[0].uid, 'name', 'typing');
  ctl.edit(ctl.state().draft[1].uid, 'durationSeconds', '99');
  assert.equal(itemsKey(ctl.state(), false), base, 'typing does not change it');
  ctl.askRemove(ctl.state().draft[0].uid);
  const asked = itemsKey(ctl.state(), false);
  assert.notEqual(asked, base);
  ctl.cancel();
  assert.equal(itemsKey(ctl.state(), false), base, 'closing the question draws the list as it was');
  ctl.add();
  assert.notEqual(itemsKey(ctl.state(), false), base);
  assert.notEqual(itemsKey(ctl.state(), true), itemsKey(ctl.state(), false), 'a phone is another drawing');
});
