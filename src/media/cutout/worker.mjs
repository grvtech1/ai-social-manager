// The cut-out's own process: its memory is free again when it ends, it gives way to every other program, and a cancel ends
// it at once. One job as JSON on stdin: { task: 'cut' | 'wall', ... }. One JSON line per event on stdout: progress, done, error.
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { frameReader, partWriter, sampleReader } from '../footage-render-frames.js';
import { openWall } from './light.js';
import { cutRun } from './run.js';
import { packer } from './store.js';
import { findWall } from './wall-find.js';

const THREADS = 4;
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

async function* picturesOf(reader) {
  try {
    for (let picture = await reader.next(); picture; picture = await reader.next()) yield picture;
  } finally {
    await reader.stop();
  }
}

/** Picture n of a video; with `mask`, whether each of its pixels is lit. */
async function stillOf(file, n, size) {
  for await (const picture of picturesOf(frameReader(file, { first: n, count: 1, ...size }))) return picture;
  throw new Error('A picture of the empty wall is missing.');
}
const maskOf = (picture) => Uint8Array.from({ length: picture.length / 4 }, (_, i) => (picture[i * 4] > 127 ? 1 : 0));

/** The empty wall as the finished picture shows it: `at(i)` for picture i of the run, as filmed or in one of the zooms. */
async function wallsOf({ wall, first, count }, size) {
  const zoomed = (i) => wall.zooms.some((z) => first + i >= z.startFrame && first + i < z.startFrame + z.frames);
  const open = async (n, top) => openWall(await stillOf(wall.file, n, size), size, wall.known ? maskOf(await stillOf(wall.known, n, size)) : null, top);
  const run = Array.from({ length: count }, (_, i) => zoomed(i));
  const [plain, near] = [run.includes(false) ? await open(0, wall.tops?.plain) : null, run.includes(true) ? await open(wall.zoomedAt, wall.tops?.near) : null];
  return (i) => (run[i] ? near : plain);
}

async function cut(job, nets, size) {
  const lead = job.first > 0 ? 1 : 0;
  const wallOf = await wallsOf(job, size);
  const pack = packer(path.join(job.out, 'him.bin'));
  const began = Date.now();
  const made = await cutRun({
    pictures: picturesOf(frameReader(job.source, { first: job.first - lead, count: lead + job.count + 1, ...size })),
    lead, count: job.count, size, place: job.place, wallOf, nets, keep: (_, alpha) => pack.add(alpha), progress: (n) => say({ event: 'progress', pictures: n, of: job.count }),
  });
  const at = pack.end();
  const wall = packer(path.join(job.out, 'wall.bin'));
  wall.add(made.wall);
  return { at, wallAt: wall.end(), rows: made.rows, seconds: (Date.now() - began) / 1000 };
}

async function wall(job, nets, size) {
  const look = (window) => picturesOf(sampleReader(job.take, { ...window, chain: job.chain, ...size }));
  const found = await findWall({ look, seconds: job.seconds, size, nets });
  if (!found) return { from: null, wallKnown: 0 };
  const still = async (name, picture) => {
    const writer = partWriter(path.join(job.out, name), size);
    await writer.write(picture);
    await writer.end();
  };
  await still('wall.mp4', found.picture);
  if (found.known) await still('known.mp4', Buffer.from(Uint8Array.from({ length: found.known.length * 4 }, (_, i) => (i % 4 === 3 || found.known[i >> 2] ? 255 : 0))));
  return { from: found.from, wallKnown: found.wallKnown, known: Boolean(found.known) };
}

try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); // FFmpeg started from here takes it over
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  const job = JSON.parse(text);
  const size = { width: job.width, height: job.height };
  const { openNets } = await import(job.nets ? pathToFileURL(job.nets) : './nets.mjs');
  const nets = await openNets({ finding: job.finding, matting: job.matting ?? null, threads: THREADS, ...size });
  say({ event: 'done', ...(await { cut, wall }[job.task](job, nets, size)), peakMb: Math.round(process.resourceUsage().maxRSS / 1024) });
  process.exit(0);
} catch (error) {
  say({ event: 'error', message: String(error?.message ?? error).slice(0, 500) });
  process.exit(1);
}
