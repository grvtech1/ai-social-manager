// What the cut-out keeps on this computer: a damaged folder is made again, and tidying up never costs a finished cut-out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keptFor, NO_ROOM, pruneCutOuts } from '../src/media/cutout/keep.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutout-keep-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const roomy = () => ({ bavail: 1e9, bsize: 4096 });

/** A cache of its own, and a make() that counts how often it was asked. */
function cache(name) {
  const root = path.join(dir, name);
  const asked = [];
  const make = async (out) => { asked.push(out); fs.writeFileSync(path.join(out, 'him.bin'), 'his cut-out'); return { from: `number ${asked.length}` }; };
  return { root, asked, ask: (more = {}) => keptFor({ what: 'test' }, make, { root, statfs: roomy, ...more }) };
}

test('kept cut-outs: made once, then taken from this computer', async () => {
  const { asked, ask } = cache('once');
  const [first, second] = [await ask(), await ask()];
  assert.deepEqual([first.again, second.again, asked.length], [false, true, 1]);
  assert.deepEqual([second.dir, second.facts], [first.dir, { from: 'number 1' }]);
});

const DAMAGE = {
  'its facts are empty': (folder) => fs.writeFileSync(path.join(folder, 'facts.json'), ''),
  'its facts are cut off': (folder) => fs.writeFileSync(path.join(folder, 'facts.json'), '{"facts":{"from":"num'),
  'a file is gone': (folder) => fs.rmSync(path.join(folder, 'him.bin')),
  'a file is only half there': (folder) => fs.writeFileSync(path.join(folder, 'him.bin'), 'his'),
};
for (const [name, damage] of Object.entries(DAMAGE)) {
  test(`kept cut-outs: made again when ${name}`, async () => {
    const { ask } = cache(name);
    damage((await ask()).dir);
    const made = await ask();
    assert.deepEqual([made.again, made.facts], [false, { from: 'number 2' }]);
    assert.equal(fs.readFileSync(path.join(made.dir, 'him.bin'), 'utf8'), 'his cut-out');
    assert.equal((await ask()).again, true);
  });
}

test('kept cut-outs: a loose file in the folder, or a clean-up that fails, costs nothing', async () => {
  const { root, ask } = cache('loose');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'desktop.ini'), 'not ours');
  assert.equal((await ask()).facts.from, 'number 1');
  assert.equal(fs.existsSync(path.join(root, 'desktop.ini')), true);
  const said = [];
  const other = cache('busy');
  const made = await other.ask({ prune: async () => { throw new Error('a folder is in use'); }, log: (line) => said.push(line) });
  assert.equal(fs.existsSync(path.join(made.dir, 'him.bin')), true);
  assert.match(said.join(), /a folder is in use/);
});

test('kept cut-outs: the least used go first, and half folders count too', async () => {
  const root = path.join(dir, 'full');
  const folder = (name, bytes, hoursAgo) => {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'him.bin'), Buffer.alloc(bytes));
    const when = new Date(Date.now() - hoursAgo * 3_600_000);
    for (const p of [path.join(root, name, 'him.bin'), path.join(root, name)]) fs.utimesSync(p, when, when);
  };
  folder('old', 300, 5);
  folder('new', 300, 1);
  folder('cut.part-1', 500, 2);
  folder('cut.part-2', 500, 30);
  await pruneCutOuts({ root, maxBytes: 900 });
  assert.deepEqual(fs.readdirSync(root).sort(), ['cut.part-1', 'new']);
});

test('kept cut-outs: on a full disk nothing is started, and it says so', async () => {
  const { asked, ask } = cache('no room');
  await assert.rejects(ask({ statfs: () => ({ bavail: 1000, bsize: 4096 }) }), (error) => error.refusal.failed === NO_ROOM);
  assert.equal(asked.length, 0);
  await ask();
  assert.equal((await ask({ statfs: () => ({ bavail: 0, bsize: 4096 }) })).again, true, 'what is there is used');
});
