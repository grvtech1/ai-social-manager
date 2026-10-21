// Item 9: an encoded laptop-only path must be refused like its decoded form.
// The guard in createGuard must decode the pathname before checking phoneBlocked and
// the other path-based rules. A malformed %-sequence is refused with 400.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuard } from '../src/web/http.js';
import { AppError } from '../src/core/errors.js';

const PORT = 9100;
const phone = { host: () => 'laptop.tail.ts.net', check: () => ({ id: 'dev1' }) };

function guardFor(opts = {}) {
  return createGuard({ port: PORT, csrfToken: 'csrf', sessionKey: 'sk', phone, ...opts });
}

function phoneReq(method = 'POST') {
  return { headers: { host: 'laptop.tail.ts.net' }, method };
}

// The regex in phoneBlocked is  /^\/api\/jobs\/run\/ops\./
// With the raw path ops%2eprune that regex DOES NOT match (no dot).
// After decoding it becomes ops.prune which DOES match.
test('item 9 RED: encoded ops%2eprune must be refused as laptop-only (not bypass the phone guard)', () => {
  const guard = guardFor();
  assert.throws(
    () => guard(phoneReq('POST'), '/api/jobs/run/ops%2eprune'),
    (err) => err instanceof AppError && err.code === 'laptop_only',
    'ops%2eprune should decode to ops.prune and be refused as laptop-only',
  );
});

test('item 9: the decoded path is refused the same way (confirms the rule itself works)', () => {
  const guard = guardFor();
  assert.throws(
    () => guard(phoneReq('POST'), '/api/jobs/run/ops.prune'),
    (err) => err instanceof AppError && err.code === 'laptop_only',
    'ops.prune (decoded) is refused',
  );
});

test('item 9: a malformed %-sequence in the path is refused with 400', () => {
  const guard = guardFor();
  // %zz is not a valid percent-encoded sequence
  assert.throws(
    () => guard(phoneReq('GET'), '/api/%zz/overview'),
    (err) => err instanceof AppError && err.status === 400,
    'malformed %-sequence must be a 400 bad_path',
  );
});

test('item 9: an ordinary encoded character still decodes and passes (only slashes are refused)', () => {
  const guard = guardFor();
  // A space (%20) in a path is ordinary: decoded for the checks, the phone may GET it.
  const result = guard(phoneReq('GET'), '/api/content/cnt%20x');
  assert.equal(result.viaPhone, true);
});

test('an encoded slash or backslash in the path is refused (one id cannot hide a path segment from the phone rules)', () => {
  const guard = guardFor();
  for (const p of ['/api/assets/ast_1%2fx', '/api/content/cnt_1%2Fx/storyboard', '/api/learning/rules/k%5cx/confirm']) {
    assert.throws(() => guard(phoneReq('POST'), p), (err) => err instanceof AppError && err.code === 'bad_path' && err.status === 400, p);
  }
});
