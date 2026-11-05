// R4-W1 review fixes F2, F3, F4: the request the Publish dialog sends, as a plain function. No server, no DB, no browser.
// The safety rule (test/publish-dialog-logic.test.js): an empty date must never reach POST /api/content/:id/publish, because
// src/web/api-growth.js reads "no date" as "publish now". Only the choice "Now" may leave out the date and time.
// Before, this rule lived in a closure inside studio.js and was pinned only by test/publish-dialog-defaults-browser.test.js,
// which is skipped when there is no Chrome.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPublishRequest, nextFreeSlot, slotText, staleSlotAction, slotPassedText } from '../public/js/publish-spacing.js';

const TZ = 'Asia/Kolkata';
const NOW = Date.UTC(2026, 10, 5, 12, 35); // Thu 5 Nov 2026, 18:05 in India
const SLOT = { date: '2026-11-06', time: '18:30', ms: Date.UTC(2026, 10, 6, 13, 0), planned: false }; // tomorrow, ahead
const base = { slot: SLOT, picked: { date: '', time: '' }, platforms: ['youtube'], trial: null, tz: TZ, now: NOW };
const build = (over) => buildPublishRequest({ ...base, ...over });

test('now: the only choice that leaves out the date and time', () => {
  assert.deepEqual(build({ choice: 'now' }), { body: { platforms: ['youtube'] } });
  assert.deepEqual(build({ choice: 'now', platforms: ['youtube', 'instagram'], trial: 'MANUAL' }), { body: { platforms: ['youtube', 'instagram'], instagramTrial: 'MANUAL' } });
});

test('slot: sends the slot\'s day and time', () => {
  assert.deepEqual(build({ choice: 'slot' }), { body: { platforms: ['youtube'], date: '2026-11-06', time: '18:30' } });
  assert.deepEqual(build({ choice: 'slot', trial: 'SS_PERFORMANCE' }).body, { platforms: ['youtube'], instagramTrial: 'SS_PERFORMANCE', date: '2026-11-06', time: '18:30' });
});

test('slot: a slot that has passed (the dialog stayed open) or that is missing returns field "slot", never a body', () => {
  const passed = build({ choice: 'slot', now: Date.UTC(2026, 10, 6, 13, 0) + 1 });
  assert.equal(passed.field, 'slot');
  assert.ok(passed.error.length > 5);
  assert.ok(!('body' in passed));
  for (const slot of [null, undefined, { date: '', time: '', ms: NaN, planned: false }, { date: '2026-11-06', time: '' }]) {
    const r = build({ choice: 'slot', slot });
    assert.equal(r.field, 'slot', JSON.stringify(slot));
    assert.ok(!('body' in r));
  }
});

test('pick: a day and a time in the future are sent', () => {
  assert.deepEqual(build({ choice: 'pick', picked: { date: '2026-11-07', time: '09:00' } }), { body: { platforms: ['youtube'], date: '2026-11-07', time: '09:00' } });
});

test('pick: empty or past values return an error that names the field to fix, and never a body', () => {
  const cases = [
    [{ date: '', time: '' }, 'date', /day and time/i],
    [{ date: '', time: '09:00' }, 'date', /day and time/i],
    [{ date: '2026-11-07', time: '' }, 'time', /day and time/i],
    [{ date: 'not-a-date', time: '09:00' }, 'date', /day and time/i],
    [{ date: '2026-11-05', time: '18:00' }, 'date', /future/i], // 18:00 today in India: 5 minutes ago
    [{ date: '2026-11-01', time: '09:00' }, 'date', /future/i],
  ];
  for (const [picked, field, message] of cases) {
    const r = build({ choice: 'pick', picked });
    assert.equal(r.field, field, JSON.stringify(picked));
    assert.match(r.error, message);
    assert.ok(!('body' in r), `no body for ${JSON.stringify(picked)}`);
  }
});

test('no platform: every choice is refused with field "pf"', () => {
  for (const choice of ['now', 'slot', 'pick']) {
    const r = build({ choice, platforms: [], picked: { date: '2026-11-07', time: '09:00' } });
    assert.equal(r.field, 'pf', choice);
    assert.ok(!('body' in r));
  }
});

test('whatever the inputs, a body without date and time exists only for the choice "now"', () => {
  const dates = ['', 'x', '2026-11-01', '2026-11-05', '2026-11-07'];
  const times = ['', 'x', '09:00', '18:00'];
  const slots = [null, SLOT, { date: '', time: '', ms: NaN, planned: false }];
  let bodies = 0;
  for (const choice of ['now', 'slot', 'pick', undefined, '', 'later']) {
    for (const slot of slots) {
      for (const date of dates) {
        for (const time of times) {
          const r = build({ choice, slot, picked: { date, time } });
          if (!r.body) { assert.ok(r.error && r.field, 'a refusal says why'); continue; }
          bodies += 1;
          if (choice === 'now') assert.ok(!('date' in r.body) && !('time' in r.body));
          else assert.ok(r.body.date && r.body.time && Number.isFinite(Date.parse(`${r.body.date}T${r.body.time}Z`)), `${choice}: ${JSON.stringify(r.body)}`);
        }
      }
    }
  }
  assert.ok(bodies > 0);
});

test('F3: when no slot can be found (postTime is empty) the result is a safe, empty slot, not null', () => {
  for (const time of ['', 'not-a-time', undefined]) {
    const s = nextFreeSlot([], { contentId: 'c1', now: NOW, time: time === undefined ? '' : time, tz: TZ });
    assert.ok(s && typeof s === 'object', `an object for ${JSON.stringify(time)}`);
    assert.deepEqual([s.date, s.time, s.planned], ['', '', false]);
    assert.ok(Number.isNaN(s.ms));
    assert.equal(slotText(s, { now: NOW, tz: TZ }), '', 'slotText does not throw and says nothing');
    assert.equal(build({ choice: 'slot', slot: s }).field, 'slot', 'the dialog then falls back to "Pick a time"');
  }
});

// --- the dialog wiring (text check; the click itself is covered by test/publish-dialog-defaults-browser.test.js) ---------
const src = readFileSync(new URL('../public/js/views/studio.js', import.meta.url), 'utf8');
const start = src.indexOf("modal('Publish approved version'");
const dialog = src.slice(start, src.indexOf('function openManual', start));

test('studio.js builds the request with buildPublishRequest and no longer decides inline', () => {
  assert.match(src, /import \{[^}]*buildPublishRequest[^}]*\} from '\.\.\/publish-spacing\.js'/);
  assert.match(dialog, /buildPublishRequest\(/);
  assert.doesNotMatch(dialog, /now \? \{\} : \{ date/, 'the inline "no date means now" spread is gone');
  assert.doesNotMatch(dialog, /Pick a time in the future/, 'the message lives in publish-spacing.js');
});

// --- F2 (changed on review): a stale slot is never published silently --------------------------------------------------
const FRESH = { date: '2026-11-07', time: '18:30', ms: Date.UTC(2026, 10, 7, 13, 0), planned: false }; // the next slot, ahead
const STALE = { date: '2026-11-05', time: '18:00', ms: Date.UTC(2026, 10, 5, 12, 30), planned: false }; // 5 minutes ago in India
const EMPTY = { date: '', time: '', ms: NaN, planned: false };
const act = (over) => staleSlotAction({ choice: 'slot', slot: SLOT, fresh: FRESH, tz: TZ, now: NOW, ...over });

test('staleSlotAction: send only when the shown slot is still ahead (or the choice is not the slot)', () => {
  assert.equal(act({}), 'send');
  for (const choice of ['now', 'pick', undefined]) assert.equal(act({ choice, slot: STALE, fresh: null }), 'send', `${choice} is not about the slot`);
});

test('staleSlotAction: a passed slot with a fresh one ahead means refresh (tell him, send nothing), never send', () => {
  assert.equal(act({ slot: STALE }), 'refresh');
  assert.equal(act({ slot: SLOT, now: SLOT.ms + 1, fresh: FRESH }), 'refresh', 'the dialog stayed open past the slot');
  assert.equal(act({ slot: SLOT, now: SLOT.ms, fresh: FRESH }), 'refresh', 'the minute itself has passed too');
});

test('staleSlotAction: a passed or missing slot with no fresh slot means pick, never send', () => {
  for (const slot of [STALE, null, undefined, EMPTY]) {
    for (const fresh of [null, undefined, EMPTY, STALE]) assert.equal(act({ slot, fresh }), 'pick', JSON.stringify([slot, fresh]));
  }
});

test('staleSlotAction and buildPublishRequest agree: whenever the action is "send" for the slot, the request has a body', () => {
  for (const now of [NOW, SLOT.ms - 1, SLOT.ms, SLOT.ms + 1]) {
    for (const slot of [SLOT, STALE, EMPTY, null]) {
      const action = staleSlotAction({ choice: 'slot', slot, fresh: FRESH, tz: TZ, now });
      const r = buildPublishRequest({ ...base, choice: 'slot', slot, now });
      assert.equal(action === 'send', Boolean(r.body), `${JSON.stringify(slot)} at ${now}`);
    }
  }
});

test('the message tells him what happened and what to do', () => {
  const m = slotPassedText('tomorrow, 6:30 PM');
  assert.match(m, /That time has passed/);
  assert.match(m, /next free slot is tomorrow, 6:30 PM/);
  assert.match(m, /Press the button again to confirm/);
});

// --- the dialog wiring (text check; the click itself is covered by test/publish-dialog-defaults-browser.test.js) -------
const go = dialog.slice(dialog.indexOf("[data-go]').onclick"));
const refresh = go.slice(go.indexOf("stale === 'refresh'"), go.indexOf("stale === 'pick'"));
const has = (text, part) => text.includes(part);

test('F2: on a stale slot the click refreshes the slot, shows a polite status, focuses the button and sends nothing', () => {
  assert.ok(has(dialog, '<div data-slot-status role="status" aria-live="polite"></div>'), 'a polite status line next to the button');
  assert.ok(has(go, 'staleSlotAction('));
  assert.ok(refresh.length > 20, 'found the refresh branch');
  assert.ok(has(refresh, 'syncSlot()'), 'the slot is looked up again');
  assert.ok(has(refresh, 'sync()'), 'so the button label and the slot line show the new time');
  assert.ok(has(refresh, '[data-slot-status]'));
  assert.ok(has(refresh, 'slotPassedText('));
  assert.ok(has(refresh, "q('[data-go]').focus()"), 'the focus moves to the primary button');
  assert.ok(has(refresh, 'return'), 'the click ends here');
  for (const sends of ['api(', 'act(', 'close(', 'buildPublishRequest(', 'refresh()']) assert.ok(!has(refresh, sends), `nothing is sent from the refresh branch: no ${sends}`);
  assert.ok(go.indexOf("stale === 'refresh'") < go.indexOf("api('POST'"), 'the refresh check comes before the send');
});

test('F2/F3: with no fresh slot the click falls back to "Pick a time" before the error is shown', () => {
  assert.ok(has(go, "stale === 'pick'"));
  assert.ok(go.indexOf('[name=when][value=pick]') > -1 && go.indexOf('[name=when][value=pick]') < go.indexOf('refuse('), 'the pick fields are shown before the message');
});

test('the status line is cleared when anything in the dialog changes', () => {
  const sync = dialog.slice(dialog.indexOf('const sync = () =>'), dialog.indexOf('const syncSlot'));
  assert.ok(has(sync, '[data-slot-status]'));
});
