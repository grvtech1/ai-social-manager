// One call of a registered route without a server: routeCall(router, 'POST', '/api/...', body) -> the parsed answer.
import { Readable } from 'node:stream';

export async function routeCall(router, method, path, body) {
  const chunks = [];
  const res = { writeHead() { return this; }, setHeader() {}, end(text) { chunks.push(text ?? ''); } };
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method, url: path, headers: { 'content-type': 'application/json' } });
  const { handler, params } = router.match(method, path);
  await handler(req, res, params);
  return JSON.parse(chunks.join(''));
}
