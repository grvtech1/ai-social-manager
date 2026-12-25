// One version string for the whole engine, from its own files: it goes into the render fingerprint and the cache keys, so a
// changed effect is never answered with an old render.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const filesUnder = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? filesUnder(`${dir}${e.name}/`) : [`${dir}${e.name}`]));

function hashOfFolder() {
  const hash = crypto.createHash('sha256');
  for (const file of filesUnder('').sort()) hash.update(file).update(fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n'));
  return hash.digest('hex').slice(0, 16);
}

export const ENGINE_VERSION = hashOfFolder();
