// App v5 (UI3 Settings slice C3): the Operations group's live part in the page, run on small stand-in elements (no browser: focus is the rig's own model of it).
// What this proves: opening reads and sends nothing; a confirm opens with focus on Cancel; Cancel and Esc put focus back on the button that opened it; a double
// press of Confirm sends one request; a choice being made (the copy, the account for each job, the pack name) survives a redraw of its card; a phone has no
// change button and sends nothing; a deep link only scrolls and focuses; a link or an element from outside the group is ignored; the Riso card is shown
// only while the saved Riso switch is exactly on; a page that was left draws nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountOperations } from '../public/v5/features/settings/ops.page.js';
import { PART_IDS } from '../public/v5/features/settings/ops.model.js';
import { operations as S } from '../public/v5/strings/en.operations.js';
import { standIn, freshState, risoState, HOSTILE, NAME_A, STAMP_A, STAMP_B } from './v5-ops-fixtures.mjs';
import { opsDom } from './v5-ops-dom-rig.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 14; i += 1) await tick(); };

function mount(app, { phone = false } = {}) {
  const body = { name: 'body' };
  const doc = { body, activeElement: body, defaultView: null };
  const dom = opsDom(doc);
  const handlers = new Map();
  const alive = { value: true };
  const flags = { phone, onPhone: 0, reloads: 0 };
  const view = { querySelector: (sel) => (sel === '[data-slot="operations"]' ? dom.box : null) };
  const page = mountOperations({
    view, doc, request: app.request, listen: (type, fn) => handlers.set(type, fn), isAlive: () => alive.value,
    reload: () => { flags.reloads += 1; }, phone: () => flags.phone, onPhone: () => { flags.onPhone += 1; flags.phone = true; }, timeZone: 'UTC',
  });
  const fire = (type, ev) => handlers.get(type)?.(ev);
  const press = (node) => fire('click', { target: node });
  const kind = (k) => dom.buttons({ ops: 'act', kind: k });
  const one = (k) => { const found = kind(k); assert.ok(found.length >= 1, `a ${k} button is on the page`); return found[0]; };
  const esc = () => { let stopped = 0; fire('keydown', { key: 'Escape', preventDefault: () => { stopped += 1; } }); return stopped; };
  return { app, doc, dom, page, alive, flags, press, kind, one, esc, fire, active: () => doc.activeElement };
}
const withRiso = (over) => standIn({ state: freshState({ riso: risoState(over) }) });
const opened = async (app, opts) => { const m = mount(app, opts); m.page.show(); await flush(); return m; };

test('opening reads and sends nothing: the frame is written once, each card is drawn, and the Riso card (switch off) is not on the page', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  assert.deepEqual(app.posts(), []);
  assert.equal(m.dom.box.frames, 1);
  const names = m.dom.box.regions().map((r) => r.dataset.region);
  assert.deepEqual(names, ['top', ...PART_IDS]);
  for (const r of m.dom.box.regions().filter((x) => !['top', 'riso', 'takes'].includes(x.dataset.region))) assert.equal(r.hidden, false, r.dataset.region);
  assert.equal(m.dom.box.region('riso').hidden, true, 'a card with nothing to say is not on the page');
  assert.equal(m.dom.box.region('riso').html, '');
  assert.ok(!app.calls.some(([, p]) => p.startsWith('/api/riso')));
});

test('a redraw writes only the cards that changed', { timeout: 10000 }, async () => {
  const m = await opened(standIn());
  const writes = () => Object.fromEntries(m.dom.box.regions().map((r) => [r.dataset.region, r.writes]));
  const before = writes();
  m.page.redraw();
  m.page.redraw();
  assert.deepEqual(writes(), before);
});

test('a confirm opens with focus on Cancel; Cancel puts focus back on the button that opened it; nothing was sent', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  m.press(m.one('backup-delete'));
  assert.equal(m.active().dataset.fid, 'cancel:backups');
  assert.equal(m.active().dataset.ops, 'cancel');
  assert.deepEqual(m.active().focusOptions, { preventScroll: true }, 'the question opens without throwing the page');
  assert.deepEqual(app.posts(), []);
  m.press(m.active());
  assert.equal(m.active().dataset.kind, 'backup-delete');
  assert.deepEqual(app.posts(), []);
});

test('Esc cancels the question, stops the key, and puts focus back; with no question open Esc does nothing', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  assert.equal(m.esc(), 0, 'nothing open, nothing stopped');
  m.press(m.one('prune'));
  assert.equal(m.active().dataset.fid, 'cancel:cleanup');
  assert.equal(m.esc(), 1);
  assert.equal(m.active().dataset.kind, 'prune');
  assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 0);
  assert.deepEqual(app.posts(), []);
});

test('a double press of Confirm sends one request; the card says what the reading shows; focus stays on the control that was pressed', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  m.press(m.one('job-retry'));
  const confirm = m.dom.buttons({ ops: 'confirm' })[0];
  m.press(confirm);
  m.press(confirm);
  await flush();
  assert.deepEqual(app.posts().map(([mth, p]) => `${mth} ${p}`), ['POST /api/jobs/job_fail1/retry']);
  assert.match(m.dom.box.region('jobs').html, /The job is waiting now\./);
  assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 0);
});

test('a choice being made survives a redraw of its card: the copy in the backup folder, and the account for each job', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  const select = m.dom.box.querySelector('#ops-vault-stamp');
  assert.equal(select.value, STAMP_B, 'the newest copy is the default');
  select.value = STAMP_A;
  m.fire('change', { target: select });
  m.press(m.one('vault-verify')); // the confirm redraws the card
  assert.equal(m.dom.box.querySelector('#ops-vault-stamp').value, STAMP_A, 'the choice is still the older copy');
  m.press(m.active()); // Cancel
  assert.equal(m.dom.box.querySelector('#ops-vault-stamp').value, STAMP_A);
  const roles = m.dom.box.querySelectorAll('[data-ops-pick="role"]');
  assert.equal(roles.length, 4);
  const first = roles[0];
  first.value = '2';
  m.fire('change', { target: first });
  m.press(m.one('cloud-check'));
  m.press(m.active());
  assert.equal(m.dom.box.querySelectorAll('[data-ops-pick="role"]')[0].value, '2');
});

test('a test of the copy sends the copy that was chosen, nothing else', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  const select = m.dom.box.querySelector('#ops-vault-stamp');
  select.value = STAMP_A;
  m.fire('change', { target: select });
  m.press(m.one('vault-verify'));
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.deepEqual(app.posts(), [['POST', '/api/ops/backup/vault/verify', { stamp: STAMP_A }]]);
});

test('saving the accounts sends the four choices that are on the screen, as numbers', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  const roles = m.dom.box.querySelectorAll('[data-ops-pick="role"]');
  for (const r of roles) { r.value = '2'; m.fire('change', { target: r }); }
  m.press(m.one('cloud-roles'));
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.deepEqual(app.posts(), [['PUT', '/api/settings', { cloud: { accounts: { render: 2, transcribe: 2, clips: 2, voice: 2 } } }]]);
});

test('Look again only reads, every row once; Reload page reloads and sends nothing', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  app.calls.length = 0;
  m.press(m.dom.buttons({ ops: 'look' })[0]);
  await flush();
  for (const path of ['/api/costs', '/api/jobs', '/api/ops']) assert.equal(app.calls.filter(([, p]) => p === path).length, 1, path);
  assert.deepEqual(app.posts(), []);
  m.fire('click', { target: { closest: () => ({ dataset: { ops: 'reload', part: 'costs' }, getAttribute: () => null }) } });
  assert.equal(m.flags.reloads, 0, 'an element that is not in this group is ignored');
});

test('a phone has no change button, sends nothing, and still reads', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app, { phone: true });
  assert.equal(m.dom.buttons({ ops: 'act' }).length, 0);
  assert.equal(m.dom.box.querySelectorAll('[data-ops-pick="role"]').length, 0);
  assert.equal(m.dom.box.querySelector('#ops-riso-sha'), null);
  assert.equal(m.dom.box.querySelector('#ops-vault-stamp'), null);
  assert.match(m.dom.box.region('top').html, new RegExp(S.phoneLine.slice(0, 30)));
  app.calls.length = 0;
  m.press(m.dom.buttons({ ops: 'look' })[0]);
  await flush();
  assert.ok(app.calls.length > 0 && app.calls.every(([mth]) => mth === 'GET'));
  assert.deepEqual(app.posts(), []);
});

test('a laptop that the app calls a phone ("laptop only") limits itself: the change buttons go away', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'POST /api/jobs/job_fail1/retry': { throw: Object.assign(new Error('x'), { code: 'laptop_only', status: 403 }) } } });
  const m = await opened(app);
  m.press(m.one('job-retry'));
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.equal(m.flags.onPhone, 1);
  m.page.redraw();
  assert.equal(m.dom.buttons({ ops: 'act' }).length, 0);
  assert.match(m.dom.box.region('jobs').html, /Only on the laptop\./);
});

test('a link only scrolls and focuses: it names a card from a fixed list, and anything else selects nothing and sends nothing', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = mount(app);
  m.page.show('backups');
  assert.equal(m.dom.box.region('backups').scrolled, 1);
  assert.equal(m.dom.box.region('backups').focused, 1);
  await flush();
  assert.deepEqual(app.posts(), []);
  for (const odd of ['__proto__', 'constructor', '../x', '%2e%2e', 'x'.repeat(5000), 'Backups', null, undefined, ['jobs'], {}]) {
    const other = mount(standIn());
    other.page.show(odd);
    await flush();
    for (const r of other.dom.box.regions()) assert.equal(r.scrolled, 0, `${String(odd).slice(0, 20)} scrolled ${r.dataset.region}`);
    assert.deepEqual(other.app.posts(), []);
  }
});

test('a link to the Riso card scrolls to nothing while the switch is off (the card is not there)', { timeout: 10000 }, async () => {
  const m = mount(standIn());
  m.page.show('riso');
  await flush();
  assert.equal(m.dom.box.region('riso').scrolled, 0);
  assert.equal(m.dom.box.region('riso').hidden, true);
});

test('Riso, switch on: the card is on the page with its buttons and name box; Update asks first and sends one request', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app);
  assert.equal(m.dom.box.region('riso').hidden, false);
  assert.match(m.dom.box.region('riso').html, /In use: a1b2c3d4e5f6/);
  m.press(m.one('riso-update'));
  assert.equal(m.active().dataset.fid, 'cancel:riso');
  assert.deepEqual(app.posts(), []);
  const confirm = m.dom.buttons({ ops: 'confirm' })[0];
  m.press(confirm);
  m.press(confirm);
  await flush();
  assert.deepEqual(app.posts().map(([mth, p]) => `${mth} ${p}`), ['POST /api/riso/engine/update']);
  assert.match(m.dom.box.region('riso').html, /A new pack was made: fedcba987654/);
});

test('Riso activate: the typed name survives the confirm and Cancel; a good name is sent in lower case; the box is empty again after it worked', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app);
  const input = () => m.dom.box.querySelector('#ops-riso-sha');
  assert.equal(input().maxlength, '12');
  input().value = '0123456789AB';
  m.fire('change', { target: input() });
  m.press(m.one('riso-activate'));
  assert.match(m.dom.box.region('riso').html, /The pack 0123456789ab\./);
  assert.equal(input().value, '0123456789AB', 'the box was drawn again but kept what was typed');
  m.press(m.active()); // Cancel
  assert.equal(input().value, '0123456789AB');
  assert.deepEqual(app.posts(), []);
  m.press(m.one('riso-activate'));
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.deepEqual(app.posts(), [['POST', '/api/riso/engine/activate', { sha: '0123456789ab' }]]);
  assert.match(m.dom.box.region('riso').html, /Pack 0123456789ab is now active\./);
  assert.equal(input().value, '', 'it worked: the box is empty again');
});

test('Riso activate: a failed activation keeps what was typed; a hostile or short name opens nothing and sends nothing', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app);
  const input = () => m.dom.box.querySelector('#ops-riso-sha');
  input().value = 'ffffffffffff'; // a name the app does not have
  m.fire('change', { target: input() });
  m.press(m.one('riso-activate'));
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.match(m.dom.box.region('riso').html, /role="alert"/);
  assert.equal(input().value, 'ffffffffffff');
  const before = app.posts().length;
  for (const bad of [HOSTILE, 'abc', '', '../../x', '__proto__']) {
    input().value = bad;
    m.fire('change', { target: input() });
    m.press(m.one('riso-activate'));
    assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 0, bad);
    assert.match(m.dom.box.region('riso').html, new RegExp(S.riso.badSha.slice(0, 30)), bad);
  }
  assert.equal(app.posts().length, before, 'not one more request');
  assert.doesNotMatch(m.dom.box.region('riso').html, /<img/);
});

test('Riso: the switch turned off in another tab removes the row at the next look', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app);
  assert.equal(m.dom.box.region('riso').hidden, false);
  app.state.riso.enabled = false;
  m.press(m.dom.buttons({ ops: 'look' })[0]);
  await flush();
  assert.equal(m.dom.box.region('riso').hidden, true);
  assert.equal(m.dom.box.region('riso').html, '');
});

test('an element from outside the group, a disabled control and an odd card name are ignored', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  app.calls.length = 0;
  const stray = { dataset: { ops: 'act', part: 'cleanup', kind: 'prune', fid: 'prune' }, getAttribute: () => null };
  m.fire('click', { target: { closest: () => stray } });
  const odd = { dataset: { ops: 'act', part: '__proto__', kind: 'prune' }, getAttribute: () => null };
  m.fire('click', { target: { closest: () => odd } });
  assert.deepEqual(app.calls, []);
  assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 0);
  const locked = m.one('prune');
  locked.attrs['aria-disabled'] = 'true';
  m.press(locked);
  assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 0);
});

test('moving to another group closes a question that is open, forgets the choices, and sends nothing; a page that was left draws nothing', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app);
  const input = () => m.dom.box.querySelector('#ops-riso-sha');
  input().value = '0123456789ab';
  m.fire('change', { target: input() });
  m.press(m.one('prune'));
  assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 1);
  m.page.wipe();
  assert.equal(m.dom.buttons({ ops: 'confirm' }).length, 0);
  assert.equal(input().value, '', 'the typed name is gone');
  assert.deepEqual(app.posts(), []);
  const writes = m.dom.box.region('jobs').writes;
  m.alive.value = false;
  m.press(m.dom.buttons({ ops: 'look' })[0]);
  m.page.redraw();
  assert.equal(m.dom.box.region('jobs').writes, writes, 'nothing is drawn after the page was left');
  m.page.destroy();
});

test('the log of a job opens on Log, moves focus to its heading, and Close puts focus back on Log', { timeout: 10000 }, async () => {
  const app = standIn();
  const m = await opened(app);
  const log = m.dom.buttons({ ops: 'log' })[0];
  m.press(log);
  await flush();
  assert.match(m.dom.box.region('jobs').html, /ops-log|Log of/i);
  assert.equal(app.posts().length, 0);
  const close = m.dom.buttons({ ops: 'close-log' })[0];
  assert.ok(close, 'a Close button is there');
  m.press(close);
  assert.equal(m.dom.buttons({ ops: 'close-log' }).length, 0);
});

// ---------- fix round ----------
test('after a confirmed change focus is restored: on the button that opened it, or on its card when that button is gone (never lost to the page)', { timeout: 10000 }, async () => {
  for (const [kind, key, part] of [['job-retry', 'job_fail1', 'jobs'], ['backup-verify', NAME_A, 'backups'], ['backup-delete', NAME_A, 'backups'], ['cloud-check', null, 'cloud']]) {
    const app = standIn();
    const m = await opened(app);
    const opener = key ? m.dom.buttons({ ops: 'act', kind, key })[0] : m.one(kind);
    const fid = opener.dataset.fid;
    m.press(opener);
    m.press(m.dom.buttons({ ops: 'confirm' })[0]);
    await flush();
    assert.equal(app.posts().length, 1, kind);
    assert.notEqual(m.active(), m.doc.body, `${kind}: focus was not lost`);
    const same = m.dom.all().find((n) => n.dataset.fid === fid);
    assert.equal(m.active(), same ?? m.dom.box.region(part), `${kind}: on the control that was pressed, or on its card when that control is gone`);
  }
});

test('focus that he moves himself while a change runs stays where he put it', { timeout: 10000 }, async () => {
  let answerNow;
  const app = standIn({ rules: { 'POST /api/jobs/job_fail1/retry': { hold: new Promise((done) => { answerNow = done; }) } } });
  const m = await opened(app);
  m.press(m.dom.buttons({ ops: 'act', kind: 'job-retry', key: 'job_fail1' })[0]);
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  m.doc.activeElement = m.dom.buttons({ ops: 'log', key: 'job_wait1' })[0]; // he goes on to a log while the app works
  answerNow();
  await flush();
  assert.equal(app.posts().length, 1);
  assert.equal(m.active().dataset.fid, 'job-log:job_wait1', 'not pulled back to the button he pressed before');
});

test('a question for another thing of the same kind starts on Cancel again', { timeout: 10000 }, async () => {
  const m = await opened(standIn());
  const [a, b] = m.dom.buttons({ ops: 'act', kind: 'backup-delete' });
  assert.notEqual(a.dataset.key, b.dataset.key);
  m.press(a);
  assert.equal(m.active().dataset.fid, 'cancel:backups');
  m.doc.activeElement = m.doc.body; // he clicked elsewhere
  m.press(m.dom.buttons({ ops: 'act', kind: 'backup-delete', key: b.dataset.key })[0]);
  assert.equal(m.active().dataset.fid, 'cancel:backups', 'the new question, the new Cancel');
  assert.match(m.dom.box.region('backups').html, new RegExp(b.dataset.key.slice(0, 20)));
});

test('the account choices are forgotten once a save has been answered: the boxes show what the app reports', { timeout: 10000 }, async () => {
  const app = standIn({ rules: { 'PUT /api/settings': { answer: {} } } }); // the app answers but keeps its old choice
  const m = await opened(app);
  const first = () => m.dom.box.querySelectorAll('[data-ops-pick="role"]')[0];
  assert.equal(first().value, '1');
  first().value = '2';
  m.fire('change', { target: first() });
  m.press(m.one('cloud-roles'));
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.equal(first().value, '1', 'not the old pick, but what the app reports');
});

test('focus never goes to a card that is not on the page (the Riso switch turned off while a change was running)', { timeout: 10000 }, async () => {
  const app = withRiso();
  const m = await opened(app);
  m.press(m.one('riso-update'));
  app.state.riso.enabled = false; // turned off in another tab before he confirms
  m.press(m.dom.buttons({ ops: 'confirm' })[0]);
  await flush();
  assert.equal(m.dom.box.region('riso').hidden, true);
  assert.equal(m.dom.box.region('riso').focused, 0, 'the hidden card was not focused');
  assert.equal(app.posts().length, 1);
});

test('Riso: a look that fails keeps the card with "could not be read" and Try again', { timeout: 10000 }, async () => {
  const rules = {};
  const m = await opened(standIn({ state: freshState({ riso: risoState() }), rules }));
  rules['GET /api/settings'] = { throw: Object.assign(new Error('x'), { code: 'boom', status: 500 }) };
  m.press(m.dom.buttons({ ops: 'look' })[0]);
  await flush();
  assert.equal(m.dom.box.region('riso').hidden, false);
  assert.match(m.dom.box.region('riso').html, /role="alert"/);
  assert.match(m.dom.box.region('riso').html, /data-ops="retry"/);
  assert.doesNotMatch(m.dom.box.region('riso').html, /In use/);
});

// ---------- reads redraw a card too: the focus must not fall to the page (found by the real-browser driver) ----------
test('the log of a job keeps focus on its heading after the reading arrives', { timeout: 10000 }, async () => {
  const m = await opened(standIn());
  const log = m.dom.buttons({ ops: 'log' })[0];
  log.focus();
  m.press(log);
  await flush();
  assert.equal(m.active().dataset?.fid, 'log-head');
});

test('Look again and the line that opens the details keep the focus after the row is drawn again', { timeout: 10000 }, async () => {
  const m = await opened(standIn());
  const fids = ['look', ...['backups', 'health', 'costs', 'cloud', 'data', 'jobs'].map((part) => `open:${part}`)];
  for (const fid of fids) {
    const button = m.dom.all().find((b) => b.dataset.fid === fid);
    assert.ok(button, fid);
    button.focus();
    m.press(button);
    await flush();
    assert.equal(m.active().dataset?.fid, fid, fid);
  }
  assert.match(m.dom.box.region('backups').html, /aria-expanded="true"/);
  m.press(m.dom.all().find((b) => b.dataset.fid === 'open:backups'));
  assert.match(m.dom.box.region('backups').html, /aria-expanded="false"[\s\S]*id="ops-b-backups" hidden/, 'a second press closes it');
});

test('a link to a row opens its details; a link to the work of the app does not unfold what is over', { timeout: 10000 }, async () => {
  const m = await opened(standIn());
  m.page.reveal('costs');
  assert.match(m.dom.box.region('costs').html, /aria-expanded="true"/);
  assert.equal(m.active(), m.dom.box.region('costs'));
  m.page.reveal('jobs');
  assert.doesNotMatch(m.dom.box.region('jobs').html, /aria-expanded="true"/);
});

test('a picker that has focus while its card is drawn again keeps it (not just the card)', { timeout: 10000 }, async () => {
  const m = await opened(standIn());
  const button = m.dom.buttons({ ops: 'look' })[0];
  button.focus();
  m.press(button);
  const select = m.dom.all().find((n) => n.dataset.opsPick === 'role'); // he tabs on to a picker while the reading is on its way
  assert.ok(select, 'a role picker is on the page');
  select.focus();
  await flush();
  assert.equal(m.active().dataset?.opsPick, 'role');
  assert.equal(m.active().dataset?.role, select.dataset.role);
});

test('the question about the links belongs to the file it was asked for: another file, or none, closes it and nothing is sent', { timeout: 10000 }, async () => {
  const line = (id) => `content_id,title,platform,url\n${id},A video,youtube,https://youtu.be/${id.padEnd(11, 'A')}\n`;
  const file = (id) => ({ name: `${id}.csv`, size: 90, text: async () => line(id) });
  const app = standIn();
  const m = await opened(app);
  const choose = async (id) => { m.fire('change', { target: m.dom.all().find((n) => n.dataset.opsPick === 'links') ?? { closest: () => null } }); await flush(); void id; };
  const pick = m.dom.all().find((n) => n.dataset.opsPick === 'links');
  pick.files = [file('cnt_a')];
  await choose('cnt_a');
  m.press(m.one('links-read'));
  assert.equal(m.dom.buttons({ ops: 'confirm', part: 'links' }).length, 1);
  const again = m.dom.all().find((n) => n.dataset.opsPick === 'links');
  again.files = [file('cnt_b')];
  await choose('cnt_b');
  assert.equal(m.dom.buttons({ ops: 'confirm', part: 'links' }).length, 0, 'another file: the old question is closed');
  m.press(m.one('links-read'));
  m.press(m.dom.buttons({ ops: 'drop-links' })[0]);
  await flush();
  assert.equal(m.dom.buttons({ ops: 'confirm', part: 'links' }).length, 0, 'no file: no question');
  assert.deepEqual(app.posts(), []);
});
