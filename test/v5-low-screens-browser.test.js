// The window the app is really used in: 1280 x 580 (a 1920 x 1080 laptop at 150 %, without the two bars). Each screen but Edit and Check
// is opened there in a real browser on the seeded throw-away server with made-up data: what he must see or press is whole in the window
// and nothing lies over it. No voice service and no platform is asked: those answers are given at the browser's network layer.
// Run:  node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/v5-low-screens-browser.test.js
// Optional: ASM_SHOTS_DIR=<folder> saves <name>-<width>.jpg (the window only).
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { answer, click, okJson, sleep, skip as noBrowser, startKit, type } from './v5-ui3-browser-kit.mjs';
import { seedPosts, readJson, fakeServer } from './v5-pictures-browser-fake.mjs';
import { seedPostVideo } from './v5-post-seed.mjs';
import { dayOf } from './seen-seed.mjs';
import { planVideo } from './plan-hold-helpers.js';
import { ffmpeg, locateFfmpeg } from '../src/media/ffmpeg.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { applyPresenter } from '../src/content/presenter.js';
import { paths, ROOT } from '../src/config.js';
import { nowIso } from '../src/core/util.js';

const skip = noBrowser || (!locateFfmpeg() ? 'no ffmpeg' : false);
const q = JSON.stringify;

// ---- made-up data ----------------------------------------------------------------------------------------------------

function addAsset(db, id, kind, file, name, contentId = null) {
  db.run("INSERT INTO assets (id, kind, path, original_name, sha256, origin, usage_rights, privacy_checked, content_id, created_at) VALUES (?, ?, ?, ?, 'x', 'user_upload', 'owned', 1, ?, ?)",
    id, kind, file, name, contentId, nowIso());
}

/** "How it looks" needs a recording: flat shapes, no person. */
async function howVideo(db) {
  const clip = path.join(paths.uploads, 'low-clip.mp4');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=0xCBB994:s=360x640:r=10:d=2', '-vf', 'drawbox=x=120:y=170:w=120:h=150:color=0x8A5A3B:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
  const v = planVideo({ db });
  db.run("UPDATE content_items SET title = 'Library laptops' WHERE id = ?", v.id);
  addAsset(db, 'ast_low_cam', 'presenter_video', clip, 'made-up-recording.mp4', v.id);
  addVersion(db, v.id, applyPresenter(v.pkg(), { mode: 'camera', assetId: 'ast_low_cam', focusY: 0.4, background: 'original', look: 'original' }), { createdBy: 'test' });
  return { id: v.id, clip };
}

/** A video with his OK: a new file or a new line asks first. */
function approvedVideo(db) {
  const v = planVideo({ db });
  const version = currentVersion(db, v.id);
  db.run("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at) VALUES ('apr_low', ?, ?, 'h', 'approved', 'owner', ?)", v.id, version.id, nowIso());
  db.run("UPDATE content_items SET title = 'Phone storage', state = 'approved', approved_version_id = ? WHERE id = ?", version.id, v.id);
  const still = path.join(paths.uploads, 'low-screen.jpg');
  fs.copyFileSync(path.join(ROOT, 'public', 'v5', 'looks', 'scr.jpg'), still);
  addAsset(db, 'ast_low_shot', 'screenshot', still, 'made-up settings screen.jpg');
  return v.id;
}

/** A failed YouTube post, as the server leaves it: by default Instagram has it, with `out: false` nothing is out. */
async function failedPost(db, said, hint = null, { out = true } = {}) {
  const id = await seedPostVideo(db);
  const approval = db.get('SELECT id, version_id FROM approvals WHERE content_id = ?', id);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  for (const [platform, state] of [...(out ? [['instagram', 'published']] : []), ['youtube', 'failed']]) {
    db.run('INSERT INTO posts (id, content_id, platform, version_id, approval_id, state, mode, scheduled_at, published_at, remote_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `pst-${id}-${platform}`, id, platform, approval.version_id, approval.id, state, 'publish_approved', dayOf(21), state === 'published' ? dayOf(20) : null, state === 'published' ? 'https://example.com/p' : null, dayOf(20), hourAgo);
  }
  db.run('UPDATE posts SET last_error = ?, recovery_hint = ? WHERE id = ?', said, hint, `pst-${id}-youtube`);
  db.run('UPDATE content_items SET state = ? WHERE id = ?', out ? 'published' : 'failed', id);
  return id;
}

const COMMENTS = [['cm_wrong', 'youtube', 'Meera S', 'You said this tool is free. It asked me to pay after three days, so that part is wrong.', 'correction', 2],
  ['cm_how', 'instagram', 'Ravi Teja', 'Does this work on an old Android phone with 3 GB memory?', 'question', 3]];
function comments(db, seed) {
  const [video] = seed.weeks[0];
  const cover = path.join(paths.media, 'low-cover.jpg');
  fs.copyFileSync(path.join(ROOT, 'public', 'v5', 'looks', 'scr.jpg'), cover);
  db.run("UPDATE content_items SET title = 'Free AI tool that writes your emails' WHERE id = ?", video);
  db.run('UPDATE renders SET cover_path = ? WHERE content_id = ?', cover, video);
  const post = db.get('SELECT id FROM posts WHERE content_id = ?', video);
  for (const [id, platform, author, text, category, hours] of COMMENTS) {
    const at = new Date(Date.now() - hours * 3_600_000).toISOString();
    db.run("INSERT INTO comments (id, platform, post_id, remote_comment_id, author, text, published_at, fetched_at, category, status, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', 'api')",
      id, platform, post?.id ?? null, `rc_${id}`, author, text, at, at, category);
  }
}

const STORIES = [['i1', 'Parrot app now reads restaurant menus aloud in eleven languages', 0.82], ['i2', 'Lantern translates shop signboards with the internet switched off', 0.74]];
function ideas(db) {
  const value = (v) => ({ value: v, weight: 0.14, reason: 'r' });
  const at = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  for (const [id, title, score] of STORIES) {
    db.run("INSERT INTO evidence (id,url,publisher,title,summary,published_at,retrieved_at,claims_json,trust_tier,is_vendor,status) VALUES (?,?,'Acme Blog',?,?,?,?,?,'primary',0,'active')",
      `${id}-a`, `https://news.acme.example/${id}`, title, 'The reader works in eleven languages.', at(5), at(1), JSON.stringify([{ text: 'It works in eleven languages.', type: 'confirmed_fact' }]));
    db.run("INSERT INTO topics (id,title,pillar,kind,status,score,score_breakdown_json,demand_json,evidence_ids_json,origin,expires_at,created_at,updated_at) VALUES (?,?,'news','time_sensitive','candidate',?,?,?,?,'research',?,?,?)",
      id, title, score, JSON.stringify({ channelFit: value(0.9), freshness: value(0.9), evidenceStrength: value(0.8), demand: value(0.5) }), JSON.stringify({ fit: { lane: 'ai_use' } }), JSON.stringify([`${id}-a`]), at(-72), at(5), at(1));
  }
}

async function prepare(db, seed) {
  const pictures = await seedPosts(db);
  const how = await howVideo(db);
  const split = planVideo({ db, fullAi: true });
  addVersion(db, split.id, { ...split.pkg(), scenes: split.pkg().scenes.map((s, i) => (i === 1 ? { ...s, narration: 'Open the notes app, then press the share button.', beats: [] } : s)) }, { createdBy: 'test' });
  const approved = approvedVideo(db);
  addAsset(db, 'ast_low_long', 'screen_recording', how.clip, 'made-up recording of the settings window with a rather long name.mp4');
  const record = planVideo({ db }).id;
  comments(db, seed);
  ideas(db);
  const posts = {
    change: await failedPost(db, 'YouTube upload failed: invalidTitle \u2014 Title is not allowed.', null, { out: false }),
    words: await failedPost(db, 'YouTube upload failed: invalidTitle \u2014 Title is not allowed.'),
    refused: await failedPost(db, 'YouTube upload failed: forbiddenPrivacy \u2014 The privacy setting is not allowed for this channel.'),
    limit: await failedPost(db, 'YouTube upload failed: uploadLimitExceeded \u2014 Too many uploads today.', 'The app looked at YouTube. The video is not there. Nothing was sent now. Press Try again if you want to send it.'),
  };
  const fresh = await seedPostVideo(db); // approved, nothing posted: the post plan with both places
  return { ...pictures, how: how.id, split: split.id, approved, record, fresh, posts2: posts };
}

// ---- the window ------------------------------------------------------------------------------------------------------

const size = (page, width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });

async function view(page, name) {
  const dir = process.env.ASM_SHOTS_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const [width, height] = await page.evalJs('[innerWidth, innerHeight]');
  const also = [900, 844, 580].includes(height) ? '' : `x${height}`; // the laptop with and without its bookmarks bar, and one wider
  const image = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  fs.writeFileSync(path.join(dir, `${name}-${width}${also}.jpg`), Buffer.from(image.data, 'base64'));
}

/** Where an element lies in the window, and whether the mouse finds it at its top, middle and bottom. */
const at = (page, selector) => page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); if (!e) return null; const r = e.getBoundingClientRect();
  const hit = (y) => { const t = document.elementFromPoint(r.left + r.width / 2, y); return !!t && (t === e || e.contains(t)); };
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height), win: innerHeight,
    whole: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && hit(r.top + 3) && hit(r.top + r.height / 2) && hit(r.bottom - 3) }; })()`);

async function measure(page, name, selectors) {
  const found = {};
  for (const [label, selector] of Object.entries(selectors)) found[label] = await at(page, selector);
  console.log(`MEASURE ${name} ${q(found)}`);
  return found;
}

function allWhole(found, name) {
  for (const [label, box] of Object.entries(found)) assert.ok(box?.whole, `${name}: ${label} is not whole in the window: ${q(box)}`);
}

const settle = async (page) => {
  await page.wait('[...document.images].every((i) => i.complete || i.loading === "lazy")');
  await sleep(700);
};

test('the other screens in a 1280 x 580 window', { skip, timeout: 900_000 }, async (t) => {
  const { seed, server, page, db } = await startKit(t, { prepare });
  page.on('Page.javascriptDialogOpening', () => page.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})); // a take that waits asks before the page is left
  const go = async (hash, ready) => { await page.go(hash, ready); await page.evalJs('window.scrollTo(0, 0)'); await settle(page); };
  /** The same screen at 900 and in the low windows: a picture of each, the numbers of each. -> the numbers at 580 (checked last). */
  const both = async (name, selectors, open) => {
    let low = null;
    for (const [width, height] of [[1440, 900], [1366, 650], [1280, 640], [1280, 580]]) {
      await size(page, width, height);
      await open();
      const found = await measure(page, `${name} ${width}x${height}`, selectors);
      await view(page, name);
      low = found;
    }
    return low;
  };

  await t.test('1. how it looks: the whole drawing and its sentence stand above the press', async () => {
    const found = await both('how', { board: '.hw-board figcaption', press: '.hw-press' },
      () => go(`#/how/${seed.how}?from=plan`, "!!document.querySelector('.hw-board figcaption') && !!document.querySelector('.hs-frame')"));
    assert.ok(found.board.bottom <= found.press.top, `the sentence ends at ${found.board.bottom}, the bar begins at ${found.press.top}`);
  });

  const make = await makeStandIn(page, seed.noRender);
  const openMake = async (state, ready) => {
    make.use(state);
    await go(`#/make/${seed.noRender}`, `!!document.querySelector(${q(ready)})`);
  };

  for (const [name, state] of [['make-nothing', 'face'], ['make-three', 'three'], ['make-held', 'held']]) {
    await t.test(`2. Make, ${state}: the main button is whole in the first view`, async () => {
      allWhole(await both(name, { main: '.mk-way .btn.k, .mk-way .btn.y' }, async () => {
        await openMake(state, state === 'held' ? '.mk-way-stop' : '.mk-way');
        if (state === 'three') await page.wait("!document.querySelector('.mk-way.small')");
        await settle(page);
      }), name);
    });
  }

  await t.test('2. Make, all ready: the first shot is whole; the way to captions stands beside the next step; 10e: the looks switch is one line', async () => {
    const found = await both('make-ready', { shot: '.mk-shot .mk-fr', why: '#mk-next-why', captions: '.mk-next a', press: '.mk-next > .btn', one: '[data-mode="one"]', mix: '[data-mode="mix"]' },
      () => openMake('ai', '.mk-shot'));
    allWhole({ shot: found.shot }, 'make-ready');
    const middle = (b) => (b.top + b.bottom) / 2;
    assert.ok(Math.abs(middle(found.press) - middle(found.captions)) < 8 && found.why.top >= found.press.bottom, `one row under the button, not two: ${q([found.press, found.captions, found.why])}`);
    for (const [width, height] of [[1440, 900], [1280, 580]]) {
      await size(page, width, height);
      await openMake('ai', '.mk-shot');
      await page.evalJs("document.querySelector('.mk-lrow').scrollIntoView({ block: 'center' })");
      await sleep(400);
      const row = await measure(page, `make-looks ${width}x${height}`, { row: '.mk-lrow', chips: '.mk-lookrow', switch: '.mk-mode', one: '[data-mode="one"]', mix: '[data-mode="mix"]' });
      await view(page, 'make-looks');
      if (width !== 1280) continue;
      assert.equal(row.one.top, row.mix.top, 'the switch between one look and a mix is one line');
      assert.ok(Math.abs(middle(row.switch) - middle(row.chips)) < 8, `the switch dropped under the looks: ${q([row.chips, row.switch])}`);
    }
  });

  await t.test('2. Make, the AI voice with AI clips or none: the start button is whole when the panel opens', async () => {
    let found = null;
    for (const [width, height] of [[1440, 900], [1280, 580]]) {
      await size(page, width, height);
      await openMake('face', '.mk-way');
      await click(page, '[data-start="voice"]');
      await page.wait('!!document.querySelector("[data-startclips]")');
      await sleep(600);
      found = await measure(page, `make-clips ${width}x${height}`, { start: '[data-start="ask"]' });
      await view(page, 'make-clips');
    }
    allWhole(found, 'make-clips');
  });
  await make.off();

  await t.test('4. picture plan: after the word is picked, both answers are in sight; the same for "Say it again"', async () => {
    const open = async () => {
      await go(`#/plan/${seed.split}`, "!!document.querySelector('.pl-strip .pl-print')");
      await click(page, `[data-scene="${await page.evalJs("document.querySelectorAll('.pl-strip .pl-print')[0].dataset.scene")}"]`);
      await page.wait("!!document.querySelector('.pl-sheet')");
      await page.evalJs("document.querySelector('.pl-sheet [data-tool=split]').scrollIntoView({ block: 'nearest' })");
      await sleep(600);
    };
    const answers = { keep: '[data-plan-ask="no"]', yes: '[data-plan-ask="go"]' };
    const split = await both('plan-split', answers, async () => {
      await open();
      await click(page, '[data-tool="split"]');
      await page.wait("!!document.querySelector('.pl-split')");
      await sleep(600);
      await click(page, '[data-tool="word"][data-value="4"]');
      await page.wait("!!document.querySelector('.pl-halves')");
      await sleep(400);
    });
    allWhole(split, 'split');
    const twice = await both('plan-twice', answers, async () => {
      await open();
      await click(page, '[data-tool="twice"]');
      await page.wait("!!document.querySelector('[data-plan-ask=\"go\"]')");
      await sleep(400);
    });
    allWhole(twice, 'say it again');
  });

  await t.test('4b. picture plan on a phone: the answers of a question end above the bar that stands at the foot', async () => {
    await size(page, 390, 844);
    /** As a thumb does it, at the worst place: the control stands just above the bar and is pressed there (click() of the kit would bring it to the middle first). */
    const press = async (selector) => {
      await page.wait(`!!document.querySelector(${q(selector)})`);
      await page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); scrollBy(0, e.getBoundingClientRect().bottom - document.querySelector('.pl-dock').getBoundingClientRect().top + 4); })()`);
      await sleep(600);
      assert.ok(await page.evalJs(`(() => { const e = document.querySelector(${q(selector)}); const r = e.getBoundingClientRect(); return !e.disabled && e.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 3)); })()`), `${selector} can be pressed there`);
      await page.evalJs(`document.querySelector(${q(selector)}).click()`);
      await sleep(600);
    };
    const open = async (scene = -1) => {
      await go(`#/plan/${seed.split}`, "!!document.querySelector('.pl-strip .pl-print')");
      await click(page, `[data-scene="${await page.evalJs(`[...document.querySelectorAll('.pl-strip .pl-print')].at(${scene}).dataset.scene`)}"]`);
      await page.wait("!!document.querySelector('.pl-sheet')");
    };
    const found = [];
    const ends = async (name) => {
      await page.wait("!!document.querySelector('.pl-ask .acts')");
      const at = await page.evalJs("(() => ({ answers: Math.round(document.querySelector('.pl-ask .acts').getBoundingClientRect().bottom), bar: Math.round(document.querySelector('.pl-dock').getBoundingClientRect().top) }))()");
      console.log(`MEASURE phone ${name} ${q(at)}`);
      await view(page, name);
      found.push([name, at]);
    };
    await open();
    await press('.pl-sheet [data-tool="split"]');
    await ends('plan-split-open');
    const words = await page.evalJs("document.querySelectorAll('.pl-ask [data-tool=word]').length");
    await press(`.pl-ask [data-tool="word"][data-value="${words - 1}"]`);
    await page.wait("!!document.querySelector('.pl-halves')");
    await ends('plan-split-picked');
    await open();
    await press('.pl-sheet [data-tool="twice"]');
    await ends('plan-twice-phone');
    await open(-2); // the closing line stays: the one before it can be taken out
    await press('.pl-sheet [data-tool="out"]');
    await ends('plan-out-phone');
    await go(`#/plan/${seed.split}`, "!!document.querySelector('[data-plan=ask-again]')");
    await press('[data-plan="ask-again"]');
    await ends('plan-again-phone');
    const under = found.filter(([, at]) => at.answers > at.bar);
    assert.deepEqual(under, [], 'no answer is under the bar');
  });

  await t.test('5. Your files, Delete: the whole question with both buttons comes into sight', async () => {
    allWhole(await both('files-delete', { question: '.fl-del.ask p', keep: '[data-act="keep"]', remove: '[data-act="delete"]' }, async () => {
      await go('#/files', "!!document.querySelector('[data-open=\"ast_low_long\"]')");
      await click(page, '[data-open="ast_low_long"]');
      await page.wait("!!document.querySelector('[data-act=\"ask-delete\"]')");
      await settle(page);
      await answer(page, '[data-act="ask-delete"]');
      await sleep(400);
    }), 'files delete');
    const over = await page.evalJs(`[...document.querySelectorAll('.fl-del.ask p, .fl-del [data-act="delete"]')].map((el) => el.getBoundingClientRect().right - el.closest('dialog').getBoundingClientRect().right)`);
    assert.ok(over.length === 2 && over.every((px) => px <= 0), `a long name wraps, nothing is cut at the side: ${q(over)}`);
  });

  await t.test('5. Make, "Use my own file" on a video with his OK: the question and both buttons come into sight', async () => {
    allWhole(await both('make-own-file', { question: '#lf-ask-say', keep: '.lf-ask [data-lf="cancel"]', yes: '.lf-ask .acts button:last-child' }, async () => {
      await go(`#/make/${seed.approved}`, "!!document.querySelector('[data-lf=\"open\"]')");
      await click(page, '[data-lf="open"]');
      await page.wait("!!document.querySelector('[data-lfpick=\"ast_low_shot\"]')");
      await click(page, '[data-lfpick="ast_low_shot"]');
      await page.wait("!!document.querySelector('[data-lf=\"send\"]:not([disabled])')");
      await sleep(600);
      await click(page, '[data-lf="send"]');
      await page.wait("!!document.querySelector('.lf-ask')");
      await sleep(400);
    }), 'own file');
  });

  await t.test('5. Script, a new line with my own file on a video with his OK: the question and both buttons come into sight', async () => {
    allWhole(await both('script-own-file', { question: '.al-ask span', keep: '.al-ask [data-al="keep"]', yes: '.al-ask .acts button:last-child' }, async () => {
      await page.evalJs('localStorage.clear()');
      await go(`#/script/${seed.approved}`, "!!document.querySelector('[data-al=\"open\"]')");
      await click(page, '[data-al="open"]');
      await page.wait("!!document.querySelector('#al-file')");
      await click(page, '#al-words');
      await type(page, 'Look at this settings screen.');
      await page.evalJs(`(() => { const s = document.querySelector('#al-file'); s.value = 'ast_low_shot'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await page.wait("!!document.querySelector('.al-print')");
      await sleep(600);
      await click(page, '[data-al="save"]');
      await page.wait("!!document.querySelector('.al-ask')");
      await sleep(400);
    }), 'script line');
  });

  await t.test('6. Comments: "Write a reply for me" is in the first view', async () => {
    allWhole(await both('comments', { write: '.cm-main' }, () => go('#/comments', '!!document.querySelector(".cm-sheet") && !document.querySelector(".cm-loading")')), 'comments');
  });

  await t.test('7. Ideas: the button of the first story is whole', async () => {
    allWhole(await both('ideas', { make: '.id-top .btn.k, .id-top .btn.y' }, () => go('#/ideas', "!!document.querySelector('.id-top .btn')")), 'ideas');
  });

  await t.test('8. Record: with a take there, "Use this take" is in the first view', async () => {
    // a made-up camera and microphone: a green square and a tone
    const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async (want) => {
      const sound = new AudioContext(); const out = sound.createMediaStreamDestination(); const tone = sound.createOscillator(); tone.connect(out); tone.start();
      if (!want.video) return out.stream;
      const sheet = document.createElement('canvas'); sheet.width = 640; sheet.height = 360; const pen = sheet.getContext('2d');
      setInterval(() => { pen.fillStyle = '#0a7a2a'; pen.fillRect(0, 0, 640, 360); }, 100);
      const picture = sheet.captureStream(10); out.stream.getAudioTracks().forEach((track) => picture.addTrack(track)); return picture;
    };` });
    await size(page, 1280, 580);
    await go(`#/record/${seed.record}`, "!!document.querySelector('[data-act=\"open\"]')");
    await click(page, '[data-source="camera"]');
    await sleep(600);
    await click(page, '[data-act="open"]');
    await page.wait("!!document.querySelector('[data-act=\"record\"]')");
    await sleep(600);
    await click(page, '[data-act="record"]');
    await page.wait("!!document.querySelector('[data-act=\"stop\"]')");
    await sleep(1500);
    await click(page, '[data-act="stop"]');
    await page.wait("!!document.querySelector('[data-act=\"use\"]')");
    await sleep(600);
    console.log(`MEASURE record-after-stop ${q(await at(page, '[data-act="use"]'))}`);
    await click(page, '[data-act="release"]');
    await page.wait("!!document.querySelector('[data-act=\"open\"]')");
    await page.evalJs('window.scrollTo(0, 0)');
    await sleep(600);
    // the longest thing that stands above the button: what he reads when the words are found on Kaggle
    await page.evalJs(`document.querySelector('.rec-sends > :last-child').textContent = 'About 2 minutes after your last take, the app sends only the sound to Kaggle to find the words, and deletes it there afterwards. The picture stays on this laptop. To save takes without sending any sound, switch off Join recordings by themselves in Settings.'`);
    const found = await measure(page, 'record 1280x580', { use: '[data-act="use"]', video: '#rec-media', consent: '.rec-review .consent' });
    await view(page, 'record');
    // his desktop shortcut is 60 px higher: the picture of the take gets that room; and the Tab key goes from the take on to what stands under it
    await size(page, 1280, 640);
    await sleep(600);
    const shortcut = await measure(page, 'record 1280x640', { use: '[data-act="use"]', video: '#rec-media' });
    await view(page, 'record');
    allWhole(shortcut, 'record 1280x640');
    assert.ok(shortcut.video.height >= 150, `the take is ${shortcut.video.height} px high`);
    await page.evalJs(`document.querySelector('.rec-review [data-act="del"]').focus()`);
    await page.key('Tab', 'Tab', 9);
    assert.ok(await page.evalJs("!!document.activeElement.closest('.rec-source')"), 'after the take comes what to record');
    await size(page, 1440, 900);
    await sleep(600);
    await view(page, 'record');
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await page.send('Page.navigate', { url: 'about:blank' }); // the take that waits is asked about once, here
    await sleep(1500);
    allWhole(found, 'record');
  });

  await t.test('9. Post: the button of a failed post is not under the bar at the start', async () => {
    for (const name of ['refused', 'words']) {
      const found = await both(`post-${name}`, { button: '#p-states .pl:last-child .pa-btn', bar: '#p-go' },
        () => go(`#/post/${seed.posts2[name]}`, "!!document.querySelector('#p-states .pa-btn')"));
      console.log(`MEASURE post-${name} bar says ${q(await page.evalJs("document.querySelector('#p-go')?.innerText ?? ''"))}`);
      allWhole({ button: found.button }, `post ${name}`);
    }
  });

  await t.test('10a. Post, a refusal he can change: what YouTube refused is offered by its row only', async () => {
    await size(page, 1280, 580);
    const open = () => go(`#/post/${seed.posts2.change}`, "!!document.querySelector('#p-states .pa-btn') && !!document.querySelector('#p-go')?.innerText");
    const bar = () => page.evalJs("document.querySelector('#p-go').innerText");
    await open();
    await view(page, 'post-change');
    console.log(`MEASURE post-change bar ${q(await bar())}`);
    assert.match(await page.evalJs("document.querySelector('#p-states .pa-btn').innerText"), /Change the caption/);
    assert.match(await bar(), /Instagram/, 'the bar still sends to the other place');
    assert.doesNotMatch(await bar(), /YouTube/, 'the refused words are not offered a second time, by the bar');
    // the OK he has now is a newer one than the refused post had: its words may be others, so the bar offers YouTube again
    const id = seed.posts2.change;
    const then = '2026-01-01T00:00:00.000Z';
    db("INSERT INTO approvals (id, content_id, version_id, content_hash, decision, reviewer, created_at, revoked_at) SELECT 'apr_before', content_id, version_id, content_hash, decision, reviewer, ?, ? FROM approvals WHERE content_id = ?", then, then, id);
    db("UPDATE posts SET approval_id = 'apr_before' WHERE id = ?", `pst-${id}-youtube`);
    await open();
    assert.match(await bar(), /YouTube/, 'approved again: offered');
  });

  await t.test('10b. Post, after a daily limit with a result he has looked at: "Press Try again" stands once', async () => {
    await go(`#/post/${seed.posts2.limit}`, "!!document.querySelector('#p-states .pl')");
    const words = await page.evalJs("document.querySelector('#view').innerText");
    console.log(`MEASURE post-limit ${q(words)}`);
    await view(page, 'post-limit');
    assert.equal(words.match(/Press Try again/g)?.length, 1);
  });

  await t.test('10c. Post on a phone: the names in the row Where can be read', async () => {
    await size(page, 390, 844);
    await go(`#/post/${seed.fresh}`, "!!document.querySelector('#pr-where')");
    await page.evalJs("document.querySelector('#pr-where').scrollIntoView({ block: 'center' })");
    await sleep(400);
    const cut = await page.evalJs(`[...document.querySelectorAll('#pr-where + .pr-s .pr-t')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)`);
    console.log(`MEASURE post-where-390 ${q(cut)}`);
    await view(page, 'post-where');
    assert.deepEqual(cut, []);
  });

  // last: the stand-in for the picture posts stays listening
  const model = { list: await readJson(server, '/api/image-posts'), detail: {} };
  for (const id of Object.values(seed.posts)) model.detail[id] = await readJson(server, `/api/image-posts/${id}`);
  await size(page, 1440, 900);
  const pictures = await fakeServer(page, model, () => ({ status: 404, json: { ok: false, data: null, error: { code: 'not_found', message: 'Not in this test' } } }));
  t.after(() => pictures.off());
  const review = seed.posts.review;
  const openPicture = (id) => go(`#/pictures/${id}`, "!!document.querySelector('.pic-img') && document.querySelector('.pic-img').complete");

  await t.test('3. picture post: Previous, the count and Next stand above the bar', async () => {
    const found = await both('picture', { slide: '.pic-frame', arrow: '.pic-arrow', bar: '.pic-bar-in' }, () => openPicture(review));
    allWhole({ arrow: found.arrow }, 'picture');
  });

  await t.test('3. picture post, "The slides": Earlier, Later, Copy and Take out stand above the bar', async () => {
    const found = await both('picture-slides', { tool: '.pic-tools-b button:last-child', bar: '.pic-bar-in' }, async () => {
      await openPicture(review);
      await click(page, '[data-edit="slides"]');
      await page.wait('document.querySelectorAll("[data-pr]").length > 3');
      await page.evalJs('window.scrollTo(0, 0)');
      await sleep(500);
    });
    allWhole({ tool: found.tool }, 'slides');
  });

  await t.test('10d. one picture, approved, the design tools off: nothing tells him to save beside a button that cannot', async () => {
    const id = seed.posts.approved;
    const d = model.detail[id];
    model.detail[id] = { ...d, undoSteps: undefined, spec: { ...d.spec, format: 'single', slides: d.spec.slides.slice(0, 1) }, slideFiles: d.slideFiles.slice(0, 1) };
    await size(page, 1280, 580);
    await openPicture(id);
    const bar = await page.evalJs("document.querySelector('.pic-bar-in').innerText");
    console.log(`MEASURE picture-single-off ${q(bar)}`);
    await view(page, 'picture-single-off');
    assert.doesNotMatch(bar, /post it yourself/i);
    assert.match(bar, /Needs the design tools/);
  });
});

/**
 * The Make screen's answers in the states the seed does not hold: use(state) picks one. The voice options (with AI clips) and the animated
 * presenter's status are given here, so no service is asked. -> { use, off }.
 */
async function makeStandIn(page, id) {
  let name = 'face';
  const engine = (key, estimate = { minutes: 10 }) => ({ id: key, label: key, ownVoice: key !== 'kokoro', ready: true, missing: [], estimate: { chars: 640, ...estimate } });
  const options = { engines: [engine('elevenlabs', { credits: 1640, minutes: 1 }), engine('kokoro'), engine('zonos'), { ...engine('indicf5'), ready: false }, { ...engine('voxcpm2'), ready: false }], elevenlabsCredits: { left: 12000, limit: 30000 }, humanOnly: false,
    status: { started: false, steps: [] }, voiceRun: null, aiClips: { ready: true, lines: 3, left: 1200, minutes: { wan: 87, ltx: 45, h3: 105, h3fast: 57 } } };
  const LOOKS = ['text', 'screen', 'big', 'stock', 'riso']; // a mix, so the looks row has all its chips
  const ready = (d, extra) => {
    const lines = d.lines.map((l, i) => ({ ...l, look: LOOKS[i % LOOKS.length] }));
    return { ...d, ...extra, lines, unplanned: 0, shots: lines.map((l) => ({ lineId: l.lineId, look: l.look, state: 'ready' })) };
  };
  const states = {
    face: (d) => d, three: (d) => d, held: (d) => d,
    ai: (d) => ready(d, { presenter: 'none', madeAs: 'ai', editable: false, voice: { assetId: 'ast_madeup1', matches: true, measured: true } }),
  };
  await page.send('Fetch.enable', { patterns: [{ urlPattern: `*/api/content/${id}/make`, requestStage: 'Response' }, { urlPattern: `*/api/content/${id}`, requestStage: 'Response' },
    { urlPattern: `*/api/content/${id}/full-ai`, requestStage: 'Request' }, { urlPattern: '*/api/presenter/animated/status', requestStage: 'Request' }] });
  const stop = page.on('Fetch.requestPaused', async (p) => {
    const fulfill = (status, json) => page.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(json)).toString('base64') });
    try {
      if (p.request.url.endsWith('/full-ai')) await fulfill(200, okJson(options).json);
      else if (p.request.url.endsWith('/animated/status')) await fulfill(200, okJson({ configured: name === 'three' }).json);
      else {
        const { body, base64Encoded } = await page.send('Fetch.getResponseBody', { requestId: p.requestId });
        const json = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body);
        const change = p.request.url.endsWith('/make') ? states[name] : (d) => (name === 'held' ? { ...d, keepsFinishedReel: true } : d);
        await fulfill(p.responseStatusCode, { ...json, data: change(json.data) });
      }
    } catch {
      await page.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    }
  });
  return { use(next) { name = next; }, async off() { stop(); await page.send('Fetch.disable').catch(() => {}); } };
}
