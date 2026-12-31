// Test helper (not a test): seven made-up posted videos for the browser walk, on top of free-space-seed.mjs. Films and copies are
// sparse files of a real size, the covers are real pictures. A to E may be deleted; F (posted 3 days ago) and G (held for review) not.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { addPost, posted, COPY } from './free-space-seed.mjs';
import { settingsFor } from './helpers.js';

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

/** A portrait picture of one colour with a paler band, 90 x 160. */
function png([r, g, b]) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(90, 0); head.writeUInt32BE(160, 4); head[8] = 8; head[9] = 2;
  const line = (y) => Buffer.from([0, ...Array.from({ length: 90 }, () => (y > 100 && y < 130 ? [250, 245, 233] : [r, g, b])).flat()]);
  const body = zlib.deflateSync(Buffer.concat(Array.from({ length: 160 }, (_, y) => line(y))));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', body), chunk('IEND', Buffer.alloc(0))]);
}

// letter, days since it was posted, MB of the film, has a Facebook copy, more platforms, title end, colour
const VIDEOS = [
  ['A', 50, 48, true, ['instagram'], 'five free tools for notes', [214, 120, 80]],
  ['B', 45, 36, true, ['instagram', 'facebook'], 'what an AI agent does in a day', [90, 140, 120]],
  ['C', 35, 52, true, [], 'search your own photos with words', [120, 130, 180]],
  ['D', 20, 41, true, [], 'one setting that saves the battery', [190, 150, 70]],
  ['E', 10, 27, false, [], 'turn a long talk into short notes', [150, 110, 150]],
  ['F', 3, 33, false, [], 'posted three days ago', [100, 150, 160]],
  ['G', 40, 22, false, [], 'held for review on one platform', [160, 100, 90]],
];

export function seedPostedFilms(db) {
  const pkg = JSON.stringify(packageFromIdea(getIdea('token-basics'), settingsFor(db))); // the Check and Post screens read a whole script
  for (const [letter, days, mb, copy, more, title, colour] of VIDEOS) {
    const p = posted(db, { days, title: `Made-up reel ${letter}: ${title}`, copy: copy ? COPY : null });
    db.run('UPDATE content_versions SET package_json = ? WHERE id = ?', pkg, p.version);
    fs.truncateSync(p.render.video, mb * 1_000_000);
    if (copy) fs.truncateSync(p.render.copy, 14_000_000);
    fs.writeFileSync(p.render.cover, png(colour));
    for (const platform of more) addPost(db, p, { platform, days, url: `https://www.${platform}.com/reel/made-up-${letter}` });
    if (letter === 'G') addPost(db, p, { platform: 'instagram', state: 'held_for_review', days });
  }
}
