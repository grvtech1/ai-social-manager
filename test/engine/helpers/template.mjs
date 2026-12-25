// template.mjs - loads the pure half of templates/<name>.js in node, without a browser (the loader of repair3d.test.mjs, for the E1 objects): engine/util.js becomes the real
// page/util.js (pure), any other engine module becomes a stub that throws if it is touched while the module loads. PURE = the patterns a pure scene may not contain.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TEMPLATE_DIR } from '../../../src/reels/engine/lib/templates.mjs';
import { PAGE_DIR } from '../../../src/reels/engine/lib/paths.mjs';

const STUB = "const __stub = (m) => new Proxy({}, { get: (_, k) => (typeof k === 'symbol' ? undefined : () => { throw new Error(`engine/${m}: ${k} used while the module loads`); }) });\n";
const UTIL = pathToFileURL(path.join(PAGE_DIR, 'util.js')).href;

export const templateText = (name) => fs.readFileSync(path.join(TEMPLATE_DIR, `${name}.js`), 'utf8');
export const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
export const PURE = [/\bDate\b/, /Math\s*\.\s*random/, /performance\s*\.\s*now/, /requestAnimationFrame/, /\bsetTimeout\b/, /\bsetInterval\b/, /@keyframes/, /animation\s*:/i, /animation-name/i,
  /transition\s*:/i, /transition-(property|duration)/i, /\.animate\s*\(/, /new\s+Animation\b/];

export async function loadTemplate(name) {
  const body = templateText(name).replace(/^import\s+(\{[^}]*\})\s+from\s+'engine\/([\w.-]+)';?[ \t]*\r?$/gm, (_, what, mod) => (
    mod === 'util.js' ? `import ${what} from '${UTIL}';` : `const ${what.replace(/\s+as\s+/g, ': ')} = __stub('${mod}');`));
  return import(`data:text/javascript;base64,${Buffer.from(STUB + body).toString('base64')}`);
}
