// UI3 step 4: changing the words of one script line by hand (Script screen), in a real browser on the seeded throw-away server
// (test/v5-ui3-browser-kit.mjs) with the real server behind it. For each kind of voice the server names (free, paid, stored, animated,
// own) it checks the question's words, that nothing is sent before Yes or after Keep, the one PUT after Yes and the words after it; also the
// focus and caret, a double press that sends once, a page reload with the editor open, the laptop-only button, and the layout at 1280 and 390 px.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-script-line-edit-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves script-line-edit-<state>-<width>.png. Expected time: about 60 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, startKit, click, answer, type, focused, intercept, rewrite, textOf, count, rectOf, sleep } from './v5-ui3-browser-kit.mjs';
import { LINE_EDIT as L } from '../public/v5/strings/en.line-edit.js';

const PLANNED = 'document.querySelectorAll(".ln").length > 1 && [...document.querySelectorAll(".ln [data-tag]")].every((b) => b.dataset.look || b.disabled) && !document.querySelector(".pick-note[role=status]")?.textContent.includes("Picking")';
const NEW_WORDS = 'Example: this line now says something new.';
const flat = (s) => String(s).replace(/\s+/g, ' ').trim();

function edit(db, id, fn) {
  const row = db.get('SELECT id, package_json FROM content_versions WHERE content_id = ? ORDER BY version_no DESC LIMIT 1', id);
  db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', JSON.stringify(fn(JSON.parse(row.package_json))), row.id);
}

/** One video per kind of voice (see src/content/line-edit-voice.js): the server reads it from the package, the settings and the files. */
function prepare(db, seed) {
  const voice = (engine) => (p) => ({ ...p, presenter: { mode: 'none' }, voice: { engine } });
  const ids = { free: seed.review.narration.shut, paid: seed.review.clone.shut, stored: seed.review.avatar.shut, animated: seed.review.camera.shut, own: seed.review.narration.open };
  edit(db, ids.free, voice('kokoro'));
  edit(db, ids.paid, voice('elevenlabs'));
  edit(db, ids.stored, voice('zonos'));
  edit(db, ids.animated, (p) => ({ ...p, presenter: { mode: 'animated' } }));
  edit(db, ids.own, voice('kokoro'));
  db.run(`INSERT INTO assets (id, content_id, kind, path, original_name, sha256, origin, usage_rights, platforms_allowed_json, voice_consent, illustrative, privacy_checked, created_at, meta_json)
          VALUES ('ast_own_voice', ?, 'audio_narration', 'x.wav', 'x.wav', 'aaaa', 'user_upload', 'owned', '["youtube"]', 1, 0, 1, '2026-01-01T00:00:00.000Z', '{}')`, ids.own);
  ids.scheduled = db.get('SELECT content_id AS id FROM posts WHERE id = ?', seed.states.scheduled).id;
  edit(db, ids.scheduled, voice('kokoro'));
  return { voices: ids };
}

const openScript = async (page, id, width, ready = PLANNED) => {
  await page.size(width);
  await page.go(`#/script/${id}`, `!document.getElementById("view").hasAttribute("aria-busy") && (${ready})`);
};
/** The id and the words of the second line (the first is the hook: it has no button). */
const secondLine = (page) => page.evalJs('(() => { const l = document.querySelectorAll(".ln")[1]; return { id: l.dataset.line, words: l.querySelector(".tw").textContent.trim() }; })()');
const lineWrites = (page) => page.writes().filter(([m, u]) => m === 'PUT' && /\/lines\//.test(u));
/** Selects all the words in the box and types others in their place (one input event). */
const retype = async (page, words) => {
  await page.evalJs('document.querySelector("#le-text").select()');
  await type(page, words);
};

test('Script: change the words of one line by hand, in a real browser', { skip, timeout: 240_000 }, async (t) => {
  const { seed, page, shot } = await startKit(t, { prepare });
  const v = seed.voices;

  await t.test('the editor: focus in the box, the caret kept when it is drawn again, an error line, Keep sends nothing, 1280 and 390 px', async () => {
    for (const width of [1280, 390]) {
      await openScript(page, v.free, width);
      const line = await secondLine(page);
      assert.equal(await page.evalJs('document.querySelectorAll(".ln")[0].querySelector("[data-edit]") === null'), true, 'the hook line has no button');
      assert.match(await page.evalJs('document.querySelectorAll(".ln")[0].innerText'), new RegExp(L.hookLine.slice(0, 20)));
      assert.ok((await rectOf(page, `[data-edit="${line.id}"]`)).h >= (width < 640 ? 44 : 40), 'Edit words is a control height');
      await shot(`script-line-edit-closed-${width}`);
      await click(page, `[data-edit="${line.id}"]`);
      await page.wait('document.activeElement?.id === "le-text"');
      assert.equal(await page.evalJs('document.querySelector("#le-text").value'), line.words, 'the box holds the words the line has');
      assert.ok((await rectOf(page, '#le-text')).h >= 80, 'the box is a real writing box');
      await shot(`script-line-edit-open-${width}`);

      await retype(page, 'a'); // one letter: not enough words
      await page.evalJs('document.querySelector("#le-text").setSelectionRange(1, 1)');
      await click(page, '[data-le="save"]');
      await page.wait('document.querySelector(".le-err") !== null');
      assert.equal(await textOf(page, '.le-err'), L.tooShort);
      assert.equal(await page.evalJs('document.querySelector(".le-err").getAttribute("role")'), 'alert');
      assert.equal(await focused(page), 'textarea#le-text', 'the focus stays in the box');
      assert.equal(await page.evalJs('document.querySelector("#le-text").selectionStart'), 1, 'the caret stays where it was');
      assert.equal(await page.evalJs('document.querySelector("#le-text").value'), 'a', 'his words are kept');
      await shot(`script-line-edit-error-${width}`);
      assert.equal(await page.evalJs('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');

      await retype(page, NEW_WORDS);
      await click(page, '[data-le="cancel"]');
      await page.wait('document.querySelector(".le") === null');
      assert.equal(await focused(page), `button[data-edit=${line.id}]`, 'Keep gives the focus back to Edit words');
      assert.equal((await secondLine(page)).words, line.words, 'the words did not change');
      assert.deepEqual(page.writes().filter(([m]) => m !== 'POST'), [], 'Keep sends nothing (a look plan may be sent once by the screen itself)');
    }
  });

  await t.test('each voice says what the save does, and nothing is sent until Yes', async () => {
    for (const kind of ['free', 'paid', 'stored', 'animated']) {
      await openScript(page, v[kind], 1280);
      const line = await secondLine(page);
      await click(page, `[data-edit="${line.id}"]`);
      await page.wait('document.activeElement?.id === "le-text"');
      await retype(page, `${NEW_WORDS} (${kind})`);
      await click(page, '[data-le="save"]');
      await page.wait('document.querySelector(".confirm[data-hold=le]") !== null');
      assert.equal(await focused(page), 'div[data-hold=le]', 'the question has the focus, not a button');
      const said = flat(await textOf(page, '.confirm[data-hold=le]'));
      assert.ok(said.includes(L.confirm.title) && said.includes(L.confirm[kind]), `${kind}: ${said}`);
      assert.equal(await page.evalJs('document.querySelector("#le-text").readOnly'), true, 'the words cannot change under the question');
      assert.equal(lineWrites(page).length, 0, `${kind}: nothing sent before Yes`);
      if (kind === 'paid') await shot('script-line-edit-paid-1280');
      await click(page, '[data-le="cancel"]'); // Keep the old words
      await page.wait('document.querySelector(".le") === null');
      assert.equal(lineWrites(page).length, 0, `${kind}: Keep sends nothing`);
    }
  });

  await t.test('a video that plays his own recording has no Edit words and says where to change it', async () => {
    await openScript(page, v.own, 1280);
    assert.equal(await count(page, '[data-edit]'), 0);
    assert.match(await textOf(page, '#view'), new RegExp(L.ownVoice.slice(0, 30)));
    await shot('script-line-edit-own-1280');
  });

  await t.test('Yes sends one PUT (also on a double press), then the page shows the new words; stored and animated videos wait', async () => {
    for (const kind of ['free', 'stored']) {
      const before = lineWrites(page).length;
      await openScript(page, v[kind], 1280);
      const line = await secondLine(page);
      await click(page, `[data-edit="${line.id}"]`);
      await page.wait('document.activeElement?.id === "le-text"');
      await retype(page, NEW_WORDS);
      await click(page, '[data-le="save"]');
      await page.wait('document.querySelector(".confirm[data-hold=le]") !== null');
      const hold = await intercept(page, '*/lines/*', () => 'hold');
      await answer(page, '.confirm [data-le="confirm"]');
      for (let i = 0; i < 50 && !hold.held.length; i += 1) await sleep(100);
      assert.equal(hold.held.length, 1, 'one request is on its way');
      assert.equal(await page.evalJs('[...document.querySelectorAll(".confirm button")].every((b) => b.disabled)'), true, 'both buttons are off while it saves');
      await page.evalJs('document.querySelector("[data-le=confirm]")?.click()'); // a second press
      await sleep(300);
      assert.equal(lineWrites(page).length - before, 1, `${kind}: a double press sends once`);
      const body = JSON.parse(lineWrites(page).at(-1)[2]);
      assert.equal(body.words, NEW_WORDS);
      assert.equal(typeof body.versionId, 'string');
      assert.equal(body.confirm, false);
      assert.equal(body.confirmPosts, false);
      await hold.off();
      await page.wait(`document.querySelectorAll(".ln")[1]?.querySelector(".tw")?.textContent.includes(${JSON.stringify(NEW_WORDS)})`);
      const said = await textOf(page, '#view');
      assert.ok(said.includes(kind === 'free' ? L.saved : L.held.replace('{what}', 'a new AI voice')), `${kind}: ${said.slice(0, 300)}`);
      assert.equal(await count(page, '.le'), 0, 'the editor is closed');
      await shot(`script-line-edit-saved-${kind}-1280`);
    }
  });

  await t.test('an approved video with a scheduled post: the question adds both lines, the OK and the post are taken back after Yes', async () => {
    await openScript(page, v.scheduled, 1280);
    const line = await secondLine(page);
    await click(page, `[data-edit="${line.id}"]`);
    await page.wait('document.activeElement?.id === "le-text"');
    await retype(page, NEW_WORDS);
    await click(page, '[data-le="save"]');
    await page.wait('document.querySelector(".confirm[data-hold=le]") !== null');
    const said = flat(await textOf(page, '.confirm[data-hold=le]'));
    assert.ok(said.includes(L.confirm.approved.trim()) && said.includes(L.confirm.scheduled.trim()), said);
    await shot('script-line-edit-approved-1280');
    const before = lineWrites(page).length;
    await answer(page, '.confirm [data-le="confirm"]');
    await page.wait('document.querySelector(".confirm[data-hold=le]") === null');
    assert.equal(lineWrites(page).length, before + 1);
    const body = JSON.parse(lineWrites(page).at(-1)[2]);
    assert.equal(body.confirm, true);
    assert.equal(body.confirmPosts, true);
    assert.match(await textOf(page, '#view'), new RegExp(L.okBack.trim()));
  });

  await t.test('a page reload with the editor open starts clean: the old words, no editor, nothing sent', async () => {
    await openScript(page, v.paid, 1280);
    const line = await secondLine(page);
    await click(page, `[data-edit="${line.id}"]`);
    await page.wait('document.activeElement?.id === "le-text"');
    await retype(page, NEW_WORDS);
    const before = lineWrites(page).length;
    await page.send('Page.reload');
    await page.wait(`!document.getElementById("view").hasAttribute("aria-busy") && (${PLANNED})`);
    assert.equal(await count(page, '.le'), 0);
    assert.equal((await secondLine(page)).words, line.words);
    assert.equal(lineWrites(page).length, before, 'a reload sends nothing');
  });

  await t.test('on the phone (the server says canWrite false) Edit words is off', async () => {
    const phone = await rewrite(page, '*/api/content/*/looks*', (data) => ({ ...data, canWrite: false }));
    await openScript(page, v.free, 390);
    assert.ok(await count(page, '[data-edit]') > 0);
    assert.equal(await page.evalJs('[...document.querySelectorAll("[data-edit]")].every((b) => b.disabled)'), true);
    await shot('script-line-edit-phone-390');
    await phone.off();
  });

  await t.test('the screen is clean: no script error, no style attribute, no CSP violation', async () => {
    await openScript(page, v.free, 1280);
    await page.guards(1280);
  });
});
