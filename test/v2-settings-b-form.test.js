// R4-V2 P7-S2: the markup and the reading back of Settings controls (settings-b.form.js), and the save controller (settings-b.save.js).
// Dependency-free: node built-ins only. html comes through core/dom.js -> the v1 lib.js, which reads `document` once, so a stub stands in for it.
// mountForm() needs a real DOM (it sets innerHTML through the v1 mount helper); it is covered by test/v2-settings-b-browser.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { querySelector: () => null, addEventListener() {}, documentElement: { dataset: {} }, getElementById: () => null };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {} };

const Form = await import('../public/v2/features/settings/settings-b.form.js');
const { FIELDS } = await import('../public/v2/features/settings/settings-b.fields.js');
const L = await import('../public/v2/features/settings/settings-b.logic.js');
const { STRINGS } = await import('../public/v2/strings/en.js');
const T = STRINGS.settingsB;

const def = (path) => Object.values(FIELDS).flatMap((tabs) => Object.values(tabs).flat()).find((d) => d.path === path);
const S = (x) => String(x);
const EVIL = '<img src=x onerror=alert(1)>"\'&';

// ---------- markup ----------
test('a text field: visible label tied to the input, hint tied by aria-describedby, the setting path on the wrapper', () => {
  const out = S(Form.controlHtml(def('brand.name'), 'AI PopUp'));
  assert.match(out, /class="pps-ctl" data-path="brand\.name" data-kind="text"/);
  assert.match(out, /<label class="field-label" for="pps-brand-name">Brand name<\/label>/);
  assert.match(out, /id="pps-brand-name"/);
  assert.match(out, /value="AI PopUp"/);
  const hinted = S(Form.controlHtml(def('brand.promise'), ''));
  assert.match(hinted, /aria-describedby="pps-brand-promise-hint"/);
  assert.match(hinted, /id="pps-brand-promise-hint"/);
});

test('a value from the data is escaped in every kind', () => {
  for (const [path, kind] of [['brand.name', 'text'], ['memory.notes', 'textarea'], ['audience.segments', 'lines']]) {
    const out = S(Form.controlHtml(def(path), kind === 'lines' ? [EVIL] : EVIL));
    assert.ok(!out.includes('<img'), `${path}: raw <img>`);
    assert.ok(out.includes('&lt;img'), `${path}: shown escaped`);
  }
  const sel = S(Form.controlHtml(def('production.voice.provider'), EVIL));
  assert.ok(!sel.includes('<img'), 'an unknown saved value in a select is escaped');
});

test('a number field is type=number with a step, a minimum when it has one, and no max attribute (the limit is checked on save)', () => {
  const out = S(Form.controlHtml(def('production.voice.kokoroSpeed'), 1.1));
  assert.match(out, /type="number"/);
  assert.match(out, /step="any"/);
  assert.match(out, /min="0\.7"/);
  assert.match(out, /value="1\.1"/);
  assert.ok(!/\smax=/.test(out));
});

test('lines show one per line in a textarea; time is type=time', () => {
  const out = S(Form.controlHtml(def('audience.segments'), ['a', 'b']));
  assert.match(out, /<textarea[^>]*>a\nb<\/textarea>/);
  assert.match(S(Form.controlHtml(def('publishing.postTimes.youtube'), '18:30')), /type="time"[^>]*value="18:30"|value="18:30"[^>]*type="time"/);
});

test('a select names every choice in words and marks the saved one; the server list replaces the choices when the field allows it', () => {
  const out = S(Form.controlHtml(def('production.voice.provider'), 'kokoro'));
  assert.match(out, /<option value="kokoro" selected>Kokoro \(free, on this PC\)<\/option>/);
  assert.match(out, /<option value="upload">My own recordings<\/option>/);
  const own = S(Form.controlHtml(def('production.voice.kokoroVoice'), 'af_bella', { serverOptions: [{ value: 'af_bella', label: 'Bella (American, female)' }, { value: 'am_puck', label: 'Puck' }] }));
  assert.match(own, /<option value="af_bella" selected>Bella \(American, female\)<\/option>/);
  assert.ok(!own.includes('af_heart'), 'the server list wins');
  const fixed = S(Form.controlHtml(def('production.voice.provider'), 'kokoro', { serverOptions: [{ value: 'x', label: 'X' }] }));
  assert.ok(!fixed.includes('value="x"'), 'a field that is not marked optionsFromServer ignores it');
});

test('a saved value that is not in the list is kept as a choice, so opening the page never changes it', () => {
  const out = S(Form.controlHtml(def('production.voice.provider'), 'something_new'));
  assert.match(out, /<option value="something_new" selected>something_new<\/option>/);
});

test('a segmented pick is a radio group with a visible label and the saved choice checked', () => {
  const out = S(Form.controlHtml(def('publishing.mode'), 'publish_approved'));
  assert.match(out, /<fieldset class="seg">/);
  assert.match(out, /<span class="field-label" id="pps-publishing-mode-l">How videos go out<\/span>/);
  assert.match(out, /Post after I approve/, 'the choices are said in plain words');
  assert.match(out, /name="publishing\.mode" value="publish_approved" checked/);
  assert.equal((out.match(/type="radio"/g) ?? []).length, 3);
});

test('a switch: role=switch named by its label, On or Off in words', () => {
  const on = S(Form.controlHtml(def('production.sfx.enabled'), true));
  assert.match(on, /role="switch"/);
  assert.match(on, /aria-checked="true"/);
  assert.match(on, /aria-labelledby="pps-production-sfx-enabled-l"/);
  assert.match(on, />On</);
  const off = S(Form.controlHtml(def('production.sfx.enabled'), false));
  assert.match(off, /aria-checked="false"/);
  assert.match(off, />Off</);
});

test('platforms: one checkbox card each, the saved ones ticked, in words', () => {
  const out = S(Form.controlHtml(def('publishing.platforms'), ['youtube', 'instagram']));
  assert.match(out, /name="publishing\.platforms" value="youtube" checked/);
  assert.match(out, /name="publishing\.platforms" value="instagram" checked/);
  assert.ok(!/value="facebook" checked/.test(out));
  assert.match(out, /<legend class="field-label">Platforms<\/legend>/);
});

test('a colour is a colour picker plus its code in words; a bad saved value leaves the picker at its own default rather than breaking it', () => {
  const out = S(Form.controlHtml(def('brand.colors.primary'), '#ff2e7e'));
  assert.match(out, /type="color" id="pps-brand-colors-primary" value="#ff2e7e"/);
  assert.match(out, /<code class="pps-colour-code">#ff2e7e<\/code>/);
  const bad = S(Form.controlHtml(def('brand.colors.primary'), 'not a colour'));
  assert.ok(!/type="color"[^>]*value=/.test(bad) && !/#[0-9a-f]{6}/i.test(bad), 'no made-up colour');
});

test('every control has a hidden error slot the page can fill, and no control draws a visible error by itself', () => {
  for (const path of ['brand.name', 'production.voice.provider', 'publishing.mode', 'production.sfx.enabled', 'brand.colors.accent', 'publishing.platforms']) {
    const out = S(Form.controlHtml(def(path), undefined));
    assert.match(out, new RegExp(`<p class="err pps-err" id="${Form.idFor(path)}-err" hidden></p>`), path);
  }
});

test('every field of every tab draws without throwing, whatever the saved value is (undefined, null, wrong type)', () => {
  for (const [section, tabs] of Object.entries(FIELDS)) {
    for (const [tab, defs] of Object.entries(tabs)) {
      for (const v of [undefined, null, 7, 'x', [], {}]) {
        const out = S(Form.panelHtml(section, tab, defs, { value: () => v }));
        assert.equal(typeof out, 'string');
      }
    }
  }
});

test('the automatic publishing rules show only when How videos go out is Post by itself; otherwise the tab says why it is empty', () => {
  const autoPaths = FIELDS.rules.auto.filter((d) => d.showIf).map((d) => d.path);
  assert.ok(autoPaths.length > 0, 'the auto tab has conditional fields');
  // Hidden fields stay in the markup with the hidden attribute (so a change can bring them back at once) and keep their values.
  const hiddenCtl = (out, p) => new RegExp(`<div class="pps-ctl" data-path="${p.replace(/\./g, '\\.')}" data-kind="[a-z]+" hidden>`).test(out);
  const off = S(Form.panelHtml('rules', 'auto', FIELDS.rules.auto, { value: (p) => (p === 'publishing.mode' ? 'publish_approved' : undefined) }));
  for (const p of autoPaths) assert.ok(hiddenCtl(off, p), `${p} hidden when mode is not auto`);
  assert.ok(off.includes(`<p class="pps-note" data-when-empty>${T.autoOnly.replaceAll('"', '&quot;')}</p>`), 'the tab says why it is empty');
  const on = S(Form.panelHtml('rules', 'auto', FIELDS.rules.auto, { value: (p) => (p === 'publishing.mode' ? 'auto' : undefined) }));
  for (const p of autoPaths) assert.ok(on.includes(`data-path="${p}"`) && !hiddenCtl(on, p), `${p} shown when mode is auto`);
  assert.ok(on.includes('<p class="pps-note" data-when-empty hidden>'), 'the note waits hidden');
  // An unsaved mode change on the other tab counts: showValue (pending edit, else saved) decides, not the saved value.
  const pending = S(Form.panelHtml('rules', 'auto', FIELDS.rules.auto, { value: () => 'publish_approved', showValue: () => 'auto' }));
  for (const p of autoPaths) assert.ok(!hiddenCtl(pending, p), `${p} shown after an unsaved switch to auto`);
});

test('panelHtml puts the "more" fields of a tab in a collapsed area; label shows the count; opens when a more field has an edit', () => {
  // With the Windows engine picked, its two fields are the "more" fields that apply; the other engines' fields stay hidden.
  const sapi = (p) => (p === 'production.voice.provider' ? 'sapi' : undefined);
  const moreDefs = FIELDS.voice.voice.filter((d) => d.level === 'more' && L.isShown(d, sapi));
  assert.equal(moreDefs.length, 2);
  const out = S(Form.panelHtml('voice', 'voice', FIELDS.voice.voice, { value: sapi }));
  assert.match(out, new RegExp(`<details class="pps-more"><summary>More options \\(${moreDefs.length}\\)<\\/summary>`));
  // VoxCPM2 picked: no engine-specific "more" field applies, so the whole fold hides.
  const vox = S(Form.panelHtml('voice', 'voice', FIELDS.voice.voice, { value: (p) => (p === 'production.voice.provider' ? 'voxcpm2' : undefined) }));
  assert.match(vox, /<details class="pps-more" hidden>/);
  assert.ok(out.indexOf('pps-production-voice-provider') < out.indexOf('<details'), 'main fields first');
  assert.ok(out.indexOf('<details') < out.indexOf('pps-production-voice-sapiVoice'), 'more fields inside');

  // No more fields → no details
  const none = S(Form.panelHtml('rules', 'auto', FIELDS.rules.auto, { value: (p) => (p === 'publishing.mode' ? 'auto' : undefined) }));
  assert.ok(!none.includes('<details'));

  // Opens when a 'more' field has a pending edit
  const editedPath = moreDefs[0]?.path;
  if (editedPath) {
    const opened = S(Form.panelHtml('voice', 'voice', FIELDS.voice.voice, { value: sapi, hasEdit: (p) => p === editedPath }));
    assert.match(opened, /<details[^>]*\bopen\b/);
  }
});

test('ids are plain names, so a setting path can never break out of an attribute', () => {
  assert.equal(Form.idFor('production.voice.kokoroSpeed'), 'pps-production-voice-kokoroSpeed');
  assert.match(Form.idFor('a"><script>'), /^pps-[A-Za-z0-9-]+$/);
});

// ---------- reading back ----------
const ctlOf = (parts) => ({
  querySelector: (sel) => parts.single && sel.includes('textarea') ? parts.single : (parts.checked && sel.includes('radio') ? parts.checked : (parts.switch && sel.includes('switch') ? parts.switch : null)),
  querySelectorAll: () => parts.boxes ?? [],
});

test('readControl: text, number with its limit, lines, time', () => {
  assert.deepEqual(Form.readControl(ctlOf({ single: { value: 'Hi' } }), def('brand.name')), { value: 'Hi', error: null });
  assert.deepEqual(Form.readControl(ctlOf({ single: { value: '1.3' } }), def('production.voice.kokoroSpeed')), { value: 1.3, error: null });
  assert.equal(Form.readControl(ctlOf({ single: { value: '9' } }), def('production.voice.kokoroSpeed')).error, 'range');
  assert.equal(Form.readControl(ctlOf({ single: { value: '' } }), def('production.voice.kokoroSpeed')).error, 'number');
  assert.deepEqual(Form.readControl(ctlOf({ single: { value: 'a\n\nb ' } }), def('audience.segments')).value, ['a', 'b']);
  assert.equal(Form.readControl(ctlOf({ single: { value: '25:00' } }), def('publishing.postTimes.youtube')).error, 'time');
});

test('readControl: segmented, switch and platform boxes', () => {
  assert.equal(Form.readControl(ctlOf({ checked: { value: 'auto' } }), def('publishing.mode')).value, 'auto');
  assert.equal(Form.readControl(ctlOf({ checked: null }), def('publishing.mode')).value, '');
  assert.equal(Form.readControl(ctlOf({ switch: { getAttribute: () => 'true' } }), def('production.sfx.enabled')).value, true);
  assert.equal(Form.readControl(ctlOf({ switch: { getAttribute: () => 'false' } }), def('production.sfx.enabled')).value, false);
  assert.deepEqual(Form.readControl(ctlOf({ boxes: [{ value: 'instagram' }, { value: 'youtube' }] }), def('publishing.platforms')).value, ['youtube', 'instagram']);
});

test('errorText: each error says what to do, with the limits of that field', () => {
  assert.equal(Form.errorText('number', def('production.voice.kokoroSpeed')), 'Enter a number.');
  assert.equal(Form.errorText('range', def('production.voice.kokoroSpeed')), 'Enter a number from 0.7 to 1.4.');
  assert.equal(Form.errorText('lineLength', def('production.screenTutorial.alwaysBlur')), 'Each line must be 2 to 60 characters.');
  assert.equal(Form.errorText('time'), T.errors.time);
});

test('a field you can type into reports a change to the store only through readControl (the same rule the store uses)', () => {
  const store = L.createEditStore({ settings: { brand: { name: 'AI PopUp' } }, memory: {} });
  const r = Form.readControl(ctlOf({ single: { value: 'AI PopUp' } }), def('brand.name'));
  assert.equal(store.apply('brand.name', r.value, r.error), 0, 'unchanged text is not a change');
});

// ---------- the three section pages ----------
test('voice, brand and rules import in Node and each exports render(host, rest, params, ctx), the contract the route calls', async () => {
  for (const name of ['voice', 'brand', 'rules']) {
    const mod = await import(`../public/v2/features/settings/${name}.view.js`);
    assert.equal(typeof mod.render, 'function', name);
    assert.equal(mod.render.length, 4, `${name}: (host, rest, params, ctx)`);
  }
});

test('every tab of every section has a name; theme moved to the page-bar so no tab now has zero fields', () => {
  const empty = [];
  for (const [section, tabs] of Object.entries(FIELDS)) {
    for (const [tab, defs] of Object.entries(tabs)) {
      assert.ok(T.tabs[section][tab], `${section}/${tab}`);
      if (defs.length === 0) empty.push(`${section}/${tab}`);
    }
  }
  assert.deepEqual(empty, []);
});

// ---------- Phase 5: phoneReadPanel ----------
test('phoneReadPanel (Phase 5): generates text rows with field labels, no form controls', () => {
  // RED: phoneReadPanel does not exist yet; this test fails until it is exported from settings-b.form.js.
  assert.ok(typeof Form.phoneReadPanel === 'function', 'phoneReadPanel must be exported from settings-b.form.js');
  const out = String(Form.phoneReadPanel('voice', 'sound', FIELDS.voice.sound, { value: () => undefined }));
  assert.match(out, /pps-ro-row/, 'must have read-only row divs');
  assert.match(out, /Sound design/, 'must include a known field label');
  assert.ok(!out.includes('<input'), 'no input elements');
  assert.ok(!out.includes('<button'), 'no button elements');
  assert.ok(!out.includes('<select'), 'no select elements');
  assert.ok(!out.includes('<textarea'), 'no textarea elements');
});

test('phoneReadPanel: a switch shows On/Off, a number shows the value as text', () => {
  assert.ok(typeof Form.phoneReadPanel === 'function', 'phoneReadPanel must be exported');
  const on = String(Form.phoneReadPanel('voice', 'sound', FIELDS.voice.sound, { value: (p) => (p === 'production.sfx.enabled' ? true : undefined) }));
  assert.match(on, /On/, 'true switch shows On');
  const off = String(Form.phoneReadPanel('voice', 'sound', FIELDS.voice.sound, { value: (p) => (p === 'production.sfx.enabled' ? false : undefined) }));
  assert.match(off, /Off/, 'false switch shows Off');
  const num = String(Form.phoneReadPanel('voice', 'sound', FIELDS.voice.sound, { value: (p) => (p === 'production.tighten.maxPause' ? 0.5 : undefined) }));
  assert.match(num, /0\.5/, 'number value is shown as text');
});

// ---------- mountForm: the wiring, in the fake DOM ----------
// The fake DOM cannot parse markup, so the test paints each tab with elements it builds itself (one wrapper per field, like controlHtml makes);
// what is under test is the wiring: what a change does to the store, the error line, the phone lock and the cleanup.
const { createDocument, FakeEvent } = await import('./v2-fake-dom.mjs');

function wired({ laptop = true } = {}) {
  const doc = createDocument();
  const host = doc.createElement('div');
  doc.body.append(host);
  const edits = L.createEditStore({ settings: { production: { sfx: { enabled: true }, cleanup: { enabled: true }, tighten: { enabled: true, maxPause: 0.5 } } }, memory: {} });
  const extraCalls = [];
  let closed = 0;
  const paint = (panel) => {
    for (const d of FIELDS.voice.sound) {
      const wrap = doc.createElement('div');
      wrap.className = 'pps-ctl';
      wrap.setAttribute('data-path', d.path);
      wrap.setAttribute('data-kind', d.kind);
      if (d.kind === 'switch') {
        const b = doc.createElement('button');
        b.className = 'switch';
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-checked', 'true');
        const word = doc.createElement('span');
        word.className = 'sw-word';
        word.textContent = 'On';
        b.append(word);
        wrap.append(b);
      } else {
        const input = doc.createElement('input');
        input.setAttribute('id', Form.idFor(d.path));
        input.value = '0.5';
        const err = doc.createElement('p');
        err.className = 'pps-err';
        err.setAttribute('id', `${Form.idFor(d.path)}-err`);
        err.hidden = true;
        wrap.append(input, err);
      }
      panel.append(wrap);
    }
  };
  const ctx = Object.freeze({ edits, laptop, paint });
  const handle = Form.mountForm(host, {
    section: 'voice', label: 'Voice and video parts', ctx,
    tabs: [{ id: 'sound', defs: FIELDS.voice.sound, extra: (panel, c) => { extraCalls.push([panel, c]); return () => { closed += 1; }; } }],
  });
  const q = (sel) => host.querySelector(sel);
  const fire = (el, type) => { const ev = new FakeEvent(type); el.dispatchEvent(ev); return ev; };
  return { doc, host, edits, handle, extraCalls, q, fire, closed: () => closed };
}

test('mountForm: typing a number that is not a number is a change with an error line, aria-invalid and a described-by link; fixing it clears all three', () => {
  const w = wired();
  const input = w.q('#pps-production-tighten-maxPause');
  input.value = 'abc';
  w.fire(input, 'input');
  assert.equal(w.edits.count(), 1);
  const slot = w.q('#pps-production-tighten-maxPause-err');
  assert.equal(slot.textContent, 'Enter a number.');
  assert.equal(slot.hidden, false);
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assert.match(input.getAttribute('aria-describedby'), /pps-production-tighten-maxPause-err/);
  input.value = '0.8';
  w.fire(input, 'input');
  assert.equal(w.edits.count(), 1, 'a valid new value is still one change');
  assert.equal(slot.hidden, true);
  assert.equal(input.getAttribute('aria-invalid'), null);
  assert.equal(input.getAttribute('aria-describedby'), null);
  input.value = '0.5';
  w.fire(input, 'change');
  assert.equal(w.edits.count(), 0, 'back to the saved value: no change');
});

test('mountForm: a switch click flips it and reports the change; a second click is no change', () => {
  const w = wired();
  const sw = w.q('button.switch');
  sw.dispatchEvent(Object.assign(new FakeEvent('click'), { target: sw }));
  assert.equal(sw.getAttribute('aria-checked'), 'false');
  assert.equal(w.q('.sw-word').textContent, 'Off');
  assert.equal(w.edits.count(), 1);
  sw.dispatchEvent(Object.assign(new FakeEvent('click'), { target: sw }));
  assert.equal(w.edits.count(), 0);
});

test('mountForm: the tab panel gets its extra cards once, and destroy runs their cleanup and removes the listeners', () => {
  const w = wired();
  assert.equal(w.extraCalls.length, 1);
  assert.equal(w.extraCalls[0][1].laptop, true);
  assert.equal(w.host.listenerCount('input'), 1);
  assert.equal(w.host.listenerCount('change'), 1);
  w.handle.destroy();
  assert.equal(w.closed(), 1);
  assert.equal(w.host.listenerCount('input'), 0);
  assert.equal(w.host.listenerCount('change'), 0);
});

test('mountForm on a phone (Phase 5): the panel renders text rows (not disabled controls), change events are ignored, extra cards still run', () => {
  // Phase 5: lockForPhone is gone; phone shows phoneReadPanel text rows instead of disabled form controls.
  // ctx.paint is still called with the read-only markup so tests can inject extra cards; controls inside are NOT disabled.
  const doc = createDocument();
  const host = doc.createElement('div');
  doc.body.append(host);
  const edits = L.createEditStore({ settings: {}, memory: {} });
  let extraRan = false;
  const paint = (panel) => {
    // Simulate an extra local card (phone-allowed actions like theme)
    const local = doc.createElement('div');
    local.className = 'pps-cards pps-local';
    const localInput = doc.createElement('input');
    local.append(localInput);
    panel.append(local);
  };
  const handle = Form.mountForm(host, {
    section: 'voice', label: 'x',
    ctx: Object.freeze({ edits, laptop: false, paint }),
    tabs: [{ id: 'sound', defs: FIELDS.voice.sound, extra: (panel, ctx) => { extraRan = true; } }],
  });
  // Phase 5: controls are NOT disabled (phone uses text rows, not locked form controls)
  const localInput = host.querySelector('.pps-local input');
  assert.ok(localInput !== null, 'local card is in the panel');
  assert.equal(localInput.disabled, false, 'phone-allowed (local) inputs are not disabled');
  // change events are ignored on a phone (no laptop)
  if (localInput) {
    localInput.dispatchEvent(new FakeEvent('input'));
    assert.equal(edits.count(), 0, 'changes are ignored on phone');
  }
  // extra callback still runs (for phone-allowed card actions)
  assert.equal(extraRan, true, 'extra callback runs even on phone');
  handle.destroy();
});

test('appendCards adds one card area, marks the local ones, and paints through the function it is given', () => {
  const doc = createDocument();
  const panel = doc.createElement('div');
  const painted = [];
  const a = Form.appendCards(panel, 'one', { paint: (el, m) => painted.push([el, m]) });
  const b = Form.appendCards(panel, 'two', { local: true, paint: (el, m) => painted.push([el, m]) });
  assert.equal(a.className, 'pps-cards');
  assert.equal(b.className, 'pps-cards pps-local');
  assert.deepEqual(painted.map((p) => p[1]), ['one', 'two']);
  assert.equal(panel.children.length, 2);
});

// ---------- the cards that act at once (voice sample, cloned-voice clip, presenter photo) ----------
// Same approach as above: the fake DOM cannot parse markup, so `paint` builds the few elements each card looks up by id.
const VoiceView = await import('../public/v2/features/settings/voice.view.js');
const BrandView = await import('../public/v2/features/settings/brand.view.js');

function addEl(doc, parent, tag, id, props = {}) {
  const e = doc.createElement(tag);
  if (id) e.setAttribute('id', id);
  Object.assign(e, props);
  parent.append(e);
  return e;
}
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
const click = (el) => el.dispatchEvent(Object.assign(new FakeEvent('click'), { target: el }));

function cardRig({ laptop = true, routes = {}, answer = true, refreshFails = false } = {}) {
  const doc = createDocument();
  const panel = doc.createElement('div');
  doc.body.append(panel);
  const calls = [];
  const said = [];
  const painted = [];
  const asked = [];
  let refreshed = 0;
  const edits = L.createEditStore({ settings: { presenter: { photoAssetId: 'a1' } }, memory: {} });
  const api = async (method, path, body, opts) => {
    calls.push({ method, path, body, opts });
    const key = `${method} ${path.split('?')[0]}`;
    if (key in routes) { const r = routes[key]; if (r instanceof Error) throw r; return typeof r === 'function' ? r(body) : r; }
    throw new Error(`no route ${key}`);
  };
  const paint = (el, markup) => {
    painted.push([el.id, String(markup).length]);
    if (el.className === 'pps-cards') return;
    if (el.id === 'pps-photo-slot') {
      addEl(doc, el, 'input', 'pps-photo-file');
      addEl(doc, el, 'input', 'pps-photo-consent', { checked: false });
      addEl(doc, el, 'p', 'pps-photo-err', { hidden: true });
      const b = addEl(doc, el, 'button', 'pps-photo-save');
      b.setAttribute('data-action', 'photo-save');
      if (String(markup).includes('data-action="photo-remove"')) addEl(doc, el, 'button', 'pps-photo-remove').setAttribute('data-action', 'photo-remove');
    }
  };
  const confirm = async (opts) => { asked.push(opts); return answer; };
  const ctx = Object.freeze({ edits, laptop, api, say: (k, t) => said.push([k, t]), refresh: async () => { refreshed += 1; if (refreshFails) throw new Error('offline'); }, paint, confirm });
  return { doc, panel, calls, said, painted, asked, ctx, refreshed: () => refreshed };
}

function voiceDom(r) {
  const area = r.panel.querySelector('.pps-cards');
  const speed = addEl(r.doc, addEl(r.doc, r.panel, 'div', null, {}), 'input', null, { value: '1.1' });
  speed.parentNode.setAttribute('data-path', 'production.voice.kokoroSpeed');
  const voice = addEl(r.doc, addEl(r.doc, r.panel, 'div', null, {}), 'select', null, { value: 'af_bella' });
  voice.parentNode.setAttribute('data-path', 'production.voice.kokoroVoice');
  const ids = {};
  for (const [id, tag, props] of [['pps-ref-file', 'input', { files: [] }], ['pps-ref-text', 'textarea', { value: '' }], ['pps-ref-consent', 'input', { checked: false }], ['pps-ref-err', 'p', {}], ['pps-ref-status', 'p', {}], ['pps-model-status', 'p', {}], ['pps-sample-audio', 'audio', { play: async () => {} }], ['pps-win-slot', 'div', {}]]) ids[id] = addEl(r.doc, area, tag, id, props);
  for (const [id, action] of [['pps-sample-btn', 'sample'], ['pps-ref-save', 'ref-save'], ['pps-ref-clear', 'ref-clear']]) { const b = addEl(r.doc, area, 'button', id); b.setAttribute('data-action', action); ids[id] = b; }
  return { ...ids, speed, voice };
}

const VOICE_ROUTES = () => ({
  'GET /api/settings/voice-ref': { ready: false, name: null, transcript: '' },
  'GET /api/voices/kokoro': { modelReady: false, voices: [] },
  'GET /api/voices': [{ name: 'Zira', culture: 'en-US' }],
});

test('voice cards: kokoro engine loads model status; ref API not called, windows slot not painted', async () => {
  const r = cardRig({ routes: VOICE_ROUTES() });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  assert.match(d['pps-model-status'].textContent, /not downloaded yet/);
  assert.equal(d['pps-ref-status'].textContent, '', 'ref not fetched for kokoro');
  assert.ok(!r.painted.some(([id]) => id === 'pps-win-slot'), 'windows not loaded for kokoro');
  stop();
});

test('voice cards: voxcpm2 (clone) engine loads clip status; model API not called', async () => {
  const r = cardRig({ routes: VOICE_ROUTES() });
  // Set provider select so getEngine() sees voxcpm2 at startup
  const provDiv = r.doc.createElement('div');
  provDiv.setAttribute('data-path', 'production.voice.provider');
  const provSel = r.doc.createElement('select');
  provSel.value = 'voxcpm2';
  provDiv.append(provSel);
  r.panel.append(provDiv);
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  assert.equal(d['pps-ref-status'].textContent, 'No reference clip yet.');
  assert.equal(d['pps-ref-clear'].hidden, true);
  assert.equal(d['pps-model-status'].textContent, '', 'kokoro model not fetched for voxcpm2');
  stop();
});

test('voice cards: sapi engine paints the Windows voices list once it arrives', async () => {
  const r = cardRig({ routes: VOICE_ROUTES() });
  const provDiv = r.doc.createElement('div');
  provDiv.setAttribute('data-path', 'production.voice.provider');
  const provSel = r.doc.createElement('select');
  provSel.value = 'sapi';
  provDiv.append(provSel);
  r.panel.append(provDiv);
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  voiceDom(r);
  await flush();
  assert.ok(r.painted.some(([id]) => id === 'pps-win-slot'), 'windows list painted for sapi');
  stop();
});

test('voice cards: a clip is not sent without a file, the consent tick and its words; each refusal says what is missing and nothing is sent', async () => {
  const r = cardRig({ routes: VOICE_ROUTES() });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  const before = r.calls.length;
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-err'].textContent, 'Choose a .wav or .mp3 file first.');
  d['pps-ref-file'].files = [{ name: 'me.wav', size: 100, type: 'audio/wav' }];
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-err'].textContent, 'Tick the box to confirm this is your own voice.');
  d['pps-ref-consent'].checked = true;
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-err'].textContent, 'Write what you say in the clip.');
  d['pps-ref-text'].value = 'Hello there';
  d['pps-ref-file'].files = [{ name: 'big.wav', size: 31 * 1024 * 1024, type: 'audio/wav' }];
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-err'].textContent, 'The clip is larger than 30 MB.');
  assert.equal(r.calls.length, before, 'no request for any refusal');
  assert.equal(r.said.filter(([k]) => k === 'assertive').length, 4, 'each refusal is said out loud');
  stop();
});

test('voice cards: a good clip is uploaded raw with its consent and words, then the page re-reads the settings', async () => {
  const routes = { ...VOICE_ROUTES(), 'POST /api/settings/voice-ref': { ok: true } };
  const r = cardRig({ routes });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  const file = { name: 'me.wav', size: 100, type: 'audio/wav' };
  d['pps-ref-file'].files = [file];
  d['pps-ref-consent'].checked = true;
  d['pps-ref-text'].value = 'Hello there';
  click(d['pps-ref-save']);
  await flush();
  const post = r.calls.find((c) => c.method === 'POST');
  assert.match(post.path, /^\/api\/settings\/voice-ref\?/);
  assert.match(post.path, /voice_consent=1/);
  assert.match(post.path, /transcript=Hello\+there/);
  assert.equal(post.body, file);
  assert.deepEqual(post.opts, { raw: true, headers: { 'Content-Type': 'audio/wav' } });
  assert.equal(r.refreshed(), 1);
  assert.deepEqual(r.said.at(-1), ['polite', 'Reference clip saved.']);
  stop();
});

test('voice cards: removing the clip asks first in a danger dialog that names what is lost; only a yes sends the DELETE, then the page re-reads', async () => {
  const routes = { ...VOICE_ROUTES(), 'DELETE /api/settings/voice-ref': {} };
  const no = cardRig({ routes, answer: false });
  const stopNo = VoiceView.voiceCards(no.panel, no.ctx);
  const dn = voiceDom(no);
  await flush();
  click(dn['pps-ref-clear']);
  await flush();
  assert.equal(no.asked.length, 1);
  assert.equal(no.asked[0].danger, true);
  assert.equal(no.asked[0].title, 'Remove your voice clip?');
  assert.match(no.asked[0].body, /The clip is deleted from this PC\. Videos that use your cloned voice cannot be made until you upload a new clip\./);
  assert.equal(no.asked[0].confirmLabel, 'Remove the clip');
  assert.equal(no.asked[0].cancelLabel, 'Keep the clip');
  assert.equal(no.asked[0].opener, dn['pps-ref-clear'], 'focus returns to the button that asked');
  assert.ok(!no.calls.some((c) => c.method === 'DELETE'), 'Cancel deletes nothing');
  assert.equal(no.refreshed(), 0);
  stopNo();
  const r = cardRig({ routes });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  click(d['pps-ref-clear']);
  await flush();
  assert.ok(r.calls.some((c) => c.method === 'DELETE'));
  assert.equal(r.refreshed(), 1);
  assert.deepEqual(r.said.at(-1), ['polite', 'Reference clip removed.']);
  stop();
});

test('voice cards: a failed removal says so in plain words and keeps the page usable', async () => {
  const r = cardRig({ routes: { ...VOICE_ROUTES(), 'DELETE /api/settings/voice-ref': new Error('EPERM: rmSync failed') } });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  click(d['pps-ref-clear']);
  await flush();
  assert.equal(d['pps-ref-err'].textContent, 'The clip could not be removed. Try again.');
  assert.ok(!d['pps-ref-err'].textContent.includes('EPERM'), 'no technical text on screen');
  assert.equal(d['pps-ref-clear'].getAttribute('aria-busy'), null);
  stop();
});

test('voice cards: while a clip uploads the controls are off and a second click sends nothing; they come back after success and after failure', async () => {
  let release;
  const gate = new Promise((res) => { release = res; });
  const routes = { ...VOICE_ROUTES(), 'POST /api/settings/voice-ref': async () => { await gate; return {}; } };
  const r = cardRig({ routes });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  d['pps-ref-file'].files = [{ name: 'me.wav', size: 100, type: 'audio/wav' }];
  d['pps-ref-consent'].checked = true;
  d['pps-ref-text'].value = 'Hello there';
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-save'].getAttribute('aria-busy'), 'true');
  assert.equal(d['pps-ref-save'].getAttribute('aria-disabled'), 'true');
  assert.equal(d['pps-ref-file'].disabled, true);
  assert.equal(d['pps-ref-consent'].disabled, true);
  assert.equal(d['pps-ref-text'].disabled, true);
  click(d['pps-ref-save']);
  click(d['pps-ref-clear']);
  await flush();
  assert.equal(r.calls.filter((c) => c.method === 'POST').length, 1, 'one upload only');
  assert.equal(r.calls.filter((c) => c.method === 'DELETE').length, 0, 'no removal while saving');
  release();
  await flush();
  assert.equal(d['pps-ref-save'].getAttribute('aria-busy'), null);
  assert.equal(d['pps-ref-save'].getAttribute('aria-disabled'), null);
  assert.equal(d['pps-ref-file'].disabled, false);
  stop();
  const f = cardRig({ routes: { ...VOICE_ROUTES(), 'POST /api/settings/voice-ref': new Error('disk full') } });
  const stopF = VoiceView.voiceCards(f.panel, f.ctx);
  const df = voiceDom(f);
  await flush();
  df['pps-ref-file'].files = [{ name: 'me.wav', size: 100, type: 'audio/wav' }];
  df['pps-ref-consent'].checked = true;
  df['pps-ref-text'].value = 'Hello there';
  click(df['pps-ref-save']);
  await flush();
  assert.equal(df['pps-ref-save'].getAttribute('aria-busy'), null, 'a failure frees the controls too');
  assert.equal(df['pps-ref-file'].disabled, false);
  stopF();
});

test('voice cards: a server refusal is shown in simple English, never as a technical message; an unknown failure says the clip was not saved', async () => {
  const cases = [
    ['Confirm that this is your own voice (voice_consent=1 is required)', 'Tick the box to confirm this is your own voice.'],
    ['Transcript is too long (max 500 characters; got 600)', 'What you say in the clip is longer than 500 characters. Shorten it.'],
    ['A transcript of the reference clip is required (transcript must not be empty)', 'Write what you say in the clip.'],
    ['Voice reference must be a .wav or .mp3 file (got: txt)', 'Use a .wav or .mp3 file.'],
    ['The file content does not match its extension', 'This file is not a real .wav or .mp3. Choose another file.'],
    ['Unexpected response (500)', 'The clip could not be saved. Try again.'],
  ];
  for (const [server, shown] of cases) {
    const r = cardRig({ routes: { ...VOICE_ROUTES(), 'POST /api/settings/voice-ref': new Error(server) } });
    const stop = VoiceView.voiceCards(r.panel, r.ctx);
    const d = voiceDom(r);
    await flush();
    d['pps-ref-file'].files = [{ name: 'me.wav', size: 100, type: 'audio/wav' }];
    d['pps-ref-consent'].checked = true;
    d['pps-ref-text'].value = 'Hello there';
    click(d['pps-ref-save']);
    await flush();
    assert.equal(d['pps-ref-err'].textContent, shown, server);
    stop();
  }
});

test('voice cards: an error line is tied to the control it is about (aria-describedby, aria-invalid, focus) and the tie moves or goes with the next attempt', async () => {
  const r = cardRig({ routes: VOICE_ROUTES() });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-file'].getAttribute('aria-describedby'), 'pps-ref-err');
  assert.equal(d['pps-ref-file'].getAttribute('aria-invalid'), 'true');
  assert.equal(r.doc.activeElement, d['pps-ref-file']);
  d['pps-ref-file'].files = [{ name: 'me.wav', size: 100, type: 'audio/wav' }];
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-file'].getAttribute('aria-describedby'), null, 'the old tie is gone');
  assert.equal(d['pps-ref-file'].getAttribute('aria-invalid'), null);
  assert.equal(d['pps-ref-consent'].getAttribute('aria-describedby'), 'pps-ref-err');
  d['pps-ref-consent'].checked = true;
  click(d['pps-ref-save']);
  await flush();
  assert.equal(d['pps-ref-consent'].getAttribute('aria-describedby'), null);
  assert.equal(d['pps-ref-text'].getAttribute('aria-describedby'), 'pps-ref-err');
  stop();
});

test('voice cards: the sample uses the voice and speed typed in the fields (saved or not); a speed out of range is refused first', async () => {
  const routes = { ...VOICE_ROUTES(), 'POST /api/voices/kokoro/preview': { url: '/media/sample.wav' } };
  const r = cardRig({ routes });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  d.speed.value = '9';
  click(d['pps-sample-btn']);
  await flush();
  assert.equal(r.calls.filter((c) => c.method === 'POST').length, 0);
  assert.equal(r.said.at(-1)[0], 'assertive');
  d.speed.value = '1.2';
  click(d['pps-sample-btn']);
  await flush();
  const post = r.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body, { voice: 'af_bella', speed: 1.2 });
  assert.equal(d['pps-sample-audio'].src, '/media/sample.wav');
  assert.equal(d['pps-sample-audio'].hidden, false);
  assert.equal(d['pps-sample-btn'].getAttribute('aria-busy'), null, 'busy ends');
  stop();
});

test('voice cards: a failed sample is said, and on a phone the buttons do nothing', async () => {
  const r = cardRig({ routes: { ...VOICE_ROUTES(), 'POST /api/voices/kokoro/preview': new Error('no model') } });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  click(d['pps-sample-btn']);
  await flush();
  assert.deepEqual(r.said.at(-1), ['assertive', 'The sample could not be made.']);
  stop();
  const p = cardRig({ laptop: false, routes: VOICE_ROUTES() });
  const stop2 = VoiceView.voiceCards(p.panel, p.ctx);
  const d2 = voiceDom(p);
  await flush();
  const before = p.calls.length;
  click(d2['pps-sample-btn']);
  await flush();
  assert.equal(p.calls.length, before);
  stop2();
});

test('presenter photo: no file or no "this is me" tick sends nothing; a good photo is uploaded, set as the presenter, and the page re-reads', async () => {
  const routes = {
    'GET /api/assets': [{ id: 'a1', kind: 'presenter_photo', url: '/media/a1.jpg' }],
    'GET /api/presenter/animated/status': { configured: false, rigDir: null, rhubarbPath: null },
    'POST /api/assets': { id: 'a2' },
    'PUT /api/settings': {},
  };
  const r = cardRig({ routes });
  const stop = BrandView.presenterCards(r.panel, r.ctx);
  const root = r.panel.querySelector('.pps-cards');
  addEl(r.doc, root, 'div', 'pps-photo-slot');
  addEl(r.doc, root, 'div', 'pps-rig-slot');
  await flush();
  assert.ok(r.painted.some(([id]) => id === 'pps-photo-slot') && r.painted.some(([id]) => id === 'pps-rig-slot'));
  const slot = r.panel.querySelector('#pps-photo-slot');
  const save = slot.querySelector('button[data-action="photo-save"]');
  const before = r.calls.length;
  click(save);
  await flush();
  assert.equal(slot.querySelector('#pps-photo-err').textContent, 'Choose a photo first.');
  slot.querySelector('#pps-photo-file').files = [{ name: 'me.jpg', type: 'image/jpeg' }];
  click(save);
  await flush();
  assert.equal(slot.querySelector('#pps-photo-err').textContent, 'Tick the box to confirm this is you.');
  assert.equal(r.calls.length, before);
  slot.querySelector('#pps-photo-consent').checked = true;
  click(save);
  await flush();
  const up = r.calls.find((c) => c.method === 'POST');
  assert.match(up.path, /^\/api\/assets\?/);
  assert.match(up.path, /kind=presenter_photo/);
  const put = r.calls.find((c) => c.method === 'PUT');
  assert.deepEqual(put.body, { presenter: { photoAssetId: 'a2' } });
  assert.equal(r.refreshed(), 1);
  assert.deepEqual(r.said.at(-1), ['polite', 'Photo saved.']);
  stop();
});

const REFRESH_LATE = 'Done. The page could not refresh: reload to see it.';

test('voice cards: a clip that was saved or removed is not reported as failed when only the page refresh fails', async () => {
  const routes = { ...VOICE_ROUTES(), 'POST /api/settings/voice-ref': {}, 'DELETE /api/settings/voice-ref': {} };
  const r = cardRig({ routes, refreshFails: true });
  const stop = VoiceView.voiceCards(r.panel, r.ctx);
  const d = voiceDom(r);
  await flush();
  d['pps-ref-file'].files = [{ name: 'me.wav', size: 100, type: 'audio/wav' }];
  d['pps-ref-consent'].checked = true;
  d['pps-ref-text'].value = 'Hello there';
  click(d['pps-ref-save']);
  await flush();
  assert.ok(r.said.some(([, t]) => t === 'Reference clip saved.'), 'saved is said');
  assert.equal(d['pps-ref-err'].textContent, REFRESH_LATE, 'not "not saved"');
  assert.equal(d['pps-ref-save'].getAttribute('aria-busy'), null);
  click(d['pps-ref-clear']);
  await flush();
  assert.ok(r.said.some(([, t]) => t === 'Reference clip removed.'));
  assert.equal(d['pps-ref-err'].textContent, REFRESH_LATE, 'not "could not be removed"');
  stop();
});

async function photoRig(opts = {}) {
  const routes = {
    'GET /api/assets': [{ id: 'a1', kind: 'presenter_photo', url: '/media/a1.jpg' }],
    'GET /api/presenter/animated/status': { configured: false, rigDir: null, rhubarbPath: null },
    'POST /api/assets': { id: 'a2' },
    'PUT /api/settings': {},
    ...opts.routes,
  };
  const r = cardRig({ routes, answer: opts.answer, refreshFails: opts.refreshFails });
  const stop = BrandView.presenterCards(r.panel, r.ctx);
  const root = r.panel.querySelector('.pps-cards');
  addEl(r.doc, root, 'div', 'pps-photo-slot');
  addEl(r.doc, root, 'div', 'pps-rig-slot');
  await flush();
  const slot = r.panel.querySelector('#pps-photo-slot');
  const ready = () => { slot.querySelector('#pps-photo-file').files = [{ name: 'me.jpg', type: 'image/jpeg' }]; slot.querySelector('#pps-photo-consent').checked = true; };
  return { r, stop, slot, ready, save: slot.querySelector('button[data-action="photo-save"]'), remove: slot.querySelector('button[data-action="photo-remove"]') };
}

test('presenter photo: there is a Remove button; it asks first in a danger dialog, and only a yes clears presenter.photoAssetId (the consent can be taken back)', async () => {
  const no = await photoRig({ answer: false });
  assert.ok(no.remove, 'a photo is set: the button is there');
  click(no.remove);
  await flush();
  assert.equal(no.r.asked.length, 1);
  assert.equal(no.r.asked[0].danger, true);
  assert.equal(no.r.asked[0].title, 'Remove your presenter photo?');
  assert.equal(no.r.asked[0].confirmLabel, 'Remove the photo');
  assert.equal(no.r.asked[0].cancelLabel, 'Keep the photo');
  assert.equal(no.r.asked[0].opener, no.remove);
  assert.equal(no.r.calls.filter((c) => c.method === 'PUT').length, 0, 'Cancel changes nothing');
  no.stop();
  const yes = await photoRig();
  click(yes.remove);
  await flush();
  assert.deepEqual(yes.r.calls.find((c) => c.method === 'PUT').body, { presenter: { photoAssetId: '' } });
  assert.equal(yes.r.refreshed(), 1);
  assert.deepEqual(yes.r.said.at(-1), ['polite', 'Photo removed.']);
  yes.stop();
});

test('presenter photo: with no photo set there is nothing to remove', async () => {
  const doc = createDocument();
  const out = String(BrandView.photoCard(null, false));
  assert.ok(!out.includes('photo-remove'));
  assert.ok(String(BrandView.photoCard({ url: '/m.jpg' }, true)).includes('data-action="photo-remove"'));
  assert.ok(String(BrandView.photoCard(null, true)).includes('data-action="photo-remove"'), 'a set id whose file is missing can still be removed');
  assert.ok(doc);
});

test('presenter photo: while it uploads the controls are off and a second click sends one upload only; they return after success and after failure', async () => {
  let release;
  const gate = new Promise((res) => { release = res; });
  const a = await photoRig({ routes: { 'POST /api/assets': async () => { await gate; return { id: 'a2' }; } } });
  a.ready();
  click(a.save);
  await flush();
  assert.equal(a.save.getAttribute('aria-busy'), 'true');
  assert.equal(a.save.getAttribute('aria-disabled'), 'true');
  assert.equal(a.slot.querySelector('#pps-photo-file').disabled, true);
  click(a.save);
  click(a.remove);
  await flush();
  assert.equal(a.r.calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(a.r.asked.length, 0, 'no removal while saving');
  release();
  await flush();
  assert.equal(a.save.getAttribute('aria-busy'), null);
  assert.equal(a.slot.querySelector('#pps-photo-file').disabled, false);
  a.stop();
  const f = await photoRig({ routes: { 'POST /api/assets': new Error('disk full') } });
  f.ready();
  click(f.save);
  await flush();
  assert.equal(f.save.getAttribute('aria-busy'), null);
  assert.equal(f.slot.querySelector('#pps-photo-file').disabled, false);
  f.stop();
});

test('presenter photo: a failed upload says the photo was not saved; an upload that worked but could not be set says it is saved but not in use yet', async () => {
  const up = await photoRig({ routes: { 'POST /api/assets': new Error('Unexpected response (500)') } });
  up.ready();
  click(up.save);
  await flush();
  assert.equal(up.slot.querySelector('#pps-photo-err').textContent, 'The photo could not be saved. Try again.');
  assert.equal(up.r.calls.filter((c) => c.method === 'PUT').length, 0);
  up.stop();
  const set = await photoRig({ routes: { 'PUT /api/settings': new Error('Settings are invalid') } });
  set.ready();
  click(set.save);
  await flush();
  assert.equal(set.slot.querySelector('#pps-photo-err').textContent, 'The photo was saved but is not in use yet. Try again.');
  assert.equal(set.r.said.at(-1)[0], 'assertive');
  set.stop();
  const gone = await photoRig({ routes: { 'PUT /api/settings': new Error('x') } });
  click(gone.remove);
  await flush();
  assert.equal(gone.slot.querySelector('#pps-photo-err').textContent, 'The photo could not be removed. Try again.');
  gone.stop();
});

test('presenter photo: a retry after "saved but not in use yet" reuses the photo that was uploaded (no second asset); a different file uploads again', async () => {
  let puts = 0;
  let posts = 0;
  const p = await photoRig({ routes: { 'POST /api/assets': () => { posts += 1; return { id: `a${posts + 1}` }; }, 'PUT /api/settings': () => { puts += 1; if (puts === 1) throw new Error('Settings are invalid'); return {}; } } });
  p.ready();
  click(p.save);
  await flush();
  assert.equal(p.slot.querySelector('#pps-photo-err').textContent, 'The photo was saved but is not in use yet. Try again.');
  click(p.save);
  await flush();
  assert.equal(posts, 1, 'the photo is not uploaded twice');
  assert.deepEqual(p.r.calls.filter((c) => c.method === 'PUT').map((c) => c.body), [{ presenter: { photoAssetId: 'a2' } }, { presenter: { photoAssetId: 'a2' } }], 'the same asset is set the second time');
  assert.deepEqual(p.r.said.at(-1), ['polite', 'Photo saved.']);
  p.stop();
  puts = 0; posts = 0;
  const q = await photoRig({ routes: { 'POST /api/assets': () => { posts += 1; return { id: `b${posts}` }; }, 'PUT /api/settings': () => { puts += 1; if (puts === 1) throw new Error('x'); return {}; } } });
  q.ready();
  click(q.save);
  await flush();
  q.slot.querySelector('#pps-photo-file').files = [{ name: 'other.jpg', type: 'image/jpeg' }];
  click(q.save);
  await flush();
  assert.equal(posts, 2, 'another file is another upload');
  assert.deepEqual(q.r.calls.filter((c) => c.method === 'PUT').map((c) => c.body.presenter.photoAssetId), ['b1', 'b2']);
  q.stop();
});

test('presenter photo: when only the page refresh fails after the photo was set, it is not reported as failed, and nothing is uploaded again', async () => {
  let posts = 0;
  const p = await photoRig({ refreshFails: true, routes: { 'POST /api/assets': () => { posts += 1; return { id: 'a2' }; } } });
  p.ready();
  click(p.save);
  await flush();
  assert.deepEqual(p.r.said.find(([, t]) => t === 'Photo saved.'), ['polite', 'Photo saved.']);
  assert.equal(p.slot.querySelector('#pps-photo-err').textContent, REFRESH_LATE);
  assert.ok(!/not in use yet|could not be saved/.test(p.slot.querySelector('#pps-photo-err').textContent));
  assert.equal(posts, 1, 'one upload');
  click(p.remove);
  await flush();
  assert.equal(p.slot.querySelector('#pps-photo-err').textContent, REFRESH_LATE, 'removal went through too');
  p.stop();
});

test('presenter photo: the error line is tied to the file box or the consent box it is about', async () => {
  const p = await photoRig();
  click(p.save);
  await flush();
  const file = p.slot.querySelector('#pps-photo-file');
  const consent = p.slot.querySelector('#pps-photo-consent');
  assert.equal(file.getAttribute('aria-describedby'), 'pps-photo-err');
  assert.equal(file.getAttribute('aria-invalid'), 'true');
  file.files = [{ name: 'me.jpg', type: 'image/jpeg' }];
  click(p.save);
  await flush();
  assert.equal(file.getAttribute('aria-describedby'), null);
  assert.equal(consent.getAttribute('aria-describedby'), 'pps-photo-err');
  p.stop();
});

test('consent and storage wording (Opus review): what the person agrees to and where the photo and clip go are stated truthfully', () => {
  const P = T.photoCard;
  const V = T.voiceCard;
  assert.equal(P.consent, 'This is me, and I agree this photo is used in my own videos and covers.');
  assert.equal(V.refConsent, 'This is my own voice, and I agree it is used to make my voice for my own videos.');
  assert.ok(!/stays on this PC/i.test(P.body), 'the old claim is gone');
  assert.match(P.body, /It is used in your videos with your photo and on covers, so it appears wherever those are posted\. It is kept on this PC\. It also goes to your Kaggle render account when cloud rendering is on, and to your backup folder if you set one\. It is never sent to an AI\./);
  assert.match(V.refBody, /The clip goes only to a private space on the Kaggle account you chose for Voice jobs \(System, Costs and Kaggle\), where the voice model learns your voice for your own videos\. It is never sent to an AI service such as ChatGPT or Gemini\./);
  assert.ok(!/your own Kaggle space and never to an AI\./.test(V.refBody), 'the old overclaim is gone');
  assert.equal(V.refReplace, 'A new clip replaces the old one.');
  assert.ok(String(VoiceView.referenceCard()).includes('A new clip replaces the old one.'));
  assert.match(String(VoiceView.referenceCard()), /<input type="checkbox" id="pps-ref-consent"><span>This is my own voice, and I agree/);
});
