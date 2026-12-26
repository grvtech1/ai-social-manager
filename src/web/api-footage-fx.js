// GET /fx/<folder>/<file>.js: the parts of the footage-effects engine the Edit page runs, so that what he sees there is
// drawn by the same code as the video. Only the .js files of core, blocks, recipes and runtime, and the app's number
// reading (GET /fx/edit/spoken-numbers.js, for "Suggest places"), read once at start: a request names an entry of that list
// and never a path on disk. Program text only, so it is the same on the phone link.
import fs from 'node:fs';
import { ENGINE_VERSION } from '../footage-fx/version.js';
import { SECURITY_HEADERS, send } from './http.js';

const ROOT = new URL('../footage-fx/', import.meta.url);
const FILES = new Map(['core', 'blocks', 'recipes', 'runtime'].flatMap((dir) => fs.readdirSync(new URL(`${dir}/`, ROOT))
  .filter((file) => file.endsWith('.js'))
  .map((file) => [`${dir}/${file}`, fs.readFileSync(new URL(`${dir}/${file}`, ROOT))]))
  .concat([['edit/spoken-numbers.js', fs.readFileSync(new URL('../edit/spoken-numbers.js', import.meta.url))]]));
const TAG = `"fx-${ENGINE_VERSION}"`;

export function registerFootageFx(router) {
  router.get('/fx/:dir/:file', (req, res, { dir, file }) => {
    const body = FILES.get(`${dir}/${file}`);
    if (!body) return send(res, 404, { ok: false, data: null, error: { code: 'not_found', message: 'Not found' } });
    // no-cache + the engine version as the tag: the browser asks each time and a changed engine is never an old file
    const headers = { ...SECURITY_HEADERS, 'Cache-Control': 'no-cache', ETag: TAG };
    if (req.headers['if-none-match'] === TAG) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, { ...headers, 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': body.length });
    return res.end(body);
  });
}
