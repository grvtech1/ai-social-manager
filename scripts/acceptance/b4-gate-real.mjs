// B4 gate report: the whole matrix on generated media (no recording, no live data: test/env.mjs makes a private temp
// data folder). Prints the measured sound of each extreme setting and saves one still per caption place and layout.
//   node scripts/acceptance/b4-gate-real.mjs <folder for the stills> [sound|captions]
import '../../test/env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpeg } from '../../src/media/ffmpeg.js';
import { captionFaults, captionFrame, LAYOUTS, PLACES, renderSound } from './b4-gate-lib.mjs';

const [out, only] = process.argv.slice(2);
if (!out) {
  console.error('Usage: node scripts/acceptance/b4-gate-real.mjs <folder for the stills> [sound|captions]');
  process.exit(2);
}

const extreme = { volumeDb: -6, mix: { musicDb: 6, voiceDb: -6 } };
const SOUND = {
  'default': {},
  'music off': { musicOn: false },
  'editor: music +6': { mix: { musicDb: 6 } },
  'editor: voice -6, music +6': { mix: { voiceDb: -6, musicDb: 6 } },
  'editor: voice +6, music -24': { mix: { voiceDb: 6, musicDb: -24 } },
  'Setup music -14': { volumeDb: -14 },
  'Setup music -6': { volumeDb: -6 },
  'Setup -6 + editor music +6 (0 asked)': { volumeDb: -6, mix: { musicDb: 6 } },
  'bed at -6 dBFS': { musicDbfs: -6 },
  'bed at -26 dBFS': { musicDbfs: -26 },
  'Setup -6 + editor extremes': extreme,
  'full-scale music bed, all extremes': { ...extreme, musicDbfs: -0.1 },
  'quiet take, clean-up on': { voiceDbfs: -31 },
  'quiet take, clean-up off': { voiceDbfs: -31, cleanup: false },
  'very quiet take, clean-up off': { voiceDbfs: -40, cleanup: false },
  'clipped full-scale take, voice +6, sfx': { voiceDbfs: 0, voiceShape: 'square', mix: { voiceDb: 6 }, sfx: true },
  'peaky take, music off, clean-up off': { voiceShape: 'peaky', musicOn: false, cleanup: false },
};

const soundPass = (r, c) => Math.abs(r.lufs + 14) <= 0.5 && r.truePeak <= -1 && r.clipped === 0 && (c.musicOn === false || r.over >= 6);

if (only !== 'captions') {
  for (const [name, c] of Object.entries(SOUND)) {
    const r = await renderSound(c);
    const music = c.musicOn === false ? `music ${r.musicUnder} dBFS` : `music ${r.musicUnder} / ${r.musicPause} dBFS (speech / pause), duck ${r.duck} dB, voice over music ${r.over} dB`;
    console.log(`${soundPass(r, c) ? 'PASS' : 'FAIL'}  ${name}: ${r.lufs} LUFS, ${r.truePeak} dBTP, ${r.clipped} clipped, ${music}`);
  }
}

if (only !== 'sound') {
  fs.mkdirSync(out, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b4-stills-'));
  try {
    for (const layout of Object.keys(LAYOUTS)) {
      for (const place of PLACES) {
        const frame = await captionFrame(dir, { layout, place });
        const faults = captionFaults(frame);
        const { left, top, right, bottom } = frame.box;
        console.log(`${faults.length ? 'FAIL' : 'PASS'}  ${layout} / ${place}: box x ${left}-${right}, y ${top}-${bottom}${frame.headerHeight ? `, header ${frame.headerHeight}` : ''}${faults.length ? `: ${faults.join('; ')}` : ''}`);
        fs.writeFileSync(path.join(dir, 'still.rgb'), frame.pixels);
        await ffmpeg(['-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '1080x1920', '-i', path.join(dir, 'still.rgb'), '-vf', 'scale=540:960', '-frames:v', '1', path.resolve(out, `${layout}-${place}.png`)]);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
