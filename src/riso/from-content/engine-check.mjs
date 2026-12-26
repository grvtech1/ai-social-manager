// Runs in its own process, inside no app module: what the engine pack can draw, and what it says about a card.
//   node engine-check.mjs <engineDir> [<card.json> <timeline.json>]  ->  one JSON line { kinds, pages, refused, warned }
// The pack's beats need a canvas, so the pack's own stub is loaded first.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [engineDir, cardFile, timelineFile] = process.argv.slice(2);
const load = (rel) => import(pathToFileURL(path.join(engineDir, rel)).href);
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

async function judge() {
  const { episodeFromCard } = await load('episode-from-card.mjs');
  try {
    const { report } = episodeFromCard(read(cardFile), read(timelineFile));
    // the warnings about one shot's beat (too wide, read too late); the rest are about the whole reel and nobody here can act on them
    return { refused: [], warned: [...report.fit.problems, ...report.warnings.filter((w) => w.startsWith('scene '))] };
  } catch (err) {
    const list = err.message.split('\n- ').slice(1);
    return { refused: list.length > 0 ? list : [err.message], warned: [] };
  }
}

/** Every printed page of the pack: its view, the beat that draws it and the arguments that beat takes; none for a pack without pages. */
async function printedPages() {
  if (!fs.existsSync(path.join(engineDir, 'page-beats.js'))) return [];
  const { PAGE_ARGS, PAGE_VIEWS } = await load('page-beats.js');
  const takes = new Map(PAGE_ARGS.map(([beat, args]) => [beat.name, args]));
  return Object.entries(PAGE_VIEWS).flatMap(([beat, [views]]) => views.map((view) => ({ view, beat, args: takes.get(beat) ?? [] })));
}

await load('test/canvas-stub.mjs');
const { PICTURE_KINDS } = await load('objects-format-picture.js');
const answer = { kinds: [...PICTURE_KINDS], pages: await printedPages(), ...(cardFile ? await judge() : { refused: [], warned: [] }) };
process.stdout.write(`\n${JSON.stringify(answer)}\n`);
