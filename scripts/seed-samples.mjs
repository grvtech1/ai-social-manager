// Create, render and QC three clearly-labelled sample content packages from the idea bank.
// Usage: npm run samples [-- --force]
import fs from 'node:fs';
import path from 'node:path';
import { ensureDataDirs, paths, ROOT } from '../src/config.js';
import { openDatabase } from '../src/db/database.js';
import { getSettings } from '../src/core/settings.js';
import { createSecretStore } from '../src/core/secrets.js';
import { seedSources } from '../src/research/sources.js';
import { getIdea, seedIdeaTopics } from '../src/research/ideas.js';
import { seedMetricDefinitions } from '../src/analytics/metrics.js';
import { addVersion, createContentItem } from '../src/content/store.js';
import { packageFromIdea } from '../src/scripting/template.js';
import { renderContent } from '../src/media/render.js';
import { runQc } from '../src/qc/run.js';

const SAMPLES = ['token-basics', 'hallucination-myth', 'prompt-clear-format'];
const LABEL = 'Sample — drafted by Claude Code from the idea bank on 2026-10-01. Review before publishing.';
const force = process.argv.includes('--force');

ensureDataDirs();
const db = openDatabase(paths.db);
const settings = getSettings(db);
const secrets = createSecretStore({ dir: paths.secrets });
seedSources(db);
seedIdeaTopics(db, settings);
seedMetricDefinitions(db);
fs.mkdirSync(path.join(ROOT, 'samples'), { recursive: true });

for (const ideaId of SAMPLES) {
  const idea = getIdea(ideaId);
  const topic = db.get('SELECT * FROM topics WHERE idea_id = ?', ideaId);
  const existing = db.get("SELECT c.id FROM content_items c WHERE c.topic_id = ? AND c.sample = 1 AND c.state != 'cancelled'", topic.id);
  if (existing && !force) {
    console.log(`• ${idea.title}: sample already exists (${existing.id}); use --force for another`);
    continue;
  }
  const t0 = Date.now();
  const item = createContentItem(db, { topicId: topic.id, title: idea.title, series: idea.series, pillar: idea.pillar, language: 'en', platforms: settings.publishing.platforms, sample: true, sampleLabel: LABEL });
  addVersion(db, item.id, packageFromIdea(idea, settings, { method: 'sample' }), { createdBy: 'sample', note: LABEL });
  const r = await renderContent({ db, secrets, settings, contentId: item.id, log: (m) => console.log(`    ${m}`) });
  const qc = await runQc({ db, settings, contentId: item.id, log: (m) => console.log(`    ${m}`) });
  const render = db.get('SELECT video_path FROM renders WHERE id = ?', r.renderId);
  const copy = path.join(ROOT, 'samples', `${ideaId}.mp4`);
  fs.copyFileSync(render.video_path, copy);
  console.log(`• ${idea.title}: ${r.durationSeconds.toFixed(1)} s video, QC ${qc.result} (${qc.counts}) in ${Math.round((Date.now() - t0) / 1000)} s`);
  console.log(`    ${copy}`);
}
db.close();
console.log('\nOpen the dashboard → Studio & review to see the three samples, their QC reports and sources.');
