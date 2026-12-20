#!/usr/bin/env node
// A7 (Phase 04) acceptance, T4: an imported ten-slide carousel design, saved through the REAL A5 code (the tools' preflight and
// save modules, the app's import-manifest / import-save / store), on a throw-away database with synthetic pictures only.
//   [ASM_LIVE_DATA_DIR=<live data folder>] node scripts/acceptance/p04-t4-deck.mjs <outDir> [--tools <tools root>] [--a1 <Creation-A1-fixtures.json>] [--keep-work]
// Prints one pass/fail table (scenario | expected | measured | PASS/FAIL) and one before/after counts table, writes
// <outDir>/t4-result.json and <outDir>/jpeg/ (the ten saved final JPEGs, a contact sheet and their hashes). Exit 1 on any FAIL,
// 2 when refused (usage, a missing input, an output folder in or around a data folder), 3 on a harness error (no verdict).
// The live data folder (ASM_LIVE_DATA_DIR, else the main checkout's data folder as git names it) is only compared with the
// output folder, never opened. Work happens in a new <outDir>/work-XXXXXX folder.
// It never runs tools/app/import-post.mjs or import-post-custom.mjs, never opens the app's data folder, never uses the network
// (fetch and http(s) requests are blocked and counted). Every number a row reports comes from a call made in this run.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freshWork, given, harnessErrorsExit3, isFile, removeWork, unsafeDir } from './p04-guard.mjs';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const refuse = (why) => { console.error(`REFUSED: ${why}`); process.exit(2); };
let work = null; // this run's own folder, made once the guards pass
harnessErrorsExit3(() => work); // from here on an uncaught error is exit 3 (no verdict), never a scenario FAIL
const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '..', '..');
const toolsRoot = path.resolve(given(flag('--tools'), process.env.AIPOP_TOOLS_ROOT) ?? refuse('give the tools folder: --tools <folder> or AIPOP_TOOLS_ROOT'));
const a1Path = path.resolve(given(flag('--a1'), process.env.AIPOP_A1_FIXTURES) ?? refuse('give the fixture file: --a1 <Creation-A1-fixtures.json> or AIPOP_A1_FIXTURES'));
const selfFile = fileURLToPath(import.meta.url);

// ---- no network, counted -------------------------------------------------------------------------------------------------
const net = { calls: 0 };
const blocked = () => { net.calls += 1; throw new Error('network is blocked in this acceptance'); };
globalThis.fetch = async () => blocked();
for (const m of [http, https]) { m.request = blocked; m.get = blocked; }

const toUrl = (...p) => pathToFileURL(path.join(...p)).href;
const loadApp = (rel) => import(toUrl(appRoot, rel));
const loadTools = (rel) => import(toUrl(toolsRoot, 'app', rel));

// ---- child mode: one real save in its own process (simultaneous retries, and a death right after the commit) ------------------
if (argv.includes('--child')) {
  const [mode, opId, dataDir, specPath, expectedPath] = [flag('--child'), flag('--op'), given(flag('--data')), flag('--spec'), flag('--expected')];
  if (!dataDir) refuse('--child needs --data <folder>');
  const unsafe = unsafeDir(dataDir);
  if (unsafe) refuse(unsafe);
  delete process.env.ASM_TEST_RUN_DIR;
  process.env.ASM_DATA_DIR = path.resolve(dataDir);
  const { runSave } = await loadTools('import-post-save.mjs');
  try {
    const r = await runSave({ specPath, appRoot, dataDir, opId, expectedPath });
    console.log(`RESULT ${JSON.stringify({ ok: true, ...r, netCalls: net.calls })}`);
  } catch (e) {
    console.log(`RESULT ${JSON.stringify({ ok: false, code: e.code ?? null, status: e.status ?? null, message: e.message, netCalls: net.calls })}`);
  }
  if (mode === 'die') process.exit(137); // the process "dies" right after the commit: no checks were run
  process.exit(0);
}

// ---- arguments and the guards -----------------------------------------------------------------------------------------------
const outArg = argv.find((a, i) => !a.startsWith('--') && !['--tools', '--a1'].includes(argv[i - 1]));
if (!outArg) { console.error('Usage: [ASM_LIVE_DATA_DIR=<live data folder>] node scripts/acceptance/p04-t4-deck.mjs <outDir> [--tools <tools root>] [--a1 <fixtures json>] [--keep-work]'); process.exit(2); }
const outDir = path.resolve(outArg);
const unsafeOut = unsafeDir(outDir);
if (unsafeOut) refuse(unsafeOut);
if (!isFile(path.join(toolsRoot, 'app', 'import-post-preflight.mjs')) || !isFile(path.join(toolsRoot, 'app', 'import-post-save.mjs'))) refuse(`no A5 tools (import-post-preflight.mjs / import-post-save.mjs) in ${toolsRoot}`);
if (!isFile(a1Path)) refuse(`no Creation-A1 fixtures file at ${a1Path}`);
const freeMb = (() => { const s = fs.statfsSync(path.parse(outDir).root); return Math.floor((s.bavail * s.bsize) / 1048576); })();
if (freeMb < 3000) refuse(`only ${freeMb} MB free on ${path.parse(outDir).root} (the floor is 3000 MB)`);

work = freshWork(outDir, 'work');
const dataDir = path.join(work, 'data');
fs.mkdirSync(path.join(work, 'tmp'), { recursive: true });
fs.mkdirSync(path.join(outDir, 'jpeg'), { recursive: true });
process.env.ASM_DATA_DIR = dataDir;
process.env.TEMP = process.env.TMP = path.join(work, 'tmp');
delete process.env.ASM_TEST_RUN_DIR;

// ---- the code under test (loaded only after the data folder is set) ---------------------------------------------------------------
const { paths, ensureDataDirs } = await loadApp('src/config.js');
if (path.resolve(paths.data) !== path.resolve(dataDir)) refuse(`the app resolved its data folder to ${paths.data}, not ${dataDir}`);
ensureDataDirs();
const { openDatabase } = await loadApp('src/db/database.js');
const { runImportChecks } = await loadApp('src/imageposts/import-save.js');
const { buildImportManifest, publicManifest } = await loadApp('src/imageposts/import-manifest.js');
const { slidesForPost } = await loadApp('src/imageposts/slides.js');
const { createImagePost, setRender, approveImagePost, getImagePost } = await loadApp('src/imageposts/store.js');
const { t4Post } = await import(toUrl(appRoot, 'test/import-fixture.js'));
const { runPreflight } = await loadTools('import-post-preflight.mjs');
const { runSave } = await loadTools('import-post-save.mjs');
const { loadImportInput } = await loadTools('import-post-common.mjs');
const lib = await import(toUrl(here, 'p04-t4-lib.mjs'));
const { sha256File, short, snapshot, delta, table } = lib;
const sharp = lib.loadSharp(appRoot);

const db = openDatabase(path.join(dataDir, 'app.db'));
const T4 = JSON.parse(fs.readFileSync(a1Path, 'utf8')).T4;
const results = [];
const counts = [];
const detail = {};
const rec = (id, expected, measured, pass) => results.push({ id, expected, measured, pass: Boolean(pass) });
const fileSet = (s) => short(lib.sha256(JSON.stringify(Object.entries(s.files).sort())));
const approval = (s) => `table ${s.approvalsTable}, approved posts ${s.approvedPosts}`;
const snaps = [];

/** Runs one scenario step between two snapshots; a crash is a FAIL row, never a silent skip. */
async function step(id, fn) {
  const before = snapshot(db, paths.media);
  let out;
  try { out = await fn(); } catch (e) { rec(id, 'runs without crashing', `crashed: ${e.code ?? ''} ${e.message}`, false); }
  const after = snapshot(db, paths.media);
  const d = delta(before, after);
  snaps.push({ id, before, after });
  counts.push({
    id,
    rows: `${before.rows} -> ${after.rows}`,
    files: `${Object.keys(before.files).length} -> ${Object.keys(after.files).length} files (+${d.added} new, ${d.changed} changed, ${d.gone} gone), sha-set ${fileSet(before)} -> ${fileSet(after)}`,
    approvals: `${approval(before)} -> ${approval(after)} (${d.approvalsMoved ? 'a post changed approval state' : 'no post changed approval state'})`,
    jobs: `${before.jobs} -> ${after.jobs} (import checks ${before.checkJobs} -> ${after.checkJobs})`,
  });
  return { out, before, after, d };
}

const opsRows = (op) => db.get("SELECT COUNT(*) AS n FROM image_posts WHERE json_extract(generation_json, '$.import.opId') = ?", op).n;
const opsJobs = (op) => db.get('SELECT COUNT(*) AS n FROM jobs WHERE idempotency_key LIKE ?', `imagepost-import-check:${op}%`).n;
const jobIdFor = (op) => db.get('SELECT id FROM jobs WHERE idempotency_key = ?', `imagepost-import-check:${op}`)?.id ?? null;
const stagedFolders =(op) => (fs.existsSync(path.join(paths.media, 'image-posts', op)) ? fs.readdirSync(path.join(paths.media, 'image-posts', op)) : []);
const refusal = async (p) => { try { await p; return null; } catch (e) { return { code: e.code ?? null, status: e.status ?? null, message: e.message }; } };
const lines = (r) => r.lines.map((l) => `${l.ok === true ? 'ok' : l.ok === 'warn' ? 'note' : 'STOP'}${l.code ? ` ${l.code}` : ''}`).join(', ');

// ---- the synthetic world: one evidence row (the save never reads a page), one legacy post made the old way -----------------------
const post = t4Post();
const [template, kind] = T4.layout.split('-');
Object.assign(post, { template, kind });
const override = T4.overrides[0];
const at = override.slide - 1;
if (T4.entries.length === post.slides.length && post.slides[at].type === 'list') post.slides[at] = { ...post.slides[at], items: T4.entries[at].items };
db.run('INSERT INTO evidence (id, url, publisher, title, retrieved_at) VALUES (?, ?, ?, ?, ?)', 'evd_a7_0000001', post.sources[0].url, post.sources[0].publisher, post.sources[0].title, new Date().toISOString());

const legacySpec = {
  kind: 'work', language: 'hinglish', title: 'Old import (legacy)',
  slides: [
    { type: 'cover', badge: 'OLD', hook: 'An *old* import', sub: null },
    { type: 'steps', heading: 'Steps', steps: ['First do this', 'Then do that'] },
    { type: 'prompt', label: 'Copy this', prompt: 'A synthetic prompt for the legacy post, five points with owner and deadline.', note: null },
    { type: 'cta', headline: 'Save karo', sub: null },
  ],
  caption: 'A synthetic legacy post made the old way (generation.method = import, no manifest).', hashtags: ['#old'], sources: [],
};
const legacyDir = path.join(paths.media, 'image-posts', 'legacy_old_import');
fs.mkdirSync(legacyDir, { recursive: true });
const legacyFiles = [0, 1, 2, 3].map((i) => {
  const png = path.join(legacyDir, `0${i + 1}.png`);
  const jpg = path.join(legacyDir, `0${i + 1}.jpg`);
  fs.writeFileSync(png, `legacy png ${i}`);
  fs.writeFileSync(jpg, `legacy jpg ${i}`);
  return { png, jpg, type: 'x' };
});
const legacyMade = createImagePost(db, { kind: 'work', title: legacySpec.title, origin: 'manual' });
await setRender(db, legacyMade.id, { spec: legacySpec, files: legacyFiles, generation: { method: 'import', at: new Date().toISOString(), note: 'old.json' } });
const legacyApproved = await approveImagePost(db, legacyMade.id);
const legacyStart = { id: legacyMade.id, state: legacyApproved.state, hash: legacyApproved.approvedHash, at: legacyApproved.approvedAt, status: legacyApproved.importStatus, slides: JSON.stringify(legacyApproved.slides) };

// ---- the deck: drawn once, as real PNG + JPEG files ----------------------------------------------------------------------------------
const drawn = slidesForPost(post);
const deckDir = path.join(work, 'deck');
const deck = await lib.writeDeck({ sharp, dir: deckDir, post, drawn, override });
const srcPng = deck.art.map((a) => path.join(deckDir, a.png));
const srcJpg = deck.art.map((a) => path.join(deckDir, a.jpg));
const srcPngSha = srcPng.map(sha256File);
const srcJpgSha = srcJpg.map(sha256File);
const input = loadImportInput(deck.specPath);
const deckListing = () => JSON.stringify(fs.readdirSync(path.join(deckDir, 'art')).sort().map((f) => [f, sha256File(path.join(deckDir, 'art', f))]).concat([['post.json', sha256File(deck.specPath)]]));
const manifestFile = path.join(work, 'expected-manifest.json');

// ---- a. the T4 deck, as the preflight sees it ---------------------------------------------------------------------------------------------
await step('a', async () => {
  const r = buildImportManifest(input);
  const sourcesAt = drawn.findIndex((s) => s.type === 'sources') + 1;
  rec('a1 slide count', `${T4.entries.length} entries + ${T4.append} = ${T4.expectedSlides} slides, layout ${T4.layout} (${kind}/${template})`,
    `${post.slides.length} entries + ${sourcesAt ? 'Sources' : 'no Sources slide'} = ${drawn.length} slides; manifest ok=${r.ok}, ${r.manifest?.slides.length ?? 0} pictures; the Sources slide sits at position ${sourcesAt}`,
    post.slides.length === T4.entries.length && drawn.length === T4.expectedSlides && r.ok && r.manifest.slides.length === T4.expectedSlides && sourcesAt > 0);
  const flags = r.flags.map((f) => `${f.code} "${f.item}" on slide ${f.slide}`);
  rec('a2 untracked item flag', `exactly one flag: untracked_item "${override.visibleItems.at(-1)}" on slide ${override.slide} (a flag, not an error)`,
    `${flags.length} flag(s): ${flags.join('; ') || 'none'}; errors: ${r.errors.length}`,
    r.errors.length === 0 && r.flags.length === 1 && r.flags[0].code === 'untracked_item' && r.flags[0].slide === override.slide && r.flags[0].item === override.visibleItems.at(-1));
  const same = r.manifest.slides.every((s, i) => s.pngSha === srcPngSha[i] && s.jpgSha === srcJpgSha[i]);
  rec('a3 custom art kept (manifest)', `slide ${override.slide} picture hashes in the manifest = the files drawn (all ${T4.expectedSlides})`,
    `manifest pngSha/jpgSha equal the source files for ${r.manifest.slides.filter((s, i) => s.pngSha === srcPngSha[i] && s.jpgSha === srcJpgSha[i]).length} of ${r.manifest.slides.length} slides; slide ${override.slide} png ${short(r.manifest.slides[at].pngSha)}`, same);
});

// ---- b. files-only preflight on the good deck (the tools' real preflight, then its manifest file) -----------------------------------------------
await step('b', async () => {
  const deckBefore = deckListing();
  const r = await runPreflight({ specPath: deck.specPath, appRoot });
  fs.writeFileSync(manifestFile, `${JSON.stringify({ manifest: r.publicManifest, flags: r.flags }, null, 2)}\n`); // what --out would write
  detail.preflightLines = r.lines.map((l) => ({ ok: l.ok, code: l.code ?? null, detail: l.detail }));
  detail.preflightFlags = r.flags.map((f) => ({ code: f.code, slide: f.slide, item: f.item }));
  rec('b preflight (good deck)', 'passes (exit 0 path), notes only, and writes nothing: 0 rows, 0 new files, the deck folder unchanged',
    `ok=${r.ok}; lines: ${lines(r)}; deck folder unchanged=${deckBefore === deckListing()}`, r.ok && deckBefore === deckListing());
}).then(({ d }) => rec('b writes nothing', 'rows +0, slide files +0 new / 0 changed, jobs +0, approvals +0', `rows +${d.rows}, files +${d.added} new / ${d.changed} changed, jobs +${d.jobs}, approved posts +${d.approvedPosts}`,
  d.rows === 0 && d.added === 0 && d.changed === 0 && d.gone === 0 && d.jobs === 0 && d.approvedPosts === 0 && !d.approvalsMoved));

// ---- c. the save: one row, ten JPEGs in order ----------------------------------------------------------------------------------------------------
const OP_C = 'a7_op_c_0001';
let savedC = null;
await step('c', async () => {
  const r = await runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_C, expectedPath: manifestFile });
  savedC = getImagePost(db, r.postId);
  const slides = savedC.slides;
  const imp = savedC.generation.import;
  const jpgOnDisk = slides.map((s) => path.join(paths.media, ...s.jpg.split('/')));
  const pngOnDisk = slides.map((s) => path.join(paths.media, ...s.png.split('/')));
  const names = slides.map((s) => path.basename(s.jpg));
  const inOrder = names.every((n, i) => n === `${String(i + 1).padStart(2, '0')}.jpg`);
  const jpgSame = jpgOnDisk.every((f, i) => sha256File(f) === srcJpgSha[i] && slides[i].sha256 === srcJpgSha[i]);
  const pngSame = pngOnDisk.every((f, i) => sha256File(f) === srcPngSha[i] && slides[i].pngSha256 === srcPngSha[i]);
  const captionsOk = JSON.stringify(imp.manifest.slides.map((s) => s.caption)) === JSON.stringify(deck.art.map((a) => a.caption))
    && JSON.stringify(imp.manifest.slides.map((s) => s.type)) === JSON.stringify(drawn.map((s) => s.type));
  rec('c1 one row, in review', `1 new row (op ${OP_C}), state review, saved_unchecked, ${T4.expectedSlides} slides, not approved`,
    `rows for the op ${opsRows(OP_C)}; state ${savedC.state}; ${savedC.importStatus}; ${slides.length} slides; approvedHash ${savedC.approvedHash}; replayed=${r.replayed}; check jobs ${opsJobs(OP_C)}`,
    opsRows(OP_C) === 1 && savedC.state === 'review' && savedC.importStatus === 'saved_unchecked' && slides.length === T4.expectedSlides && savedC.approvedHash === null && r.replayed === false && opsJobs(OP_C) === 1);
  rec('c2 JPEGs written in order', `files 01.jpg..${String(T4.expectedSlides).padStart(2, '0')}.jpg in slide order, every saved JPEG byte-identical to the one drawn`,
    `names ${names[0]}..${names.at(-1)} in order=${inOrder}; jpeg hashes equal source for ${jpgOnDisk.filter((f, i) => sha256File(f) === srcJpgSha[i]).length}/${slides.length}`, inOrder && jpgSame);
  rec('c3 custom art kept (saved)', `PNGs (incl. slide ${override.slide}) byte-identical after save`, `png hashes equal source for ${pngOnDisk.filter((f, i) => sha256File(f) === srcPngSha[i]).length}/${slides.length}; slide ${override.slide} png ${short(slides[at].pngSha256)}`, pngSame);
  rec('c4 caption + type order', 'saved caption and type order = the order drawn (Sources included)', `captions equal=${JSON.stringify(imp.manifest.slides.map((s) => s.caption)) === JSON.stringify(deck.art.map((a) => a.caption))}; types ${imp.manifest.slides.map((s) => s.type).join(',')}`, captionsOk);
  const copied = jpgOnDisk.map((f, i) => {
    const to = path.join(outDir, 'jpeg', `${String(i + 1).padStart(2, '0')}.jpg`);
    fs.copyFileSync(f, to);
    return { slide: i + 1, type: slides[i].type ?? imp.manifest.slides[i].type, file: `jpeg/${path.basename(to)}`, sha256: sha256File(to), bytes: fs.statSync(to).size, caption: imp.manifest.slides[i].caption };
  });
  await lib.contactSheet(sharp, copied.map((c) => path.join(outDir, c.file)), path.join(outDir, 'jpeg', 'contact-sheet.jpg'));
  fs.writeFileSync(path.join(outDir, 'jpeg', 'sha256.txt'), `${copied.map((c) => `${c.sha256}  ${path.basename(c.file)}  ${c.bytes} bytes  ${c.caption}`).join('\n')}\n`);
  detail.jpegs = copied;
  rec('c5 copies for the eye', 'ten JPEGs + contact sheet in <outDir>/jpeg, each copy equal to the saved file', `${copied.length} copies; all hashes equal saved=${copied.every((c, i) => c.sha256 === slides[i].sha256)}; sizes ${copied.map((c) => c.bytes).join('/')}`, copied.length === T4.expectedSlides && copied.every((c, i) => c.sha256 === slides[i].sha256));
}).then(({ d }) => rec('c counts', `rows +1, slide files +${2 * T4.expectedSlides} new (0 changed), check jobs +1, approvals +0`,
  `rows +${d.rows}, files +${d.added} new / ${d.changed} changed, check jobs +${d.checkJobs}, approved posts +${d.approvedPosts}, approval state moved=${d.approvalsMoved}`,
  d.rows === 1 && d.added === 2 * T4.expectedSlides && d.changed === 0 && d.checkJobs === 1 && d.approvedPosts === 0 && !d.approvalsMoved));

// ---- d. one changed final PNG: after the manifest was read ---------------------------------------------------------------------------------------
const OP_D = 'a7_op_d_0001';
const lastPng = srcPng.at(-1);
const lastOriginal = fs.readFileSync(lastPng);
const dExpect = T4.expectedOnFailedPreflight;
const failedAttempt = async (id, label, makeBad, wantCode, wantStatus) => {
  const pngsBefore = srcPngSha.slice(0, -1);
  const { d } = await step(id, async () => {
    fs.writeFileSync(lastPng, makeBad());
    const viaApp = buildImportManifest({ ...loadImportInput(deck.specPath), expected: JSON.parse(fs.readFileSync(manifestFile, 'utf8')).manifest });
    const viaTools = await runPreflight({ specPath: deck.specPath, appRoot });
    const saveErr = await refusal(runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_D, expectedPath: manifestFile }));
    detail[id] = { app: viaApp.errors.map((e) => ({ code: e.code, slide: e.slide })), toolsOk: viaTools.ok, toolsCodes: viaTools.lines.filter((l) => l.ok === false).map((l) => l.code), save: saveErr };
    const appCodes = viaApp.errors.map((e) => e.code);
    rec(`${id} ${label}: preflight`, `fails with ${wantCode} on slide ${drawn.length}; nothing saved`,
      `app preflight (with the earlier manifest) ok=${viaApp.ok} codes [${appCodes}] slide ${viaApp.errors[0]?.slide ?? '-'}; tools preflight ok=${viaTools.ok} [${detail[id].toolsCodes}]; save refused: ${saveErr ? `${saveErr.code} ${saveErr.status}` : 'NOT refused'}`,
      !viaApp.ok && appCodes.includes(wantCode) && viaApp.errors[0].slide === drawn.length && saveErr?.code === wantCode && saveErr.status === wantStatus && (wantCode === 'bad_png' ? !viaTools.ok && detail[id].toolsCodes.includes('bad_png') : true));
  });
  const untouched = srcPng.slice(0, -1).every((f, i) => sha256File(f) === pngsBefore[i]);
  rec(`${id} ${label}: no harm`, `new rows ${dExpect.newRows}, changed PNGs ${dExpect.changedPngs}, no draft and no staged folder for ${OP_D}, the other ${drawn.length - 1} source PNGs unchanged`,
    `new rows ${d.rows}; changed PNGs ${d.changedPngs} (new PNGs ${d.addedPngs}); rows for the op ${opsRows(OP_D)}; staged folders ${stagedFolders(OP_D).length}; other source PNGs unchanged=${untouched}; jobs +${d.jobs}; approval state moved=${d.approvalsMoved}`,
    d.rows === dExpect.newRows && d.changedPngs === dExpect.changedPngs && d.addedPngs === 0 && d.added === 0 && opsRows(OP_D) === 0 && stagedFolders(OP_D).length === 0 && untouched && d.jobs === 0 && !d.approvalsMoved);
};
const otherPng = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#ff00ff' } }).png().toBuffer();
await failedAttempt('d1', 'valid PNG with other bytes', () => otherPng, 'source_changed', 409);
await failedAttempt('d2', 'cut-off PNG', () => lastOriginal.subarray(0, lastOriginal.length - 20), 'bad_png', 422);
fs.writeFileSync(lastPng, lastOriginal); // put the real picture back for the scenarios below
rec('d3 deck restored', 'the last PNG is the original again', `hash ${short(sha256File(lastPng))} equals original ${short(srcPngSha.at(-1))}`, sha256File(lastPng) === srcPngSha.at(-1));

// ---- e. simultaneous retries -------------------------------------------------------------------------------------------------------------------
const OP_E1 = 'a7_op_e1_0001';
const OP_E2 = 'a7_op_e2_0001';
const spawnChild = (mode, op) => new Promise((resolve) => {
  const p = spawn(process.execPath, [selfFile, '--child', mode, '--op', op, '--data', dataDir, '--spec', deck.specPath, '--expected', manifestFile, '--tools', toolsRoot, '--a1', a1Path], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let [out, err] = ['', ''];
  p.stdout.on('data', (b) => { out += b; });
  p.stderr.on('data', (b) => { err += b; });
  p.on('close', (code) => resolve({ code, result: JSON.parse(out.split('\n').find((l) => l.startsWith('RESULT '))?.slice(7) ?? 'null'), err: err.trim().slice(0, 300) }));
});
const verdictOf = (outcomes) => {
  const ok = outcomes.filter((o) => o?.postId);
  const bad = outcomes.filter((o) => o && !o.postId);
  return { ok, bad, sameId: ok.length === 2 ? ok[0].postId === ok[1].postId : true, replays: ok.map((o) => o.replayed) };
};
const settle = (r) => (r.status === 'fulfilled' ? r.value : { code: r.reason?.code ?? null, message: r.reason?.message ?? String(r.reason) });
// The save waits for the other one (BEGIN IMMEDIATE) and then replays it: two answers, one post id, exactly one replay; any refusal fails.
const clearOrSame = (v) => v.ok.length === 2 && v.bad.length === 0 && v.sameId && v.replays.filter((r) => r === true).length === 1;

await step('e1', async () => {
  const settled = await Promise.allSettled([runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_E1, expectedPath: manifestFile }), runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_E1, expectedPath: manifestFile })]);
  const v = verdictOf(settled.map(settle));
  detail.e1 = settled.map(settle);
  rec('e1 two saves at once (same process, two connections)', 'one row survives; both calls return the same post id, exactly one of them a replay; one check job',
    `rows for the op ${opsRows(OP_E1)}; outcomes ${detail.e1.map((o) => (o.postId ? `${o.postId} replayed=${o.replayed}` : `refused ${o.code}: ${o.message}`)).join(' // ')}; check jobs ${opsJobs(OP_E1)}; staged folders ${stagedFolders(OP_E1).length}`,
    opsRows(OP_E1) === 1 && opsJobs(OP_E1) === 1 && stagedFolders(OP_E1).length === 1 && clearOrSame(v));
});
await step('e2', async () => {
  const kids = await Promise.all([spawnChild('save', OP_E2), spawnChild('save', OP_E2)]);
  detail.e2 = kids.map((k) => k.result);
  const v = verdictOf(kids.map((k) => k.result));
  rec('e2 two saves at once (two real processes)', 'one row survives; both processes return the same post id, exactly one of them a replay; one check job; no network call',
    `rows for the op ${opsRows(OP_E2)}; outcomes ${kids.map((k) => (k.result?.postId ? `${k.result.postId} replayed=${k.result.replayed}` : `refused ${k.result?.code}: ${k.result?.message ?? k.err}`)).join(' // ')}; check jobs ${opsJobs(OP_E2)}; child network calls ${kids.map((k) => k.result?.netCalls).join('/')}`,
    opsRows(OP_E2) === 1 && opsJobs(OP_E2) === 1 && stagedFolders(OP_E2).length === 1 && clearOrSame(v) && kids.every((k) => k.result?.netCalls === 0));
});

// ---- f. an interruption after the commit ----------------------------------------------------------------------------------------------------------
const wantRefusal = (r) => r && r.code === 'conflict' && r.status === 409 && /checks of this imported design are not finished/i.test(r.message);
const OP_F1 = 'a7_op_f1_0001';
const OP_F2 = 'a7_op_f2_0001';
await step('f1', async () => {
  const saved = await runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_F1, expectedPath: manifestFile });
  const crash = await refusal(runImportChecks({ db, postId: saved.postId, hooks: { beforeCheck: () => { throw new Error('checks crashed (injected beforeCheck)'); } } }));
  const mid = getImagePost(db, saved.postId);
  const approveErr = await refusal(approveImagePost(db, saved.postId));
  const afterRefusal = getImagePost(db, saved.postId);
  rec('f1 injected failure after commit', 'the check step fails; post stays saved_unchecked in review (approvedHash null); the real approve path refuses (conflict 409); one row',
    `check step: ${crash?.message ?? 'did NOT fail'}; status ${mid.importStatus}, state ${mid.state}, checks ${mid.generation.import.checks}; approve refused: ${approveErr ? `${approveErr.code} ${approveErr.status} "${approveErr.message}"` : 'NOT refused'}; after refusal state ${afterRefusal.state}, approvedHash ${afterRefusal.approvedHash}; rows for the op ${opsRows(OP_F1)}`,
    crash && mid.importStatus === 'saved_unchecked' && mid.state === 'review' && wantRefusal(approveErr) && afterRefusal.state === 'review' && afterRefusal.approvedHash === null && opsRows(OP_F1) === 1);
  const resumed = await runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_F1, expectedPath: manifestFile });
  const done = await runImportChecks({ db, postId: saved.postId });
  const again = await runImportChecks({ db, postId: saved.postId });
  rec('f1 resume completes once', 'resume = same post id, replayed, still one row and one check job; the checks then pass (verified); a second run changes nothing',
    `resume id ${resumed.postId === saved.postId ? 'same' : 'DIFFERENT'}, replayed=${resumed.replayed}, same job=${resumed.jobId === saved.jobId}; after checks ${done.importStatus}; again ${again.importStatus}, slides equal=${JSON.stringify(done.slides) === JSON.stringify(again.slides)}; rows ${opsRows(OP_F1)}, jobs ${opsJobs(OP_F1)}`,
    resumed.postId === saved.postId && resumed.replayed === true && resumed.jobId === saved.jobId && done.importStatus === 'verified' && again.importStatus === 'verified' && JSON.stringify(done.slides) === JSON.stringify(again.slides) && opsRows(OP_F1) === 1 && opsJobs(OP_F1) === 1);
  const approved = await approveImagePost(db, saved.postId);
  rec('f1 approve after the checks', 'approve works only now, for this post only', `state ${approved.state}, approvedHash ${short(approved.approvedHash)}`, approved.state === 'approved' && Boolean(approved.approvedHash));
  detail.f1 = { postId: saved.postId };
});
await step('f2', async () => {
  const kid = await spawnChild('die', OP_F2);
  const row = db.get("SELECT id FROM image_posts WHERE json_extract(generation_json, '$.import.opId') = ?", OP_F2);
  const found = row ? getImagePost(db, row.id) : null;
  const approveErr = found ? await refusal(approveImagePost(db, found.id)) : null;
  rec('f2 process dies after commit', 'exit code 137 before any check; the committed post is there as saved_unchecked in review; the real approve path refuses (conflict 409)',
    `child exit ${kid.code}; row ${found ? 'present' : 'MISSING'}; ${found?.importStatus}, state ${found?.state}, checks ${found?.generation.import.checks}; approve refused: ${approveErr ? `${approveErr.code} ${approveErr.status}` : 'NOT refused'}; rows for the op ${opsRows(OP_F2)}, check jobs ${opsJobs(OP_F2)}`,
    kid.code === 137 && found && found.importStatus === 'saved_unchecked' && found.state === 'review' && wantRefusal(approveErr) && opsRows(OP_F2) === 1 && opsJobs(OP_F2) === 1);
  const resumed = await runSave({ specPath: deck.specPath, appRoot, dataDir, opId: OP_F2, expectedPath: manifestFile });
  const done = await runImportChecks({ db, postId: found.id });
  const again = await runImportChecks({ db, postId: found.id });
  rec('f2 resume completes once', 'resume = same post id, replayed; checks then verified (twice, same result); one row, one job, no second asset set',
    `resume id ${resumed.postId === found.id ? 'same' : 'DIFFERENT'}, replayed=${resumed.replayed}, same job=${resumed.jobId === jobIdFor(OP_F2)}; after checks ${done.importStatus}, again ${again.importStatus}; rows ${opsRows(OP_F2)}, jobs ${opsJobs(OP_F2)}, assets rows ${db.get("SELECT COUNT(*) AS n FROM assets WHERE meta_json LIKE ?", `%${OP_F2}%`).n}`,
    resumed.postId === found.id && resumed.replayed === true && done.importStatus === 'verified' && again.importStatus === 'verified' && opsRows(OP_F2) === 1 && opsJobs(OP_F2) === 1);
});

// ---- g. approval state, the legacy post, the network ---------------------------------------------------------------------------------------
const legacyNow = getImagePost(db, legacyStart.id);
const moves = snaps.filter((s) => delta(s.before, s.after).approvalsMoved).map((s) => s.id);
const legacyEverChanged = snaps.some((s) => {
  const [b, a] = [s.before, s.after].map((x) => x.posts.find((p) => p.id === legacyStart.id));
  return !b || !a || b.state !== a.state || b.approvedHash !== a.approvedHash || b.approvedAt !== a.approvedAt;
});
rec('g1 legacy post untouched', 'the old-way post is still readable as legacy_unverified, approved with the same hash and time, same slides',
  `readable=${Boolean(legacyNow)}; ${legacyNow?.importStatus}; state ${legacyNow?.state}; same hash=${legacyNow?.approvedHash === legacyStart.hash}; same time=${legacyNow?.approvedAt === legacyStart.at}; same slides=${JSON.stringify(legacyNow?.slides) === legacyStart.slides}; changed in any step=${legacyEverChanged}`,
  legacyNow?.importStatus === 'legacy_unverified' && legacyNow?.state === 'approved' && legacyNow?.approvedHash === legacyStart.hash && legacyNow?.approvedAt === legacyStart.at && JSON.stringify(legacyNow?.slides) === legacyStart.slides && !legacyEverChanged);
rec('g2 approval state moves only where expected', 'before/after every step: no approval state moves except in f1 (one approve, after its checks passed); the approvals table is never written',
  `steps where an approval state moved: [${moves}]; approvals table ${snaps[0].before.approvalsTable} -> ${snaps.at(-1).after.approvalsTable}; approved posts ${snaps[0].before.approvedPosts} -> ${snaps.at(-1).after.approvedPosts}`,
  moves.length === 1 && moves[0] === 'f1' && snaps[0].before.approvalsTable === snaps.at(-1).after.approvalsTable && snaps.at(-1).after.approvedPosts === snaps[0].before.approvedPosts + 1);
rec('g3 no network', 'no fetch / http(s) request attempted', `blocked attempts in this process: ${net.calls}`, net.calls === 0);
rec('g4 isolation', `the data folder is ${dataDir} (not the live app data), outDir ${outDir}`, `app data folder ${paths.data}; TEMP ${process.env.TEMP}`, path.resolve(paths.data) === path.resolve(dataDir));

// ---- the tables -----------------------------------------------------------------------------------------------------------------------------------
const failed = results.filter((r) => !r.pass);
console.log(`\nA7 / T4 imported carousel deck  (app ${appRoot}, tools ${toolsRoot})\n`);
console.log(table(['scenario', 'expected', 'measured', 'result'], results.map((r) => [r.id, r.expected, r.measured, r.pass ? 'PASS' : 'FAIL']), [26, 44, 70, 6]));
console.log('\nBefore / after counts (rows = image_posts, files = slide PNG+JPEG under media/image-posts, approvals, jobs)\n');
console.log(table(['step', 'image_posts rows', 'slide files + sha256 set', 'approval rows / state', 'jobs'], counts.map((c) => [c.id, c.rows, c.files, c.approvals, c.jobs]), [6, 10, 38, 40, 22]));
console.log(`\nT4: ${results.length - failed.length} PASS, ${failed.length} FAIL   JPEG folder: ${path.join(outDir, 'jpeg')}`);

const summary = { generatedAt: new Date().toISOString(), appRoot, toolsRoot, outDir, pass: failed.length === 0, passed: results.length - failed.length, failed: failed.length, results, counts, detail };
fs.writeFileSync(path.join(outDir, 't4-result.json'), `${JSON.stringify(summary, null, 2)}\n`);

db.close();
if (argv.includes('--keep-work') || failed.length) console.log(`work folder kept: ${work}`);
else removeWork(outDir, work);
process.exit(failed.length ? 1 : 0);
