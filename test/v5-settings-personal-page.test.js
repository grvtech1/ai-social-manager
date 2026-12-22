// App v5 (UI3 Settings slice C2, personalization): the group in the page, run on small stand-in elements (no browser, no network, no real file, voice, photo or
// account). What this proves: the frame (an empty file box, an empty words box and an UNTICKED consent box per upload card) is written once and each region
// is filled on its own, so typed words are never wiped by another repaint; a press asks first (focus on Cancel), nothing is sent until Yes, a double press
// sends once; after a change the consent box is unticked and, when it worked, the file and the words are emptied; a refused or half-sent upload ends in a plain
// sentence and a re-read; a deep link only moves the eye; a phone draws no field and no button; hostile text is escaped; a page that was left draws nothing.
// What it cannot prove: real focus, real layout, a real file box, a real screen reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountPersonal } from '../public/v5/features/settings/personal.page.js';
import { createEditStore } from '../public/v5/features/settings/settings.model.js';
import { personal as P } from '../public/v5/strings/en.personal.js';
import { personalDom, fakeFile } from './v5-personal-dom-rig.mjs';
import { RAW, refusal, fakeApp, WAV, MP3, PNG, bytes } from './v5-personal-fake-app.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 16; i += 1) await tick(); };
const OLD_CLIP = { id: 'ast_old', words: 'old words', consent: 1 };
const HOSTILE = '"><img src=x onerror=alert(1)>';

function rig({ phone = false, app = fakeApp(), withSlot = true, memory = {}, voice = { provider: 'kokoro', kokoroVoice: 'af_heart', kokoroSpeed: 1.1 } } = {}) {
  const doc = { activeElement: null, body: { name: 'body' } };
  doc.activeElement = doc.body;
  const dom = personalDom(doc);
  let box = dom.makeBox();
  const handlers = { click: [], keydown: [], input: [], change: [] };
  const view = { querySelector: (sel) => (sel === '[data-slot="personal"]' && withSlot ? box : null) };
  const state = { alive: true, phone, phoneSeen: 0, reloads: 0, blocked: false };
  const store = createEditStore({ settings: { production: { voice } }, memory });
  const page = mountPersonal({
    view, doc, request: app.request, upload: app.upload, isAlive: () => state.alive, listen: (type, fn) => handlers[type].push(fn),
    phone: () => state.phone, onPhone: () => { state.phone = true; state.phoneSeen += 1; }, blocked: () => state.blocked, reload: () => { state.reloads += 1; }, store, timeZone: 'UTC',
  });
  const fire = (type, ev) => { for (const fn of handlers[type]) fn(ev); };
  return {
    app, doc, page, state, dom, store, byFid: dom.byFid, byPer: dom.byPer, nodes: dom.nodes, region: dom.region, html: dom.html, card: dom.card, fire,
    box: () => box,
    fresh() { box = dom.makeBox(); }, // the Settings page was written again: its slot is a new, empty element
    click(el) { el.focus(); fire('click', { target: el }); },
    press(fid) { this.click(dom.byFid(fid)); },
    key(key, target = doc.activeElement) { const ev = { key, target, prevented: false, preventDefault() { this.prevented = true; } }; fire('keydown', ev); return ev; },
    type(fid, text) { const el = dom.byFid(fid); el.value = text; fire('input', { target: el }); },
    tick(fid) { const el = dom.byFid(fid); el.checked = !el.checked; fire('change', { target: el }); },
    choose(fid, file) { const el = dom.byFid(fid); el.files = [file]; fire('change', { target: el }); },
  };
}
const opened = async (over) => { const r = rig(over); r.page.show(); await flush(); return r; };
const wavFile = (over = {}) => fakeFile({ name: 'my-private-name.wav', bytes: WAV, ...over });
const pngFile = (over = {}) => fakeFile({ name: 'my-private-face.png', bytes: PNG, ...over });
/** The clip form filled in as a person would: a file, the words and the consent box. */
const fillClip = (r, { words = 'hello there', consent = true, file = wavFile() } = {}) => { r.choose('ref-file', file); r.type('ref-words', words); if (consent) r.tick('ref-consent'); };
const fillPhoto = (r, { consent = true, file = pngFile() } = {}) => { r.choose('photo-file', file); if (consent) r.tick('photo-consent'); };
const noPrivate = (r) => { const all = r.box().html + r.html(); for (const word of ['my-private', 'someone', 'secret', 'RAW-WORDS', 'onerror=alert']) assert.ok(!all.includes(word), `no ${word} in the page`); };

test('show() draws the frame once, reads only (GET), and changes nothing; every upload card has an empty file box, an empty words box and an UNTICKED consent box', async () => {
  const r = await opened({ app: fakeApp({ clip: OLD_CLIP, photoId: 'ast_pic9' }) });
  assert.deepEqual(r.app.writes(), []);
  assert.ok(r.app.calls.every((c) => c[0] === 'GET'));
  assert.equal(r.box().frames, 1, 'the frame is written once');
  for (const fid of ['ref-file', 'ref-words', 'ref-consent', 'photo-file', 'photo-consent']) assert.ok(r.byFid(fid), fid);
  assert.match(r.byFid('ref-file').tag, /accept="\.wav,\.mp3"/);
  assert.match(r.byFid('photo-file').tag, /accept="\.png,\.jpg,\.jpeg"/);
  assert.match(r.byFid('ref-consent').tag, /type="checkbox"/);
  const everything = r.box().html + r.html();
  assert.doesNotMatch(everything, /\schecked[\s>=]/, 'nothing is ever pre-ticked');
  assert.doesNotMatch(everything, /<input[^>]*\svalue=/, 'no box is ever given a value');
  assert.doesNotMatch(everything, /style=/);
  assert.equal(r.byFid('ref-consent').checked, false);
  assert.match(r.region('ref-state').html, /data-consent="given"/);
  assert.match(r.region('photo-state').html, /src="\/files\/uploads\/ast_pic9\.png"/);
  noPrivate(r);
});

test('every card shows exactly one of the three plain scope labels', async () => {
  const r = await opened();
  const cardsHtml = ['sample', 'ref', 'photo', 'memory', 'machine'].map((id) => r.box().html.match(new RegExp(`id="per-${id}"[\\s\\S]*?<\\/section>`))[0]);
  assert.equal(cardsHtml.length, 5);
  const labels = Object.values(P.scopes);
  for (const c of cardsHtml) {
    const found = labels.filter((l) => c.includes(`>${l}<`));
    assert.equal(found.length, 1, 'one label per card');
    assert.match(c, new RegExp(`${P.scopeLabel}:`));
  }
  assert.ok(cardsHtml[4].includes(`>${P.scopes.app}<`) && cardsHtml[1].includes(`>${P.scopes.future}<`));
});

test('with no personal slot on the page (another group is open) nothing is requested', async () => {
  const r = await opened({ withSlot: false });
  assert.deepEqual(r.app.calls, []);
});

test('a phone page reads and draws words only: no field, no button; a press sends nothing', async () => {
  const r = await opened({ phone: true, app: fakeApp({ clip: OLD_CLIP, photoId: 'ast_pic9' }) });
  assert.doesNotMatch(r.box().html, /<input|<textarea|<button/);
  assert.equal(r.nodes().filter((n) => n.dataset.per || n.dataset.perInput).length, 0);
  assert.doesNotMatch(r.html(), /<button|<input|<textarea/);
  assert.match(r.region('top').html, new RegExp(P.phoneLine));
  assert.match(r.region('ref-state').html, new RegExp(P.states.ok));
  assert.deepEqual(r.app.writes(), []);
  assert.ok(r.app.reads().includes('/api/settings/voice-ref'));
});

test('a clip: Save with a file, the words and the box ticked ASKS first (focus on Cancel, the question names the consent) and sends nothing; Yes sends ONE request', async () => {
  const r = await opened({ app: fakeApp({ clip: OLD_CLIP }) });
  fillClip(r);
  r.press('save:ref');
  await flush();
  assert.deepEqual(r.app.writes(), [], 'the first press sends nothing');
  assert.ok(r.byFid('cancel:ref') && r.byFid('confirm:ref'));
  assert.equal(r.doc.activeElement, r.byFid('cancel:ref'), 'the question opens on Cancel');
  assert.ok(r.region('ref-act').html.indexOf('data-per="cancel"') < r.region('ref-act').html.indexOf('data-per="confirm"'), 'Cancel comes first');
  assert.match(r.region('ref-act').html, /role="alertdialog"/);
  assert.match(r.region('ref-act').html, new RegExp(P.ref.saveBody.slice(0, 40)));
  r.press('confirm:ref');
  r.fire('click', { target: r.byFid('confirm:ref') ?? { closest: () => null } }); // a second press that reaches the page before it drew again
  await flush();
  assert.equal(r.app.writes().length, 1, 'one request');
  assert.equal(new URL(r.app.writes()[0][2], 'http://example.test').searchParams.get('transcript'), 'hello there');
  assert.equal(r.byFid('ref-consent').checked, false, 'the consent box is unticked after the change');
  assert.equal(r.byFid('ref-file').files.length, 0, 'the file box is emptied when it worked');
  assert.equal(r.byFid('ref-words').value, '', 'and so are the words');
  assert.match(r.region('ref-state').html, /8 Dec|22 Dec/);
  assert.match(r.region('ref-act').html, new RegExp(P.said.refSaved));
  assert.doesNotMatch(r.region('ref-act').html, /role="alertdialog"/);
  assert.ok(r.box().contains(r.doc.activeElement), 'focus did not fall out of the group');
  noPrivate(r);
});

test('Cancel and Esc close the question and put focus back on the Save button; nothing is sent; the typed words and the file stay', async () => {
  const r = await opened();
  fillClip(r);
  r.press('save:ref');
  await flush();
  r.press('cancel:ref');
  assert.equal(r.byFid('cancel:ref'), null);
  assert.equal(r.doc.activeElement, r.byFid('save:ref'));
  assert.equal(r.byFid('ref-words').value, 'hello there');
  assert.equal(r.byFid('ref-file').files.length, 1);
  r.press('save:ref');
  await flush();
  const esc = r.key('Escape');
  assert.equal(esc.prevented, true);
  assert.equal(r.byFid('confirm:ref'), null);
  assert.equal(r.doc.activeElement, r.byFid('save:ref'));
  assert.deepEqual(r.app.writes(), []);
});

test('changing the file, the words or the consent box closes an open question (it was about the old ones)', async () => {
  for (const change of [(r) => r.choose('ref-file', wavFile({ name: 'other.wav' })), (r) => r.type('ref-words', 'changed'), (r) => r.tick('ref-consent')]) {
    const r = await opened();
    fillClip(r);
    r.press('save:ref');
    await flush();
    assert.ok(r.byFid('confirm:ref'));
    change(r);
    assert.equal(r.byFid('confirm:ref'), null);
    assert.deepEqual(r.app.writes(), []);
  }
});

test('a save that is not ready says why and puts focus on the control it is about, and sends nothing', async () => {
  const r = await opened();
  r.press('save:ref');
  await flush();
  assert.equal(r.region('ref-act').html.includes(P.errors.noFile), true);
  assert.equal(r.doc.activeElement, r.byFid('ref-file'));
  r.choose('ref-file', wavFile());
  r.press('save:ref');
  await flush();
  assert.ok(r.region('ref-act').html.includes(P.errors.noWords));
  assert.equal(r.doc.activeElement, r.byFid('ref-words'));
  r.type('ref-words', 'hello');
  r.press('save:ref');
  await flush();
  assert.ok(r.region('ref-act').html.includes(P.errors.noConsent));
  assert.equal(r.doc.activeElement, r.byFid('ref-consent'));
  r.choose('ref-file', fakeFile({ name: 'x.wav', bytes: MP3 }));
  r.tick('ref-consent');
  r.press('save:ref');
  await flush();
  assert.ok(r.region('ref-act').html.includes(P.errors.badContent));
  assert.equal(r.doc.activeElement, r.byFid('ref-file'));
  r.choose('ref-file', fakeFile({ name: 'x.wav', bytes: WAV, size: 31 * 1024 * 1024 }));
  r.press('save:ref');
  await flush();
  assert.ok(r.region('ref-act').html.includes(P.errors.refTooBig));
  assert.deepEqual(r.app.writes(), []);
  assert.equal(r.byFid('confirm:ref'), null);
});

test('a clip the app refuses ends in one plain sentence from the code, the old clip is shown, the consent box is unticked and the file stays for another try', async () => {
  const r = await opened({ app: fakeApp({ clip: OLD_CLIP, rules: { 'POST /api/settings/voice-ref': { throw: refusal('validation_failed', 422) } } }) });
  fillClip(r);
  r.press('save:ref');
  await flush();
  r.press('confirm:ref');
  await flush();
  assert.equal(r.app.writes().length, 1);
  assert.ok(r.region('ref-act').html.includes(`${P.errors.rejected} ${P.errors.stillThere}`));
  assert.equal(r.byFid('ref-consent').checked, false, 'consent is never left ticked');
  assert.equal(r.byFid('ref-file').files.length, 1, 'the file stays so it can be fixed and tried again');
  assert.equal(r.byFid('ref-words').value, 'hello there');
  assert.match(r.region('ref-state').html, /data-consent="given"/, 'the state was read again: the old clip is still saved');
  assert.match(r.region('ref-act').html, /role="alert"/);
  noPrivate(r);
});

test('a half-sent upload (the connection is lost) says to look at the state, offers Try again that only reads, and never repeats the send', async () => {
  const app = fakeApp({ clip: OLD_CLIP, rules: { 'POST /api/settings/voice-ref': { throw: refusal('offline', 0) } } });
  const r = await opened({ app });
  fillClip(r);
  r.press('save:ref');
  await flush();
  r.press('confirm:ref');
  await flush();
  assert.ok(r.region('ref-act').html.includes(P.errors.offline));
  assert.doesNotMatch(r.region('ref-act').html, new RegExp(P.errors.stillThere));
  const readsBefore = app.reads().length;
  r.press('retry:msg-ref');
  await flush();
  assert.equal(app.writes().length, 1, 'Try again never sends the file again');
  assert.ok(app.reads().length > readsBefore, 'it reads again');
});

test('a stale page offers Reload page; "laptop only" turns the page into a phone page', async () => {
  const stale = await opened({ app: fakeApp({ rules: { 'POST /api/settings/voice-ref': { throw: refusal('csrf', 403) } } }) });
  fillClip(stale);
  stale.press('save:ref');
  await flush();
  stale.press('confirm:ref');
  await flush();
  assert.ok(stale.byFid('reload:msg-ref'));
  assert.equal(stale.byFid('retry:msg-ref'), null);
  stale.press('reload:msg-ref');
  assert.equal(stale.state.reloads, 1);
  const lap = await opened({ app: fakeApp({ rules: { 'POST /api/settings/voice-ref': { throw: refusal('laptop_only', 403) } } }) });
  fillClip(lap);
  lap.press('save:ref');
  await flush();
  lap.press('confirm:ref');
  await flush();
  assert.equal(lap.state.phoneSeen, 1);
  lap.page.redraw();
  assert.doesNotMatch(lap.box().html, /<input|<textarea/, 'the page was drawn again as a phone page');
});

test('while the Save bar saves, a press says so and sends nothing', async () => {
  const r = await opened();
  r.state.blocked = true;
  fillClip(r);
  r.press('save:ref');
  await flush();
  assert.ok(r.region('ref-act').html.includes(P.errors.waiting));
  assert.equal(r.byFid('confirm:ref'), null);
  assert.deepEqual(r.app.writes(), []);
});

test('Remove the clip: asked first with Cancel first, Esc cancels, Yes sends ONE delete (a double press too), and the state is read again', async () => {
  const r = await opened({ app: fakeApp({ clip: OLD_CLIP }) });
  r.press('remove:ref');
  assert.equal(r.doc.activeElement, r.byFid('cancel:ref'));
  assert.match(r.region('ref-act').html, new RegExp(P.ref.removeBody.slice(0, 30)));
  r.key('Escape');
  assert.equal(r.byFid('cancel:ref'), null);
  assert.equal(r.doc.activeElement, r.byFid('remove:ref'), 'focus goes back to Remove');
  r.press('remove:ref');
  r.press('confirm:ref');
  r.fire('click', { target: { closest: () => r.byPer('confirm'), contains: () => true } });
  await flush();
  assert.deepEqual(r.app.writes(), [['DELETE', '/api/settings/voice-ref', undefined]]);
  assert.match(r.region('ref-state').html, new RegExp(P.ref.none));
  assert.equal(r.byFid('remove:ref'), null, 'nothing left to remove');
  assert.match(r.region('ref-act').html, new RegExp(P.said.refRemoved));
  assert.ok(r.box().contains(r.doc.activeElement));
});

test('a photo: Save asks first, then two requests; the picture is shown only through the app\'s own address; the question names what the photo is used for', async () => {
  const r = await opened();
  fillPhoto(r);
  r.press('save:photo');
  await flush();
  assert.deepEqual(r.app.writes(), []);
  assert.match(r.region('photo-act').html, /Kaggle/);
  assert.match(r.region('photo-act').html, /never sent to an AI/);
  assert.equal(r.doc.activeElement, r.byFid('cancel:photo'));
  r.press('confirm:photo');
  await flush();
  assert.equal(r.app.writes().length, 2);
  assert.equal(r.byFid('photo-consent').checked, false);
  assert.equal(r.byFid('photo-file').files.length, 0);
  const imgs = [...r.region('photo-state').html.matchAll(/<img[^>]*src="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(imgs, ['/files/uploads/ast_pic1.png']);
  assert.doesNotMatch(r.box().html + r.html(), /data:|blob:|https?:/, 'no address from elsewhere and no data in the page');
  assert.match(r.region('photo-act').html, new RegExp(P.said.photoSaved));
  noPrivate(r);
});

test('a photo row whose address is not the app\'s own is not drawn: the page says the picture could not be shown; a row that is not in the newest files says so', async () => {
  const app = fakeApp({ photoId: 'ast_pic9' });
  app.app.assets = [{ id: 'ast_pic9', kind: 'presenter_photo', voice_consent: 1, url: 'https://example.test/face.png' }];
  const r = await opened({ app });
  assert.doesNotMatch(r.html(), /<img/);
  assert.ok(r.region('photo-state').html.includes(P.photo.unread));
  app.app.assets = [{ id: 'ast_pic9', kind: 'presenter_photo', voice_consent: 1, url: 'data:image/png;base64,AAAA' }];
  r.page.show();
  await flush();
  assert.doesNotMatch(r.html(), /<img|data:/);
  app.app.assets = [];
  r.page.show();
  await flush();
  assert.ok(r.region('photo-state').html.includes(P.photo.missing), 'not in the list: it may be older than the newest 200 files');
  assert.ok(r.region('photo-state').html.includes(P.photo.consentUnlisted));
  assert.doesNotMatch(r.region('photo-state').html, /save the photo again|Save the photo/i);
});

test('Remove the photo asks first, sends one request with an empty photo, and reads again; the photo only stops being used and says what stays', async () => {
  const r = await opened({ app: fakeApp({ photoId: 'ast_pic9' }) });
  r.press('remove:photo');
  assert.equal(r.doc.activeElement, r.byFid('cancel:photo'));
  assert.ok(r.byFid('cancel:photo') && !r.byFid('cancel:ref'), 'the question belongs to the photo card only');
  r.press('confirm:photo');
  await flush();
  assert.deepEqual(r.app.writes(), [['PUT', '/api/settings', { presenter: { photoAssetId: '' } }]]);
  assert.match(r.region('photo-state').html, new RegExp(P.photo.none));
  assert.doesNotMatch(r.region('photo-state').html, /<img/);
  assert.match(r.region('photo-act').html, new RegExp(P.said.photoRemoved));
  assert.doesNotMatch(r.region('photo-act').html, /withdraw/i);
  assert.equal(r.app.app.assets.length, 1, 'the library keeps the photo row, as the app does');
});

test('consent is shown as the app has it: given, none and not known each in their own words; a photo or clip with no consent on record is told so', async () => {
  const none = await opened({ app: fakeApp({ clip: { ...OLD_CLIP, consent: 0 } }) });
  assert.match(none.region('ref-state').html, /data-consent="none"/);
  assert.ok(none.region('ref-state').html.includes(P.ref.consentNone));
  const broken = await opened({ app: fakeApp({ clip: OLD_CLIP, rules: { 'GET /api/assets': { throw: refusal('offline', 0) } } }) });
  assert.match(broken.region('ref-state').html, /data-consent="unknown"/, 'the rows could not be read: not known, never "given"');
  assert.ok(broken.region('ref-state').html.includes(P.ref.consentUnknown));
});

test('the sample plays through ONE request for a double press and shows a sound element only for the app\'s own address; failures say so', async () => {
  const r = await opened();
  r.press('play');
  r.fire('click', { target: r.byFid('play') ?? { closest: () => null } });
  await flush();
  assert.equal(r.app.writes().length, 1);
  assert.deepEqual(r.app.writes()[0], ['POST', '/api/voices/kokoro/preview', { voice: 'af_heart', speed: 1.1 }]);
  assert.match(r.region('sample').html, /<audio[^>]*src="\/files\/media\/previews\/kokoro_af_heart_110\.wav"/);
  assert.equal(r.box().querySelector('[data-per-audio]').played, 1, 'it asked the sound to play once');
  const bad = await opened({ app: fakeApp({ rules: { 'POST /api/voices/kokoro/preview': { throw: refusal('internal', 500) } } }) });
  bad.press('play');
  await flush();
  assert.doesNotMatch(bad.region('sample').html, /<audio/);
  assert.ok(bad.region('sample').html.includes(P.sample.failed));
  const other = await opened({ voice: { provider: 'sapi', kokoroVoice: 'af_heart', kokoroSpeed: 1.1 } });
  other.press('play');
  await flush();
  assert.ok(other.region('sample').html.includes(P.sample.notThisVoice));
  assert.deepEqual(other.app.writes(), []);
});

test('hostile text from the app (a clip\'s words, a Windows voice name, brand memory) is escaped; long words wrap through the card\'s own class', async () => {
  const app = fakeApp({ clip: { ...OLD_CLIP, words: HOSTILE + ' x'.repeat(5) + 'W'.repeat(300) }, windows: [{ name: HOSTILE }] });
  const r = await opened({ app, voice: { provider: 'sapi' }, memory: { doList: [HOSTILE, 'L'.repeat(400)], avoidList: ['plain'], vocabulary: [], notes: HOSTILE } });
  const text = r.box().html + r.html();
  assert.doesNotMatch(text, /<img src=x/);
  assert.ok(text.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(r.region('ref-state').html, /class="per-words"/);
  assert.match(r.region('machine').html, /class="acc-rows"/);
  assert.match(r.region('memory').html, /class="per-notes"/);
});

test('brand memory is shown read-only with a link to where it is changed; it is the saved memory, and a phone sees the same', async () => {
  const memory = { doList: ['Say hello'], avoidList: [], vocabulary: ['Word'], notes: 'my notes' };
  for (const phone of [false, true]) {
    const r = await opened({ memory, phone });
    const html = r.region('memory').html;
    assert.match(html, /Say hello/);
    assert.match(html, /my notes/);
    assert.match(html, /href="#\/settings\/brand\?field=memory\.doList"/);
    assert.doesNotMatch(html, /<input|<textarea|<button/);
    assert.deepEqual(r.app.writes(), []);
  }
});

test('a deep link only moves the eye: it scrolls and focuses a card, sends and ticks nothing; odd names select nothing', async () => {
  const r = rig();
  r.page.show('photo');
  await flush();
  assert.equal(r.card('per-photo').scrolled, 1);
  assert.equal(r.card('per-photo').focused, 1);
  assert.deepEqual(r.app.writes(), []);
  assert.equal(r.byFid('photo-consent').checked, false);
  for (const odd of ['__proto__', 'constructor', 'confirm', 'photo-remove', 'ref-save', '../x', 'x'.repeat(2000), null, 3, { toString: () => 'photo' }, ['photo']]) {
    const before = r.card('per-ref').focused + r.card('per-photo').focused + r.card('per-sample').focused;
    assert.equal(r.page.reveal(odd), false, String(odd).slice(0, 12));
    assert.equal(r.card('per-ref').focused + r.card('per-photo').focused + r.card('per-sample').focused, before);
  }
  assert.deepEqual(r.app.writes(), []);
});

test('typed() says a file or words are waiting, wipe() empties every box and closes a question, and a page that was left draws nothing', async () => {
  const r = await opened();
  assert.equal(r.page.typed(), false);
  r.choose('photo-file', pngFile());
  assert.equal(r.page.typed(), true);
  r.page.wipe();
  assert.equal(r.page.typed(), false);
  r.type('ref-words', 'abc');
  assert.equal(r.page.typed(), true);
  fillClip(r);
  r.press('save:ref');
  await flush();
  assert.ok(r.byFid('confirm:ref'));
  r.page.wipe();
  assert.equal(r.byFid('confirm:ref'), null);
  assert.equal(r.byFid('ref-consent').checked, false, 'the consent box is unticked');
  assert.equal(r.byFid('ref-words').value, '');
  const writes = r.region('ref-act').writes;
  r.state.alive = false;
  r.page.show();
  r.page.destroy();
  await flush();
  assert.equal(r.region('ref-act').writes, writes, 'nothing is drawn after the page was left');
});

test('a late answer after the page was left draws nothing and a press after it does nothing', async () => {
  let release;
  const hold = new Promise((res) => { release = res; });
  const r = await opened({ app: fakeApp({ hold }) });
  fillClip(r);
  r.press('save:ref');
  await flush();
  r.press('confirm:ref');
  await flush();
  const writes = r.region('ref-act').writes;
  r.state.alive = false;
  release();
  await flush();
  assert.equal(r.region('ref-act').writes, writes);
  r.fire('click', { target: r.byFid('save:ref') ?? { closest: () => null } });
  await flush();
  assert.equal(r.app.writes().length, 1);
});

test('the frame is written again only when the page was written again or turned into a phone page; typing is not wiped by another region being drawn', async () => {
  const r = await opened({ app: fakeApp({ clip: OLD_CLIP }) });
  r.type('ref-words', 'half typed');
  r.press('refresh');
  await flush();
  assert.equal(r.box().frames, 1);
  assert.equal(r.byFid('ref-words').value, 'half typed', 'a repaint of the regions leaves the typed words alone');
  r.page.redraw();
  assert.equal(r.box().frames, 1);
  assert.ok(bytes('x').length);
});

test('the Settings page written again (Discard) closes an open question: no question stays behind the new, empty form, and Yes has nothing to send', async () => {
  const r = await opened({ app: fakeApp({ clip: OLD_CLIP, photoId: 'ast_pic9' }) });
  fillClip(r);
  r.press('save:ref');
  await flush();
  assert.ok(r.byFid('confirm:ref'), 'the question is open');
  r.fresh();
  r.page.redraw();
  await flush();
  assert.equal(r.byFid('confirm:ref'), null, 'no question behind the wiped form');
  assert.doesNotMatch(r.html(), /alertdialog/);
  assert.deepEqual(r.app.writes(), []);
  r.press('remove:photo');
  await flush();
  assert.ok(r.byFid('confirm:photo'));
  r.fresh();
  r.page.redraw();
  await flush();
  assert.equal(r.byFid('confirm:photo'), null);
  assert.deepEqual(r.app.writes(), []);
});

test('wipe() pauses a sample that is playing, and the next paint does not start it again', async () => {
  const r = await opened();
  r.press('play');
  await flush();
  const audio = r.box().querySelector('[data-per-audio]');
  assert.ok(audio, 'the sample is drawn');
  const played = audio.played;
  r.page.wipe();
  assert.equal(audio.paused, 1, 'wipe stops the sound');
  r.page.redraw();
  assert.equal(audio.played, played, 'and does not play it again');
});

test('the same size, time and first bytes under another name is another file: after a half-done photo, the new file uploads again', async () => {
  const rules = { 'PUT /api/settings': { throw: refusal('internal', 500) } };
  const app = fakeApp({ rules });
  const r = await opened({ app });
  fillPhoto(r, { file: pngFile({ name: 'first.png' }) });
  r.press('save:photo');
  await flush();
  r.press('confirm:photo');
  await flush();
  assert.equal(app.writes().filter((c) => c[0] === 'UPLOAD').length, 1);
  delete rules['PUT /api/settings'];
  fillPhoto(r, { file: pngFile({ name: 'second.png' }) });
  r.press('save:photo');
  await flush();
  r.press('confirm:photo');
  await flush();
  assert.equal(app.writes().filter((c) => c[0] === 'UPLOAD').length, 2, 'the other name is a new upload, never the old picture');
});

test('a second Save press while the first press is still reading the file sends no second question and reads the file once', async () => {
  const r = await opened();
  let slices = 0;
  let release;
  const gate = new Promise((res) => { release = res; });
  const file = pngFile();
  file.slice = () => { slices += 1; return { arrayBuffer: async () => { await gate; return PNG.slice(0, 16).buffer; } }; };
  fillPhoto(r, { file });
  r.press('save:photo');
  r.press('save:photo');
  release();
  await flush();
  assert.equal(slices, 1, 'the file was read once');
  assert.ok(r.byFid('confirm:photo'), 'one question is open');
  assert.deepEqual(r.app.writes(), []);
});
