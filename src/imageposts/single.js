// A single picture (Phase 09 D3): one slide of an existing post becomes a post of its own, drawn in the classic look, with
// the same sources and the owner's caption. No AI is asked. The approved picture is saved to a folder on this PC with its
// caption and short description; nothing is posted, and a single never goes through the carousel publishing.
import fs from 'node:fs';
import path from 'node:path';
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

/**
 * A new single picture made from the slide `slideId` of a post (an id, or legacy-<n> for a slide saved before ids): that slide, the
 * post's sources and caption, a short description from the slide's headline. Returns { post, job }: the new post waiting to be
 * drawn. The parent is not changed.
 */
export function createSingleFrom(db, parentId, { slideId }) {
  const parent = getImagePost(db, parentId);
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

/** The folders already made for this post (<day>_single_<id>, then <day>_single_<id>_2 ...), oldest name first. */
function foldersOf(id) {
  if (!fs.existsSync(paths.exports)) return [];
  const rest = `_single_${id}`;
  return fs.readdirSync(paths.exports).filter((name) => {
    const tail = name.slice(10);
    return /^\d{4}-\d{2}-\d{2}$/.test(name.slice(0, 10)) && tail.startsWith(rest) && /^(_\d+)?$/.test(tail.slice(rest.length));
  }).sort();
}

/**
 * Save the approved single picture to paths.exports/<day>_single_<id>/: image.jpg, caption.txt, alt.txt and manifest.json
 * ("EXPORTED - NOT PUBLISHED"). The picture is copied as image.jpg.part and renamed only when its sha256 is the approved one; a
 * failed check leaves no image.jpg. The same approval uses its folder again (after its files are checked); a changed approval
 * gets a folder of its own. Returns { post, dir, reused, files }. `copy` is how the file is copied (a test can break it).
 */
export async function exportSingle(db, settings, id, { copy = fs.copyFileSync } = {}) {
  if (getImagePost(db, id).spec?.format !== 'single') throw conflict('This is not a single picture.', 'Only a picture made with Make one picture can be exported here.');
  const post = await assertStillApproved(db, id);
  assertAltText(post);
  const [slide] = post.slides;
  const text = { 'caption.txt': captionWithTags(post.spec), 'alt.txt': post.spec.altText };
  const mine = foldersOf(id).map((name) => path.join(paths.exports, name));
  const same = mine.find((dir) => manifestOf(dir)?.approvedHash === post.approvedHash);
  if (same && await folderIsWhole(same, slide.sha256, text)) return { post, dir: same, reused: true, files: [...FILES] };
  const dir = same ?? path.join(paths.exports, nextName(`${localDate(new Date(), settings.publishing.timezone)}_single_${id}`, mine));
  await writeFolder({ dir, created: !same, source: absInMedia(slide.jpg), sha: slide.sha256, text, post, copy });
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

async function folderIsWhole(dir, sha, text) {
  const image = path.join(dir, 'image.jpg');
  return fs.existsSync(image) && await sha256File(image) === sha && Object.entries(text).every(([name, body]) => readIf(path.join(dir, name)) === body) && manifestOf(dir)?.imageSha256 === sha;
}

async function writeFolder({ dir, created, source, sha, text, post, copy }) {
  const part = path.join(dir, 'image.jpg.part');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(part, { force: true });
    copy(source, part);
    if (await sha256File(part) !== sha) throw conflict('The picture could not be saved as it was approved. Nothing was exported.', 'Press Export picture again.');
    fs.renameSync(part, path.join(dir, 'image.jpg'));
    for (const [name, body] of Object.entries(text)) fs.writeFileSync(path.join(dir, name), body, 'utf8');
    const manifest = { status: 'EXPORTED - NOT PUBLISHED', postId: post.id, format: 'single', approvedHash: post.approvedHash, approvedAt: post.approvedAt, imageSha256: sha, exportedAt: nowIso(), files: [...FILES] };
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  } catch (err) {
    fs.rmSync(part, { force: true });
    if (created) fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
