// Fix pass (20 Dec 2026): a malformed package is refused with the plain 422 (invalid) by addVersion; the hook-answer flagging
// (flagPackage) reads scenes and hooks, so it must not run on a package whose scenes or hooks are not the right shape.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, settingsFor } from './helpers.js';
import { addVersion, currentVersion } from '../src/content/store.js';
import { seedItem } from './p1b-fixtures.js';

function setup() {
  const db = freshDb('content-store-malformed');
  const { item } = seedItem(db, settingsFor(db));
  return { db, item, base: currentVersion(db, item.id).package };
}
const versions = (f) => f.db.get('SELECT COUNT(*) AS n FROM content_versions WHERE content_id = ?', f.item.id).n;

const BAD = {
  'a null entry in scenes': (b) => ({ ...b, scenes: [null, ...b.scenes] }),
  'a string entry in scenes': (b) => ({ ...b, scenes: ['x', ...b.scenes] }),
  'hooks as an object': (b) => ({ ...b, hooks: { 0: b.hooks[0] } }),
  'a null entry in hooks': (b) => ({ ...b, hooks: [null, ...b.hooks] }),
};
for (const [name, make] of Object.entries(BAD)) {
  test(`addVersion: ${name} is a 422 with issues and writes nothing`, () => {
    const f = setup();
    const before = versions(f);
    assert.throws(() => addVersion(f.db, f.item.id, make(f.base), { createdBy: 'test' }), (err) => {
      assert.ok(!(err instanceof TypeError), `not a TypeError: ${err.message}`);
      assert.equal(err.status, 422);
      assert.ok(Array.isArray(err.details) && err.details.length > 0, 'the issues are listed');
      return true;
    });
    assert.equal(versions(f), before);
  });
}

test('addVersion: a package of the right shape is still flagged and stored', () => {
  const f = setup();
  const v = addVersion(f.db, f.item.id, f.base, { createdBy: 'test' });
  assert.equal(versions(f), 2);
  assert.ok(v.id);
});
