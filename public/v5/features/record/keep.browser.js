// A recording lives in the page's memory until "Use this take". This also writes its pieces to this browser's own store (IndexedDB) as they
// come, so a crash, a restart or a dropped tab does not lose them. Nothing is sent anywhere. Two stores: takes (one row a take) and pieces
// (key [take, number]). A page that has a take holds a Web Lock for it, which the browser lets go when the page dies: a take held by another
// tab is not offered. Without IndexedDB, or when it cannot be opened (private mode), everything here does nothing.

const DB = 'asm-takes';
const STORES = ['takes', 'pieces'];
const MIN_FREE = 500e6;
const KEEP_MS = 7 * 24 * 3600_000;
const QUIET_MS = 10_000; // without Web Locks: a take is offered only when no piece arrived for this long
const lockName = (id) => `asm-take:${id}`;

const asked = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
const finished = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });

export function createKeep({ idb = globalThis.indexedDB, range = globalThis.IDBKeyRange, locks = globalThis.navigator?.locks, storage = globalThis.navigator?.storage, now = Date.now } = {}) {
  const releases = new Map(); // take id -> lets go of its lock
  const gone = new Set(); // dropped takes: a piece that arrives afterwards is not written
  let opening = null;

  const open = () => (opening ??= new Promise((resolve, reject) => {
    const request = idb.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('takes', { keyPath: 'id' });
      request.result.createObjectStore('pieces');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
  const piecesOf = (id) => range.bound([id], [id, Infinity]);
  /** One transaction on both stores; 'strict' asks the browser to have it on the disk, not only on its way there. */
  const both = (db, mode) => db.transaction(STORES, mode, { durability: 'strict' });
  const rows = async () => asked((await open()).transaction(['takes']).objectStore('takes').getAll());

  function hold(id) {
    if (!locks || releases.has(id)) return;
    let release;
    const until = new Promise((resolve) => { release = resolve; });
    releases.set(id, release);
    Promise.resolve(locks.request(lockName(id), () => until)).catch(() => {});
  }
  function letGo(id) {
    releases.get(id)?.();
    releases.delete(id);
  }

  async function drop(id) {
    gone.add(id);
    letGo(id);
    try {
      const tx = both(await open(), 'readwrite');
      tx.objectStore('takes').delete(id);
      tx.objectStore('pieces').delete(piecesOf(id));
      await finished(tx);
    } catch { /* no store here: nothing was kept */ }
  }

  /** May this take be stored? '' = yes, 'off' = there is no store here (say nothing), 'space' = too little room. */
  async function room() {
    try { await open(); } catch { return 'off'; }
    try {
      const { quota, usage } = await storage.estimate();
      return quota - usage < MIN_FREE ? 'space' : '';
    } catch { return ''; } // the browser cannot say how much room there is: try
  }

  /** One take being recorded. put() never throws: it answers '' (stored, or nothing to say), 'space' or 'failed', and after that stops storing. */
  function writer(take) {
    const startedAt = now();
    let chain = idb ? room() : Promise.resolve('off');
    hold(take.id);
    return Object.freeze({
      put(n, piece) {
        const lastAt = now();
        chain = chain.then(async (why) => {
          if (why || gone.has(take.id)) return why;
          try {
            const db = await open();
            if (gone.has(take.id)) return ''; // no await from here to the transaction: a later drop() runs after it
            const tx = both(db, 'readwrite');
            tx.objectStore('pieces').put(piece, [take.id, n]);
            tx.objectStore('takes').put({ ...take, type: piece.type, startedAt, lastAt });
            await finished(tx);
            return '';
          } catch { return 'failed'; }
        });
        return chain.then((why) => (why === 'off' ? '' : why));
      },
    });
  }

  /** The takes of this video that no page has: oldest first, with their length in seconds. */
  async function found(video) {
    try {
      const mine = (await rows()).filter((row) => row.video === video);
      const held = locks ? new Set((await locks.query()).held.map((l) => l.name)) : null;
      return mine
        .filter((row) => (held ? !held.has(lockName(row.id)) : now() - row.lastAt >= QUIET_MS))
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((row) => Object.freeze({ ...row, seconds: (row.lastAt - row.startedAt) / 1000 }));
    } catch { return []; }
  }

  /** The take as one file, its pieces in order; null when there is none. */
  async function blobOf(id) {
    try {
      const db = await open();
      const row = await asked(db.transaction(['takes']).objectStore('takes').get(id));
      const pieces = await asked(db.transaction(['pieces']).objectStore('pieces').getAll(piecesOf(id)));
      return row && pieces.length ? new Blob(pieces, { type: row.type }) : null;
    } catch { return null; }
  }

  /** Takes older than 7 days go. */
  async function sweep() {
    try {
      for (const row of await rows()) if (now() - row.lastAt > KEEP_MS) await drop(row.id);
    } catch { /* no store here */ }
  }

  return Object.freeze({ writer, hold, letGo, drop, found, blobOf, sweep });
}
