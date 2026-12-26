// App v5 (UI3 Settings slice C2, personalization): the group as markup. Pure: state in, markup out. What this proves: the frame has an empty file box, an empty
// words box and an unticked consent box per upload card and none on a phone; each card shows exactly one plain scope label; ids and focus names are unique
// (the two questions can be open in the same page); every state has its words (never colour alone); hostile values are escaped; no style attribute; a picture or
// a sound is drawn only from the app's own address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { personalSkeletonView, personalRegionViews, REGIONS } from '../public/v5/features/settings/personal.view.js';
import { personal as P } from '../public/v5/strings/en.personal.js';

const HOSTILE = '"><img src=x onerror=alert(1)>';
const part = (status = 'ready', data = null, kind = null) => Object.freeze({ status, data, kind });
const REF = Object.freeze({ state: 'saved', id: 'ast_1', day: '8 Dec', words: 'old words', consent: 'given' });
const PHOTO = Object.freeze({ state: 'set', id: 'ast_2', url: '/files/uploads/ast_2.png', consent: 'given', found: true });
const TOOLS = Object.freeze({ model: 'ready', rig: 'ready', windows: 'off' });
const state = (over = {}) => ({ ref: part('ready', REF), photo: part('ready', PHOTO), tools: part('ready', TOOLS), ready: part('idle'), confirm: null, busy: null, doing: null, sample: { status: 'idle', url: null }, message: null, done: 0, ...over });
const all = (s, o) => { const v = personalRegionViews(s, o); return REGIONS.map((id) => String(v[id])).join('\n'); };
const ids = (text) => [...text.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const fids = (text) => [...text.matchAll(/data-fid="([^"]+)"/g)].map((m) => m[1]);

test('the frame has one card per card id, in order, each with its name, ONE plain scope label and its own region(s); the regions match the list', () => {
  const frame = String(personalSkeletonView());
  assert.deepEqual([...frame.matchAll(/<section[^>]*id="per-([\w-]+)"/g)].map((m) => m[1]), ['sample', 'ref', 'photo', 'memory', 'machine', 'ready']);
  assert.deepEqual([...frame.matchAll(/data-region="([\w-]+)"/g)].map((m) => m[1]), REGIONS);
  const labelOf = (id) => frame.match(new RegExp(`id="per-${id}"[\\s\\S]*?data-scope="(\\w+)"`))[1];
  assert.deepEqual(['sample', 'ref', 'photo', 'memory', 'machine', 'ready'].map(labelOf), ['future', 'future', 'future', 'future', 'app', 'app']);
  assert.equal(frame.match(/data-scope="/g).length, 6, 'one label for each card');
  assert.equal(ids(frame).length, new Set(ids(frame)).size, 'every id is used once');
  assert.doesNotMatch(frame, /style=|\schecked[\s>=]|<input[^>]*\svalue=/);
  assert.equal(frame.match(/<h3 /g).length, 6);
  assert.match(frame, /<h3 id="per-h-photo">Your presenter photo<\/h3>/);
});

test('the file, words and consent boxes are tied to their labels, are empty and unticked, and limited to the older types; a phone frame has none', () => {
  const frame = String(personalSkeletonView({ phone: false }));
  for (const id of ['per-ref-file', 'per-ref-words', 'per-ref-consent', 'per-photo-file', 'per-photo-consent']) {
    assert.ok(ids(frame).includes(id), id);
    assert.match(frame, new RegExp(id.endsWith('consent') ? `<label[^>]*><input type="checkbox" id="${id}"` : `<label[^>]*for="${id}"`), `${id} has a label`);
  }
  assert.match(frame, /id="per-ref-file" accept="\.wav,\.mp3"/);
  assert.match(frame, /id="per-photo-file" accept="\.png,\.jpg,\.jpeg"/);
  assert.match(frame, /<textarea[^>]*maxlength="500"/);
  assert.equal(frame.match(/type="checkbox"/g).length, 2);
  assert.equal(frame.match(/type="file"/g).length, 2);
  const phone = String(personalSkeletonView({ phone: true }));
  assert.doesNotMatch(phone, /<input|<textarea|<button|<label/);
  assert.equal(phone.match(/data-scope="/g).length, 6, 'a phone sees the same scope labels');
});

test('a card says what is not changed: videos already made keep what they have, in the clip, the photo and the memory words', () => {
  const frame = String(personalSkeletonView());
  assert.match(frame, /Videos already made keep the voice they have/);
  assert.match(frame, /Videos already made keep the picture they have/);
  assert.match(frame, /Scripts already written are not changed/);
  assert.match(frame, /The sample is only for listening/);
});

test('every region has markup for every state, and nothing has a style attribute', () => {
  const states = [
    state(), state({ ref: part('loading'), photo: part('idle'), tools: part('loading') }), state({ ref: part('failed', null, 'offline'), photo: part('failed', null, 'stale'), tools: part('failed', null, 'other') }),
    state({ ref: part('ready', { ...REF, state: 'none' }), photo: part('ready', { ...PHOTO, state: 'none' }) }), state({ busy: 'ref', doing: 'ref-save' }), state({ busy: 'photo', doing: 'photo-remove' }),
    state({ sample: { status: 'making', url: null } }), state({ sample: { status: 'ready', url: '/files/media/previews/x.wav' } }),
  ];
  for (const s of states) for (const phone of [false, true]) {
    const v = personalRegionViews(s, { phone, memory: {} });
    assert.deepEqual(Object.keys(v), REGIONS);
    assert.doesNotMatch(all(s, { phone }), /style=/);
    assert.ok(Object.isFrozen(v));
  }
});

test('a read part says it is being read, or could not be read with Try again (Reload page for a stale page); a phone sees the words only', () => {
  const loading = all(state({ ref: part('loading'), photo: part('idle'), tools: part('loading') }), {});
  assert.ok(loading.split(P.loading).length >= 4, 'each part says it is being read');
  const failed = personalRegionViews(state({ ref: part('failed', null, 'offline'), photo: part('failed', null, 'stale') }), {});
  assert.match(String(failed['ref-state']), /role="alert"[\s\S]*data-per="retry" data-fid="retry:part-ref"/);
  assert.match(String(failed['photo-state']), /data-per="reload" data-fid="reload:part-photo"/);
  assert.doesNotMatch(String(failed['photo-state']), /data-per="retry"/);
  const phone = all(state({ ref: part('failed', null, 'offline') }), { phone: true });
  assert.match(phone, /could not be read/);
  assert.doesNotMatch(String(personalRegionViews(state({ ref: part('loading') }), { phone: true })['ref-act']), /<button/);
});

test('the clip card: In use or Not set as a chip AND a sentence, the words as text, the consent in words (given, none, not known)', () => {
  const view = (ref) => String(personalRegionViews(state({ ref: part('ready', ref) }), {})['ref-state']);
  const saved = view(REF);
  assert.match(saved, /<span class="chip" data-tone="ok">In use<\/span>/);
  assert.match(saved, /A clip is saved on 8 Dec/);
  assert.match(saved, /old words/);
  assert.match(saved, /data-consent="given"/);
  assert.ok(saved.includes(P.ref.consentGiven));
  assert.ok(view({ ...REF, consent: 'none' }).includes(P.ref.consentNone));
  assert.ok(view({ ...REF, consent: 'unknown' }).includes(P.ref.consentUnknown));
  assert.ok(view({ ...REF, consent: 'garbage' }).includes(P.ref.consentUnknown), 'an odd value reads as not known');
  assert.ok(view({ ...REF, consent: 'unlisted' }).includes(P.ref.consentUnlisted), 'a clip that is not in the newest 200 files is said so, not called unreadable');
  assert.doesNotMatch(view({ ...REF, day: '' }), /A clip is saved on/, 'no day, no "on"');
  const none = view({ state: 'none', id: null, day: '', words: '', consent: 'unknown' });
  assert.match(none, /Not set/);
  assert.match(none, /No clip is saved yet/);
  assert.doesNotMatch(none, /data-consent/);
});

test('the buttons: Save always (a laptop), Remove only when something is saved; a change in progress says what it is doing and locks the others', () => {
  const act = (s, which = 'ref') => String(personalRegionViews(s, {})[`${which}-act`]);
  assert.match(act(state()), /data-fid="save:ref"/);
  assert.match(act(state()), /data-fid="remove:ref"/);
  assert.doesNotMatch(act(state({ ref: part('ready', { ...REF, state: 'none' }) })), /data-fid="remove:ref"/);
  assert.doesNotMatch(act(state({ photo: part('ready', { ...PHOTO, state: 'none' }) }), 'photo'), /data-fid="remove:photo"/);
  const busy = act(state({ busy: 'ref', doing: 'ref-save' }));
  assert.match(busy, /data-fid="save:ref"[^>]*aria-disabled="true"[^>]*aria-busy="true"/);
  assert.match(busy, /data-fid="remove:ref"[^>]*aria-disabled="true"/);
  assert.doesNotMatch(busy, /data-fid="remove:ref"[^>]*aria-busy/);
  assert.ok(busy.includes(P.ref.saving));
  assert.ok(act(state({ busy: 'ref', doing: 'ref-remove' })).includes(P.ref.removing));
  assert.ok(act(state({ busy: 'ref', doing: 'ref-save' }), 'photo').includes('aria-disabled="true"'), 'the other card is locked too (one request at a time)');
  assert.doesNotMatch(act(state({ busy: 'ref', doing: 'ref-save' }), 'photo'), /aria-busy/);
});

test('a question: Cancel first, the one button that does it, ids and focus names unique per card even when both are open', () => {
  const ref = String(personalRegionViews(state({ confirm: { kind: 'ref-save' } }), {})['ref-act']);
  const photo = String(personalRegionViews(state({ confirm: { kind: 'photo-remove' } }), {})['photo-act']);
  assert.match(ref, /role="alertdialog"[^>]*aria-labelledby="per-cf-t-ref"[^>]*aria-describedby="per-cf-d-ref"/);
  assert.ok(ref.indexOf('data-per="cancel"') < ref.indexOf('data-per="confirm"'));
  assert.ok(ref.includes(P.ref.saveTitle) && ref.includes(P.ref.saveBody) && ref.includes(P.ref.saveConfirm));
  assert.ok(photo.includes(P.photo.removeTitle) && photo.includes(P.photo.removeBody) && photo.includes(P.photo.removeConfirm));
  assert.equal(ids(ref + photo).length, new Set(ids(ref + photo)).size);
  assert.equal(fids(ref + photo).length, new Set(fids(ref + photo)).size, 'every focus name is used once');
  assert.ok(fids(ref).includes('cancel:ref') && fids(photo).includes('cancel:photo'));
  assert.match(ref, /Kaggle/);
  assert.match(ref, /never sent to an AI/);
  assert.match(ref, /backup folder/);
  const other = String(personalRegionViews(state({ confirm: { kind: 'ref-save' } }), {})['photo-act']);
  assert.doesNotMatch(other, /alertdialog/, 'the clip\'s question is not drawn in the photo card');
});

test('the messages: an error is an alert, a good result is a status, a stale page gets Reload page, the others Try again; the scope decides the card', () => {
  const m = (over) => ({ tone: 'error', kind: 'other', scope: 'ref', text: 'Sentence.', focus: null, retry: false, reload: false, ...over });
  const at = (message, region) => String(personalRegionViews(state({ message }), {})[region]);
  assert.match(at(m({ retry: true }), 'ref-act'), /role="alert"[^>]*data-kind="other">Sentence\.[\s\S]*data-fid="retry:msg-ref"/);
  assert.match(at(m({ tone: 'ok', kind: 'done' }), 'ref-act'), /role="status" data-tone="ok"/);
  assert.match(at(m({ kind: 'stale', reload: true }), 'ref-act'), /data-fid="reload:msg-ref"/);
  assert.doesNotMatch(at(m(), 'photo-act'), /Sentence/, 'a message of the clip is not in the photo card');
  assert.match(at(m({ scope: 'sample' }), 'sample'), /Sentence/);
  assert.match(at(m({ scope: 'group' }), 'top'), /Sentence/);
  assert.match(at(m({ text: HOSTILE }), 'ref-act'), /&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('the photo card: the picture only from the app\'s own address, with its words; a missing picture says so; no photo says so', () => {
  const view = (photo) => String(personalRegionViews(state({ photo: part('ready', photo) }), {})['photo-state']);
  assert.match(view(PHOTO), /<img src="\/files\/uploads\/ast_2\.png" alt="Your presenter photo" width="160">/);
  for (const url of ['https://example.test/x.png', 'data:image/png;base64,AAAA', '//example.test/x.png', '/files/../x.png', '"><img src=x onerror=alert(1)>', null, undefined]) {
    const out = view({ ...PHOTO, url });
    assert.doesNotMatch(out, /<img|data:|example\.test|onerror/, String(url));
    assert.ok(out.includes(P.photo.unread), 'a picture with an address that is not the app\'s own is not shown, and no instruction to save again');
    assert.ok(!out.includes(P.photo.missing));
  }
  const unlisted = view({ ...PHOTO, url: null, consent: 'unlisted', found: false });
  assert.ok(unlisted.includes(P.photo.missing) && unlisted.includes(P.photo.consentUnlisted));
  assert.doesNotMatch(unlisted, /again/i, 'a picture that is only not in the newest list is not an instruction to save it again');
  assert.ok(view({ ...PHOTO, url: null, consent: 'unknown', found: false }).includes(P.photo.unread));
  assert.match(view({ ...PHOTO, state: 'none', url: null }), /No photo is set yet/);
  assert.match(view({ ...PHOTO, consent: 'none' }), /data-consent="none"/);
});

test('the sample: a Play button with a link to where the voice is picked; a sound element only for the app\'s own address; the model fact in words', () => {
  const view = (s, o = {}) => String(personalRegionViews(s, o).sample);
  assert.match(view(state()), /data-fid="play"/);
  assert.match(view(state()), /href="#\/settings\/voice\?field=production\.voice\.provider"/);
  assert.match(view(state()), /data-model="ready">The built-in voice model is installed/);
  assert.match(view(state({ tools: part('ready', { ...TOOLS, model: 'missing' }) })), /about 325 MB/);
  assert.match(view(state({ tools: part('ready', { ...TOOLS, model: 'unknown' }) })), /could not be checked/);
  assert.match(view(state({ sample: { status: 'making', url: null } })), /data-fid="play"[^>]*aria-busy="true"[\s\S]*Making the sample/);
  assert.match(view(state({ sample: { status: 'ready', url: '/files/media/previews/a.wav' } })), /<audio class="per-audio" controls src="\/files\/media\/previews\/a\.wav" data-per-audio aria-label="Voice sample">/);
  for (const url of ['https://example.test/a.wav', 'data:audio/wav;base64,AAAA', '/files/../a.wav', null]) assert.doesNotMatch(view(state({ sample: { status: 'ready', url } })), /<audio/, String(url));
  assert.doesNotMatch(view(state(), { phone: true }), /<button|<a /);
});

test('the memory card: the four lists in the older screen\'s words, read-only, hostile text escaped, nothing written says so, and the link goes to where it is changed', () => {
  const view = (memory) => String(personalRegionViews(state(), { memory }).memory);
  const out = view({ doList: [HOSTILE, 'two'], avoidList: [], vocabulary: ['Word'], notes: HOSTILE });
  assert.equal(out.match(/data-memory="/g).length, 4);
  assert.match(out, /<h4>Always <span class="set-hint">2 lines<\/span><\/h4>/);
  assert.match(out, /<h4>Avoid<\/h4><p class="set-hint">Nothing is written here yet\.<\/p>/);
  assert.match(out, /<h4>Names and words to spell exactly <span class="set-hint">1 line<\/span><\/h4>/);
  assert.doesNotMatch(out, /<img src=x|<input|<textarea|<button/);
  assert.ok(out.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;'));
  assert.match(out, /<p class="per-notes">/);
  assert.match(out, /href="#\/settings\/brand\?field=memory\.doList">Change brand memory<\/a>/);
  assert.equal(view(null).match(/Nothing is written here yet/g).length, 4);
});

test('the facts about this computer: the Windows voices (escaped, listed or none or not asked), the animated presenter in words; no folder or program name', () => {
  const view = (tools) => String(personalRegionViews(state({ tools: part('ready', tools) }), {}).machine);
  assert.match(view({ model: 'ready', rig: 'ready', windows: [{ name: 'Voice A', culture: 'en-IN' }, { name: HOSTILE, culture: 'en-IN' }] }), /<ul class="acc-rows"><li>Voice A<\/li><li>&quot;&gt;&lt;img/);
  assert.match(view({ model: 'ready', rig: 'none', windows: [] }), /No Windows voices were found/);
  assert.match(view({ model: 'ready', rig: 'unknown', windows: null }), /could not be read/);
  assert.match(view({ model: 'ready', rig: 'ready', windows: 'off' }), /Shown when the voice engine is set to a Windows voice/);
  assert.match(view({ model: 'ready', rig: 'ready', windows: 'off' }), /data-rig="ready">The animated presenter is set up/);
  assert.match(view({ model: 'ready', rig: 'none', windows: 'off' }), /not set up/);
  assert.match(view({ model: 'ready', rig: 'unknown', windows: 'off' }), /could not be checked/);
});

test('the words of the consent cards are true: the photo card never says consent is withdrawn; the clip and photo say where copies go and what a remove does not delete', () => {
  const photoWords = [...Object.values(P.photo), P.said.photoRemoved, P.errors.photoGoneLost, P.errors.photoNotSaved, P.errors.photoNotInUse, P.errors.photoSavedLost, P.errors.photoStillThere].join('\n');
  assert.doesNotMatch(photoWords, /withdraw/i, 'a photo Remove only stops using it: the consent stays on its row');
  const photo = String(personalRegionViews(state({ confirm: { kind: 'photo-remove' } }), {})['photo-act']);
  assert.doesNotMatch(photo, /withdraw/i);
  assert.ok(photo.includes('It stays in your library with the consent you gave.'));
  assert.ok(photo.includes('Videos that already picked it keep it.'));
  assert.ok(photo.includes('Copies already in your backups are not deleted.'));
  assert.equal(P.photo.remove, 'Stop using this photo');
  const refWords = [P.ref.where, P.ref.saveBody].join('\n');
  assert.doesNotMatch(refWords, /\bonly to\b/i, 'the clip does not go ONLY to Kaggle: the backup folder gets it too');
  assert.ok(P.ref.where.includes('backup folder if you set one') && P.ref.saveBody.includes('backup folder if you set one'));
  assert.ok(P.ref.removeBody.includes('Copies already in your backups, and copies already sent to your Kaggle voice space, are not deleted.'));
  assert.doesNotMatch(P.sample.body, /changes nothing/i, 'it must not contradict the scope label beside it');
});
