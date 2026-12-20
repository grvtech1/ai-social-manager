// A single picture (Phase 09 D3): one slide of an existing post becomes a post of its own, drawn in the classic look, with
// the same sources and the owner's caption. No AI is asked. The approved picture is saved to a folder on this PC with its
// caption and short description; nothing is posted, and a single never goes through the carousel publishing.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { paths } from '../config.js';
import { conflict, invalid } from '../core/errors.js';
import { canonicalJson, localDate, nowIso, sha256, sha256File } from '../core/util.js';
import { enqueue } from '../jobs/queue.js';
import { ensureSlideIds } from './document.js';
import { accentWords, captionWithTags, SINGLE_TYPES, validateImagePost } from './spec.js';
import { absInMedia, assertAltText, assertStillApproved, createImagePost, getImagePost } from './store.js';

const plain = (text) => accentWords(text).map((word) => word.w).join(' ');

/** What the slide says first, as a short description to start from (stars removed). */
function headlineOf(slide) {
  const text = { cover: slide.hook, point: slide.heading, list: slide.heading, compare: slide.heading ?? slide.before, stat: `${slide.value} ${slide.label}` }[slide.type];
  return plain(text).slice(0, 420);
}

/** A drawing or publishing job of the post is queued, running or paused. */
const hasActiveJob = (db, postId) => Boolean(db.get("SELECT id FROM jobs WHERE status IN ('queued', 'running', 'paused') AND type IN ('imagepost.make', 'imagepost.publish', 'imagepost.publish_facebook') AND json_extract(payload_json, '$.postId') = ? LIMIT 1", postId));

/**
 * A new single picture made from the slide `slideId` of a post (an id, or legacy-<n> for a slide saved before ids): that slide, the
 * post's sources and caption, a short description from the slide's headline. Returns { post, job }: the new post waiting to be
 * drawn. The parent is not changed, and must be ready (not set aside, failed or still being made, and with no job running).
 */
export function createSingleFrom(db, parentId, { slideId }) {
  const parent = getImagePost(db, parentId);
  if (['rejected', 'failed', 'generating'].includes(parent.state) || hasActiveJob(db, parentId)) throw conflict('This post is not ready. Wait for it to finish, or pick a ready post.');
  const from = parent.spec;
  if (!from?.slides?.length) throw conflict('This post has no slides yet');
  if (parent.importStatus) throw conflict("Imported designs can't be edited here.", 'Copy it to a template to change it.');
  if (parent.template !== 'classic') throw conflict('A single picture uses the classic look.');
  const at = from.slides.findIndex((s, i) => (s.id ?? `legacy-${i + 1}`) === slideId);
  if (at < 0) throw invalid('That slide is not in this post.');
  const { id: _own, ...slide } = from.slides[at];
  if (!SINGLE_TYPES.has(slide.type)) throw conflict('This kind of slide cannot be a single picture.');
  const draft = {
    kind: parent.kind, template: 'classic', language: from.language, ...(from.brand === undefined ? {} : { brand: from.brand }), title: from.title,
    format: 'single', altText: headlineOf(slide), slides: [slide], caption: from.caption, hashtags: from.hashtags, sources: from.sources,
  };
  const checked = validateImagePost(ensureSlideIds(draft, []));
  if (!checked.ok) throw invalid(`The picture is not valid: ${checked.issues.join('; ')}`);
  const spec = checked.value;
  return db.tx(() => {
    const made = createImagePost(db, { kind: parent.kind, title: spec.title, origin: 'manual', topicId: parent.topicId, theme: parent.theme, evidenceIds: parent.evidenceIds, template: 'classic' });
    db.run('UPDATE image_posts SET spec_json = ?, spec_hash = ?, title = ?, generation_json = ? WHERE id = ?',
      JSON.stringify(spec), sha256(canonicalJson(spec)), spec.title, JSON.stringify({ method: 'single', at: nowIso(), madeFrom: { postId: parentId, slideId } }), made.id);
    db.audit('owner', 'imagepost.single', made.id, { from: parentId, slideId });
    const job = enqueue(db, { type: 'imagepost.make', payload: { postId: made.id, rewrite: false }, idempotencyKey: `imagepost-make:${made.id}`, allowRepeat: true, maxAttempts: 1 });
    return { post: getImagePost(db, made.id), job };
  });
}

const FILES = Object.freeze(['alt.txt', 'caption.txt', 'image.jpg', 'manifest.json']);
const readIf = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
const manifestOf = (dir) => {
  try {
    return JSON.parse(readIf(path.join(dir, 'manifest.json')));
  } catch {
    return null;
  }
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The folders already made for this post (<day>_single_<id>, then <day>_single_<id>_2 ...), oldest name first. */
function foldersOf(id) {
  if (!fs.existsSync(paths.exports)) return [];
  const rest = `_single_${id}`;
  return fs.readdirSync(paths.exports).filter((name) => {
    const tail = name.slice(10);
    return DAY.test(name.slice(0, 10)) && tail.startsWith(rest) && /^(_\d+)?$/.test(tail.slice(rest.length));
  }).sort();
}

/** What a crash left of this post: <name>.part-<random> (a folder being built) and <name>.old-<random> (a folder moved aside for a swap). */
function leftoversOf(id) {
  if (!fs.existsSync(paths.exports)) return [];
  const rest = `_single_${id}`;
  return fs.readdirSync(paths.exports).filter((name) => DAY.test(name.slice(0, 10)) && name.slice(10).startsWith(rest) && /^(_\d+)?\.(part|old)-[^/\\]+$/.test(name.slice(10 + rest.length)));
}

/** A folder being built is thrown away; one moved aside goes back to its own name when that is empty, else it goes too. */
function tidy(id) {
  for (const name of leftoversOf(id)) {
    const dir = path.join(paths.exports, name);
    const [home, kind] = name.split(/\.(part|old)-/);
    if (kind === 'old' && !fs.existsSync(path.join(paths.exports, home))) fs.renameSync(dir, path.join(paths.exports, home));
    else fs.rmSync(dir, { recursive: true, force: true });
  }
}

// One export of a post at a time (in this process): two presses make one folder, not two.
const exporting = new Map();

/**
 * Save the approved single picture to paths.exports/<day>_single_<id>/: image.jpg, caption.txt, alt.txt and manifest.json
 * ("EXPORTED - NOT PUBLISHED"). The folder is built whole as <name>.part-<random>, its picture checked against the approved
 * sha256, and moved into place in one step, so a crash leaves no half folder under the real name. A folder of the same approval
 * is used again when it holds exactly these four files as approved; a damaged one is replaced by a whole one in one swap (it stays
 * as it was if anything fails); one with a file of his own in it is never used or removed: a new folder is made. A changed
 * approval gets a folder of its own. Returns { post, dir, reused, files }. `options.copy` is how the picture is copied (a test
 * can break it).
 */
export function exportSingle(db, settings, id, options = {}) {
  const run = (exporting.get(id) ?? Promise.resolve()).then(() => exportOnce(db, settings, id, options));
  const tail = run.catch(() => {});
  exporting.set(id, tail);
  tail.then(() => { if (exporting.get(id) === tail) exporting.delete(id); });
  return run;
}

async function exportOnce(db, settings, id, { copy = fs.copyFileSync } = {}) {
  if (getImagePost(db, id).spec?.format !== 'single') throw conflict('This is not a single picture.', 'Only a picture made from one slide can be exported here.');
  const post = await assertStillApproved(db, id);
  assertAltText(post);
  const [slide] = post.slides;
  const text = { 'caption.txt': captionWithTags(post.spec), 'alt.txt': post.spec.altText };
  tidy(id);
  const mine = foldersOf(id).map((name) => path.join(paths.exports, name));
  const found = [];
  for (const dir of mine.filter((d) => manifestOf(d)?.approvedHash === post.approvedHash)) found.push([dir, await inspect(dir, slide.sha256, text)]);
  const whole = found.find(([, how]) => how === 'whole');
  if (whole) return { post, dir: whole[0], reused: true, files: [...FILES] };
  const damaged = found.find(([, how]) => how === 'damaged');
  const dir = damaged?.[0] ?? path.join(paths.exports, nextName(`${localDate(new Date(), settings.publishing.timezone)}_single_${id}`, mine));
  await writeFolder({ dir, replace: Boolean(damaged), source: absInMedia(slide.jpg), sha: slide.sha256, text, post, copy });
  db.audit('owner', 'imagepost.export_single', id, { dir });
  return { post, dir, reused: false, files: [...FILES] };
}

/** The first name that no folder of this post uses: the plain one, then _2, _3 ... */
function nextName(plainName, dirs) {
  const taken = new Set(dirs.map((dir) => path.basename(dir)));
  if (!taken.has(plainName)) return plainName;
  let n = 2;
  while (taken.has(`${plainName}_${n}`)) n += 1;
  return `${plainName}_${n}`;
}

/** 'whole' (exactly the four files, as approved), 'extra' (a file that is not ours: leave it alone) or 'damaged' (ours, but not as approved). */
async function inspect(dir, sha, text) {
  if (fs.readdirSync(dir).some((name) => !FILES.includes(name))) return 'extra';
  const whole = FILES.every((name) => fs.existsSync(path.join(dir, name))) && await sha256File(path.join(dir, 'image.jpg')) === sha
    && Object.entries(text).every(([name, body]) => readIf(path.join(dir, name)) === body) && manifestOf(dir)?.imageSha256 === sha;
  return whole ? 'whole' : 'damaged';
}

const suffix = () => randomBytes(4).toString('hex');

/** Build the folder next to its place, check it, then move it in (a damaged folder is moved aside first and put back if the move fails). */
async function writeFolder({ dir, replace, source, sha, text, post, copy }) {
  const temp = `${dir}.part-${suffix()}`;
  try {
    fs.mkdirSync(temp, { recursive: true });
    copy(source, path.join(temp, 'image.jpg'));
    if (await sha256File(path.join(temp, 'image.jpg')) !== sha) throw conflict('The picture could not be saved as it was approved. Nothing was exported.', 'Press Export picture again.');
    for (const [name, body] of Object.entries(text)) fs.writeFileSync(path.join(temp, name), body, 'utf8');
    const manifest = { status: 'EXPORTED - NOT PUBLISHED', postId: post.id, format: 'single', approvedHash: post.approvedHash, approvedAt: post.approvedAt, imageSha256: sha, exportedAt: nowIso(), files: [...FILES] };
    fs.writeFileSync(path.join(temp, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    if (!replace) {
      fs.renameSync(temp, dir);
      return;
    }
    const old = `${dir}.old-${suffix()}`;
    fs.renameSync(dir, old);
    try {
      fs.renameSync(temp, dir);
    } catch (err) {
      fs.renameSync(old, dir);
      throw err;
    }
    fs.rmSync(old, { recursive: true, force: true });
  } catch (err) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw err;
  }
}
