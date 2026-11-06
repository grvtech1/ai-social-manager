// helpers.mjs - shared by the tests: the demo fixture spec (no project words, own scenes) and a deep-clone to build deliberately bad specs.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSpec } from '../../src/reels/engine/lib/spec.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURE = path.join(HERE, 'fixtures', 'demo.spec.json');
export const loadFixture = () => loadSpec(FIXTURE);

/** a spec whose raw JSON is a deep clone edited by fn(raw) - the loaded files (timeline, sources) are shared */
export function variant(fn, S = loadFixture()) {
  const raw = structuredClone(S.raw);
  fn(raw);
  return { ...S, raw };
}
