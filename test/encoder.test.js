// The encoder of the join and of the last pass (media/encoder.js): x264 unless the chip is asked for and works, the same
// pass again with x264 when the chip fails, and BT.709 said in all three colour tags.
import './helpers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { defaultSettings } from '../src/core/settings.js';
import { keySettings } from '../src/content/editor-window-preview.js';
import { cachedClip } from '../src/media/clip-cache.js';
import { BT709, joinArgs, lastPassArgs, withEncoder } from '../src/media/encoder.js';
import { ffmpeg, probe } from '../src/media/ffmpeg.js';
import { renderSettings } from '../src/media/render.js';
import { assertBt709, folder, skip } from './colour-helpers.js';

const value = (args, name) => args[args.indexOf(name) + 1];
const works = async () => true;
const chipAsked = () => {
  const settings = defaultSettings();
  return { ...settings, hardware: { ...settings.hardware, encoder: 'auto' } };
};

test('the arguments: the last pass of the chip always with a bitrate, both with room up to 16 Mbit/s', () => {
  const chip = lastPassArgs('chip', { preset: 'medium', crf: 18 });
  assert.equal(value(chip, '-c:v'), 'h264_qsv');
  assert.equal(value(chip, '-b:v'), '10M', 'without it the chip takes another way of rating');
  assert.equal(value(chip, '-global_quality'), '18');
  const plain = lastPassArgs('x264', { preset: 'medium', crf: 18 });
  assert.deepEqual([value(plain, '-c:v'), value(plain, '-preset'), value(plain, '-crf')], ['libx264', 'medium', '18']);
  for (const args of [chip, plain]) assert.deepEqual([value(args, '-maxrate'), value(args, '-bufsize')], ['16M', '32M']);
  assert.equal(value(joinArgs('chip', { preset: 'veryfast', crf: 17 }), '-global_quality'), '14');
  assert.deepEqual(joinArgs('x264', { preset: 'veryfast', crf: 17 }).slice(0, 6), ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17']);
});

test('the chip is off until it is switched on', async () => {
  assert.equal(defaultSettings().hardware.encoder, 'x264');
  const used = [];
  await withEncoder('x264', async (encoder) => used.push(encoder), { works: () => assert.fail('the chip is not even asked about') });
  await withEncoder(undefined, async (encoder) => used.push(encoder), { works });
  assert.deepEqual(used, ['x264', 'x264']);
});

test('the chip in the settings makes another render; without it a render keeps the fingerprint it had', () => {
  assert.equal('encoder' in renderSettings(defaultSettings(), null), false);
  assert.equal(renderSettings(chipAsked(), null).encoder, 'auto');
});

test('a section preview keeps the key it had while the chip is not asked for', () => {
  assert.equal('encoder' in keySettings(defaultSettings()).hardware, false);
  assert.equal(keySettings(chipAsked()).hardware.encoder, 'auto');
});

test('a chip that does not work, or fails later, gives the same pass with x264 and one line in the log', { skip }, async (t) => {
  const out = path.join(folder(t), 'made.mp4');
  const lines = [];
  const used = [];
  const pass = async (encoder) => {
    used.push(encoder);
    // the chip breaks off with a file half written
    if (encoder === 'chip') {
      fs.writeFileSync(out, 'half a file');
      throw new Error('the chip gave up');
    }
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30', '-frames:v', '15', ...lastPassArgs(encoder, { preset: 'ultrafast', crf: 23 }), out]);
  };
  await withEncoder('auto', pass, { works, log: (line) => lines.push(line) });
  assert.deepEqual(used, ['chip', 'x264']);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /x264/);
  const stream = (await probe(out)).streams[0];
  assert.deepEqual([stream.codec_name, Number(stream.nb_frames)], ['h264', 15]);

  used.length = 0;
  lines.length = 0;
  await withEncoder('auto', pass, { works: async () => false, log: (line) => lines.push(line) });
  assert.deepEqual(used, ['x264']);
  assert.equal(lines.length, 1);
});

test('the tag says BT.709 three times also when the pictures came in tagged otherwise', { skip }, async (t) => {
  const out = path.join(folder(t), 'tagged.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30', '-frames:v', '5',
    '-vf', `format=yuv420p,setparams=colorspace=smpte170m:color_primaries=bt470bg:color_trc=smpte170m,${BT709}`,
    ...lastPassArgs('x264', { preset: 'ultrafast', crf: 23 }), out]);
  await assertBt709(out);
});

test('a drawn page or motion clip kept from before the colours were converted is drawn again', async (t) => {
  const file = path.join(folder(t), 'clip.mp4');
  const inputs = { kind: 'page', spec: 'kept-before', v: 1 };
  // kept as it was: under the key of the inputs alone
  const before = crypto.createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
  fs.mkdirSync(path.join(paths.media, 'clip-cache'), { recursive: true });
  fs.writeFileSync(path.join(paths.media, 'clip-cache', `${before}.mp4`), 'old pictures');
  fs.writeFileSync(path.join(paths.media, 'clip-cache', `${before}.mp4.json`), '{}');
  const made = await cachedClip({ inputs, file, make: async () => { fs.writeFileSync(file, 'new pictures'); return { file }; } });
  assert.equal(made.cached, undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), 'new pictures');
});
