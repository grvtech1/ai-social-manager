// templates.mjs - the v1.3 scene templates (templates/*.js) and how a beat gets one: templateSource() fills in the beat id (and, for loopend, beat 0's scene
// file), applyTemplate() writes scenes/<beat-id>.js inside the reel folder and never overwrites an existing scene. Templates use only existing page features
// (engine/kit3d.js, engine/props.js, engine/util.js), so they change no page file and no cache key (plan section 9.2 #2).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEMPLATE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');
export const TEMPLATES = Object.freeze(['scene', 'hero3d', 'savecard', 'cursordemo', 'loopend', 'repair3d', 'compare3d', 'gauge3d', 'model3d']);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** the text of template `name` for beat `beatId`; loopTo = the scene id (file name without .js, inside scenes/) that loopend replays */
export function templateSource(name, { beatId, loopTo = null } = {}) {
  if (!TEMPLATES.includes(name)) throw new Error(`unknown template "${name}" (have: ${TEMPLATES.join(', ')})`);
  if (!ID.test(String(beatId))) throw new Error(`beat id "${beatId}" is not a safe name (A-Z a-z 0-9 _ -, 1-64)`);
  let src = fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.js`), 'utf8').replace(/id: '[a-z0-9]+'/, `id: '${beatId}'`);
  if (name === 'loopend') {
    if (!ID.test(String(loopTo || ''))) throw new Error('loopend needs loopTo = the scene file name of beat 0 (A-Z a-z 0-9 _ -)');
    if (loopTo === beatId) throw new Error('loopend cannot replay itself');
    src = src.replace("'./__LOOP_TO__.js'", `'./${loopTo}.js'`);
  }
  return src;
}

/** write scenes/<beatId>.js from a template in the reel folder `dir`; returns {file, written}. An existing scene is kept (written: false). */
export function applyTemplate(dir, { name, beatId, loopTo = null }) {
  const src = templateSource(name, { beatId, loopTo });
  const file = path.join(dir, 'scenes', `${beatId}.js`);
  if (fs.existsSync(file)) return { file, written: false };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, src);
  return { file, written: true };
}
