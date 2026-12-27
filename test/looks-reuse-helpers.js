// Shared fixtures of the P08 C5 tests (not a test file): a video whose first two lines are short (one second on the board), line s1 a 3D line (the
// "clip from one of my reels" line) and line s2 a Paper drawing line; tiny REAL pictures and clips made by ffmpeg once per process (synthetic colours);
// a Stage timeline in the shape the Stage engine writes; and the raw upload call of the pick route. Nothing here touches a real folder or the network.
import './helpers.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { timingSha256 } from '../src/content/timing-receipt.js';
import { fail } from '../src/web/http.js';
import { setLook, world3d } from './looks-master-helpers.js';

const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32', '-pix_fmt', 'yuv420p'];
const made = new Map();
let dir = null;

const SPECS = Object.freeze({
  clip: { size: '1080x1920', rate: 30, seconds: 2 }, // already the master's shape, twice the length of a one-second line
  clipOdd: { size: '540x960', rate: 25, seconds: 2, audio: true }, // another size, another frame rate, with sound: the app makes it 1080x1920, 30 fps, silent
  clipShort: { size: '1080x1920', rate: 30, seconds: 0.4 }, // shorter than the line
  clipWide: { size: '1920x1080', rate: 30, seconds: 2 }, // not tall
  clipLongAudio: { size: '1080x1920', rate: 30, seconds: 1, audioSeconds: 2 }, // the picture is exactly the line (1 s), the sound runs a second longer: the file is 2 s long
  clipShortPicture: { size: '1080x1920', rate: 30, seconds: 0.4, audioSeconds: 2 }, // the picture is shorter than the line, the sound is not: the file is 2 s long
  png: { size: '540x960', picture: 'png' },
  jpeg: { size: '540x960', picture: 'jpg' },
  pngWide: { size: '1920x1080', picture: 'png' },
  pngHuge: { size: '2178x3872', picture: 'png' }, // tall, but over 2160 x 3840
  clipHuge: { size: '2178x3872', rate: 30, seconds: 1 },
});

/** One small real file per kind, made once per process. 'garbage' is a text file. */
export function fixtureFile(kind) {
  if (!made.has(kind)) {
    made.set(kind, (async () => {
      dir ??= fs.mkdtempSync(path.join(process.env.ASM_TEST_RUN_DIR || os.tmpdir(), 'asm-reuse-fx-'));
      if (kind === 'garbage') {
        const file = path.join(dir, 'garbage.mp4');
        fs.writeFileSync(file, 'this is not a picture or a video');
        return file;
      }
      const s = SPECS[kind];
      assert.ok(s, `unknown fixture ${kind}`);
      const file = path.join(dir, `${kind}.${s.picture ?? 'mp4'}`);
      const colour = `color=c=${s.picture ? '0xcc8833' : '0x228844'}:s=${s.size}:r=${s.rate ?? 30}:d=${s.seconds ?? 1}`;
      if (s.picture) await ffmpeg(['-f', 'lavfi', '-i', colour, '-frames:v', '1', file]);
      else if (s.audioSeconds) await ffmpeg(['-f', 'lavfi', '-i', colour, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${s.audioSeconds}`, ...H264, '-c:a', 'aac', file]);
      else if (s.audio) await ffmpeg(['-f', 'lavfi', '-i', colour, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', String(s.seconds), ...H264, '-c:a', 'aac', file]);
      else await ffmpeg(['-f', 'lavfi', '-i', colour, '-an', ...H264, file]);
      return file;
    })());
  }
  return made.get(kind);
}

/** A Stage timeline (render/timeline.json of a reel: clips by id with a and b, caps with words, dur, fps) as the bytes the creator picks. */
export const stageTimeline = ({ dur = 20, fps = 30, clips = { c1: { a: 0, b: 10 }, c2: { a: 10, b: 20 } }, caps = [{ a: 0, b: 2, words: [{ w: 'Hello', t: 0 }, { w: 'there', t: 1 }] }] } = {}) => Buffer.from(JSON.stringify({ fps, dur, clips, caps }));

/** The timing hash of that timeline as Stage's render/receipt.mjs makes it (clips in time order, named by their ids): the known answer. */
export function stageTimelineSha(bytes) {
  const tl = JSON.parse(bytes.toString('utf8'));
  const clips = Object.entries(tl.clips).sort(([, x], [, y]) => x.a - y.a);
  const captions = [...tl.caps].sort((x, y) => x.a - y.a).map((c) => ({ start: c.a, end: c.b, words: c.words.map((w) => ({ text: w.w, start: w.t })) }));
  return timingSha256({ fps: tl.fps, durationS: tl.dur, scenes: clips.map(([, c]) => ({ start: c.a, end: c.b })), captions }, clips.map(([id]) => id));
}

/** The shortened first lines, a split layout (a 3D shot may open the video): line s1 and s2 are one second long on the board. */
export const shortLines = (p) => ({
  ...p,
  scenes: p.scenes.map((s, i) => (i === 0 ? { ...s, narration: 'Hello DeepSeek.' } : i === 1 ? { ...s, narration: 'Quick UPI.' } : s)),
  presenter: { ...p.presenter, layout: 'split' },
});

/** A world with line s1 = 3D, s2 = Paper drawing, the rest Text cards, the routes on one router. */
export function reuseWorld(t, { promotion = true } = {}) {
  const w = world3d(t, { promotion, mutate: shortLines });
  setLook(w, 's1', '3d');
  setLook(w, 's2', 'riso');
  for (const id of w.lineIds.slice(2)) setLook(w, id, 'text');
  return w;
}

/**
 * One raw pick call, the way the browser sends it: the body is the timeline bytes (when given) then the file; `timelineBytes` says how long the timeline is.
 * `gate` = a promise: the body is sent only when it is resolved (a slow upload). `body` = a stream to send instead. `closeEarly` = the browser drops the call
 * before the answer (the response closes before it ended). The response is an emitter with `writableFinished`, as Node's is.
 */
export async function callPick(router, w, lineId, { kind, file, timeline = null, fromS = null, versionId = w.version.id, phone = false, query = {}, gate = null, body = null, closeEarly = false } = {}) {
  const bytes = file === undefined ? Buffer.alloc(0) : Buffer.isBuffer(file) ? file : fs.readFileSync(file);
  const q = new URLSearchParams({ kind, versionId, ...(timeline ? { timelineBytes: String(timeline.length) } : {}), ...(fromS === null ? {} : { from: String(fromS) }), ...query });
  const u = new URL(`/api/content/${w.item.id}/shots/${lineId}/pick?${q}`, 'http://127.0.0.1');
  const route = router.match('POST', u.pathname);
  assert.ok(route, `no route for POST ${u.pathname}`);
  const reply = {};
  const res = Object.assign(new EventEmitter(), {
    writableFinished: false,
    writeHead(status) { reply.status = status; },
    end(value) { reply.body = JSON.parse(value); res.writableFinished = true; },
  });
  const all = Buffer.concat([timeline ?? Buffer.alloc(0), bytes]);
  let req = body ?? Readable.from([all]);
  if (gate) {
    req = new Readable({ read() {} });
    gate.then(() => { req.push(all); req.push(null); });
  }
  req.viaPhone = phone;
  const done = (async () => {
    try {
      await route.handler(req, res, route.params, u);
    } catch (err) {
      fail(res, err);
    }
  })();
  if (closeEarly) res.emit('close');
  await done;
  return reply;
}
