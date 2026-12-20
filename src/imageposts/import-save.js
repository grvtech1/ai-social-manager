// Save an imported carousel design (A5): files-only check first (import-manifest.js), then immutable staging outside
// any transaction, then ONE replayable save. The operation key (opId) lives in generation.import; the same key with the
// same payload gives back the saved post (replayed: true), with another payload it is a 409. No visible draft exists
// before the commit, no network is read here (a source is looked up in the evidence list), and a failure before the
// commit leaves no row and removes only the files this call made.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config.js';
import { AppError, conflict, invalid } from '../core/errors.js';
import { canonicalJson, newId, nowIso, parseJson, sha256 } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { buildImportManifest, publicManifest } from './import-manifest.js';
import { validateImagePost } from './spec.js';
import { keepOwnKeys } from './document.js';
import { absInMedia, getImagePost, sendBackToReview } from './store.js';

const OP_ID = /^[a-z0-9_-]{8,64}$/;
/** The file's bytes, or null only when it is not there; any other failure (busy, too many open files...) is thrown, never "missing". */
const read = (file) => {
  try { return fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
};
const sameFile = (file, sha) => { const b = read(file); return b !== null && sha256(b) === sha; };
const posix = (p) => p.split(path.sep).join('/');
const mediaRel = (file) => posix(path.relative(paths.media, file));
const changed = (what) => new AppError('source_changed', `${what} changed while it was being saved. Check the design again.`, { status: 409 });

/** Evidence the app already holds for each source URL (no page is read): the offline default of the source lookup. */
export async function existingEvidence(db, sources) {
  const found = {};
  for (const s of sources) {
    const row = db.get('SELECT id FROM evidence WHERE url = ?', s.url);
    if (!row) throw new Error(`"${s.publisher}" is not in the evidence list yet. Add it with Add URL first.`);
    found[s.id] = row.id;
  }
  return found;
}

async function resolveSources(db, sources, lookup) {
  try {
    const found = await lookup(db, sources);
    const missing = sources.find((s) => !found?.[s.id]);
    if (missing) throw new Error(`no saved source for ${missing.id}`);
    return found;
  } catch (e) {
    if (e instanceof AppError && e.code === 'source_lookup_failed') throw e;
    throw new AppError('source_lookup_failed', `A source could not be looked up, so nothing was saved: ${e.message}`, { status: 502, retryable: true, hint: 'Check the source in the evidence list, then try the same save again.' });
  }
}

const savedByOp = (db, opId) => {
  const row = db.get("SELECT id, generation_json FROM image_posts WHERE json_extract(generation_json, '$.import.opId') = ?", opId);
  return row ? { id: row.id, digest: parseJson(row.generation_json, {}).import?.payloadDigest } : null;
};

const mismatch = () => new AppError('operation_payload_mismatch', 'This operation id was already used for a different design.', { status: 409, hint: 'Use a new operation id for a changed design, or save the original design again.' });
/** Asset ids and files come from the operation, the name AND the bytes: another payload never lands on the same file. */
export const assetIdFor = (opId, a) => `ast_${sha256(`${opId}:${a.name}:${a.sha}`).slice(0, 20)}`;
const assetFile = (opId, a) => path.join(paths.uploads, `${assetIdFor(opId, a)}${path.extname(a.file).toLowerCase()}`);
const slideFiles = (manifest) => manifest.slides.flatMap((s) => {
  const nn = String(s.index).padStart(2, '0');
  return [{ from: s.png, name: `${nn}.png`, sha: s.pngSha }, { from: s.jpg, name: `${nn}.jpg`, sha: s.jpgSha }];
});

const holds = (dir, files) => files.every((f) => sameFile(path.join(dir, f.name), f.sha));

/** Puts back only the files of a staged folder that are missing or damaged (each by a private copy + rename); the folder stays. */
async function repairStaged(dir, files, fromTmp = null) {
  for (const f of files) {
    const dest = path.join(dir, f.name);
    if (sameFile(dest, f.sha)) continue;
    const tmp = `${dest}.tmp-${newId('r')}`;
    try {
      await fs.promises.copyFile(fromTmp ?? f.from, tmp);
      if (!sameFile(tmp, f.sha)) throw changed(`Slide ${Number.parseInt(f.name, 10)}`);
      fs.renameSync(tmp, dest);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
}

/**
 * Immutable staging: a new folder is built privately, re-hashed, then moved to its final name. A folder that already
 * exists (an earlier save, maybe a committed post's) is never removed or replaced: only its damaged files are put back.
 */
async function stageSlides(opId, manifest) {
  const root = path.join(paths.media, 'image-posts', opId);
  const dir = path.join(root, `staged-${manifest.payloadDigest.slice(0, 16)}`);
  const files = slideFiles(manifest);
  if (holds(dir, files)) return { dir, created: false };
  if (fs.existsSync(dir)) {
    await repairStaged(dir, files);
    return { dir, created: false };
  }
  const tmp = path.join(root, `.tmp-${newId('s')}`);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    for (const f of files) await fs.promises.copyFile(f.from, path.join(tmp, f.name));
    const bad = files.find((f) => !sameFile(path.join(tmp, f.name), f.sha));
    if (bad) throw changed(`Slide ${Number.parseInt(bad.name, 10)}`);
    try {
      fs.renameSync(tmp, dir);
    } catch (e) {
      if (!fs.existsSync(dir)) throw e;
      await repairStaged(dir, files); // another retry made it first: use its folder
      return { dir, created: false };
    }
    return { dir, created: true };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Remove an asset file only when no asset row uses it. */
const dropUnusedAsset = (db, file) => { if (!db.get('SELECT 1 AS used FROM assets WHERE path = ?', file)) fs.rmSync(file, { force: true }); };

/** The post's real photos go to data/uploads under hash-keyed names (private copy, checked, then renamed into place). */
async function stageAssets(db, opId, manifest) {
  fs.mkdirSync(paths.uploads, { recursive: true });
  const ids = {};
  const made = [];
  try {
    for (const a of manifest.assets) {
      const dest = assetFile(opId, a);
      ids[a.name] = { id: assetIdFor(opId, a), dest };
      if (sameFile(dest, a.sha)) continue;
      const tmp = `${dest}.tmp-${newId('a')}`;
      try {
        await fs.promises.copyFile(a.file, tmp);
        if (!sameFile(tmp, a.sha)) throw changed(`Picture @${a.name}`);
        fs.renameSync(tmp, dest);
        made.push(dest);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
  } catch (e) {
    for (const file of made) dropUnusedAsset(db, file);
    throw e;
  }
  return { ids, made };
}

/** What this call made and nothing else: a staged folder no post uses, and asset files no asset row uses. */
function cleanUp(db, { stage, assets }) {
  if (stage?.created && !db.get('SELECT 1 AS used FROM image_posts WHERE render_dir = ?', mediaRel(stage.dir))) fs.rmSync(stage.dir, { recursive: true, force: true });
  for (const file of assets?.made ?? []) dropUnusedAsset(db, file);
}

/** The post as it is filed: real asset ids for "@name", and the saved evidence id on every source. */
function finalSpec(manifest, assetIds, evidence) {
  const swap = (x, key = null) => {
    if (Array.isArray(x)) return x.map((v) => swap(v));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, swap(v, k)]));
    return key === 'assetId' && typeof x === 'string' && x.startsWith('@') ? assetIds[x.slice(1)].id : x;
  };
  const post = swap(manifest.post);
  const checked = validateImagePost(keepOwnKeys({ ...post, language: post.language ?? 'hinglish', sources: (post.sources ?? []).map((s) => ({ ...s, evidenceId: evidence[s.id] ?? null })) }));
  if (!checked.ok) throw invalid(`The post is not valid: ${checked.issues.join('; ')}`);
  return checked.value;
}

function insertAssets(db, opId, manifest, assets, now) {
  for (const a of manifest.assets) {
    if (!sameFile(assets.ids[a.name].dest, a.sha)) throw changed(`Picture @${a.name}`);
    db.run(
      `INSERT INTO assets (id, kind, path, original_name, sha256, origin, license, attribution, usage_rights, rights_note, platforms_allowed_json, voice_consent, illustrative, privacy_checked, content_id, created_at, meta_json)
       VALUES (?, ?, ?, ?, ?, 'user_upload', ?, ?, ?, ?, '["youtube","instagram"]', 0, 0, 0, NULL, ?, ?)`,
      assets.ids[a.name].id, a.kind, assets.ids[a.name].dest, path.basename(a.file).slice(0, 120), a.sha, a.license.slice(0, 200), a.attribution.slice(0, 200), a.usage_rights,
      'Real photo on an imported design, credit shown on the slide', now, JSON.stringify({ ...(a.face ? { face: a.face } : {}), import: { opId, name: a.name } }),
    );
  }
}

function insertPost(db, { opId, manifest, flags, spec, stage, now }) {
  const id = newId('ip');
  const slides = manifest.slides.map((s) => {
    const nn = String(s.index).padStart(2, '0');
    return { png: mediaRel(path.join(stage.dir, `${nn}.png`)), jpg: mediaRel(path.join(stage.dir, `${nn}.jpg`)), sha256: s.jpgSha, pngSha256: s.pngSha, type: s.type };
  });
  const generation = { method: 'import', at: now, note: opId, import: { opId, payloadDigest: manifest.payloadDigest, manifest: publicManifest(manifest), checks: 'pending', flags } };
  const evidenceIds = [...new Set((spec.sources ?? []).map((s) => s.evidenceId).filter(Boolean))];
  db.run(
    `INSERT INTO image_posts (id, kind, title, state, origin, topic_id, theme, evidence_ids_json, template, spec_json, spec_hash, slides_json, render_issues_json, render_dir, generation_json, created_at, updated_at)
     VALUES (?, ?, ?, 'review', 'manual', NULL, NULL, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`,
    id, spec.kind, spec.title.slice(0, 120), JSON.stringify(evidenceIds), spec.template, JSON.stringify(spec), sha256(canonicalJson(spec)), JSON.stringify(slides), mediaRel(stage.dir), JSON.stringify(generation), now, now,
  );
  db.audit('claude-code', 'imagepost.import', id, { opId, slides: slides.length, payloadDigest: manifest.payloadDigest });
  return id;
}

/** The one save: it either finds the post this opId already made, or files assets + post (in review) + the checks job. */
function commit(db, ctx) {
  return db.tx(() => {
    const have = savedByOp(db, ctx.opId);
    if (have && have.digest !== ctx.manifest.payloadDigest) throw mismatch();
    let postId = have?.id;
    if (!have) {
      if (!holds(ctx.stage.dir, slideFiles(ctx.manifest))) throw changed('A staged picture');
      const now = nowIso();
      const spec = finalSpec(ctx.manifest, ctx.assets.ids, ctx.evidence);
      insertAssets(db, ctx.opId, ctx.manifest, ctx.assets, now);
      postId = insertPost(db, { ...ctx, spec, now });
      ctx.hooks.inTransaction?.({ postId });
    }
    const job = enqueue(db, { type: 'imagepost.import_check', payload: { postId }, idempotencyKey: `imagepost-import-check:${ctx.opId}`, maxAttempts: 1 });
    return { postId, replayed: Boolean(have), job };
  });
}

const refusal = (e) => new AppError(e.code, e.detail, { status: e.code === 'source_changed' ? 409 : 422, details: { slide: e.slide } });

/**
 * post/art as import-manifest.js takes them; `expected` is the manifest of the earlier check (proof nothing changed);
 * `lookup(db, sources)` gives { sourceId: evidenceId } (default: the evidence list, offline); `hooks` are test seams.
 * Returns { post, replayed, job, flags }.
 */
export async function saveImport({ db, opId: rawOpId, post, art, expected = null, lookup = existingEvidence, hooks = {} }) {
  const opId = String(rawOpId ?? '').toLowerCase(); // one folder per operation, whatever the letter case (Windows)
  if (!OP_ID.test(opId)) throw invalid('The operation id must be 8 to 64 letters, digits, - or _');
  const built = buildImportManifest({ post, art, expected });
  if (!built.ok) throw refusal(built.errors[0]);
  const { manifest, flags } = built;
  const earlier = savedByOp(db, opId);
  if (earlier && earlier.digest !== manifest.payloadDigest) throw mismatch();
  const evidence = earlier ? {} : await resolveSources(db, manifest.post.sources ?? [], lookup);
  const made = {};
  try {
    made.stage = await stageSlides(opId, manifest);
    made.assets = await stageAssets(db, opId, manifest);
    await hooks.afterStage?.({ opId, stagedDir: made.stage.dir });
    const saved = commit(db, { opId, manifest, flags: flags.map((f) => ({ code: f.code, slide: f.slide, item: f.item })), evidence, hooks, ...made });
    return { post: getImagePost(db, saved.postId), replayed: saved.replayed, job: saved.job, flags };
  } catch (e) {
    cleanUp(db, made);
    throw e;
  }
}

/** Everything the save recorded that is wrong now: the slide list, each picture, each photo (an unreadable file throws). */
function savedProblems(db, post) {
  const { opId, manifest } = post.generation.import;
  const found = [];
  if (post.slides.length !== manifest.slides.length) found.push(`The saved slides are missing (${post.slides.length} of ${manifest.slides.length}).`);
  post.slides.forEach((s, i) => {
    const was = manifest.slides[i];
    const ok = sameFile(absInMedia(s.jpg), s.sha256) && sameFile(absInMedia(s.png), s.pngSha256) && s.sha256 === was?.jpgSha && s.pngSha256 === was?.pngSha;
    if (!ok) found.push(`Slide ${i + 1}: the picture is missing or changed after it was saved.`);
  });
  for (const a of manifest.assets ?? []) {
    const row = db.get('SELECT path FROM assets WHERE id = ?', assetIdFor(opId, a));
    if (!row || !sameFile(row.path, a.sha)) found.push(`Picture @${a.name}: the photo is missing or changed after it was saved.`);
  }
  return found;
}

/** Re-checks every saved picture and photo against what the save recorded; a changed one sends an approved post back to review. */
export async function runImportChecks({ db, postId, hooks = {} }) {
  const post = getImagePost(db, postId);
  if (!post.generation?.import) throw conflict('This post was not saved by the checked import');
  await hooks.beforeCheck?.(post);
  const problems = savedProblems(db, post);
  const before = post.generation.import.problems ?? [];
  const next = { ...post.generation, import: { ...post.generation.import, checks: problems.length ? 'failed' : 'passed', problems, checkedAt: nowIso() } };
  db.tx(() => {
    db.run('UPDATE image_posts SET generation_json = ? WHERE id = ?', JSON.stringify(next), postId);
    if (problems.length) sendBackToReview(db, postId, problems[0]);
    else if (before.length) db.run('UPDATE image_posts SET last_error = NULL WHERE id = ? AND last_error = ?', postId, before[0]);
  });
  return getImagePost(db, postId);
}
