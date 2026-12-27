// Drafts every morning: read only when he opens the slip, written only when he presses Save, only what the slip shows, and his choices stay while the
// list is drawn again. A lost reply shows what the app holds. A fake app only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDaily, dailyForm, dailyPatch, dailyView } from '../public/v5/features/pictures/daily.js';
import { listView } from '../public/v5/features/pictures/pictures.list.view.js';
import { listModel } from '../public/v5/features/pictures/pictures.list.model.js';
import { MORE } from '../public/v5/strings/en.pictures-more.js';

const D = MORE.daily;
const options = (perDay = 0, set = true) => ({ daily: { perDay, ai: 'free', maxWaiting: 3, aiNote: true }, template: 'auto', creator: { set, onCover: true }, templates: [{ id: 'quiz', name: 'Quiz' }] });

function rig({ save = null, set = true } = {}) {
  const app = { reads: 0, saved: [], perDay: 0 };
  const flow = createDaily({
    load: async () => { app.reads += 1; return options(app.perDay, set); },
    save: async (patch) => { app.saved.push(patch); if (save) throw save; app.perDay = patch.autoDraftPerDay; },
  });
  return { app, flow };
}

test('closed it reads nothing; opened it reads once; picking writes nothing', async () => {
  const { app, flow } = rig();
  assert.equal(app.reads, 0);
  assert.ok(String(dailyView(flow.state())).includes(D.title));
  await flow.open(true);
  await flow.open(true);
  assert.equal(app.reads, 1);
  flow.pick('perDay', '2');
  assert.equal(app.saved.length, 0);
  const view = String(dailyView(flow.state()));
  assert.match(view, /value="2" data-daily-pick="perDay" data-focus="daily-perDay-2" checked/);
  assert.ok(view.includes(D.titleOff), 'the heading says what the app holds, not what he is picking');
});

test('Save sends only what the slip shows, once for a double press, then reads it back', async () => {
  const { app, flow } = rig();
  await flow.open(true);
  flow.pick('perDay', '2');
  flow.pick('ai', 'main');
  flow.pick('template', 'quiz');
  flow.pick('onCover', false);
  await Promise.all([flow.save(), flow.save()]);
  assert.deepEqual(app.saved, [{ autoDraftPerDay: 2, ai: 'main', template: 'quiz', aiNote: true, creator: { onCover: false } }]);
  assert.equal(flow.state().say, D.saved);
  assert.ok(String(dailyView(flow.state())).includes('Drafts every morning: 2'));
  assert.equal('creator' in dailyPatch(dailyForm(options()), options(0, false)), false);
});

test('a refusal keeps his choice; a lost reply shows what the app holds', async () => {
  const refused = rig({ save: Object.assign(new Error('Not allowed'), { status: 403 }) });
  await refused.flow.open(true);
  refused.flow.pick('perDay', '3');
  await refused.flow.save();
  assert.equal(refused.flow.state().form.perDay, 3);
  assert.match(refused.flow.state().say, /Not allowed/);
  const lost = rig({ save: Object.assign(new Error('no reply'), { status: 0, code: 'offline' }) });
  await lost.flow.open(true);
  lost.flow.pick('perDay', '3');
  await lost.flow.save();
  assert.equal(lost.flow.state().form.perDay, 0);
  assert.equal(lost.flow.state().say, D.unsure);
});

test('the slip stands under the list, also under an empty one', () => {
  const slip = dailyView(rig().flow.state());
  assert.ok(String(listView(listModel([]), slip)).includes('pic-daily'));
  const rows = [{ id: 'ip_a', title: 'Made up', state: 'review', slides: 5, slideImages: [] }];
  assert.ok(String(listView(listModel(rows), slip)).includes('pic-daily'));
});

test('saved, but it could not be read again: it says both, and the heading shows what was saved', async () => {
  for (const fail of [null, Object.assign(new Error('no reply'), { status: 0, code: 'offline' })]) {
    const app = { reads: 0 };
    const flow = createDaily({
      load: async () => { app.reads += 1; if (app.reads > 1) throw Object.assign(new Error('no reply'), { status: 0, code: 'offline' }); return options(0); },
      save: async () => { if (fail) throw fail; },
    });
    await flow.open(true);
    flow.pick('perDay', '2');
    await flow.save();
    const view = String(dailyView(flow.state()));
    assert.equal(flow.state().say, fail ? D.unsure : D.savedUnread);
    assert.equal(flow.state().busy, false);
    assert.ok(view.includes(fail ? D.titleOff : 'Drafts every morning: 2'), 'the heading: what the app was last known to hold');
    assert.ok(view.includes('data-daily="save"'), 'the slip stays');
  }
});
