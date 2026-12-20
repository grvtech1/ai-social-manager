#!/usr/bin/env node
// A7 (Phase 04) acceptance, T6: hooks chosen by the line that answers them (A6), through the REAL code on a throw-away database.
//   [ASM_LIVE_DATA_DIR=<live data folder>] node scripts/acceptance/p04-t6-hooks.mjs <outDir> [--tools-a6 <tools root>] [--a1 <Creation-A1-fixtures.json>] [--keep-work]
// Image posts: writeImagePostSpec (the generate path, AI = a stub function, no provider), swapHook, updateSpec. Videos: scriptContent
// with a mocked fetch (loopback address only), chooseHookVersion. Tools: qc/hook-gate.mjs run as a real command.
// Prints scenario | expected | measured | PASS/FAIL, writes <outDir>/t6-result.json, exit 1 on any FAIL, 2 when refused, 3 on a harness
// error (no verdict). Synthetic data only; the hook texts and the answering slide come from the Creation-A1 T6 fixture. Never the live
// data folder (ASM_LIVE_DATA_DIR, else the main checkout's, is only compared with the output folder), never the network. Work happens in <outDir>/work-t6-XXXXXX.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freshWork, given, harnessErrorsExit3, isFile, removeWork, unsafeDir } from './p04-guard.mjs';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const refuse = (why) => { console.error(`REFUSED: ${why}`); process.exit(2); };
let work = null; // this run's own folder, made once the guards pass
harnessErrorsExit3(() => work); // from here on an uncaught error is exit 3 (no verdict), never a scenario FAIL
const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const toolsRoot = path.resolve(given(flag('--tools-a6'), process.env.AIPOP_TOOLS_A6) ?? refuse('give the tools folder: --tools-a6 <folder> or AIPOP_TOOLS_A6'));
const a1Path = path.resolve(given(flag('--a1'), process.env.AIPOP_A1_FIXTURES) ?? refuse('give the fixture file: --a1 <Creation-A1-fixtures.json> or AIPOP_A1_FIXTURES'));

// ---- guards ------------------------------------------------------------------------------------------------------------------------------
const outArg = argv.find((a, i) => !a.startsWith('--') && !['--tools-a6', '--a1'].includes(argv[i - 1]));
if (!outArg) refuse('Usage: [ASM_LIVE_DATA_DIR=<live data folder>] node scripts/acceptance/p04-t6-hooks.mjs <outDir> [--tools-a6 <tools root>] [--a1 <fixtures json>] [--keep-work]');
const outDir = path.resolve(outArg);
const unsafeOut = unsafeDir(outDir);
if (unsafeOut) refuse(unsafeOut);
const gatePath = path.join(toolsRoot, 'qc', 'hook-gate.mjs');
if (!isFile(gatePath)) refuse(`no A6 tools (qc/hook-gate.mjs) in ${toolsRoot}`);
if (!isFile(a1Path)) refuse(`no Creation-A1 fixtures file at ${a1Path}`);
const freeMb = (() => { const s = fs.statfsSync(path.parse(outDir).root); return Math.floor((s.bavail * s.bsize) / 1048576); })();
if (freeMb < 3000) refuse(`only ${freeMb} MB free on ${path.parse(outDir).root} (the floor is 3000 MB)`);

work = freshWork(outDir, 'work-t6');
const dataDir = path.join(work, 'data');
fs.mkdirSync(path.join(work, 'tmp'), { recursive: true });
process.env.ASM_DATA_DIR = dataDir;
process.env.TEMP = process.env.TMP = path.join(work, 'tmp');
delete process.env.ASM_TEST_RUN_DIR;
process.env.ASM_DISABLE_WHISPER = '1';
process.env.ASM_NO_MODEL_DOWNLOADS = '1';

// ---- no network: everything is blocked and counted; the one mocked AI answer is served for a loopback URL only -----------------------------
const net = { calls: 0, mocked: 0 };
const blocked = () => { net.calls += 1; throw new Error('network is blocked in this acceptance'); };
let mockAnswer = null;
globalThis.fetch = async (url) => {
  if (mockAnswer && String(url).startsWith('http://127.0.0.1:9977/')) {
    net.mocked += 1;
    return new Response(JSON.stringify({ model: 'test-model', choices: [{ message: { content: JSON.stringify(mockAnswer) } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return blocked();
};
for (const m of [http, https]) { m.request = blocked; m.get = blocked; }

const toUrl = (...p) => pathToFileURL(path.join(...p)).href;
const loadApp = (rel) => import(toUrl(appRoot, rel));
const { paths, ensureDataDirs } = await loadApp('src/config.js');
if (path.resolve(paths.data) !== path.resolve(dataDir)) refuse(`the app resolved its data folder to ${paths.data}, not ${dataDir}`);
ensureDataDirs();
const { openDatabase } = await loadApp('src/db/database.js');
const { getSettings, updateSettings } = await loadApp('src/core/settings.js');
const { prepareImagePost, writeImagePostSpec } = await loadApp('src/imageposts/generate.js');
const { getImagePost, setRender, updateSpec } = await loadApp('src/imageposts/store.js');
const { swapHook } = await loadApp('src/imageposts/edits.js');
const { pickHook, scoreHook, HOOK_PASS } = await loadApp('src/imageposts/hooks.js');
const { createContentItem, currentVersion, getItem } = await loadApp('src/content/store.js');
const { chooseHookVersion } = await loadApp('src/content/hook-apply.js');
const { scriptContent } = await loadApp('src/scripting/generate.js');
const { ensureLiveExperiments } = await loadApp('src/learning/experiments-live.js');
const { aiAnswer } = await import(toUrl(appRoot, 'test/p1b-ai-answer.js'));
const lib = await import(toUrl(here, 'p04-t4-lib.mjs'));

const db = openDatabase(path.join(dataDir, 'app.db'));
const T6 = JSON.parse(fs.readFileSync(a1Path, 'utf8')).T6;
const results = [];
const rec = (id, expected, measured, pass) => results.push({ id, expected, measured, pass: Boolean(pass) });
const guard = async (id, fn) => { try { await fn(); } catch (e) { rec(id, 'runs without crashing', `crashed: ${e.code ?? ''} ${e.message}`, false); } };
const OFFER_ID = /^hk_[0-9a-f]{12}$/;
const secrets = { has: (n) => n === 'openai_api_key', async get(n) { return n === 'openai_api_key' ? 'sk-test' : null; } };
const quiet = { info() {}, warn() {}, error() {} };

// ---- the fixture: two hooks and the slide that answers one of them -------------------------------------------------------------------------
const [genericFx, bookingFx] = T6.candidates;
const GENERIC = genericFx.text;                          // the fixture's own words (no highlight stars: that is how its scores 7 and 3 were taken)
const BOOKING = bookingFx.text;
const ANSWER_ID = /^fixture-(slide-[0-9]+)$/.exec(bookingFx.answerRef ?? '')?.[1] ?? (() => { throw new Error(`the T6 fixture's answerRef ${bookingFx.answerRef} is not fixture-slide-<n>`); })(); // its "fixture-slide-2" = slide-2 of the post
const answerSlide = { type: 'point', heading: 'BOOKING STEP', body: 'Muse booking se pehle aapse 3 cheezein poochta hai', sourceIds: [] }; // Synthetic booking confirmation step naming Muse and the question
const elsewhere = { type: 'point', heading: 'Kuch aur', body: 'Kuch bilkul aur likha hai', sourceIds: [] };
const prompt = { type: 'prompt', label: 'Copy karo', prompt: 'Is booking ka polite reply 3 lines mein likho.', note: null };
const cta = { type: 'cta', headline: 'Save karo', sub: 'Follow karo' };
const cover = (hook) => ({ type: 'cover', badge: 'OFFICE HACK', hook, sub: 'A synthetic booking note' });
const aiData = (slides, hooks) => ({ title: 'Booking ke sawaal', slides, caption: 'Booking se pehle Muse aapse kuch poochta hai. Aap ready ho?', hashtags: ['#AI', '#Booking'], hooks });
const stub = (data) => async () => ({ data, provider: 'stub', model: 'stub-1', usd: 0 });

updateSettings(db, { ai: { provider: 'template', freeFallbacks: false }, research: { scope: 'ai' } }, 'a7');
const imageSettings = getSettings(db);

const fakeFiles = (id, stamp, n) => {
  const dir = path.join(paths.media, 'image-posts', id, stamp);
  fs.mkdirSync(dir, { recursive: true });
  return Array.from({ length: n }, (_, i) => {
    const png = path.join(dir, `0${i + 1}.png`);
    const jpg = path.join(dir, `0${i + 1}.jpg`);
    fs.writeFileSync(png, `png ${id} ${stamp} ${i}`);
    fs.writeFileSync(jpg, `jpg ${id} ${stamp} ${i}`);
    return { png, jpg, type: 'x' };
  });
};
let stamps = 0;
const toReview = async (id) => { const p = getImagePost(db, id); return setRender(db, id, { spec: p.spec, files: fakeFiles(id, `r${++stamps}`, p.spec.slides.length), generation: p.generation }); };
/** A new post written through the real generate path (AI = stub), stored in review like the make job does. */
async function generated(data, { ownerChoice = null } = {}) {
  const post = prepareImagePost(db, imageSettings, { kind: 'work', theme: 'meeting notes' });
  const withSpec = ownerChoice ? { ...post, spec: { hookChoice: ownerChoice } } : post;
  const { spec, generation } = await writeImagePostSpec({ db, secrets, settings: imageSettings, post: withSpec, callAi: stub(data), aiReady: true });
  const stored = await setRender(db, post.id, { spec, files: fakeFiles(post.id, `r${++stamps}`, spec.slides.length), generation });
  return { post: stored, spec, generation };
}
const withOptions = (id, options) => { const p = getImagePost(db, id); return updateSpec(db, id, { ...p.spec, hookOptions: options }); };
const slideOf = (spec) => ({ hook: spec.slides[0].hook, choice: spec.hookChoice ?? null });

const dataA = aiData([cover(GENERIC), answerSlide, prompt, cta], [BOOKING]);
const scoreG = scoreHook(GENERIC, { kind: 'work' }).score;
const scoreB = scoreHook(BOOKING, { kind: 'work' }).score;
const D = (v) => JSON.stringify(v);

// ---- a. the answered hook wins over the higher-scored generic one ---------------------------------------------------------------------------------
let postA = null;
await guard('a', async () => {
  const oldPick = pickHook(GENERIC, [BOOKING], { kind: 'work', template: 'classic' }).hook;
  rec('a0 scores before', `generic scores ${genericFx.before}, booking ${bookingFx.before}; the pass line is ${T6.thresholdBefore}`,
    `generic ${scoreG}, booking ${scoreB}; HOOK_PASS ${HOOK_PASS}; the old score-only pick is ${oldPick === GENERIC ? 'the generic one' : 'the booking one'}`,
    scoreG === genericFx.before && scoreB === bookingFx.before && scoreG >= T6.thresholdBefore && scoreB < T6.thresholdBefore && oldPick === GENERIC && T6.thresholdBefore === HOOK_PASS);
  const g = await generated(dataA);
  postA = g.post;
  const { hook, choice } = slideOf(g.post.spec);
  const stored = getImagePost(db, g.post.id).spec.hookChoice;
  rec('a1 answered hook chosen', `cover hook = "${BOOKING}" (the answered one), not the generic one`, `cover hook "${hook}"; the generic one is offered: ${(g.spec.hookOptions ?? []).includes(GENERIC)}`, hook === BOOKING && !(g.spec.hookOptions ?? []).includes(GENERIC));
  rec('a2 hookChoice recorded', `offerId hk_<12 hex>, chosenBy app, answerRef on ${ANSWER_ID} (the fixture's ${bookingFx.answerRef}), format image_post, text = the hook`,
    `offerId ${choice?.offerId}, chosenBy ${choice?.chosenBy}, answerRef ${D(choice?.answerRef)}, format ${choice?.format}, text equal=${choice?.text === BOOKING}, revision ${choice?.contentRevision}, kept in the database=${D(stored) === D(choice)}`,
    choice && OFFER_ID.test(choice.offerId) && choice.chosenBy === 'app' && choice.answerRef?.slideId === ANSWER_ID && choice.format === 'image_post' && choice.text === BOOKING && D(stored) === D(choice) && !g.generation.hookNext);
});

// ---- b. the owner picks the generic hook; a regeneration keeps it ------------------------------------------------------------------------------------
await guard('b', async () => {
  if (!postA) throw new Error('scenario a did not produce a post');
  // the A6 generator never offers an unanswered hook, so the generic one is put among the options as an older post had it
  withOptions(postA.id, [GENERIC, ...(getImagePost(db, postA.id).spec.hookOptions ?? [])]);
  await toReview(postA.id);
  const revisionAtSwap = getImagePost(db, postA.id).specHash;
  const swapped = swapHook(db, postA.id, GENERIC);
  const pick = swapped.post.spec.hookChoice;
  rec('b1 swapHook records his pick', 'chosenBy owner, text = the generic hook, answerRef null (nothing answers it), format image_post, revision = the post revision, cover hook = his pick',
    `chosenBy ${pick?.chosenBy}, text equal=${pick?.text === GENERIC}, answerRef ${D(pick?.answerRef)}, format ${pick?.format}, revision equal=${pick?.contentRevision === revisionAtSwap}, offerId ${pick?.offerId}, cover "${swapped.post.spec.slides[0].hook}", redraw job ${swapped.job?.type ?? 'none'}`,
    pick?.chosenBy === 'owner' && pick.text === GENERIC && pick.answerRef === null && pick.format === 'image_post' && pick.contentRevision === revisionAtSwap && OFFER_ID.test(pick.offerId) && swapped.post.spec.slides[0].hook === GENERIC);
  const again = await writeImagePostSpec({ db, secrets, settings: imageSettings, post: getImagePost(db, postA.id), callAi: stub(aiData([cover(BOOKING), elsewhere, answerSlide, prompt, cta], [BOOKING])), aiReady: true });
  const kept = again.spec.hookChoice;
  rec('b2 regeneration keeps his pick', 'cover hook still the generic one, record owner with the original revision and no flag, the answered hook still offered, no "add a source" step',
    `cover "${again.spec.slides[0].hook}", record ${kept?.chosenBy}/${kept?.contentRevision === revisionAtSwap ? 'same revision' : 'OTHER revision'}/flag ${kept?.flag ?? 'none'}, booking offered=${(again.spec.hookOptions ?? []).includes(BOOKING)}, hookNext ${D(again.generation.hookNext ?? null)}`,
    again.spec.slides[0].hook === GENERIC && kept?.chosenBy === 'owner' && kept.text === GENERIC && kept.contentRevision === revisionAtSwap && !kept.flag && (again.spec.hookOptions ?? []).includes(BOOKING) && !again.generation.hookNext);
  await setRender(db, postA.id, { spec: again.spec, files: fakeFiles(postA.id, `r${++stamps}`, again.spec.slides.length), generation: again.generation });
  // his pick of the answered hook is re-linked to the slide that answers it now (the answer is slide 3 above; it moves back to slide 2)
  const second = swapHook(db, postA.id, BOOKING);
  const before = second.post.spec.hookChoice;
  const rebuilt = await writeImagePostSpec({ db, secrets, settings: imageSettings, post: getImagePost(db, postA.id), callAi: stub(aiData([cover(GENERIC), answerSlide, elsewhere, prompt, cta], [GENERIC])), aiReady: true });
  const after = rebuilt.spec.hookChoice;
  rec('b3 his answered pick is re-linked', `owner pick of the booking hook: answer link slide-3 before, ${ANSWER_ID} after the answer moved; text and revision unchanged; the cover is not replaced`,
    `before ${D(before?.answerRef)}, after ${D(after?.answerRef)}; chosenBy ${after?.chosenBy}; revision same=${after?.contentRevision === before?.contentRevision}; cover "${rebuilt.spec.slides[0].hook}"; flag ${after?.flag ?? 'none'}`,
    before?.chosenBy === 'owner' && before.answerRef?.slideId === 'slide-3' && after?.chosenBy === 'owner' && after.answerRef?.slideId === ANSWER_ID && after.contentRevision === before.contentRevision && after.text === BOOKING && rebuilt.spec.slides[0].hook === BOOKING && !after.flag);
  // D-A6-4: the record follows the hook on screen when he types his own words on the cover
  const typedHook = 'Aapke 3 sawaal ke jawab kahan hain?';
  const coverEdit = (id, hook) => { const p = getImagePost(db, id); return updateSpec(db, id, { ...p.spec, slides: [{ ...p.spec.slides[0], hook }, ...p.spec.slides.slice(1)] }); };
  const g2 = await generated(dataA);
  withOptions(g2.post.id, [GENERIC, ...(getImagePost(db, g2.post.id).spec.hookOptions ?? [])]);
  await toReview(g2.post.id);
  swapHook(db, g2.post.id, GENERIC);
  await toReview(g2.post.id);
  const revisionAtEdit = getImagePost(db, g2.post.id).specHash;
  const mine = coverEdit(g2.post.id, typedHook).spec.hookChoice;
  rec('b4 his typed cover hook (his record)', 'with his record in place, editing the cover hook re-records it as owner for the new text, on the revision he edited; the cover shows what he typed',
    `record ${mine?.chosenBy}, text equal=${mine?.text === typedHook}, revision equal=${mine?.contentRevision === revisionAtEdit}, offerId ${mine?.offerId}`,
    mine?.chosenBy === 'owner' && mine.text === typedHook && mine.contentRevision === revisionAtEdit && OFFER_ID.test(mine.offerId));
  const g3 = await generated(dataA);
  const dropped = coverEdit(g3.post.id, typedHook).spec;
  rec('b5 his typed hook over an app pick', 'D-A6-4 (amended 20 Dec): a cover hook he types is his pick, so the app record becomes an owner record for the typed text; the cover shows what he typed',
    `record ${dropped.hookChoice?.chosenBy ?? 'none'}, text equal=${dropped.hookChoice?.text === typedHook}, cover equal to what he typed=${dropped.slides[0].hook === typedHook}`,
    dropped.hookChoice?.chosenBy === 'owner' && dropped.hookChoice.text === typedHook && dropped.slides[0].hook === typedHook);
});

// ---- c. an edit that deletes the answering text flags payoff_deleted -----------------------------------------------------------------------------------
await guard('c', async () => {
  const g = await generated(dataA);
  const hookBefore = g.post.spec.slides[0].hook;
  const edit = (body) => updateSpec(db, g.post.id, { ...getImagePost(db, g.post.id).spec, slides: getImagePost(db, g.post.id).spec.slides.map((s, i) => (i === 1 ? { ...s, body } : s)) });
  const deleted = edit(elsewhere.body);
  const flagged = deleted.spec.hookChoice;
  await toReview(g.post.id);
  const restored = edit(answerSlide.body);
  const cleared = restored.spec.hookChoice;
  rec('c1 deleting the answer flags it', 'flag payoff_deleted; the hook text and the cover hook are unchanged',
    `flag ${flagged?.flag}; record text equal=${flagged?.text === BOOKING}; cover unchanged=${deleted.spec.slides[0].hook === hookBefore}`, flagged?.flag === 'payoff_deleted' && flagged.text === BOOKING && deleted.spec.slides[0].hook === hookBefore);
  rec('c2 restoring the line clears it', 'the flag is gone, hook unchanged', `flag ${cleared?.flag ?? 'none'}; cover unchanged=${restored.spec.slides[0].hook === hookBefore}`, !cleared?.flag && restored.spec.slides[0].hook === hookBefore);
});

// ---- d. no hook answered ------------------------------------------------------------------------------------------------------------------------------
await guard('d', async () => {
  const plain = cover('*Zaroori* khabar aayi hai');
  const none = await generated(aiData([plain, elsewhere, prompt, cta], [GENERIC]));
  const hn = none.generation.hookNext;
  rec('d1 nothing answers a hook', 'the cover still has a hook, no hookChoice, and a plain next action (capture_evidence) that says to add a source',
    `cover "${none.spec.slides[0].hook}"; hookChoice ${D(none.spec.hookChoice ?? null)}; hookNext ${D(hn ?? null)}`,
    none.spec.slides[0].hook.length >= 3 && !none.spec.hookChoice && hn?.nextAction === 'capture_evidence' && /source/i.test(hn.line));
  const own = { offerId: 'hk_0123456789ab', chosenBy: 'owner', text: GENERIC, answerRef: null, contentRevision: 5, format: 'image_post', angle: 'problem' };
  const mine = await generated(aiData([plain, elsewhere, prompt, cta], [BOOKING]), { ownerChoice: own });
  rec('d2 with his pick: no source step', 'his pick stays on the cover and there is no "add a source" next action',
    `cover equal to his pick=${mine.spec.slides[0].hook === GENERIC}; record ${mine.spec.hookChoice?.chosenBy}; hookNext ${D(mine.generation.hookNext ?? null)}`,
    mine.spec.slides[0].hook === GENERIC && mine.spec.hookChoice?.chosenBy === 'owner' && !mine.generation.hookNext);
});

// ---- e. a video: his choice survives a full rewrite; the hook already in use is a no-op ---------------------------------------------------------------
await guard('e', async () => {
  updateSettings(db, { ai: { provider: 'openai_compatible', openaiCompatible: { label: 'test', baseUrl: 'http://127.0.0.1:9977/v1', model: 'test-model', inputPerMTok: 0, outputPerMTok: 0 }, cacheResponses: false, freeFallbacks: false } }, 'a7');
  const settings = getSettings(db);
  ensureLiveExperiments(db);
  db.run("UPDATE experiments SET status = 'done'");
  const item = createContentItem(db, { title: 'ChatGPT prompt galti', series: 'ai-in-30', pillar: 'tutorial' });
  const withScene = (data, i, narration) => ({ ...data, scenes: data.scenes.map((s, at) => (at === i ? { ...s, narration } : s)) });
  const first = withScene(aiAnswer(), 2, 'Prompt se jawab guna behtar banta hai, isliye context likho.');
  const rewriteData = {
    ...aiAnswer({ hooks: [
      { text: 'Aap ChatGPT galat use kar rahe ho.', angle: 'mistake', rationale: 'Correction opener.', template: 'you-are-wrong' },
      { text: 'Teen AI ko ek hi kaam diya.', angle: 'contrast', rationale: 'Comparison.', template: 'comparison' },
      { text: 'Ye AI tool aapka kaam aadha karta hai.', angle: 'outcome', rationale: 'Result.', template: 'list' },
    ], recommendedHook: 0 }),
    scenes: aiAnswer().scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Aap ChatGPT galat use kar rahe ho. Teen galtiyan, teesri sabse common hai.' } : s)),
  };
  mockAnswer = first;
  await scriptContent({ db, secrets, settings, contentId: item.id });
  const v1 = currentVersion(db, item.id);
  const ownerText = v1.package.hooks[2].text;
  chooseHookVersion({ db, settings, log: quiet }, item.id, 2);
  const chosen = currentVersion(db, item.id);
  const c0 = chosen.package.hookChoice;
  rec('e1 owner choice recorded', 'chooseHookVersion makes a new version whose hookChoice is owner, text = the chosen hook, format video, revision = the version he chose on',
    `versions ${v1.version_no} -> ${chosen.version_no}; record ${c0?.chosenBy}, text equal=${c0?.text === ownerText}, format ${c0?.format}, revision ${c0?.contentRevision}, offerId ${c0?.offerId}`,
    chosen.version_no === v1.version_no + 1 && c0?.chosenBy === 'owner' && c0.text === ownerText && c0.format === 'video' && c0.contentRevision === v1.version_no && OFFER_ID.test(c0.offerId));
  mockAnswer = rewriteData;
  await scriptContent({ db, secrets, settings, contentId: item.id, instructions: 'Write it again' });
  const next = currentVersion(db, item.id);
  const pkg = next.package;
  rec('e2 a full rewrite keeps his hook', 'a new version; hook in use = his text; scene 1 starts with it; record owner with his ORIGINAL contentRevision',
    `version ${chosen.version_no} -> ${next.version_no}; in use "${pkg.hooks[pkg.recommendedHook].text}"; scene 1 starts with it=${pkg.scenes[0].narration.startsWith(ownerText)}; record ${pkg.hookChoice?.chosenBy}, revision ${pkg.hookChoice?.contentRevision} (was ${c0?.contentRevision}), flag ${pkg.hookChoice?.flag ?? 'none'}; mocked AI calls ${net.mocked}, real network ${net.calls}`,
    next.version_no > chosen.version_no && pkg.hooks[pkg.recommendedHook].text === ownerText && pkg.scenes[0].narration.startsWith(ownerText) && pkg.hookChoice?.chosenBy === 'owner' && pkg.hookChoice.text === ownerText && pkg.hookChoice.contentRevision === c0.contentRevision && net.calls === 0);
  mockAnswer = null;
  db.run('UPDATE content_items SET approved_version_id = ? WHERE id = ?', next.id, item.id);
  const counts = () => ({
    versions: db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', item.id).n,
    renderJobs: db.get("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.render'").n,
    jobs: db.get('SELECT COUNT(*) AS n FROM jobs').n,
    approvalsTable: db.get('SELECT COUNT(*) AS n FROM approvals').n,
    approvedVersion: getItem(db, item.id).approved_version_id,
    current: currentVersion(db, item.id).id,
    record: D(currentVersion(db, item.id).package.hookChoice ?? null),
  });
  const before = counts();
  const out = chooseHookVersion({ db, settings, log: quiet }, item.id, pkg.recommendedHook);
  const after = counts();
  rec('e3 the hook in use is a no-op', 'unchanged = true; versions, render jobs, jobs, approvals rows, the approved version and the record are all the same before and after',
    `unchanged=${out.unchanged}, approvalRevoked=${out.approvalRevoked}; versions ${before.versions} -> ${after.versions}; render jobs ${before.renderJobs} -> ${after.renderJobs}; jobs ${before.jobs} -> ${after.jobs}; approvals rows ${before.approvalsTable} -> ${after.approvalsTable}; approved version kept=${before.approvedVersion === after.approvedVersion && Boolean(after.approvedVersion)}; record same=${before.record === after.record}`,
    out.unchanged === true && out.approvalRevoked === false && D(before) === D(after) && Boolean(after.approvedVersion));
});

// ---- f. the tools' hook gate, run as a real command --------------------------------------------------------------------------------------------------
await guard('f', async () => {
  const reel = path.join(work, 'reel-t6');
  fs.mkdirSync(path.join(reel, 'stage'), { recursive: true });
  const words = (text, step = 0.3) => text.split(/\s+/).map((w, i) => ({ w, s: Number((i * step).toFixed(2)), e: Number((i * step + 0.25).toFixed(2)) }));
  const write = (text) => fs.writeFileSync(path.join(reel, 'stage', 'timeline.json'), JSON.stringify({ words: words(text) }));
  const gate = (...args) => { const r = spawnSync(process.execPath, [gatePath, reel, '--terms', 'x', ...args], { encoding: 'utf8', env: process.env }); return { code: r.status, out: `${r.stdout}${r.stderr}`.replace(/\s+/g, ' ').trim() }; };
  write('Ek booking, sau sawaal, sirf teen jawab. Aap kya poochte ho?');
  const plain = gate();
  const linked = gate('--answer-ref', 's2');
  const bare = gate('--answer-ref');
  write('Gemini se booking ke sawaal sirf teen jawab mein.');
  const control = gate('--answer-ref', 's2');
  rec('f1 first 1.6 s fails, no link', 'exit 1 (FAIL)', `exit ${plain.code}: ${plain.out.slice(0, 120)}`, plain.code === 1);
  rec('f2 same reel with --answer-ref s2', 'exit 3 (REVIEW: a person decides, never 0)', `exit ${linked.code}: ${linked.out.slice(0, 140)}`, linked.code === 3 && /REVIEW/.test(linked.out));
  rec('f3 bare --answer-ref', 'exit 2 (usage), nothing judged', `exit ${bare.code}: ${bare.out.slice(0, 120)}`, bare.code === 2 && /needs a value/.test(bare.out));
  rec('f4 control: a brand in the first words', 'exit 0 (PASS) even with --answer-ref', `exit ${control.code}: ${control.out.slice(0, 100)}`, control.code === 0);
});
rec('g network', 'no real network call; the only AI answers were the mocked loopback ones', `blocked attempts ${net.calls}; mocked answers served ${net.mocked}`, net.calls === 0 && net.mocked >= 2);
rec('g isolation', `data folder ${dataDir}, outDir ${outDir}`, `app data folder ${paths.data}`, path.resolve(paths.data) === path.resolve(dataDir));

// ---- output -------------------------------------------------------------------------------------------------------------------------------------------------
const failed = results.filter((r) => !r.pass);
console.log(`\nA7 / T6 hooks by their answer  (app ${appRoot}, tools ${toolsRoot})\n`);
console.log(lib.table(['scenario', 'expected', 'measured', 'result'], results.map((r) => [r.id, r.expected, r.measured, r.pass ? 'PASS' : 'FAIL']), [26, 44, 72, 6]));
console.log(`\nT6: ${results.length - failed.length} PASS, ${failed.length} FAIL`);
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 't6-result.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), appRoot, toolsRoot, pass: failed.length === 0, passed: results.length - failed.length, failed: failed.length, fixture: T6, results }, null, 2)}\n`);
db.close();
if (argv.includes('--keep-work') || failed.length) console.log(`work folder kept: ${work}`);
else removeWork(outDir, work);
process.exit(failed.length ? 1 : 0);
