// One roll: the light copies of a video's takes (take-proxy.js) put one after the other without a new encode, so the
// Edit screen plays and reads several takes as one file with one clock. A cache like the copies: same folder, queue,
// space rules and pruning. Where each take stands is read from the joined file, never added up, and a roll is used only
// when every picture is there, each take's sound begins with its picture and all takes have one size.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, locateFfmpeg, probe, runBinary } from './ffmpeg.js';
import { PROXY, estimate, hasRoom, inProxyQueue, proxyFile, proxyRoot, pruneProxies, requestProxy, rollNotes } from './take-proxy.js';

const SYNC = 0.02; // s: how far a take's sound may begin from its picture
const RETRY_MS = 10 * 60_000;
const MAX_RUN_MS = 10 * 60_000;
const round3 = (n) => Math.round(n * 1000) / 1000;

/** The roll's name: the video and the copies it is made of, in order. A take that is new goes to the end. */
export function rollName(contentId, takes) {
  const key = createHash('sha256').update(takes.map((t) => `${t.id}.${PROXY.version}`).join(' ')).digest('hex').slice(0, 16);
  return `roll-${contentId}-${key}`;
}

export const rollArgs = (list, out) => ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', out];

const listLine = (file) => `file '${file.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`;

/** When each packet of one stream starts, in order. */
async function timesOf(file, stream) {
  const { stdout } = await runBinary(locateFfmpeg().ffprobe, ['-v', 'error', '-select_streams', stream, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { timeoutMs: 60_000 });
  return stdout.split('\n').map((l) => parseFloat(l)).filter(Number.isFinite).sort((a, b) => a - b);
}
const packetsOf = async (file) => ({ pictures: await timesOf(file, 'v:0'), sound: await timesOf(file, 'a:0') });
const sizeOf = async (file) => {
  const v = (await probe(file)).streams.find((s) => s.codec_type === 'video');
  return `${v?.width}x${v?.height}`;
};

/**
 * Where each take stands in the joined file (pure): [{ from, seconds }]. `roll` and each of `copies`:
 * { pictures: [s], sound: [s] } as packetsOf reads them. Throws when a picture is missing or a take's sound does not
 * begin with its picture.
 */
export function placesIn(roll, copies) {
  const all = copies.reduce((n, c) => n + c.pictures.length, 0);
  if (roll.pictures.length !== all) throw new Error(`the joined file has ${roll.pictures.length} pictures, its takes ${all}`);
  let picture = 0;
  let sound = 0;
  return copies.map((c) => {
    const from = roll.pictures[picture];
    const late = (roll.sound[sound] - c.sound[0]) - (from - c.pictures[0]);
    if (!(Math.abs(late) <= SYNC)) throw new Error(`a take's sound is ${Math.round(late * 1000)} ms from its picture`);
    picture += c.pictures.length;
    sound += c.sound.length;
    return { from: round3(from), seconds: round3(c.pictures.length / PROXY.fps) };
  });
}

/** Join the ready copies into `file` and write the notes beside it; throws when the result may not be used. */
export async function makeRoll(takes, file) {
  const copies = takes.map((t) => proxyFile(t.id));
  const part = `${file.slice(0, -4)}.part.mp4`;
  const list = `${file.slice(0, -4)}.part.txt`;
  try {
    const sizes = [];
    for (const copy of copies) sizes.push(await sizeOf(copy));
    if (new Set(sizes).size > 1) throw new Error(`the takes have different picture sizes: ${sizes.join(', ')}`);
    fs.writeFileSync(list, copies.map(listLine).join('\n'));
    await ffmpeg(rollArgs(list, part), { timeoutMs: MAX_RUN_MS });
    const own = [];
    for (const copy of copies) own.push(await packetsOf(copy));
    const places = placesIn(await packetsOf(part), own);
    fs.writeFileSync(rollNotes(file), JSON.stringify(places.map((p, i) => ({ id: takes[i].id, ...p }))));
    fs.renameSync(part, file);
  } finally {
    for (const f of [part, list]) fs.rmSync(f, { force: true });
  }
}

const making = new Set();
const failedAt = new Map();

/** For tests: forget what is being joined and what failed (the files stay). */
export function resetRollQueue() {
  making.clear();
  failedAt.clear();
}

/** A video has one roll: the rolls of other takes of it go. */
function removeOthers(contentId, name) {
  for (const n of fs.readdirSync(proxyRoot()).filter((x) => x.startsWith(`roll-${contentId}-`) && !x.startsWith(name))) fs.rmSync(path.join(proxyRoot(), n), { force: true });
}

async function joinInTurn({ contentId, takes, name, file, join, now }) {
  try {
    await join(takes, file);
    failedAt.delete(name);
    removeOthers(contentId, name);
    pruneProxies({ keep: name });
  } catch (err) {
    console.warn(`The preview of ${takes.length} takes could not be made: ${String(err?.message ?? err).slice(0, 300)}`);
    failedAt.set(name, now());
  } finally {
    making.delete(name);
  }
}

/** The roll on disk: { file, takes: [{ id, from, seconds }] }, or null. Asked for again, it counts as used now. */
function readyRoll(file, now) {
  try {
    const takes = JSON.parse(fs.readFileSync(rollNotes(file), 'utf8'));
    const at = new Date(now());
    fs.utimesSync(file, at, at);
    return { file, takes };
  } catch {
    return null;
  }
}

/**
 * Ask for the roll of a video's takes ([{ id, path, seconds }], in the order they stand in it). Never waits for FFmpeg:
 * { state: 'ready', file, key, takes } | { state: 'making' } | { state: 'failed' } | { state: 'skipped' }.
 * `join`, `ask` (a take's copy), `free` and `now` are for tests.
 */
export function requestRoll(contentId, takes, { join = makeRoll, ask = requestProxy, free, now = Date.now } = {}) {
  const name = rollName(contentId, takes);
  const file = path.join(proxyRoot(), `${name}.mp4`);
  const ready = readyRoll(file, now);
  if (ready) return { state: 'ready', key: name, ...ready };
  if (making.has(name)) return { state: 'making' };
  if (now() - (failedAt.get(name) ?? -Infinity) < RETRY_MS) return { state: 'failed' };
  // Room for the roll itself beside the copies (which it is as large as).
  if (!hasRoom(2 * takes.reduce((n, t) => n + (t.seconds > 0 ? estimate(t) : 0), 0), free)) return { state: 'skipped' };
  const copies = takes.map((t) => ask(t, { ...(free ? { free } : {}), now }));
  const stopped = copies.find((c) => c.state === 'skipped') ?? copies.find((c) => c.state === 'failed');
  if (stopped) return { state: stopped.state };
  making.add(name);
  inProxyQueue(() => joinInTurn({ contentId, takes, name, file, join, now }));
  return { state: 'making' };
}
