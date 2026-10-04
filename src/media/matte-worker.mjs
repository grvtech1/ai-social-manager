// Portrait matting (MODNet, Apache-2.0) for a whole clip, run in a child process so the model's
// memory is released afterwards. Input: JSON on stdin
//   { cacheDir, model, ffmpeg, video, out, width, height, fps }
// Frames are decoded at `fps` and `width`×`height` (multiples of 32), each gets a matte (0 =
// background, 255 = you), and the mattes are written losslessly to `out` (FFV1, gray).
// Output: one JSON line per event on stdout: loaded / progress / done / error. `done` also
// reports the average brightness (0-255) of you and of the room behind you, and your
// shadow / mid-tone / highlight levels (5th, 50th and 95th percentile).
import { spawn } from 'node:child_process';
import { env, AutoModel, Tensor } from '@huggingface/transformers';

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return JSON.parse(data);
}

const say = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

function exited(child, name) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${name} exited with ${code}: ${stderr.split('\n').filter(Boolean).slice(-3).join(' | ')}`))));
  });
}

try {
  const input = await readStdin();
  env.cacheDir = input.cacheDir;
  env.allowRemoteModels = process.env.ASM_NO_MODEL_DOWNLOADS !== '1';
  const t0 = Date.now();
  // A cloud machine with a GPU sets ASM_MATTE_DEVICE=cuda; if the GPU cannot start, the CPU still does the job.
  const wantGpu = process.env.ASM_MATTE_DEVICE === 'cuda';
  let device = wantGpu ? 'cuda' : 'cpu';
  let model;
  try {
    model = await AutoModel.from_pretrained(input.model, { dtype: 'fp32', device });
  } catch (err) {
    if (!wantGpu) throw err;
    say({ event: 'gpu_unavailable', message: String(err?.message ?? err).slice(0, 300) });
    device = 'cpu';
    model = await AutoModel.from_pretrained(input.model, { dtype: 'fp32', device });
  }
  say({ event: 'loaded', ms: Date.now() - t0, device });

  const { width: w, height: h, fps } = input;
  const frameBytes = w * h * 3;
  // `prefilter` (optional, a YUV filter such as haze removal) is applied to the small frames the model sees.
  // It is spliced into the filter chain, so it must be a filter (it starts with the filter's name).
  if (input.prefilter != null && (typeof input.prefilter !== 'string' || !/^[a-z]/.test(input.prefilter))) throw new Error('prefilter must be an FFmpeg filter string');
  const pre = input.prefilter ? `:out_color_matrix=bt709:out_range=tv,format=yuv444p,${input.prefilter}` : '';
  const decoder = spawn(input.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-i', input.video, '-vf', `fps=${fps},scale=${w}:${h}:flags=area${pre},format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const encoder = spawn(input.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0', '-c:v', 'ffv1', input.out], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  const decoded = exited(decoder, 'decoder');
  const encoded = exited(encoder, 'encoder');

  const pixels = new Float32Array(3 * w * h);
  const gray = Buffer.alloc(w * h);
  let pending = Buffer.alloc(0);
  let frames = 0;
  const light = { you: { sum: 0, n: 0 }, room: { sum: 0, n: 0 } };
  const mean = (s) => (s.n ? Math.round(s.sum / s.n) : null);
  // Your tones (shadows, mid-tones, highlights): the compositor grades you towards the studio's light from these.
  const tones = new Uint32Array(256);
  const toneAt = (q) => {
    const want = light.you.n * q;
    let seen = 0;
    for (let v = 0; v < 256; v += 1) {
      seen += tones[v];
      if (seen >= want) return v;
    }
    return 255;
  };
  const matteOne = async (rgb) => {
    // MODNet input: CHW, normalised to [-1, 1].
    for (let i = 0; i < w * h; i += 1) {
      pixels[i] = rgb[i * 3] / 127.5 - 1;
      pixels[w * h + i] = rgb[i * 3 + 1] / 127.5 - 1;
      pixels[2 * w * h + i] = rgb[i * 3 + 2] / 127.5 - 1;
    }
    const { output } = await model({ input: new Tensor('float32', pixels, [1, 3, h, w]) });
    for (let i = 0; i < gray.length; i += 1) gray[i] = Math.max(0, Math.min(255, Math.round(output.data[i] * 255)));
    // Every 5th frame: how bright you are and how bright the room behind you is (a bright
    // wall leaves a light rim on the cut-out, so the compositor then trims the edge harder).
    if (frames % 5 === 0) {
      for (let i = 0; i < gray.length; i += 1) {
        if (gray[i] > 25 && gray[i] < 230) continue;
        const luma = 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
        const side = gray[i] >= 230 ? light.you : light.room;
        side.sum += luma;
        side.n += 1;
        if (side === light.you) tones[Math.min(255, Math.round(luma))] += 1;
      }
    }
    if (!encoder.stdin.write(gray)) await new Promise((r) => encoder.stdin.once('drain', r));
    frames += 1;
    if (frames % 30 === 0) say({ event: 'progress', frames });
  };
  // Pause the decoder while a frame is being matted (the model is the slow part).
  for await (const chunk of decoder.stdout) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= frameBytes) {
      await matteOne(pending.subarray(0, frameBytes));
      pending = pending.subarray(frameBytes);
    }
  }
  encoder.stdin.end();
  await decoded;
  await encoded;
  const youTones = light.you.n ? { shadows: toneAt(0.05), mids: toneAt(0.5), highlights: toneAt(0.95) } : null;
  say({ event: 'done', frames, ms: Date.now() - t0, youLuma: mean(light.you), roomLuma: mean(light.room), youTones });
  process.exit(0);
} catch (err) {
  say({ event: 'error', message: String(err?.message ?? err).slice(0, 500) });
  process.exit(1);
}
