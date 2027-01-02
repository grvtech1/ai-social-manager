// Shared by the browser tests of the Post screen: a video that is ready to go out. Synthetic data only; not a test file.
import fs from 'node:fs';
import path from 'node:path';
import { addVersion, approve, createContentItem } from '../src/content/store.js';
import { chooseCover } from '../src/media/cover-choice.js';
import { svgToPng } from '../src/media/slides.js';
import { saveAccount } from '../src/publishing/oauth.js';
import { getIdea } from '../src/research/ideas.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { fakeRenderAndQc, settingsFor } from './helpers.js';

export const POST_TITLE = 'Gemini ab aapka kaam khud karega';
export const COVER_RUN = '20261209T100000Z';

/** v5 Post (PR 2): one approved video with a render, two covers (the AI chose one), Instagram + YouTube connected, Facebook not. Its YouTube title is its own, as on a real channel: a title that is on YouTube already stops a post. */
export async function seedPostVideo(db, { youtubeTitle = null } = {}) {
  const settings = settingsFor(db, { publishing: { mode: 'publish_approved', platforms: ['youtube', 'instagram', 'facebook'] } });
  for (const p of ['youtube', 'instagram']) saveAccount(db, p, { status: 'connected', scopes: [] });
  const item = createContentItem(db, { title: POST_TITLE, series: 'ai-in-30', pillar: 'tutorial', language: 'hinglish' });
  const pkg = packageFromIdea(getIdea('agents-explained'), settings);
  const v = addVersion(db, item.id, { ...pkg, platforms: { ...pkg.platforms, youtube: { ...pkg.platforms.youtube, title: youtubeTitle ?? `${POST_TITLE} ${item.id.slice(-4)}` } } }, { createdBy: 'test' });
  const { renderId } = await fakeRenderAndQc(db, item.id, v.id);
  const dir = path.join(db.get('SELECT dir FROM renders WHERE id = ?', renderId).dir, 'covers', COVER_RUN);
  fs.mkdirSync(dir, { recursive: true });
  const candidates = [['1A', 'pro', '#e8b04a'], ['1B', 'blast', '#4a8fe8']].map(([id, look, fill]) => {
    fs.writeFileSync(path.join(dir, `cover-${id}-${look}.png`), svgToPng(`<svg xmlns="http://www.w3.org/2000/svg" width="108" height="192"><rect width="108" height="192" fill="${fill}"/></svg>`));
    return { id, look, file: `cover-${id}-${look}.png`, t: 5, issues: [] };
  });
  fs.writeFileSync(path.join(dir, 'covers.json'), JSON.stringify({ line: 'AI *fix*', take: 'take.mp4', candidates }));
  chooseCover(db, renderId, { run: COVER_RUN, id: '1A' }, 'claude-code');
  await approve(db, item.id, { reviewer: 'owner', versionId: v.id, acknowledged: ['disclosure.ai'] });
  return item.id;
}
