// Match the script's words to what was actually said (Whisper words with times), so scenes
// and captions follow your real voice. Dynamic programming over normalised tokens with a fuzzy
// match (small spelling differences, numbers, "AI" vs "A.I."); unmatched script words get times
// interpolated between their matched neighbours.

const words = (t) => String(t).split(/\s+/).filter(Boolean);

// Whisper writes most numbers as digits; scripts often spell them out.
export const NUMBER_WORDS = Object.fromEntries([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
].map((w, i) => [w, String(i)]).concat([['thirty', '30'], ['forty', '40'], ['fifty', '50'], ['sixty', '60'], ['seventy', '70'], ['eighty', '80'], ['ninety', '90'], ['hundred', '100']]));

export function normToken(t) {
  const n = String(t).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}%]+/gu, '');
  return NUMBER_WORDS[n] ?? n;
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return dp[a.length][b.length];
}

/** Two words as compared: the same, one the start of the other (4+ letters), or one or two letters apart. */
export function similar(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  return a.length >= 4 && editDistance(a, b) <= (a.length >= 8 ? 2 : 1);
}

/**
 * Align script tokens to spoken words.
 * @param scriptScenes [{ narration }]
 * @param spoken [{ text, start, end }]
 * @param duration total audio seconds
 * @returns {{ scenes: [{ start, end, words: [{ text, start, end }] }], coverage }}
 */
export function alignScript(scriptScenes, spoken, duration) {
  // `first`: the token opens a sentence, so its capital letter is positional, not a name.
  const tokens = scriptScenes.flatMap((s, si) => words(s.narration).map((text, k, all) => ({ text, si, n: normToken(text), first: k === 0 || /[.!?…]["'’)\]]*$/.test(all[k - 1]) })));
  const said = spoken.map((w) => ({ ...w, n: normToken(w.text) })).filter((w) => w.n && Number.isFinite(w.start));
  const T = tokens.length;
  const S = said.length;
  // LCS-style DP (match = +2, skip = 0) — O(T·S), fine for short videos (~150 × 150).
  const score = Array.from({ length: T + 1 }, () => new Int32Array(S + 1));
  for (let i = T - 1; i >= 0; i -= 1) {
    for (let j = S - 1; j >= 0; j -= 1) {
      const m = similar(tokens[i].n, said[j].n) ? 2 + score[i + 1][j + 1] : -1;
      score[i][j] = Math.max(m, score[i + 1][j], score[i][j + 1]);
    }
  }
  const time = new Array(T).fill(null);
  const scriptOf = new Array(S).fill(-1);
  for (let i = 0, j = 0; i < T && j < S;) {
    if (similar(tokens[i].n, said[j].n) && score[i][j] === 2 + score[i + 1][j + 1]) {
      time[i] = { start: said[j].start, end: Number.isFinite(said[j].end) ? said[j].end : said[j].start + 0.3 };
      scriptOf[j] = i;
      i += 1;
      j += 1;
    } else if (score[i + 1][j] >= score[i][j + 1]) i += 1;
    else j += 1;
  }
  const matched = time.filter(Boolean).length;
  // Interpolate unmatched tokens between their matched neighbours, weighted by length.
  const filled = time.slice();
  let i = 0;
  while (i < T) {
    if (filled[i]) {
      i += 1;
      continue;
    }
    let k = i;
    while (k < T && !filled[k]) k += 1;
    const from = i === 0 ? 0 : filled[i - 1].end;
    const to = k < T ? filled[k].start : Math.max(from, duration);
    const weights = tokens.slice(i, k).map((t) => t.text.length + 2);
    const sum = weights.reduce((a, b) => a + b, 0);
    let t = from;
    for (let x = i; x < k; x += 1) {
      const d = ((to - from) * weights[x - i]) / sum;
      filled[x] = { start: t, end: t + d };
      t += d;
    }
    i = k;
  }
  const scenes = scriptScenes.map((_, si) => {
    const idx = tokens.map((t, n) => (t.si === si ? n : -1)).filter((n) => n >= 0);
    const ws = idx.map((n) => ({ text: tokens[n].text, start: filled[n].start, end: filled[n].end }));
    return { start: ws[0]?.start ?? 0, end: ws.at(-1)?.end ?? 0, words: ws };
  });
  // Scene boundaries: each scene runs until the next one starts (pauses stay with the speaker).
  for (let s = 0; s < scenes.length; s += 1) {
    scenes[s].start = s === 0 ? 0 : scenes[s].start;
    scenes[s].end = s === scenes.length - 1 ? Math.max(duration, scenes[s].end) : Math.max(scenes[s].start + 0.05, scenes[s + 1].start);
  }
  for (let s = 1; s < scenes.length; s += 1) scenes[s].start = scenes[s - 1].end;
  // Scenes with (almost) none of their words heard — e.g. a recording that stops early.
  const heardPerScene = scriptScenes.map((_, si) => {
    const idx = tokens.map((t, n) => (t.si === si ? n : -1)).filter((n) => n >= 0);
    return idx.length ? idx.filter((n) => time[n]).length / idx.length : 1;
  });
  // What you actually said, word by word — spelled like the script where it is the same word
  // (numbers, punctuation) or a name (capitalised mid-sentence in both), as heard everywhere
  // else: a near miss like "them"/"then" is shown as you said it, and a sentence-opening
  // capital from the script is not carried into the middle of your sentence ("so, a token").
  // Never the pronoun "I" (or "I'm", "I've" …), which is capitalised anywhere in a sentence.
  const lowerFirst = (s) => (/^\p{Lu}[^\p{Lu}]*$/u.test(s) && !/^I(\W|$)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
  const display = (j) => {
    const t = tokens[scriptOf[j]];
    const heard = String(said[j].text).trim();
    if (!t) return heard;
    if (t.n === said[j].n) return t.first && /^\p{Ll}/u.test(heard) ? lowerFirst(t.text) : t.text;
    // A misheard name ("Thropic's" for "Anthropic's"): capitalised in both, and long enough
    // not to be a sentence-opening near miss like "Then"/"Them".
    const name = /^\p{Lu}/u.test(t.text) && /^\p{Lu}/u.test(heard) && (!t.first || t.n.length >= 6);
    return name ? t.text : heard;
  };
  const texts = said.map((_, j) => display(j));
  // A sentence starts with a capital, wherever its words came from.
  const upperFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const spokenDisplay = said.map((w, j) => ({
    text: j === 0 || /[.!?…]["'’)\]]*$/.test(texts[j - 1]) ? upperFirst(texts[j]) : texts[j],
    start: w.start,
    end: Number.isFinite(w.end) ? w.end : w.start + 0.3,
  }));
  return { scenes, coverage: T ? matched / T : 0, spokenWords: S, heardPerScene, spokenDisplay };
}

/**
 * Scenes from the markers you set while recording (pressing "next point"), and what you said
 * in each. Use when you speak freely from talking points rather than reading the script.
 */
export function scenesFromMarkers(sceneCount, markers, duration, spokenDisplay) {
  const bounds = [0, ...markers, duration];
  return Array.from({ length: sceneCount }, (_, s) => {
    const start = bounds[s];
    const end = s === sceneCount - 1 ? duration : bounds[s + 1];
    const last = s === sceneCount - 1;
    return { start, end, words: spokenDisplay.filter((w) => (s === 0 || w.start >= start - 0.05) && (last || w.start < end - 0.05)) };
  });
}

/** Spoken words that fall inside each scene (for captions of what you actually said). */
export function spokenPerScene(scenes, spokenDisplay) {
  return scenes.map((sc, s) => spokenDisplay.filter((w) => (s === 0 || w.start >= sc.start - 0.05) && (s === scenes.length - 1 || w.start < sc.end - 0.05)));
}

/**
 * Whisper word chunks → words. A piece with no leading space that follows straight on from the
 * previous one continues that word ("A" + ".I." → "A.I.", "3" + ".5" → "3.5", "long" + "-term").
 * @param chunks [{ text (untrimmed), timestamp: [start, end] }]
 */
export function joinWordPieces(chunks) {
  // Linear: builds a fresh array of new word objects; the chunks are never modified.
  const out = [];
  for (const c of chunks) {
    const raw = String(c.text ?? '');
    const text = raw.trim();
    if (!text) continue;
    const start = c.timestamp?.[0] ?? null;
    const end = c.timestamp?.[1] ?? null;
    const prev = out.at(-1);
    const continues = prev && !/^\s/.test(raw) && Number.isFinite(start) && Number.isFinite(prev.end) && Math.abs(start - prev.end) <= 0.05;
    if (continues) out[out.length - 1] = { ...prev, text: prev.text + text, end: end ?? prev.end };
    else out.push({ text, start, end });
  }
  return out;
}
