// The store that keeps the pieces of a recording in this browser (keep.browser.js), with a small stand-in for IndexedDB and for Web Locks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeep } from '../public/v5/features/record/keep.browser.js';

const DAY = 24 * 3600_000;

/** Keys in IndexedDB order, for the two kinds used here: a string, or [string, number]. */
const order = (a, b) => {
  const [x, y] = [a, b].map((k) => (Array.isArray(k) ? k : [k]));
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if (x[i] === undefined || y[i] === undefined) return x.length - y.length;
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
};
const range = { bound: (from, to) => ({ from, to }) };
const within = (key, q) => (q?.from ? order(key, q.from) >= 0 && order(key, q.to) <= 0 : order(key, q) === 0);

/** Enough of IndexedDB: stores, one transaction that all happens or not at all, finished a moment later. `full` makes writes fail. */
function fakeIdb({ openFails = false } = {}) {
  const stores = new Map();
  const made = new Map();
  const state = { full: false, writes: 0 };
  const later = (fn) => setImmediate(fn);
  const db = {
    createObjectStore(name, { keyPath } = {}) { stores.set(name, []); made.set(name, keyPath); },
    transaction(names, mode) {
      const work = new Map([names].flat().map((n) => [n, [...stores.get(n)]]));
      const tx = { error: null };
      let failed = false;
      const request = (result) => { const r = { result }; later(() => r.onsuccess?.()); return r; };
      tx.objectStore = (name) => ({
        put(value, key = value[made.get(name)]) {
          if (state.full) failed = true;
          work.set(name, [...work.get(name).filter((e) => order(e.key, key)), { key, value }].sort((a, b) => order(a.key, b.key)));
          return request(key);
        },
        get: (q) => request(work.get(name).find((e) => within(e.key, q))?.value),
        getAll: (q) => request(work.get(name).filter((e) => !q || within(e.key, q)).map((e) => e.value)),
        delete(q) { work.set(name, work.get(name).filter((e) => !within(e.key, q))); return request(undefined); },
      });
      later(() => later(() => {
        if (failed) { tx.error = Object.assign(new Error('no room'), { name: 'QuotaExceededError' }); tx.onabort?.(); return; }
        if (mode === 'readwrite') { for (const [n, list] of work) stores.set(n, list); state.writes += 1; }
        tx.oncomplete?.();
      }));
      return tx;
    },
  };
  const idb = {
    open() {
      const r = {};
      later(() => {
        if (openFails) { r.onerror?.(); return; }
        r.result = db;
        if (!stores.size) r.onupgradeneeded?.();
        r.onsuccess?.();
      });
      return r;
    },
  };
  return { idb, state, keys: (name) => stores.get(name)?.map((e) => e.key) ?? [] };
}

/** The browser's locks, shared by the pages of one rig; closing a page lets go of its locks, as a crash does. */
function fakeLocks() {
  const held = new Map();
  return {
    page(page) {
      return {
        request(name, fn) { held.set(name, page); return Promise.resolve(fn()).finally(() => { if (held.get(name) === page) held.delete(name); }); },
        query: async () => ({ held: [...held.keys()].map((name) => ({ name })) }),
      };
    },
    crash(page) { for (const [name, p] of held) if (p === page) held.delete(name); },
  };
}

function rig({ quota = 2e9, usage = 0, openFails = false, locks = true } = {}) {
  const store = fakeIdb({ openFails });
  const all = fakeLocks();
  const clock = { t: 1_000_000_000_000 };
  const page = (name) => createKeep({ idb: store.idb, range, locks: locks ? all.page(name) : null, storage: { estimate: async () => ({ quota, usage }) }, now: () => clock.t });
  return { ...store, locksOf: all, clock, page };
}

const META = Object.freeze({ id: 't1', video: 'v1', line: 2, source: 'camera', version: 'ver1' });
const piece = (text, type = 'video/webm;codecs=vp9,opus') => new Blob([text], { type });

async function recordThree(r, keep, meta = META) {
  const w = keep.writer(meta);
  const results = [];
  for (const [n, text] of ['aa', 'bb', 'cc'].entries()) {
    r.clock.t += 1000;
    results.push(await w.put(n, piece(text)));
  }
  return results;
}

test('each piece is written as it comes, one small write each; after a crash the take is there, its pieces in order', async () => {
  const r = rig();
  assert.deepEqual(await recordThree(r, r.page('a')), ['', '', '']);
  assert.equal(r.state.writes, 3, 'one write a piece');
  r.locksOf.crash('a');
  const next = r.page('b');
  const [found, ...more] = await next.found('v1');
  assert.equal(more.length, 0);
  assert.deepEqual([found.id, found.line, found.source, found.version, found.seconds], ['t1', 2, 'camera', 'ver1', 3]);
  const blob = await next.blobOf('t1');
  assert.equal(await blob.text(), 'aabbcc');
  assert.equal(blob.type, 'video/webm;codecs=vp9,opus');
});

test('pieces come back in number order past ten', async () => {
  const r = rig();
  const w = r.page('a').writer(META);
  for (let n = 0; n < 12; n += 1) await w.put(n, piece(`${n},`));
  assert.equal(await (await r.page('b').blobOf('t1')).text(), '0,1,2,3,4,5,6,7,8,9,10,11,');
});

test('a take that another page is recording or holding is not offered; only takes of this video are', async () => {
  const r = rig();
  const a = r.page('a');
  await recordThree(r, a);
  await recordThree(r, a, { ...META, id: 't2', video: 'other' });
  r.clock.t += 60_000;
  assert.deepEqual(await r.page('b').found('v1'), [], 'the first tab still holds it, however quiet it is');
  a.letGo('t1');
  await new Promise((res) => setImmediate(res));
  assert.deepEqual((await r.page('b').found('v1')).map((t) => t.id), ['t1']);
});

test('without Web Locks a take is offered only when no piece arrived for 10 seconds', async () => {
  const r = rig({ locks: false });
  await recordThree(r, r.page('a'));
  const b = r.page('b');
  r.clock.t += 9000;
  assert.deepEqual(await b.found('v1'), []);
  r.clock.t += 2000;
  assert.equal((await b.found('v1')).length, 1);
});

test('drop deletes the take and its pieces, and a piece that arrives afterwards does not bring it back', async () => {
  const r = rig();
  const a = r.page('a');
  await recordThree(r, a);
  const w = a.writer({ ...META, id: 't2' });
  await w.put(0, piece('x'));
  const late = w.put(1, piece('y'));
  await a.drop('t2');
  await late;
  assert.equal(await w.put(2, piece('z')), '');
  assert.deepEqual(r.keys('takes'), ['t1']);
  assert.deepEqual(r.keys('pieces'), [['t1', 0], ['t1', 1], ['t1', 2]]);
});

test('a failed write says so and stops storing, so what is stored has no gap', async () => {
  const r = rig();
  const w = r.page('a').writer(META);
  assert.equal(await w.put(0, piece('a')), '');
  r.state.full = true;
  assert.equal(await w.put(1, piece('b')), 'failed');
  r.state.full = false;
  assert.equal(await w.put(2, piece('c')), 'failed');
  assert.deepEqual(r.keys('pieces'), [['t1', 0]]);
});

test('with less than 500 MB free nothing is stored, and it says why', async () => {
  const r = rig({ quota: 900e6, usage: 500e6 });
  const w = r.page('a').writer(META);
  assert.equal(await w.put(0, piece('a')), 'space');
  assert.equal(await w.put(1, piece('b')), 'space');
  assert.deepEqual(r.keys('takes'), []);
});

test('pieces older than 7 days go when the page opens', async () => {
  const r = rig();
  const a = r.page('a');
  await recordThree(r, a);
  r.clock.t += 6 * DAY;
  await recordThree(r, a, { ...META, id: 't2' });
  r.clock.t += DAY + 1000;
  await r.page('b').sweep();
  assert.deepEqual(r.keys('takes'), ['t2']);
  assert.deepEqual(r.keys('pieces').map(([id]) => id), ['t2', 't2', 't2']);
});

test('no IndexedDB, or one that cannot be opened (private mode): everything answers quietly', async () => {
  for (const keep of [createKeep({ idb: undefined }), rig({ openFails: true }).page('a')]) {
    const w = keep.writer(META);
    assert.equal(await w.put(0, piece('a')), '', 'nothing to say: the page works as before');
    assert.deepEqual(await keep.found('v1'), []);
    assert.equal(await keep.blobOf('t1'), null);
    keep.hold('t1');
    keep.letGo('t1');
    await keep.drop('t1');
    await keep.sweep();
  }
});
