// Offline A/B harness for the script writer prompt: A = today's prompt, B = today's prompt + the v2 craft rules, round 2
// (mistake to avoid, relate line, spoken words only; no fear/shock, hype or "watch till the end"). Nothing in the app calls this.
//
//   node scripts/eval/script-ab.mjs <cases.json> --dry-run
//   node scripts/eval/script-ab.mjs <cases.json> --out=<folder> --secrets-dir=<folder> [options]
//
// Options:
//   --legs=openrouter,groq   free legs to use (default openrouter; gemini also needs --gemini-free-key)
//   --gemini-free-key        say that the stored Gemini key is a FREE-tier key (a billed key would cost money)
//   --delay-ms=5000          wait between calls
//   --max-cases=N            run only the first N cases (never more than 40)
//   --dry-run                print the plan, make no call
// Writes <out>/report.md and <out>/results.json. Exit codes: 0 done, 1 bad input, 2 refused (not free), 3 nothing scored.
// Free models only: see script-ab-guard.mjs. Real AI calls are made only without --dry-run.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaultSettings } from '../../src/core/settings.js';
import { createSecretStore } from '../../src/core/secrets.js';
import { DEFAULT_LEGS, assertFreeOnlyPlan, planForLegs } from './script-ab-guard.mjs';
import { createLiveCall } from './script-ab-live.mjs';
import { runAb, parseCases, MAX_CASES } from './script-ab-core.mjs';
import { renderReport, summarize } from './script-ab-report.mjs';

const USAGE = 'Usage: node scripts/eval/script-ab.mjs <cases.json> [--dry-run] --out=<folder> --secrets-dir=<folder> [--legs=openrouter] [--gemini-free-key] [--delay-ms=5000] [--max-cases=N]';
const DEFAULT_DELAY_MS = 5000;

const flagValue = (args, name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const hasFlag = (args, name) => args.includes(`--${name}`);
const defaultMakeCall = ({ plan, secretsDir, geminiFreeKey }) => createLiveCall({ plan, geminiFreeKey, secrets: createSecretStore({ dir: secretsDir }) });

function readCases(file, maxCases) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read the cases file as JSON (${String(err.message).slice(0, 100)})`);
  }
  const { cases, dropped } = parseCases(raw);
  const limited = maxCases ? cases.slice(0, maxCases) : cases;
  return { cases: limited, dropped: dropped + (cases.length - limited.length) };
}

function printPlan({ cases, dropped, plan, delayMs }, stdout) {
  stdout(`Plan: ${cases.length} case(s), 2 scripts each (A and B), so ${cases.length * 2} model call(s) at most, ${delayMs} ms between calls.`);
  if (dropped) stdout(`Using the first ${cases.length} case(s); ${dropped} more were dropped (over the cap of ${MAX_CASES} or --max-cases).`);
  stdout(`Free models, tried in this order: ${plan.map((p) => `${p.provider}:${p.model}`).join(', ')}`);
  for (const c of cases) stdout(`  ${c.id}  ${c.title}`);
}

export async function main(argv, io = {}) {
  const stdout = io.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const stderr = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));
  const args = argv.filter((a) => a.startsWith('--'));
  const casesFile = argv.find((a) => !a.startsWith('--'));
  if (!casesFile) { stderr(USAGE); return 1; }

  const geminiFreeKey = hasFlag(args, 'gemini-free-key');
  let plan;
  try {
    const legs = (flagValue(args, 'legs') ?? DEFAULT_LEGS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
    plan = assertFreeOnlyPlan(planForLegs(legs), { geminiFreeKey });
  } catch (err) {
    stderr(err.message);
    return err.code === 'free_only_refused' ? 2 : 1;
  }

  const delayMs = Number(flagValue(args, 'delay-ms') ?? DEFAULT_DELAY_MS);
  const maxCases = Number(flagValue(args, 'max-cases') ?? 0);
  let loaded;
  try {
    loaded = readCases(casesFile, Number.isFinite(maxCases) && maxCases > 0 ? maxCases : 0);
  } catch (err) {
    stderr(err.message);
    return 1;
  }
  const settings = io.settings ?? defaultSettings();
  printPlan({ ...loaded, plan, delayMs }, stdout);
  if (hasFlag(args, 'dry-run')) { stdout('Dry run: no call was made.'); return 0; }

  const outDir = flagValue(args, 'out');
  const secretsDir = flagValue(args, 'secrets-dir');
  if (!outDir) { stderr(`A real run needs --out=<folder> (outside the repo). ${USAGE}`); return 1; }
  if (!secretsDir) { stderr(`A real run needs --secrets-dir=<folder> (where the app keeps its keys): there is no default. ${USAGE}`); return 1; }

  let results;
  try {
    const callModel = (io.makeCall ?? defaultMakeCall)({ plan, secretsDir, geminiFreeKey });
    results = await runAb({ cases: loaded.cases, callModel, settings, delayMs, sleep: io.sleep, onProgress: ({ caseId, arm, status }) => stdout(`  ${caseId} ${arm}: ${status}`) });
  } catch (err) {
    stderr(err.message);
    return err.code === 'free_only_refused' ? 2 : 1;
  }

  const models = [...new Set(results.cases.flatMap((c) => [c.A.model, c.B.model]).filter(Boolean))];
  const generatedAt = (io.now ? io.now() : new Date()).toISOString();
  const summary = summarize(results);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.md'), `${renderReport(results, { models, generatedAt })}\n`);
  fs.writeFileSync(path.join(outDir, 'results.json'), `${JSON.stringify({ meta: { ...results.meta, generatedAt, models, plan, delayMs }, summary, cases: results.cases }, null, 2)}\n`);
  stdout(`Wrote ${path.join(outDir, 'report.md')} and results.json (${summary.paired} case(s) scored for both A and B).`);
  return summary.paired > 0 ? 0 : 3;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
