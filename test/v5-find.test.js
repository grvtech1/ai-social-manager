// Row 1.5: the top bar's search. At most 8 lines out of screens, settings, automatic jobs, videos, picture posts and files, each
// leading to a place that exists; the list of keys; what is read and when; where a picked line goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_LINES, rank, isKeysWord, screenLines, jobLines, settingLines, videoLines, pictureLines, fileLines, pickLines, findLines } from '../public/v5/core/find.model.js';
import { ROUTES } from '../public/v5/core/routes.js';
import { screenName } from '../public/v5/core/page-title.js';
import { linesView, keysView, noteText, saidText } from '../public/v5/ui/find.view.js';
import { FIND, JOBS, KEY_LIST, SCREEN_WORDS } from '../public/v5/strings/en.find-all.js';
import { fieldHref, resolveTarget } from '../public/v5/features/settings/settings.model.js';
import { viewOfAddress } from '../public/v5/features/files/files.model.js';
import { DEFS } from '../public/v2/features/automations/automations.defs.js';
import { STRINGS as OLD } from '../public/v2/strings/en.js';
import { parseHash } from '../public/v2/core/route-parse.js';
import { buildVideos } from '../public/v2/shared/status-model.js';

globalThis.document ??= { querySelector: () => null }; // the shell's api looks for the page's own tag when it loads; the test hands over its own api
const { createFindSources } = await import('../public/v5/ui/find.sources.js');
const app = { routes: ROUTES, nameOf: screenName };
const quiet = () => { const was = console.error; console.error = () => {}; return () => { console.error = was; }; };

test('rank: the name itself first, then its start, its word starts, inside a word; every typed word has to be in it', () => {
  assert.deepEqual(['Voice', 'Voice speed', 'His own voice', 'Invoices'].map((n) => rank(n, 'voice')), [100, 80, 60, 40]);
  assert.equal(rank('Weekly report', 'report weekly'), 60);
  for (const [name, q] of [['Weekly report', 'weekly music'], ['Voice', ''], ['', 'voice'], ['Voice', '  !! ']]) assert.equal(rank(name, q), 0, `${name} / ${q}`);
  assert.ok(rank('आवाज़ की जाँच', 'आवाज़') > 0, 'Hindi words with their vowel signs');
});

test('screens come from the route table: every screen that needs no video can be found by its name, the others cannot', () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    const found = screenLines(screenName(name), ROUTES, screenName).map((l) => l.href);
    assert.equal(found.includes(`#/${name}`), !route.video, name);
  }
  for (const name of Object.keys(SCREEN_WORDS)) assert.ok(Object.hasOwn(ROUTES, name) && !ROUTES[name].video, `${name} is no screen of its own`);
  assert.deepEqual(screenLines('image posts', ROUTES, screenName).map((l) => l.href), ['#/pictures']);
});

test('the 13 automatic jobs have the names of the older page, and each leads to a switch, a button or a pause that exists', () => {
  assert.deepEqual(Object.keys(JOBS).sort(), DEFS.map((d) => d.id).sort());
  for (const [id, name] of Object.entries(JOBS)) {
    assert.equal(name, OLD.automations.routine[id].name, id);
    const [line] = jobLines(name, fieldHref);
    assert.equal(line.label, name);
    assert.ok(line.sub.length > 10, 'it says whether it is a switch or a button');
    const at = parseHash(line.href);
    if (id === 'imageposts') { assert.deepEqual([at.name, at.params], ['pictures', { daily: '1' }]); continue; }
    assert.equal(at.name, 'settings', id);
    assert.notEqual(line.href, '#/settings', `${id}: the setting it names is not on the screen`);
    const target = resolveTarget(at.rest, at.params);
    if (at.params.field) assert.equal(target.field, at.params.field, id);
    else assert.equal(target.group, at.rest[0], id);
  }
});

test('before the Settings screen has loaded a job with a switch is not offered with a wrong address', () => {
  assert.deepEqual(jobLines('Draft scripts', undefined), []);
  assert.equal(jobLines('Backup', undefined).length, 1);
});

test('videos, picture posts and files lead to their own place; a video with no screen of its own filters My videos', () => {
  assert.deepEqual(videoLines('lamp', [{ id: 'a', title: 'A desk lamp', href: '#/edit/a', note: 'Draft' }, { id: 'b', title: 'Other', href: '#/post/b' }]).map((l) => [l.href, l.sub]), [['#/edit/a', 'Draft']]);
  assert.equal(videoLines('lamp', [{ id: 'c', title: 'Lamp idea', href: '#/videos' }])[0].search, 'Lamp idea');
  assert.equal(pictureLines('lamp', [{ id: 'ip_1', title: 'Lamp tips' }])[0].href, '#/pictures/ip_1');
  const [named, spoken] = fileLines('rain', [{ name: 'Intro take.mp4', group: 'takes' }, { name: 'Soft rain.mp3', group: 'music' }]);
  assert.deepEqual(viewOfAddress(parseHash(named.href).params), { kind: 'music', q: 'Soft rain.mp3' });
  assert.equal(spoken.sub, FIND.spoken);
  assert.deepEqual(viewOfAddress(parseHash(fileLines('rain', [{ name: '', group: 'clips' }])[0].href).params), { kind: 'clips', q: 'rain' });
});

test('settings: a name fits best, a match by another word still counts, and the Settings screen order decides a tie', () => {
  const found = [{ label: 'Speaking speed', place: 'Voice', href: '#/settings/voice?field=a', waits: '' }, { label: 'Voice', place: 'Voice', href: '#/settings/voice?field=b', waits: 'Hidden' }];
  const out = settingLines('voice', found);
  assert.deepEqual(out.map((l) => l.label), ['Voice', 'Speaking speed']);
  assert.deepEqual(out.map((l) => l.sub), ['Hidden', 'In Settings, Voice']);
});

test('at most 8 lines; every kind that has a match keeps one; a setting does not repeat a job, and jobs on one card all stay', () => {
  const many = (kind, n, score) => Array.from({ length: n }, (_, i) => ({ kind, label: `${kind}${i}`, href: `#/${kind}/${i}`, score: score - i }));
  const out = pickLines([many('video', 20, 80), many('setting', 20, 60), many('file', 1, 20), many('picture', 1, 10)]);
  assert.equal(out.length, MAX_LINES);
  assert.deepEqual([...new Set(out.map((l) => l.kind))].sort(), ['file', 'picture', 'setting', 'video']);
  assert.deepEqual(out.map((l) => l.score), out.map((l) => l.score).toSorted((a, b) => b - a));
  assert.deepEqual(pickLines([[{ kind: 'job', href: '#/x', score: 100 }], [{ kind: 'setting', href: '#/x', score: 80 }]]).map((l) => l.kind), ['job']);
  assert.equal(pickLines([[{ kind: 'job', href: '#/x', score: 60 }, { kind: 'job', href: '#/x', score: 60 }]]).length, 2);
  assert.equal(pickLines([[{ kind: 'setting', href: '#/y', score: 60 }, { kind: 'setting', href: '#/y', score: 40 }]]).length, 1);
  assert.equal(pickLines([[]]).length, 0);
});

test('findLines: nothing for nothing typed; parts that have not arrived are simply not there yet', () => {
  assert.equal(findLines('  ', {}, app).length, 0);
  assert.deepEqual(findLines('results', {}, app).map((l) => l.href), ['#/results']);
});

test('the keys list: its own word, a screen for each block, and Ctrl K first', () => {
  for (const word of ['keys', 'Keys ', 'shortcuts', 'keyboard']) assert.equal(isKeysWord(word), true, word);
  for (const word of ['key', 'api keys', 'monkeys', '']) assert.equal(isKeysWord(word), false, word);
  for (const [screen] of KEY_LIST) assert.ok(screen === '' || Object.hasOwn(ROUTES, screen), screen);
  const out = String(keysView(screenName));
  assert.ok(out.includes('Ctrl K') && out.includes(FIND.everyScreen) && out.includes(`<h3>${screenName('edit')}</h3>`));
});

test('the markup escapes every value and marks one line; the note and the spoken count say what is there', () => {
  const lines = [{ kind: 'video', label: '<img src=x>', sub: '"quoted"', href: '#/a' }, { kind: 'screen', label: 'Results', sub: '', href: '#/results' }];
  const out = linesView(lines, 1).map(String).join('');
  assert.doesNotMatch(out, /<img/);
  assert.equal(out.match(/aria-selected="true"/g).length, 1);
  assert.match(out, /id="find-o-1" data-i="1" aria-selected="true"/);
  assert.equal(noteText({ lines: [], query: ' zzz ', busy: false }), 'Nothing called "zzz". Try another word.');
  assert.equal(noteText({ lines: [], query: 'zzz', busy: true }), FIND.looking);
  assert.match(noteText({ lines, query: 'a', failed: ['videos', 'files'] }), /Could not read your videos and your files/);
  assert.equal(saidText({ lines, busy: false }), '2 results');
  assert.equal(saidText({ lines: [], busy: true }), '', 'nothing is announced while it still reads');
  assert.equal(saidText({ lines: [], busy: false }), FIND.noResults);
  const unread = noteText({ lines: [], query: 'zzz', busy: false, failed: ['files'] });
  assert.match(unread, /^Could not read your files/);
  assert.doesNotMatch(unread, /zzz/, 'what was not read cannot be called missing');
  assert.equal(saidText({ lines: [], busy: false, failed: ['files'] }), unread);
});

/** The reads on a rig: answers by path, one clock the test turns. */
function rig({ fail = [], snapshot = { videos: [] } } = {}) {
  const asked = [];
  const waits = [];
  const answers = { '/api/image-posts': [{ id: 'ip_1', title: 'Lamp tips' }], '/api/settings': { settings: { production: { voice: { provider: 'upload' } } } } };
  const api = async (method, path) => {
    asked.push(`${method} ${path}`);
    if (fail.some((part) => path.startsWith(part))) throw new Error('no answer');
    return path.startsWith('/api/files') ? { groups: [{ kind: 'music', items: [{ name: 'Lamp song.mp3' }] }] } : answers[path];
  };
  const appData = () => ({
    load: async () => {},
    store: { get: () => (fail.includes('videos') ? { status: 'error', error: 'x', snapshot: null } : { status: 'ready', snapshot }) },
  });
  let changes = 0;
  const sources = createFindSources({ changed: () => { changes += 1; }, api, appData, timers: { setTimeout: (fn) => { waits.push(fn); return waits.length; }, clearTimeout: (n) => { if (n) waits[n - 1] = null; } } });
  // Turns the test's clock and waits until everything asked for these words has arrived (some of it is code loaded on first use).
  const settle = async (words) => {
    for (let turn = 0; turn < 500; turn += 1) {
      for (const [i, fn] of waits.entries()) { if (fn) { waits[i] = null; await fn(); } }
      await new Promise((r) => setTimeout(r, 10));
      if (!sources.read(words).busy) return;
    }
    assert.fail(`still reading: ${words}`);
  };
  return { asked, sources, settle, changes: () => changes };
}

test('nothing is read before he types; videos, posts and settings once for an opening, files for the words; reads only', async () => {
  const { asked, sources, settle, changes } = rig();
  assert.deepEqual(asked, []);
  assert.equal(sources.read('la').busy, true);
  sources.read('lam');
  sources.read('lamp');
  await settle('lamp');
  const now = sources.read('lamp');
  assert.equal(sources.read('l').busy, false, 'one letter asks for no file and leaves nothing waiting');
  assert.deepEqual(asked.filter((a) => a.includes('/api/files')), ['GET /api/files?q=lamp'], 'only the words he stopped at');
  assert.equal(asked.filter((a) => a === 'GET /api/image-posts').length, 1);
  assert.ok(asked.every((a) => a.startsWith('GET ')));
  assert.ok(changes() >= 3);
  assert.deepEqual(now.files, [{ name: 'Lamp song.mp3', group: 'music' }]);
  assert.equal(now.pictures.length, 1);
  sources.close();
  sources.read('la');
  assert.equal(asked.filter((a) => a === 'GET /api/image-posts').length, 2, 'the next opening reads again');
});

test('a video he set aside is still found, and its line says so', async () => {
  const aside = buildVideos({ items: [{ id: 'cnt_away', title: 'Lamp repair', state: 'idea', updated_at: '2026-10-01T10:00:00.000Z', aside: { at: '2026-12-30T10:00:00.000Z', canSetAside: true } }] });
  const { sources, settle } = rig({ snapshot: { videos: [], aside } });
  sources.read('lamp');
  await settle('lamp');
  const [found] = sources.read('lamp').videos;
  assert.deepEqual([found.title, found.note], ['Lamp repair', 'Set aside']);
});

test('a setting that waits on another choice says which one and leads to it', async () => {
  const { sources, settle } = rig();
  sources.read('voice');
  await settle('voice');
  const found = sources.read('voice').settings;
  assert.ok(found.length > 1);
  for (const e of found) assert.match(e.href, /^#\/settings\//, e.label);
  const hidden = found.filter((e) => e.waits);
  assert.ok(hidden.length > 0, 'with his own recordings chosen, a setting of another voice is hidden');
});

test('a part that cannot be read is named, and the rest still shows', async () => {
  const back = quiet();
  try {
    const { sources, settle } = rig({ fail: ['/api/files', '/api/image-posts', 'videos'] });
    sources.read('lamp');
    await settle('lamp');
    const now = sources.read('lamp');
    assert.deepEqual([...now.failed].sort(), ['files', 'pictures', 'videos']);
    assert.deepEqual([now.videos, now.pictures, now.files], [[], [], []]);
  } finally { back(); }
});
