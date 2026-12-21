// Tests for src/riso/file/guards.js — ported from import-guards.mjs behaviour
// Run: node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test --test-concurrency=1 test/riso-file-guards.test.js
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { checkFaststart, checkStreamDurations, checkSceneNarrations, checkInstagramHashtags, checkYouTubeChapters } from '../src/riso/file/guards.js';
import { probeMp4 } from '../src/media/ffmpeg.js';
import { makeMaster } from '../src/looks/reuse-media.js';
import { real } from './looks-master-helpers.js';
import { fixtureFile } from './looks-reuse-helpers.js';

// --- helpers ---
function tmpFile(name) {
  return path.join(process.env.ASM_DATA_DIR ?? os.tmpdir(), name);
}

/** Write a minimal MP4-like byte sequence for faststart tests. */
function writeMp4Atoms(file, order) {
  // Each atom: 4-byte size (8), 4-byte type name
  const atoms = order.map((type) => {
    const buf = Buffer.alloc(8);
    buf.writeUInt32BE(8, 0);
    buf.write(type.padEnd(4, ' ').slice(0, 4), 4, 'latin1');
    return buf;
  });
  fs.writeFileSync(file, Buffer.concat(atoms));
}

// --- checkFaststart ---
test('checkFaststart: moov before mdat → ok', () => {
  const f = tmpFile('faststart-ok.mp4');
  writeMp4Atoms(f, ['ftyp', 'moov', 'mdat']);
  const r = checkFaststart(f);
  assert.equal(r.ok, true);
  assert.match(r.detail, /faststart ok/);
});

test('checkFaststart: mdat before moov → fail', () => {
  const f = tmpFile('faststart-fail.mp4');
  writeMp4Atoms(f, ['ftyp', 'mdat', 'moov']);
  const r = checkFaststart(f);
  assert.equal(r.ok, false);
  assert.match(r.detail, /moov atom comes after mdat/);
});

test('checkFaststart: no mdat → ok (no moov found is treated as ok)', () => {
  const f = tmpFile('faststart-nomdat.mp4');
  writeMp4Atoms(f, ['ftyp', 'free']);
  const r = checkFaststart(f);
  assert.equal(r.ok, true);
});

// --- checkStreamDurations ---
test('checkStreamDurations: audio and video within 0.2 s → ok', () => {
  const probed = {
    streams: [
      { codec_type: 'video', duration: '100.00' },
      { codec_type: 'audio', duration: '100.10' },
    ],
  };
  const r = checkStreamDurations(probed);
  assert.equal(r.ok, true);
});

test('checkStreamDurations: audio off by 0.3 s → fail', () => {
  const probed = {
    streams: [
      { codec_type: 'video', duration: '100.00' },
      { codec_type: 'audio', duration: '100.30' },
    ],
  };
  const r = checkStreamDurations(probed);
  assert.equal(r.ok, false);
  assert.match(r.detail, /exceeds 0.20s/);
});

test('checkStreamDurations: missing stream → warn', () => {
  const r = checkStreamDurations({ streams: [{ codec_type: 'video', duration: '100' }] });
  assert.equal(r.ok, 'warn');
});

// --- checkSceneNarrations ---
test('checkSceneNarrations: all words spoken → ok', () => {
  const spec = {
    spoken: 'AI sochta hai aur likhta hai',
    package: { scenes: [{ id: 'sc1', narration: 'AI sochta hai' }] },
  };
  const r = checkSceneNarrations(spec);
  assert.equal(r.ok, true);
});

test('checkSceneNarrations: unspoken word → fail', () => {
  const spec = {
    spoken: 'AI sochta hai',
    package: { scenes: [{ id: 'sc1', narration: 'AI sochta hai aur likhta' }] },
  };
  const r = checkSceneNarrations(spec);
  assert.equal(r.ok, false);
  assert.match(r.detail, /never spoken/);
});

test('checkSceneNarrations: no spoken field → warn', () => {
  const spec = { package: { scenes: [{ id: 'sc1', narration: 'some text' }] } };
  const r = checkSceneNarrations(spec);
  assert.equal(r.ok, 'warn');
});

// --- checkInstagramHashtags ---
test('checkInstagramHashtags: 5 hashtags in list and caption → ok', () => {
  const spec = {
    package: {
      platforms: {
        instagram: {
          hashtags: ['#a', '#b', '#c', '#d', '#e'],
          caption: 'Caption #a #b #c #d #e',
        },
      },
    },
  };
  const r = checkInstagramHashtags(spec);
  assert.equal(r.ok, true);
});

test('checkInstagramHashtags: 6 hashtags in list → fail', () => {
  const spec = {
    package: {
      platforms: { instagram: { hashtags: ['#a', '#b', '#c', '#d', '#e', '#f'], caption: '#a #b #c #d #e #f' } },
    },
  };
  const r = checkInstagramHashtags(spec);
  assert.equal(r.ok, false);
  assert.match(r.detail, /6 entries/);
});

test('checkInstagramHashtags: 6 hashtags in caption → fail', () => {
  const spec = {
    package: {
      platforms: { instagram: { hashtags: ['#a'], caption: '#a #b #c #d #e #f' } },
    },
  };
  const r = checkInstagramHashtags(spec);
  assert.equal(r.ok, false);
  assert.match(r.detail, /6 hashtags/);
});

test('checkInstagramHashtags: no instagram platform → ok', () => {
  const r = checkInstagramHashtags({ package: { platforms: {} } });
  assert.equal(r.ok, true);
});

// --- checkYouTubeChapters ---
test('checkYouTubeChapters: 3 valid chapters from 0:00 → ok', () => {
  const spec = {
    package: {
      platforms: { youtube: { description: '0:00 Intro\n0:30 Part 2\n1:30 Part 3' } },
    },
  };
  const r = checkYouTubeChapters(spec, 200);
  assert.equal(r.ok, true);
  assert.match(r.detail, /3 valid chapters/);
});

test('checkYouTubeChapters: no chapters → ok', () => {
  const spec = { package: { platforms: { youtube: { description: 'No timestamps.' } } } };
  const r = checkYouTubeChapters(spec, 200);
  assert.equal(r.ok, true);
  assert.match(r.detail, /no chapter/);
});

test('checkYouTubeChapters: only 2 chapters → fail', () => {
  const spec = {
    package: { platforms: { youtube: { description: '0:00 A\n0:30 B' } } },
  };
  const r = checkYouTubeChapters(spec, 200);
  assert.equal(r.ok, false);
  assert.match(r.detail, /at least 3/);
});

test('checkYouTubeChapters: first chapter not 0:00 → fail', () => {
  const spec = {
    package: { platforms: { youtube: { description: '0:05 A\n0:30 B\n1:00 C' } } },
  };
  const r = checkYouTubeChapters(spec, 200);
  assert.equal(r.ok, false);
  assert.match(r.detail, /0:00/);
});

test('checkYouTubeChapters: chapters < 10s apart → fail', () => {
  const spec = {
    package: { platforms: { youtube: { description: '0:00 A\n0:05 B\n1:00 C' } } },
  };
  const r = checkYouTubeChapters(spec, 200);
  assert.equal(r.ok, false);
  assert.match(r.detail, /5s/);
});

test('checkYouTubeChapters: chapter past video end → fail', () => {
  const spec = {
    package: { platforms: { youtube: { description: '0:00 A\n0:30 B\n5:00 C' } } },
  };
  const r = checkYouTubeChapters(spec, 200); // 200 s, but 5:00 = 300 s
  assert.equal(r.ok, false);
  assert.match(r.detail, /beyond video duration/);
});

test('checkYouTubeChapters: H:MM:SS timestamps parsed correctly', () => {
  const spec = {
    package: {
      platforms: {
        youtube: { description: '0:00:00 Intro\n0:00:30 Part 2\n0:01:00 Part 3' },
      },
    },
  };
  const r = checkYouTubeChapters(spec, 200);
  assert.equal(r.ok, true);
});

// --- P08 C5: the clip the app makes of his own Paper drawing (a picture held, or a video cut) meets the same file guards as a finished reel ---
test('a clip made of his own Paper drawing has its index first (faststart ok) and no sound, which the stream check says as a warning and never a failure', real, async () => {
  for (const [name, source] of [['picture', { picture: true, path: await fixtureFile('png') }], ['video', { picture: false, path: await fixtureFile('clip') }]]) {
    const out = tmpFile(`paper-pick-${name}.mp4`);
    await makeMaster(source, out, { seconds: 1 });
    assert.equal(checkFaststart(out).ok, true, name);
    const streams = checkStreamDurations(await probeMp4(out));
    assert.equal(streams.ok, 'warn', `${name}: no audio stream to compare`);
    assert.notEqual(streams.ok, false, name);
  }
});
