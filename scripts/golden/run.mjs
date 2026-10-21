// The critic against his golden videos: read-only pointers to real files (AI-PopUp-work/golden/cases.json, never in
// git), each with the statuses the critic must give. A change to the critic or to config/critic.json must not quietly
// stop catching 102's defects, nor start failing 104. Exit code 1 when a case gets another answer.
//   node scripts/golden/run.mjs [cases.json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { critique } from '../critic/run.mjs';

const file = process.argv[2] ?? path.join(os.homedir(), 'Documents', 'AI-PopUp-work', 'golden', 'cases.json');
const { cases } = JSON.parse(fs.readFileSync(file, 'utf8'));
let wrongCases = 0;
let ranCases = 0;
for (const c of cases) {
  const missing = [c.video, c.cover, c.voice].filter(Boolean).filter((f) => !fs.existsSync(f));
  if (missing.length) {
    console.log(`SKIP  ${c.name}: missing ${missing.join(', ')}`);
    continue;
  }
  ranCases += 1;
  const started = Date.now();
  const checks = await critique({ video: c.video, cover: c.cover ?? null, voice: c.voice ?? null, cuts: c.cuts ?? [] });
  const by = Object.fromEntries(checks.map((x) => [x.id, x]));
  const wrong = Object.entries(c.expect ?? {}).filter(([id, status]) => by[id]?.status !== status).map(([id, status]) => `${id}: ${by[id]?.status ?? 'no check'} (expected ${status}) ${by[id]?.detail ?? ''}`);
  for (const [id, text] of Object.entries(c.mustMention ?? {})) {
    if (!String(by[id]?.detail ?? '').includes(text)) wrong.push(`${id} does not mention "${text}": ${by[id]?.detail ?? 'no check'}`);
  }
  if (wrong.length) wrongCases += 1;
  console.log(`${wrong.length ? 'WRONG' : 'OK   '} ${c.name} (${Math.round((Date.now() - started) / 1000)} s)${wrong.length ? `\n      ${wrong.join('\n      ')}` : ''}`);
}
if (!ranCases) {
  console.error('No cases ran: all media files are missing. Provide at least one real video to check.');
  process.exitCode = 1;
} else {
  process.exitCode = wrongCases ? 1 : 0;
}
