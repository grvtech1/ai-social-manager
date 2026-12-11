// Shared fixtures of the P1B tests (not a test file): an item with three hooks, and a render with cover candidates.
import './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import { fakeRenderAndQc, settingsFor } from './helpers.js';
import { createContentItem, addVersion } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { getIdea } from '../src/research/ideas.js';

export const HOOKS = Object.freeze([
  { text: 'Kya aap jaante hain ki AI agent ab aapke liye kaam karta hai yaar aur kya results aate hain', angle: 'question', rationale: 'too long' },
  { text: 'AI ab aapke liye kaam karta hai. End mein 3 checks bataunga.', angle: 'outcome', rationale: 'good short hook' },
  { text: 'Kya aap AI se yeh kaam karwa sakte ho? End mein dekhte hain.', angle: 'mistake', rationale: 'question hook' },
]);

/** An item whose package says hook `chosen` where the app writes it (the start of scene 1 and the first line of the caption). */
export function seedItem(db, settings, { chosen = 1 } = {}) {
  const item = createContentItem(db, { title: 'Hook apply', series: 'ai-in-30', pillar: 'tutorial' });
  const base = packageFromIdea(getIdea('agents-explained'), settings);
  const hooks = HOOKS.map((h) => ({ ...h }));
  const scenes = base.scenes.map((s, i) => (i === 0 ? { ...s, narration: `${hooks[chosen].text} Aakhir tak dekhna.` } : s));
  const instagram = { ...base.platforms.instagram, caption: base.platforms.instagram.caption.replace(/^[^\n]*/, hooks[chosen].text) };
  const pkg = { ...base, hooks, recommendedHook: chosen, scenes, platforms: { ...base.platforms, instagram } };
  return { item, version: addVersion(db, item.id, pkg, { createdBy: 'test' }) };
}

export const quiet = Object.freeze({ info() {}, warn() {}, error() {} });

export const RUN = '20261014T020000Z';
export const RUN2 = '20261015T020000Z';

/** A finished render with two runs of cover candidates (files are tiny fakes: choosing a cover only needs a regular file). */
export async function seedRender(db, { runs = [RUN] } = {}) {
  const settings = settingsFor(db);
  const { item, version } = seedItem(db, settings);
  const { renderId } = await fakeRenderAndQc(db, item.id, version.id);
  const renderDir = db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir;
  for (const run of runs) {
    const dir = path.join(renderDir, 'covers', run);
    fs.mkdirSync(dir, { recursive: true });
    const candidates = [['1A', 'pro'], ['1B', 'blast']].map(([id, look]) => {
      fs.writeFileSync(path.join(dir, `cover-${id}-${look}.png`), Buffer.from(`fake ${run} ${id}`));
      return { id, look, file: `cover-${id}-${look}.png`, t: 5, issues: [] };
    });
    fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'AI *fix*', take: 'take.mp4', candidates }));
  }
  return { settings, item, version, renderId, renderDir };
}
