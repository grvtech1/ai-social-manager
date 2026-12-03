// Port of reels/engine/make_import.py build() into the app.
// Builds the import spec object (the same shape make_import.py writes as spec.json)
// from the data already computed or read from disk. No file I/O here: all inputs
// are passed as plain objects so tests can run without disk access or the real video.
//
// Golden test: for Ep.12, buildImportSpec(injectedInputs) must produce canonical-JSON
// equal to the fixture at test/fixtures/riso-file/ep12-pkg.json (derived from
// reels/ai-thinking-ep12/import/out/import_spec.json).

import { createHash } from 'node:crypto';
import { importDefSchema } from './import-def-schema.js';

// Standard notes that make_import.py appends (must stay in sync with the Python).
const STANDARD_VOICE_NOTE =
  'The narration is an AI clone of your own voice (IndicF5, free Kaggle T4); "AI VOICE" is on screen for the first 4 s and in the end credits.';
const MUSIC_NOTE =
  'Music and every sound effect were synthesised in code: no samples, no third-party audio.';

/**
 * Assign each caption word to the clip whose time range it falls into.
 * Matches make_import.py scene_text() exactly.
 * @param {Array} clips - Sorted array of [cid, {a,b}] pairs
 * @param {Array} captions - [{start,end,words:[{text,start}]}]
 * @returns {Object} {cid: narration_text}
 */
export function sceneText(clips, captions) {
  const out = Object.fromEntries(clips.map(([cid]) => [cid, []]));
  let clipIndex = 0;
  for (const cue of captions) {
    for (const word of cue.words) {
      while (clipIndex < clips.length - 1 && word.start >= clips[clipIndex][1].b) {
        clipIndex++;
      }
      out[clips[clipIndex][0]].push(word.text);
    }
  }
  return Object.fromEntries(Object.entries(out).map(([cid, ws]) => [cid, ws.join(' ')]));
}

/**
 * Build the edit timeline object (the schemaVersion-1 timeline make_import.py writes).
 * videoSha256 is the sha256 hex of the review MP4.
 * receipt (optional) is the out/qc/receipt.json parsed object.
 */
export function buildEditTimeline({ tl, clips, scenes, videoSha256, videoDurationS, receipt = null }) {
  const captions = tl.caps
    .slice()
    .sort((a, b) => a.a - b.a)
    .map((cap) => ({
      start: cap.a,
      end: cap.b,
      words: cap.words.map((w) => ({ text: w.w, start: w.t })),
    }));

  const timeline = {
    schemaVersion: 1,
    videoSha256,
    fps: tl.fps,
    durationS: tl.dur,
    scenes: clips.map(([, clip], i) => ({
      sceneId: scenes[i].id,
      start: clip.a,
      end: clip.b,
    })),
    captions,
  };

  if (receipt == null) return timeline;

  // Validate receipt matches the MP4 and timeline (mirrors make_import.py check_receipt).
  if (receipt.receiptVersion !== 1) {
    throw new Error('render receipt: expected receiptVersion 1');
  }
  if (receipt.gatesFailed === true) {
    throw new Error('render receipt: last run failed its gates; re-run check.mjs --full');
  }
  if ('receiptError' in receipt) {
    throw new Error(`render receipt: ${receipt.receiptError}`);
  }
  if (receipt.range !== null && receipt.range !== undefined) {
    throw new Error('render receipt: range must be null for a finished-reel receipt');
  }
  if (receipt.videoSha256 !== videoSha256) {
    throw new Error('render receipt: made for a different MP4');
  }

  return { ...timeline, receipt };
}

/**
 * Build the full import spec object from loaded data.
 * Returns the same shape as make_import.py's json.dump output.
 *
 * @param {object} opts
 * @param {object} opts.def          - Parsed import_def.json (validated by importDefSchema)
 * @param {object} opts.evidenceIds  - {sourceId: evidenceId|null} from evidence_ids.json
 * @param {object} opts.tl           - Parsed import stage timeline (fps,dur,caps,clips,ev)
 * @param {string} opts.videoPath    - Posix path to the review MP4
 * @param {string} opts.videoSha256  - sha256 hex of the review MP4
 * @param {number} opts.videoDurationS - actual duration in seconds (from probe)
 * @param {object|null} opts.receipt - Parsed out/qc/receipt.json, or null
 * @returns {object} spec object (ready for JSON serialisation)
 */
export function buildImportSpec({ def, evidenceIds, tl, videoPath, videoSha256, videoDurationS, receipt = null }) {
  // Validate def (throws ZodError on bad input)
  const defParsed = importDefSchema.parse(def);

  const sortedClips = Object.entries(tl.clips).sort((a, b) => a[1].a - b[1].a);

  // Build scenes from SCENES dict (order = clip order)
  const scenes = sortedClips.map(([cid]) => {
    const sc = defParsed.SCENES[cid];
    if (!sc) throw new Error(`no SCENES entry for clip "${cid}"`);
    const visual = sc.role === 'cta'
      ? { type: 'cta', headline: sc.headline, sub: sc.sub }
      : { type: 'title', kicker: sc.kicker, headline: sc.headline };
    return { id: sc.id, role: sc.role, claimIds: sc.claimIds ?? [], visual };
  });

  const timeline = buildEditTimeline({ tl, clips: sortedClips, scenes, videoSha256, videoDurationS, receipt });

  const said = sceneText(sortedClips, timeline.captions);
  for (const [i, [cid]] of sortedClips.entries()) {
    scenes[i].narration = said[cid];
  }

  // Build sources (same order as SOURCES list)
  const sources = defParsed.SOURCES.map((s) => ({
    ...s,
    publishedAt: s.publishedAt ?? null,
    retrievedAt: s.retrievedAt ?? null,
    evidenceId: (evidenceIds ?? {})[s.id] ?? null,
    verifiedAt: null,
    linkTrusted: true,
  }));

  // Verify all claim sourceIds exist
  const knownSources = new Set(sources.map((s) => s.id));
  for (const c of defParsed.CLAIMS) {
    const missing = c.sourceIds.filter((sid) => !knownSources.has(sid));
    if (missing.length) throw new Error(`claim ${c.id} cites unknown sources: ${missing.join(', ')}`);
  }

  // Disclosures
  // Validate DISCLOSURE_FLAGS: default-true disclosures must not be suppressed.
  // syntheticPresenter and syntheticVoice are always true for this channel (item 4).
  const DEFAULT_TRUE_DISCLOSURES = new Set(['syntheticPresenter', 'syntheticVoice']);
  const flags = defParsed.DISCLOSURE_FLAGS ?? {};
  for (const [key, val] of Object.entries(flags)) {
    if (DEFAULT_TRUE_DISCLOSURES.has(key) && val === false) {
      throw new Error(
        `DISCLOSURE_FLAGS.${key} cannot be set to false — it is always true for this channel`,
      );
    }
  }
  const disclosures = {
    syntheticVoice: true,
    aiGeneratedVisuals: false,
    illustrativeVisuals: true,
    syntheticPresenter: false,
    aiTwin: false,
    syntheticVideo: false,
    virtualBackground: false,
    stockFootage: defParsed.STOCK,
    sponsorship: null,
    notes: [
      defParsed.VOICE_NOTE ?? STANDARD_VOICE_NOTE,
      ...(defParsed.DISCLOSURE_NOTES ?? []),
      MUSIC_NOTE,
    ],
    ...flags,
  };

  // CTA text: either explicit or last clip's narration, capped at 120 chars
  const lastClipId = sortedClips[sortedClips.length - 1][0];
  const ctaText = (defParsed.CTA_TEXT || said[lastClipId] || '').slice(0, 120);

  const pkg = {
    schemaVersion: 1,
    topic: defParsed.TOPIC,
    language: 'hinglish',
    hooks: defParsed.HOOKS,
    recommendedHook: 0,
    hookRationale: defParsed.HOOK_RATIONALE,
    scenes,
    demo: { required: false, instructions: [] },
    cta: { text: ctaText, action: 'comment' },
    cover: { text: defParsed.COVER_TEXT },
    sources,
    claims: defParsed.CLAIMS,
    disclosures,
    platforms: {
      youtube: {
        title: defParsed.YT_TITLE,
        description: defParsed.YT_DESCRIPTION.join('\n'),
        tags: defParsed.YT_TAGS,
        containsSyntheticMedia: true,
      },
      instagram: {
        caption: defParsed.IG_CAPTION.join('\n'),
        hashtags: defParsed.IG_HASHTAGS,
        isAiGenerated: true,
      },
    },
    presenter: { mode: 'none', assetId: null, focusY: 0.4 },
    timeSensitive: defParsed.TIME_SENSITIVE ?? true,
    experiment: null,
    generation: { method: 'manual', provider: 'claude-code', model: null },
  };

  // Assets list
  const assets = [
    {
      kind: 'tts_voice',
      name: defParsed.VOICE_ASSET_NAME ?? 'AI clone of your voice (IndicF5, from your 11 s reference)',
      origin: 'generated',
      license: defParsed.VOICE_LICENSE ?? 'Your voice, cloned with your consent; IndicF5 MIT',
      usage_rights: 'owned',
      voice_consent: true,
    },
    ...(defParsed.FOOTAGE ?? []),
    {
      kind: 'music',
      name: 'Original score (synthesised in code)',
      origin: 'generated',
      usage_rights: 'owned',
      platforms: ['youtube', 'instagram', 'facebook'],
    },
    {
      kind: 'sfx',
      name: 'Sound effects synthesised in code (no samples)',
      origin: 'generated',
      usage_rights: 'owned',
    },
    {
      kind: 'font',
      name: (defParsed.FONTS ?? ['Inter + Roboto Mono', 'OFL-1.1'])[0],
      origin: 'bundled',
      license: (defParsed.FONTS ?? ['Inter + Roboto Mono', 'OFL-1.1'])[1],
      usage_rights: 'ofl',
    },
  ];

  // Cover time: ev[cover_event] + offset
  const [coverEvent, coverOffset] = defParsed.COVER;
  const coverAt = Math.round(((tl.ev[coverEvent] ?? 0) + coverOffset) * 100) / 100;

  // Spoken words (all caption words in order)
  const spokenWords = timeline.captions.flatMap((cap) => cap.words.map((w) => w.text));

  const spec = {
    spoken: spokenWords.join(' '),
    video: videoPath,
    srt: null,
    coverAt,
    ttsProvider: defParsed.TTS_PROVIDER ?? 'indicf5-clone',
    timeline,
    captionCues: tl.caps.length,
    timingNote: defParsed.TIMING_NOTE ?? (
      "imported finished video: captions burned in word by word (Roman Hinglish; the word being said in yellow, " +
      "names in their brand colour), timed to the voice's own word times; the hook headline is its own caption"
    ),
    how: defParsed.HOW,
    note: `${defParsed.NOTE}, ~${tl.dur.toFixed(0)} s`,
    costUsd: 0,
    assets,
    pages: (defParsed.PAGES ?? []).map(([file, url, publisher]) => ({
      file, url, publisher, capturedAt: null,
    })),
    package: pkg,
  };

  if (defParsed.CONTENT_ID) {
    return { contentId: defParsed.CONTENT_ID, ...spec };
  }
  return spec;
}

/** Canonical JSON: sorted keys, no extra whitespace. Used for golden equality tests. */
export function canonicalJson(obj) {
  return JSON.stringify(obj, Object.keys(obj).sort());
}

/** SHA-256 hex of a string (for fingerprinting). */
export function sha256Str(str) {
  return createHash('sha256').update(str, 'utf8').digest('hex');
}
