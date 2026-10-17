// The template picker's pictures: each template's sample post (samples.js) drawn as its cover with his current
// creator photo, small (432x540 JPEG), kept in data/media/image-posts/_templates until the design, his photo or the
// brand name changes. One picture is drawn at a time (the laptop's memory), the rest wait their turn.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../../config.js';
import { notFound } from '../../core/errors.js';
import { canonicalJson, sha256 } from '../../core/util.js';
import { ffmpeg } from '../../media/ffmpeg.js';
import { svgToPngAsync } from '../../media/slides.js';
import { validateImagePost } from '../spec.js';
import { creatorAvatar, creatorFor, dataUri } from '../media.js';
import { renderSlideSvg, slidesForPost } from '../render.js';
import { CLASSIC_SAMPLE, TEMPLATE_SAMPLES } from './samples.js';
import { TEMPLATE_IDS } from './rules.js';

// Bump when a template's look changes: every picker picture is drawn again.
export const PREVIEW_VERSION = 1;
let queue = Promise.resolve();

/** The picture file of a template's cover for the picker (drawn now if it is not there yet). */
export function templatePreview(db, settings, id) {
  if (!TEMPLATE_IDS.includes(id)) throw notFound(`Template ${id}`);
  const run = queue.then(() => draw(db, settings, id));
  queue = run.catch(() => {});
  return run;
}

async function draw(db, settings, id) {
  const creator = creatorFor(db, settings);
  const key = sha256(canonicalJson({
    v: PREVIEW_VERSION, id, photo: creator ? settings.imagePosts.creator : null, name: settings.brand?.name ?? null, handle: settings.brand?.handles?.instagram ?? null,
  })).slice(0, 16);
  const dir = path.join(paths.media, 'image-posts', '_templates');
  const file = path.join(dir, `${id}-${key}.jpg`);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(dir, { recursive: true });
  const checked = validateImagePost(structuredClone(id === 'classic' ? CLASSIC_SAMPLE : TEMPLATE_SAMPLES[id]));
  if (!checked.ok) throw new Error(`The ${id} sample post is not valid: ${checked.issues.join('; ')}`);
  const post = checked.value;
  const me = creator ? { ...creator, uri: dataUri(creator.file, creator.mime) } : null;
  const avatar = me ? await creatorAvatar(me, settings.brand.colors) : null;
  const slides = slidesForPost(post);
  const { svg } = renderSlideSvg({ slide: slides[0], post, settings, index: 0, total: slides.length, creator: me, avatar, shots: {} });
  const png = path.join(dir, `${id}-${key}.png`);
  fs.writeFileSync(png, await svgToPngAsync(svg));
  try {
    await ffmpeg(['-protocol_whitelist', 'file', '-i', png, '-vf', 'scale=432:540', '-frames:v', '1', '-q:v', '3', file], { timeoutMs: 60_000 });
  } finally {
    fs.rmSync(png, { force: true });
  }
  // an older picture of this template (an earlier design or photo) is not needed any more
  for (const old of fs.readdirSync(dir)) {
    if (old.startsWith(`${id}-`) && old !== path.basename(file)) fs.rmSync(path.join(dir, old), { force: true });
  }
  return file;
}
