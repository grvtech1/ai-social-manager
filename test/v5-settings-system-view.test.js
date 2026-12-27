// App v5 (UI3 Settings slice B3): the System group as markup (strings in, HTML out; no DOM). The 31 controls come from the older definitions, the
// words from the older System screen (settingsA.system) and the new v5 words file. Every value is escaped, nothing carries a style attribute (the
// CSP blocks it), every control has a name, the phone gets words only, and no button of the older System screen (back up now, Kaggle checks, the
// Series engine pack) is drawn here: a card that has such buttons says one plain line instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STRINGS as V2 } from '../public/v2/strings/en.js';
import { settings as W } from '../public/v5/strings/en.settings.js';
import { system as S } from '../public/v5/strings/en.system.js';
import { openModel, CARDS, GROUPS, defOf } from '../public/v5/features/settings/settings.model.js';
import { SYSTEM_CARDS, SYSTEM_DEFS } from '../public/v5/features/settings/system.model.js';
import { pageView, controlView, cardView, errorText, idFor, problemsNote } from '../public/v5/features/settings/settings.view.js';

const F = V2.settingsA.system.fields;
const HOSTILE = '"><img src=x onerror=alert(1)>';

const saved = () => ({
  settings: {
    backup: { keep: 10, dailyTime: '02:30', copyToDir: 'G:\\Fake Drive\\Backups', pruneRendersAfterDays: 30 },
    cloud: { enabled: true, accelerator: 'NvidiaTeslaP100', batchDelayMinutes: 5, maxWaitMinutes: 120, voiceEnhance: false, fallbackToLaptop: true, keepOnKaggle: false },
    aiClips: { engine: 'h3fast', portraitSize: '480x832', landscapeSize: '1280x720', maxPerRun: 4, maxMinutes: 180 },
    contentMix: { tutorial: 50, news: 30, experiment: 20 },
    research: { scope: 'ai', dailyTime: '07:00', maxItemsPerSource: 10, newsMaxAgeDays: 7, trendingMinHnPoints: 100, excludeTopics: ['crypto', 'sports'], competitors: ['example.test channel'] },
    analytics: { snapshotAgesHours: [1, 6, 24], weeklyReportDay: 'Fri', weeklyReportTime: '18:30', minPostsForComparison: 5 },
    risoReels: { enabled: false, workDir: 'FAKE_PRIVATE_FOLDER' },
  },
  memory: {},
});
const open = (hostname = 'localhost', patch = {}) => {
  const base = saved();
  return openModel({ data: { settings: { ...base.settings, ...patch }, memory: {}, problems: [] }, hostname });
};
const page = (hostname, patch) => String(pageView(open(hostname, patch), { current: 'system' }));
const panelOf = (out) => out.match(/<section class="set-panel"[^>]*id="set-p-system"[\s\S]*?<\/section>\s*(?=<section class="set-panel"|<\/div>)/)[0];
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const one = (path, value, extra = {}) => String(controlView(defOf(path), value, { store: open().store, ...extra }));
const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

test('the System panel is in the menu after AI, shown when asked for, with its name, and its 30 controls are in it (the paper reels switch stands with the drawn reels)', () => {
  const out = page('localhost');
  const nav = [...out.matchAll(/<button[^>]*data-go="([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(nav.indexOf('system') === nav.indexOf('ai') + 1);
  assert.match(out, /data-go="system"[^>]*aria-current="true"/);
  const panel = panelOf(out);
  assert.doesNotMatch(panel.match(/<section class="set-panel"[^>]*>/)[0], /\shidden\b/);
  assert.match(panel, /<h2 id="set-g-system" tabindex="-1">Cloud and research<\/h2>/);
  assert.match(out, new RegExp(rx(W.inside.system)));
  assert.equal([...panel.matchAll(/class="set-ctl"[^>]*data-path="([^"]+)"/g)].length, 30);
  assert.deepEqual([...panel.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]), ['Backups', 'Free GPU on Kaggle', 'AI clips', 'Research and content mix', 'Reports']);
  assert.match(String(pageView(open(), { current: 'ai' })).match(/<section class="set-panel"[^>]*id="set-p-system"[^>]*>/)[0], /\shidden\b/, 'hidden while another group is open');
  assert.doesNotMatch(panel, /data-slot="(?!series")/, 'no live slot of another group');
  assert.equal(panel.split('data-slot="series"').length - 1, 1, 'the one slot is the Series list card, which has its own save');
});

test('every field has its older label tied to its control, and its older hint tied by aria-describedby', () => {
  for (const d of SYSTEM_DEFS) {
    const id = idFor(d.path);
    const out = one(d.path, undefined);
    const w = F[d.key];
    if (d.kind === 'switch') {
      assert.match(out, new RegExp(`id="${id}-l"[^>]*>${rx(esc(w.label))}<`), d.path);
      assert.match(out, new RegExp(`aria-labelledby="${id}-l"`), d.path);
    } else if (d.kind === 'select' || d.kind === 'number' || d.kind === 'time' || d.kind === 'text' || d.kind === 'lines') {
      assert.match(out, new RegExp(`<label class="set-label" for="${id}">${rx(esc(w.label))}</label>`), d.path);
      assert.match(out, new RegExp(`id="${id}"`), d.path);
    }
    if (w.hint) {
      assert.match(out, new RegExp(`id="${id}-hint"[^>]*>${rx(esc(w.hint.slice(0, 24)))}`), `${d.path}: hint`);
      assert.match(out, new RegExp(`aria-describedby="[^"]*${id}-hint`), `${d.path}: described by`);
    } else assert.doesNotMatch(out, /-hint"/, `${d.path}: no hint, none drawn`);
    assert.doesNotMatch(out, /\sstyle\s*=|\son\w+\s*=/i, d.path);
  }
});

test('a number is a number input with the older limits; a time is a time input; the folder is a text box with its length; lists are text areas', () => {
  const keep = attrs(one('backup.keep', 10).match(/<input[^>]*>/)[0]);
  assert.deepEqual([keep.type, keep.min, keep.max, keep.value, keep.step, keep.inputmode], ['number', '1', '60', '10', '1', 'numeric']);
  const trend = attrs(one('research.trendingMinHnPoints', 100).match(/<input[^>]*>/)[0]);
  assert.deepEqual([trend.min, trend.max], ['1', '5000']);
  const time = attrs(one('backup.dailyTime', '02:30').match(/<input[^>]*>/)[0]);
  assert.deepEqual([time.type, time.value], ['time', '02:30']);
  const folder = attrs(one('backup.copyToDir', 'G:\\My Drive').match(/<input[^>]*>/)[0]);
  assert.deepEqual([folder.type, folder.maxlength, folder.value], ['text', '260', 'G:\\My Drive']);
  const ages = one('analytics.snapshotAgesHours', [1, 6, 24]);
  assert.match(ages, /<textarea[^>]*>1\n6\n24<\/textarea>/, 'one number on each line');
  assert.match(one('research.excludeTopics', ['crypto', 'sports']), /<textarea[^>]*>crypto\nsports<\/textarea>/);
  assert.match(one('research.competitors', undefined), /<textarea[^>]*><\/textarea>/);
});

test('a pick shows the older plain names for its choices, the saved one selected; a saved value that is not a choice is shown as it is, escaped, never hidden', () => {
  const sel = one('cloud.accelerator', 'NvidiaTeslaP100');
  assert.match(sel, /<option value="NvidiaTeslaT4">GPU T4 x2 \(recommended\)<\/option>/);
  assert.match(sel, /<option value="NvidiaTeslaP100" selected>One P100 GPU<\/option>/);
  assert.match(sel, /<option value="none">CPU only \(uses no GPU hours\)<\/option>/);
  assert.match(one('analytics.weeklyReportDay', 'Fri'), /<option value="Fri" selected>Friday<\/option>/);
  assert.match(one('aiClips.engine', 'wan'), /<option value="wan" selected>Wan 2\.2 \(experimental\)<\/option>/);
  const odd = one('cloud.accelerator', HOSTILE);
  assert.doesNotMatch(odd, /<img/);
  assert.match(odd, /&lt;img src=x onerror=alert\(1\)&gt;/);
  for (const proto of ['__proto__', 'constructor', 'toString']) assert.match(one('analytics.weeklyReportDay', proto), new RegExp(`<option value="${proto}" selected>${proto}</option>`), proto);
});

test('a switch is a real switch button with the older words; Series (Riso) is off unless the saved value is exactly true', () => {
  const btn = (s) => attrs(s.match(/<button[^>]*role="switch"[^>]*>/)[0]);
  assert.equal(btn(one('cloud.enabled', true))['aria-checked'], 'true');
  assert.equal(btn(one('cloud.enabled', false))['aria-checked'], 'false');
  assert.match(one('cloud.enabled', true), new RegExp(`>${rx(F.cloudOn.label)}<`));
  assert.match(one('cloud.enabled', true), new RegExp(rx(F.cloudOn.hint.slice(0, 30))));
  for (const v of [undefined, null, false, 'true', 1, 'on', HOSTILE]) assert.equal(btn(one('risoReels.enabled', v))['aria-checked'], 'false', String(v));
  assert.equal(btn(one('risoReels.enabled', true))['aria-checked'], 'true');
  assert.doesNotMatch(one('cloud.enabled', true), /set-all/, 'a Kaggle switch is not one of the "all videos" switches');
  assert.match(page('localhost'), /data-path="risoReels\.enabled"[^>]*data-kind="switch"(?![^>]*hidden)/, 'the Series switch is shown as in the older screen, not hidden');
});

test('the saved values are in the controls; a pending edit is shown in the phone rows and the saved one in the laptop controls', () => {
  const m = open();
  const card = SYSTEM_CARDS[0];
  const out = String(cardView(card, { store: m.store, readOnly: false }));
  assert.match(out, /value="10"/);
  assert.match(out, /value="02:30"/);
  m.store.apply('backup.keep', 12);
  assert.match(String(cardView(card, { store: m.store, readOnly: false })), /value="10"/, 'the laptop control shows the saved value (the typed text is in the box itself)');
  const ro = String(cardView(card, { store: m.store, readOnly: true }));
  assert.match(ro, /class="set-ro-v">12</, 'a page that turned read-only still shows what was typed');
});

test('Backups, Kaggle and Series (Riso) lead to their buttons with one link; no other card has one', () => {
  const lines = [...page('localhost').matchAll(/<p class="set-ops"><a class="tlink" href="#\/settings\/operations\?field=(\w+)">([^<]*)<\/a><\/p>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(lines, [['riso', S.cards.riso.ops], ['backups', S.cards.backup.ops], ['cloud', S.cards.cloud.ops]]);
  const out = panelOf(page('localhost'));
  const cards = out.split('<section class="set-card"').slice(1);
  assert.deepEqual(cards.map((c) => /set-ops/.test(c)), [true, true, false, false, false]);
  assert.ok(cards[0].indexOf('set-ops') > cards[0].indexOf('data-path="backup.pruneRendersAfterDays"'), 'the line comes after the fields');
});

test('the older buttons are NOT drawn here: no action button, no engine pack form, no Kaggle check, no backup list; only switches', () => {
  for (const host of ['localhost', '192.168.0.9']) {
    const out = panelOf(page(host, { risoReels: { enabled: true } })).replace(/<p class="set-ops">.*?<\/p>/g, ''); // the one plain line may NAME the buttons: it is words, not a button
    assert.doesNotMatch(out, /data-act=|data-action=|data-acc=/);
    assert.doesNotMatch(out, /Back up now|Test restore|Check Kaggle|Check accounts|Update engine|Activate|Save series|Restore|Delete backup|Run /);
    assert.doesNotMatch(out, /riso-activate-sha|riso-engine|sys-riso-engine|\/api\/riso|\/api\/ops|\/api\/cloud/);
    assert.deepEqual([...out.matchAll(/<button(?! type="button" class="tlink" data-jump)\b[^>]*>/g)].map((m) => attrs(m[0]).role).filter((r) => r !== 'switch'), [], `${host}: a button here is only ever a switch, or a jump to a part of the sheet`);
    assert.doesNotMatch(out, /<table|<dialog|alertdialog/);
  }
});

test('the phone gets words only: 30 rows, no control, the saved value read as words, and the same links', () => {
  const out = panelOf(page('192.168.0.9'));
  assert.equal([...out.matchAll(/class="set-ro"[^>]*data-path="([^"]+)"/g)].length, 30);
  assert.doesNotMatch(out, /class="set-ctl|<input|<select|<textarea|role="switch"|<button(?! type="button" class="tlink" data-jump)/); // the jumps to a part of the sheet change nothing
  assert.match(out, /class="set-ro-v">One P100 GPU</);
  assert.match(out, /class="set-ro-v">Friday</);
  assert.match(out, /class="set-ro-v">1\n6\n24</, 'a list reads as lines');
  assert.match(out, /class="set-ro-v">crypto\nsports</);
  assert.match(out, /class="set-ro-v">On</, 'the Kaggle switch is on');
  assert.match(page('192.168.0.9'), /Series \(Riso\)[\s\S]*?class="set-ro-v">Off<\/span><\/div><\/div><p class="set-ops">/, 'the Series switch reads Off and the link follows it');
  assert.match(out, /set-ops/);
  const folder = out.match(/data-path="backup\.copyToDir"[^>]*><span class="set-ro-l">[^<]*<\/span><span class="set-ro-v">([^<]*)</);
  assert.equal(folder[1], 'G:\\Fake Drive\\Backups', 'the laptop folder is shown to the phone as words, read-only');
});

test('a value from the data is escaped everywhere, in the controls and in the phone rows; a laptop-only folder the screen does not draw never appears', () => {
  const hostile = { backup: { ...saved().settings.backup, copyToDir: HOSTILE }, research: { ...saved().settings.research, competitors: [HOSTILE], excludeTopics: [`</textarea>${HOSTILE}`] }, analytics: { ...saved().settings.analytics, weeklyReportTime: HOSTILE } };
  for (const host of ['localhost', '192.168.0.9']) {
    const out = page(host, hostile);
    assert.doesNotMatch(out, /<img src=x/, host);
    assert.doesNotMatch(out, /<\/textarea><img/, host);
    assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/, host);
    assert.doesNotMatch(out, /FAKE_PRIVATE_FOLDER/, `${host}: the Series folders have no field and are never drawn`);
  }
});

test('long words wrap (a long folder, a long list line) and nothing carries an inline style, a handler, or a duplicate id', () => {
  const long = `G:\\${'Very-Long-Folder-Name-'.repeat(8)}`;
  const out = page('192.168.0.9', { backup: { ...saved().settings.backup, copyToDir: long } });
  assert.match(out, new RegExp(rx(long)));
  assert.doesNotMatch(out, /\sstyle\s*=|\son\w+\s*=/i);
  const ids = [...page('localhost').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'every id on the page is unique');
});

test('the errors of the System fields are the older plain sentences, including the one only a list of numbers has', () => {
  assert.equal(errorText('numbers', defOf('analytics.snapshotAgesHours')), 'Use numbers only, one on each line.');
  assert.match(errorText('range', defOf('backup.keep')), /from 1 to 60/);
  assert.match(errorText('range', defOf('cloud.maxWaitMinutes')), /from 30 to 720/);
  assert.match(errorText('time', defOf('backup.dailyTime')), /time such as/);
  assert.match(errorText('number', defOf('backup.keep')), /number/);
});

test('the note about saved values that were not valid names a System field by its own label, never its dotted name; an unknown one is just another setting', () => {
  const out = String(problemsNote([{ path: 'cloud.accelerator' }, { path: 'backup.keep' }, { path: 'risoReels.enabled' }, { path: 'x.y' }, { path: '__proto__' }]));
  assert.match(out, /Kaggle machine, Backups to keep on this PC, Show Series in the menu and enable the Series page, /);
  assert.doesNotMatch(out, /cloud\.accelerator|backup\.keep|risoReels/);
  assert.match(String(problemsNote([{ path: 'x.y' }])), /another setting/i);
});

test('every System card is part of the group (the paper reels switch of the drawn reels) and drawn in one place only', () => {
  assert.deepEqual(GROUPS.find((g) => g.id === 'system').cards, SYSTEM_CARDS.slice(0, -1));
  assert.equal(GROUPS.find((g) => g.id === 'reel-engine').cards.at(-1), SYSTEM_CARDS.at(-1));
  assert.equal(CARDS.filter((c) => c.section === 'system').length, 6);
  assert.equal(CARDS.filter((c) => c.defs.some((d) => d.path === 'backup.keep')).length, 1);
});
