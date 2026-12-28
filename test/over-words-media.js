// Drawn files for "Show something real over the words", good enough to look at: a web page that is scrolled (a wide screen
// recording), sprouts that grow (a 9:16 clip), a list on paper and seed packets (pictures), and the talk they belong to.
// Everything is made up and drawn here: no person, no real page.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ffmpeg, runBinary } from '../src/media/ffmpeg.js';
import { PAGE_TALL, capturePage } from '../src/media/page-capture.js';
import { svgToPng } from '../src/media/slides.js';
import { scanOf } from './room-fixture.js';

const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const rect = (x, y, w, h, fill, r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const text = (x, y, size, words, fill = '#16140F', more = 'font-weight="700"') => `<text x="${x}" y="${y}" font-family="Inter" font-size="${size}" fill="${fill}" ${more}>${words}</text>`;

/** The page of a garden planner, 1280 wide and three screens long. */
function plannerPage() {
  const beds = [['Bed 1', 'Tomatoes and basil', '#C0342B', 82], ['Bed 2', 'Peas along the fence', '#2F7D4F', 64], ['Bed 3', 'Carrots', '#E08A1E', 47], ['Bed 4', 'Lettuce in the shade', '#7FAE3B', 91], ['Bed 5', 'Pumpkins', '#D9691E', 28], ['Bed 6', 'Beans on poles', '#3B7A8C', 73]];
  const card = ([name, what, colour, percent], i) => {
    const [x, y] = [80 + (i % 2) * 570, 300 + Math.floor(i / 2) * 330];
    return `${rect(x, y, 540, 300, '#FFFFFF', 14)}${rect(x, y, 540, 120, colour, 14)}${rect(x, y + 60, 540, 60, colour)}${text(x + 28, y + 76, 44, name, '#FFFFFF')}${text(x + 28, y + 174, 30, what)}${rect(x + 28, y + 212, 484, 18, '#E8E4D8', 9)}${rect(x + 28, y + 212, 4.84 * percent, 18, colour, 9)}${text(x + 28, y + 268, 24, `${percent} of 100 plants are up`, '#5F5948', '')}`;
  };
  const bars = [30, 44, 60, 58, 75, 88, 96].map((v, i) => `${rect(140 + i * 150, 1960 - v * 4, 90, v * 4, i === 6 ? '#2F7D4F' : '#B9D3BF', 6)}${text(160 + i * 150, 2010, 24, `W${i + 1}`, '#5F5948', '')}`).join('');
  return svg(1280, 2160, `${rect(0, 0, 1280, 2160, '#F3F1E7')}${rect(0, 0, 1280, 88, '#22402F')}${text(80, 57, 32, 'Garden planner', '#FFFFFF')}${text(980, 56, 24, 'Beds    Water    Seeds', '#CFE3D5', '')}${text(80, 200, 56, 'My garden this spring')}${text(80, 250, 28, 'Six beds, one list, ten minutes a day', '#5F5948', '')}${beds.map(card).join('')}${text(80, 1430, 44, 'Plants that are up')}${rect(80, 1470, 1120, 580, '#FFFFFF', 14)}${bars}`);
}
const cursor = () => svg(40, 56, '<path d="M4 4 L4 44 L14 35 L21 51 L28 48 L21 32 L34 31 Z" fill="#16140F" stroke="#FFFFFF" stroke-width="3"/>');

const sky = () => svg(720, 1280, `${rect(0, 0, 720, 1280, '#BFE0EC')}<circle cx="560" cy="210" r="84" fill="#FFE07A"/><path d="M0 760 Q180 620 380 730 T720 680 V1280 H0 Z" fill="#8DBB79"/><path d="M0 860 Q240 760 460 850 T720 820 V1280 H0 Z" fill="#6FA35F"/>`);
const cloud = () => svg(300, 130, '<g fill="#FFFFFF"><circle cx="80" cy="80" r="46"/><circle cx="150" cy="56" r="54"/><circle cx="222" cy="82" r="44"/><rect x="70" y="80" width="160" height="46" rx="23"/></g>');
const sprouts = () => svg(720, 620, [90, 250, 400, 560].map((x, i) => { const h = 380 + (i % 2) * 90; return `<path d="M${x} 620 Q${x - 14} ${620 - h / 2} ${x} ${620 - h}" stroke="#3F7F3A" stroke-width="16" fill="none"/><path d="M${x} ${620 - h} q-88 -34 -104 24 q58 34 104 -24 Z" fill="#5FAE4E"/><path d="M${x} ${620 - h} q90 -48 112 10 q-54 46 -112 -10 Z" fill="#74C162"/><path d="M${x - 6} ${620 - h * 0.55} q-70 -22 -84 22 q48 26 84 -22 Z" fill="#5FAE4E"/>`; }).join(''));
const soil = () => svg(720, 300, `<path d="M0 40 Q60 6 120 36 T240 34 T360 38 T480 30 T600 38 T720 32 V300 H0 Z" fill="#6B452B"/>${Array.from({ length: 26 }, (_, i) => `<circle cx="${(i * 97) % 720}" cy="${90 + ((i * 53) % 180)}" r="${5 + (i % 4) * 2}" fill="#563520"/>`).join('')}`);

function sowingList() {
  const rows = ['Peas, 4 cm deep', 'Carrots, thin rows', 'Lettuce, every 2 weeks', 'Beans, after the frost', 'Basil, on the window', 'Pumpkins, last of all'];
  const line = (words, i) => `<path d="M110 ${470 + i * 150} H790" stroke="#C9BFA4" stroke-width="3"/><rect x="118" y="${392 + i * 150}" width="46" height="46" fill="none" stroke="#1F2A5C" stroke-width="5"/>${i < 2 ? `<path d="M124 ${414 + i * 150} l14 16 l28 -40" fill="none" stroke="#C0342B" stroke-width="8"/>` : ''}<text x="196" y="${436 + i * 150}" font-family="Instrument Serif" font-style="italic" font-size="68" fill="#1F2A5C">${words}</text>`;
  return svg(900, 1400, `${rect(0, 0, 900, 1400, '#FBF6E8')}${rect(0, 0, 900, 1400, '#FFFDF6')}${text(110, 210, 92, 'Sow this week', '#16140F', 'font-weight="900"')}${text(114, 280, 36, 'week 12, dry and mild', '#5F5948', '')}${rows.map(line).join('')}`);
}
function seedPackets() {
  const packet = (x, y, turn, colour, name) => `<g transform="rotate(${turn} ${x + 190} ${y + 270})">${rect(x + 10, y + 14, 380, 540, 'rgba(60,42,14,.25)', 6)}${rect(x, y, 380, 540, '#FFFDF6', 6)}${rect(x + 24, y + 24, 332, 330, colour, 4)}<circle cx="${x + 190}" cy="${y + 190}" r="104" fill="rgba(255,255,255,.35)"/><circle cx="${x + 190}" cy="${y + 190}" r="62" fill="rgba(255,255,255,.55)"/>${text(x + 30, y + 430, 50, name)}${text(x + 30, y + 484, 28, 'about 60 seeds', '#5F5948', '')}</g>`;
  return svg(1600, 1000, `${rect(0, 0, 1600, 1000, '#B98E5F')}${Array.from({ length: 11 }, (_, i) => rect(0, i * 96, 1600, 4, '#A67B4D')).join('')}${packet(140, 210, -7, '#C0342B', 'Tomato')}${packet(610, 240, 3, '#2F7D4F', 'Pea')}${packet(1070, 200, 8, '#E08A1E', 'Carrot')}`);
}

const FLAGS = ['-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', '30'];

/** Draws them into `dir`: { planner, sprouts, shortleaf, list, packets } with { file, seconds } each. */
export async function gardenFiles(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const png = (name, drawing) => { const file = path.join(dir, name); fs.writeFileSync(file, svgToPng(drawing)); return file; };
  const page = png('page.png', plannerPage());
  const pointer = png('cursor.png', cursor());
  const planner = path.join(dir, 'garden planner.mp4');
  await ffmpeg(['-loop', '1', '-framerate', '30', '-t', '14', '-i', page, '-loop', '1', '-framerate', '30', '-t', '14', '-i', pointer, '-filter_complex',
    "[0:v]crop=1280:720:0:'clip((t-1.5)*150,0,1440)'[p];[p][1:v]overlay='820+180*sin(t*0.7)':'420+130*cos(t*0.9)'[v]", '-map', '[v]', ...FLAGS, planner]);
  const layers = [png('sky.png', sky()), png('cloud.png', cloud()), png('plants.png', sprouts()), png('soil.png', soil())];
  const grown = path.join(dir, 'sprouts.mp4');
  await ffmpeg([...layers.flatMap((f) => ['-loop', '1', '-framerate', '30', '-t', '9', '-i', f]), '-filter_complex',
    "[0:v][1:v]overlay='-120+t*46':170[a];[a][2:v]overlay=0:'1060-520*min(1,t/8)'[b];[b][3:v]overlay=0:980[v]", '-map', '[v]', ...FLAGS, grown]);
  const short = path.join(dir, 'first leaf.mp4');
  await ffmpeg(['-ss', '3', '-i', grown, '-t', '1.5', ...FLAGS, short]);
  return Object.freeze({
    planner: { file: planner, seconds: 14 }, sprouts: { file: grown, seconds: 9 }, shortleaf: { file: short, seconds: 1.5 },
    list: { file: png('sowing list.png', sowingList()), seconds: null }, packets: { file: png('seed packets.png', seedPackets()), seconds: null },
  });
}

/** What the drawn presenter says: [[sentence, pause after it]] for wordsOf of editor-ai-pass-helpers.js. */
export const GARDEN_TALK = Object.freeze([
  ['Every spring I plan my small garden on one page.', 0.5],
  ['This page shows each bed and what grows in it.', 0.5],
  ['The list on my wall says what to sow this week.', 0.5],
  ['Then I only wait and the first leaves come up.', 0.5],
  ['In the end it needs ten minutes a day.', 0.5],
].map(Object.freeze));

const SPEAK = `param([string]$Say, [string]$Wav, [string]$Words)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Male, [System.Speech.Synthesis.VoiceAge]::Adult, 0, [System.Globalization.CultureInfo]'en-US')
$voice.SetOutputToWaveFile($Wav, (New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)))
$heard = New-Object System.Collections.ArrayList
$voice.add_SpeakProgress({ param($from, $e) [void]$heard.Add(('{0}|{1}|{2}' -f $e.CharacterPosition, $e.CharacterCount, $e.AudioPosition.TotalSeconds.ToString([System.Globalization.CultureInfo]::InvariantCulture))) })
$voice.Speak([System.IO.File]::ReadAllText($Say))
$voice.Dispose()
[System.IO.File]::WriteAllLines($Words, [string[]]$heard)
`;
/** The talk said by the voice that comes with Windows: { wav, words: [{ text, start, end }], seconds }. */
export async function spokenTalk(dir, talk = GARDEN_TALK) {
  const [script, say, wav, list] = ['speak.ps1', 'say.txt', 'talk.wav', 'words.txt'].map((name) => path.join(dir, name));
  fs.mkdirSync(dir, { recursive: true });
  const text = talk.map(([sentence]) => sentence).join('\n');
  fs.writeFileSync(script, SPEAK);
  fs.writeFileSync(say, text);
  await runBinary('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Say', say, '-Wav', wav, '-Words', list]);
  const sound = fs.readFileSync(wav);
  const seconds = (sound.length - 46) / sound.readUInt32LE(28); // the bytes of one second stand in the head of the file; at 16 kHz the voice tells the times of its words rightly
  const starts = fs.readFileSync(list, 'utf8').split(/\r?\n/).filter(Boolean).map((row) => { const [at, count, t] = row.split('|').map(Number); return { at, count, t }; });
  const words = [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: starts.find((s) => s.at >= m.index && s.at < m.index + m[0].length)?.t }));
  const r3 = (t) => Math.round(t * 1000) / 1000;
  return { wav, seconds, words: words.map((w, i) => ({ text: w.text, start: r3(w.start), end: r3(Math.min(w.start + 0.08 + w.text.length * 0.075, words[i + 1]?.start ?? seconds)) })) };
}

const pot = (x, y, size, colour, leaf) => `<g transform="translate(${x} ${y}) scale(${size})">${rect(0, 0, 86, 74, colour, 6)}<path d="M43 0 q-46 -70 -8 -120 q40 44 8 120 Z" fill="${leaf}"/><path d="M43 0 q52 -58 66 -96 q-60 10 -66 96 Z" fill="${leaf}"/></g>`;
const wall = () => svg(540, 960, `${rect(0, 0, 540, 960, '#EFE6D0')}${rect(0, 196, 540, 11, '#8A7A58')}${pot(36, 140, 0.75, '#C0342B', '#4F8F4A')}${pot(150, 140, 0.75, '#1F2A5C', '#6FA35F')}${pot(410, 140, 0.75, '#E08A1E', '#4F8F4A')}`);
const table = () => svg(540, 960, `${rect(0, 700, 540, 260, '#C49A6C')}${rect(0, 700, 540, 14, '#DDB88A')}<path d="M0 790 H540 M0 880 H540" stroke="#B4895B" stroke-width="3"/><g transform="rotate(-5 160 800)">${rect(64, 752, 190, 122, '#FBF6E8', 4)}<path d="M84 782 H232 M84 806 H232 M84 830 H190" stroke="#C9BFA4" stroke-width="4"/></g>${pot(396, 724, 1, '#C0342B', '#4F8F4A')}`);

/** Where the head of that drawing is, as the app's own measuring writes it down (takes-job.js scanTakeFaces). */
export const presenterScan = (seconds) => scanOf({ hair: 558, face: 768, seconds });

/** His recording, drawn: the cartoon presenter of the app at a table, his face where the app expects one (settings.presenter.focusY), with a quiet tone in place of a voice, or with `voice` (a sound file). */
export async function presenterTake(file, seconds, { voice = null } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const parts = [['wall.png', wall()], ['table.png', table()]].map(([name, drawing]) => { const at = path.join(path.dirname(file), name); fs.writeFileSync(at, svgToPng(drawing)); return at; });
  await ffmpeg([...parts.flatMap((at) => ['-loop', '1', '-framerate', '30', '-t', String(seconds), '-i', at]), '-i', path.resolve('public/v5/look/me.webp'), ...(voice ? ['-i', voice] : ['-f', 'lavfi', '-i', `sine=frequency=170:duration=${seconds},volume=0.4,tremolo=f=3:d=0.8`]),
    '-filter_complex', '[2:v]scale=700:-2[me];[0:v][me]overlay=-80:207+5*sin(2.6*t):eval=frame[him];[him][1:v]overlay=0:0,format=yuv420p[v]', '-map', '[v]', '-map', '3:a', ...(voice ? ['-af', 'apad'] : []), '-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-c:a', 'aac', file]);
  for (const at of parts) fs.rmSync(at);
  return file;
}

/** A made-up web page about seeds, taken by the app's own capture in the shape of the video: its file. Needs a browser. */
export async function seedPage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const [source, out] = [path.join(dir, 'seeds.html'), path.join(dir, 'seeds.png')];
  const row = (name, when, colour) => `<li><i style="background:${colour}"></i><b>${name}</b><span>${when}</span></li>`;
  fs.writeFileSync(source, `<!doctype html><html><head><meta charset="utf-8"><title>When to sow</title><style>
    body { margin: 0; background: #fff; color: #1d2a1c; font: 18px/1.5 Inter, Arial, sans-serif }
    header { padding: 16px 24px; background: #2f7d4f; color: #fff; font-weight: 700 } main { padding: 24px } h1 { margin: 0 0 12px; font-size: 36px; line-height: 1.15 }
    ul { margin: 20px 0; padding: 0; list-style: none } li { display: grid; grid-template-columns: 34px 1fr auto; align-items: center; padding: 13px 0; border-bottom: 1px solid #d9e2d5 } i { width: 20px; height: 20px; border-radius: 50% } p { margin: 0 0 14px }
  </style></head><body><header>The Seed Table</header><main><h1>When to sow what</h1><p>Six plants for a small garden, and the week each one likes best.</p>
    <ul>${row('Peas', 'First week of March', '#7fae3b')}${row('Carrots', 'Third week of March', '#e08a1e')}${row('Lettuce', 'First week of April', '#a7c957')}${row('Tomatoes', 'Indoors, from March', '#c0342b')}${row('Beans', 'Middle of May', '#3b7a8c')}${row('Pumpkins', 'End of May', '#d9691e')}</ul>
    <h2>Before you start</h2><p>Loosen the soil as deep as your hand. Water the row, not the leaves. Write the date on a stick beside it.</p><p>If a night is still cold, lay an old sheet over the bed until morning.</p><p>Seeds from last year grow too. Put ten on wet paper and count how many open.</p></main></body></html>`);
  await capturePage({ url: pathToFileURL(source).href, out, ...PAGE_TALL, verifyUrl: async () => {}, allowFile: true });
  return out;
}
