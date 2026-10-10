// Caption word times for an avatar clip from a Whisper transcript (transcribe.mjs) of its narration.
//   node asr-words.mjs <sentences.json> <whisper.json> <out transcript-words.json>
// For each script sentence, the Whisper words whose middle falls inside the sentence are taken; when
// their count equals the script's word count, each script word gets the heard time (exact). Otherwise
// the sentence keeps words spread by length, marked `est` (estimated), so captions.match stays a
// manual check for those. Prints how many sentences were heard exactly.
import fs from 'node:fs';

const [sentFile, whisperFile, out] = process.argv.slice(2);
if (!out) {
  console.error('Usage: node asr-words.mjs <sentences.json> <whisper.json> <out.json>');
  process.exit(2);
}
/** Split heard words (K) into script.length (R <= K) consecutive groups, by letter share (DP). */
function groupWords(heardWords, script) {
  const K = heardWords.length;
  const R = script.length;
  const len = script.map((t) => t.replace(/[^\p{L}\p{N}]/gu, '').length + 1);
  const totalLen = len.reduce((a, b) => a + b, 0);
  const t0 = heardWords[0].s;
  const total = Math.max(heardWords.at(-1).e - t0, 1e-3);
  const share = (i, j) => (heardWords[j - 1].e - heardWords[i].s) / total; // words i..j-1
  // best[r][k]: cost of putting the first r script words on the first k heard words.
  const best = Array.from({ length: R + 1 }, () => new Array(K + 1).fill(Infinity));
  const from = Array.from({ length: R + 1 }, () => new Array(K + 1).fill(-1));
  best[0][0] = 0;
  for (let r = 1; r <= R; r += 1) {
    for (let k = r; k <= K - (R - r); k += 1) {
      for (let i = r - 1; i < k; i += 1) {
        const c = best[r - 1][i] + Math.abs(share(i, k) - len[r - 1] / totalLen);
        if (c < best[r][k]) {
          best[r][k] = c;
          from[r][k] = i;
        }
      }
    }
  }
  const groups = [];
  for (let r = R, k = K; r > 0; r -= 1) {
    const i = from[r][k];
    groups.unshift(heardWords.slice(i, k));
    k = i;
  }
  return groups;
}

const sentences = JSON.parse(fs.readFileSync(sentFile, 'utf8'));
const w = JSON.parse(fs.readFileSync(whisperFile, 'utf8'));
const heard = (w.hindi?.words ?? []).map((x) => ({ s: x.s, e: x.e, mid: (x.s + x.e) / 2 }));
const overlap = (h, s) => Math.max(0, Math.min(h.e, s.end) - Math.max(h.s, s.start));
const owner = (h) => sentences.reduce((best, s) => (overlap(h, s) > (best ? overlap(h, best) : 0) ? s : best), null);
const words = [];
let exact = 0;
let grouped = 0;
for (const s of sentences) {
  const script = s.roman.split(/\s+/).filter(Boolean);
  // A heard word belongs to the sentence it overlaps most (Whisper folds the pause before a
  // sentence into its first word); its start is clipped to the sentence start.
  const inside = heard
    .filter((h) => owner(h) === s)
    .map((h) => ({ ...h, s: Math.max(h.s, s.start) }));
  if (inside.length === script.length) {
    exact += 1;
    script.forEach((text, k) => words.push({ text, start: Number(inside[k].s.toFixed(3)), end: Number(Math.max(inside[k].e, inside[k].s + 0.05).toFixed(3)) }));
    continue;
  }
  // More heard words than script words ("Flash-Lite" heard as two): group consecutive heard words
  // so each group's share of the sentence time best matches its script word's share of letters.
  // The group edges are real heard word edges, but which heard words make up which script word is
  // a fit: those words carry `est`, so captions.match stays a manual check for them.
  if (inside.length > script.length) {
    const groups = groupWords(inside, script);
    grouped += 1;
    script.forEach((text, k) => {
      const g = groups[k];
      words.push({ text, start: Number(g[0].s.toFixed(3)), end: Number(Math.max(g.at(-1).e, g[0].s + 0.05).toFixed(3)), est: true });
    });
    continue;
  }
  const weights = script.map((t) => t.replace(/[^\p{L}\p{N}]/gu, '').length + 1);
  const sum = weights.reduce((a, b) => a + b, 0);
  let t = s.start;
  script.forEach((text, k) => {
    const d = ((s.end - s.start) * weights[k]) / sum;
    words.push({ text, start: Number(t.toFixed(3)), end: Number((t + d).toFixed(3)), est: true });
    t += d;
  });
}
fs.writeFileSync(out, `${JSON.stringify(words, null, 1)}\n`);
const est = words.filter((x) => x.est).length;
console.log(`${exact}/${sentences.length} sentences timed word for word, ${grouped} by grouping heard words; ${words.length} words, ${est} estimated → method ${est === 0 ? 'asr' : est === words.length ? 'estimated' : 'mixed'}`);
