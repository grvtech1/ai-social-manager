// Made-up videos with drawn pictures for v5-seen-browser.test.js: each video is a 9:16 clip of three 8 s points, and every point
// is its own drawing (a made-up speaker, or a made-up card), so the two prints of a finding can be told apart. Not a test file.
import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../src/config.js';
import { ffmpeg } from '../src/media/ffmpeg.js';
import { svgToPngAsync } from '../src/media/slides.js';
import { sha256File } from '../src/core/util.js';

const text = (y, words, size, fill = '#16140F', weight = 900) => `<text x="270" y="${y}" font-family="Inter, Arial" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle">${words}</text>`;

/** A made-up speaker under the first line on screen. */
export const speaker = (line, wall, shirt) => `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960"><rect width="540" height="960" fill="${wall}"/>
  <rect x="36" y="80" width="468" height="150" fill="#FFFDF6"/>${line.map((words, i) => text(150 + i * 58, words, 46)).join('')}
  <circle cx="270" cy="480" r="118" fill="#B9825C"/><path d="M60 960 C 70 700 160 620 270 620 C 380 620 470 700 480 960 Z" fill="${shirt}"/>
  <path d="M150 460 C 150 330 390 330 390 460 C 350 400 190 400 150 460 Z" fill="#2E2A20"/></svg>`;

/** A made-up card: a big word and a line under it. */
export const card = (big, under, paper, ink = '#16140F') => `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960"><rect width="540" height="960" fill="${paper}"/>
  <rect x="54" y="300" width="432" height="330" fill="#FFFDF6"/>${text(450, big, 96, ink)}${text(560, under, 38, '#5F5948', 700)}</svg>`;

/** A made-up screen recording: rows of a settings list. */
export const screen = (title, tint) => `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960"><rect width="540" height="960" fill="${tint}"/>${text(130, title, 52)}
  ${[0, 1, 2, 3, 4].map((i) => `<rect x="40" y="${200 + i * 130}" width="460" height="104" fill="#FFFDF6"/><rect x="66" y="${236 + i * 130}" width="${220 + (i % 3) * 60}" height="30" fill="#CDC2A8"/><circle cx="450" cy="${252 + i * 130}" r="24" fill="#0E682F"/>`).join('')}</svg>`;

/** Writes the three drawings as one clip at <media>/<id>/rnd_<id>/final.mp4 and answers { file, sha }. */
export async function drawnClip(id, drawings) {
  const dir = path.join(paths.media, id, `rnd_${id}`);
  fs.mkdirSync(dir, { recursive: true });
  const inputs = [];
  for (const [i, svg] of drawings.entries()) {
    const png = path.join(dir, `point${i}.png`);
    fs.writeFileSync(png, await svgToPngAsync(svg));
    inputs.push('-loop', '1', '-framerate', '4', '-t', '8', '-i', png);
  }
  const file = path.join(dir, 'final.mp4');
  await ffmpeg(['-v', 'error', ...inputs, '-filter_complex', `concat=n=${drawings.length}:v=1:a=0`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-metadata', `comment=${id}`, file], { timeoutMs: 60_000 }); // the same drawings are not the same film: one that is on YouTube already stops a post
  return { file, sha: await sha256File(file) };
}
