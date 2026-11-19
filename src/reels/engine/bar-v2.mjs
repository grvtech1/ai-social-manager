// bar-v2.mjs - the v1.3 numbers (pace, hook, retention, loop, IG zones, measuring boxes, mouth guard, voice mouth, enums for agent-written strings).
// They live HERE and never inside BAR (bar.mjs): any change to BAR changes barHash() (lib/gate.mjs) and every cached window would have to be gated again.
// Nothing in this file affects the window keys, the gate or the default render path (lib/mouth.mjs imports it, but reads it only for the opt-in guard);
// lint-v2, pace-check, pose-plan, sfx-cues and the mouth tools read it.
// Sources: Stage (reels/_stage, snapshot in vendor-stage/: core/hook.js HOOK_BAR, core/beats.js RETENTION_BAR + MAX_STAGE_GAP, core/safezone.js IG_ZONES,
// presenter/mouth-from-voice.mjs MOUTH_GUARD), tools/qc/stage-pace.py GATES, the plan PLAN-r3-3d-engine-upgrade-nov18.md (P1.1-P1.9, section 9).
const deep = (v) => (v && typeof v === 'object' ? freeze(v) : v);
const freeze = (o) => Object.freeze(Array.isArray(o) ? o.map(deep) : Object.fromEntries(Object.entries(o).map(([k, v]) => [k, deep(v)])));

export const BAR_V2 = freeze({
  // stage-pace.py gates (measured on the rendered mp4)
  pace: { maxStageGapS: 0.6, deadMax: 0.10, activeMin: 0.70, faceMin: 0.80 },
  // the hook (Stage HOOK_BAR) + its frame side (hook.py): ink in frame 0, motion by 0.3 s, never an empty frame in 0-3 s
  hook: { firstWordS: 0.3, firstEventS: 0.4, hookWords: 5, readS: 0.22, promiseS: 1.5, cleanS: 3, preroll: 0.6,
    frames: { ink0Min: 0.02, motionMaxS: 0.3, inkMinMin: 0.01, secs: 3, darkStdMin: 8 } },   // darkStdMin: grey levels of luma spread in the band on a dark frame [estimate, calibrate on the first hero3d stills]
  // retention (Stage RETENTION_BAR): warnings unless lint.profile is "v2"
  retention: { proofS: 5, rehookFromS: 6, rehookToS: 10, payoffShare: 0.5, flipEveryS: 12, ctaShare: 0.85 },
  // spec pace: the span between two listed changes (beat starts, events, pose events, tracker landings)
  specPace: { maxGapS: 0.6 },
  // loop seam (loop.py): mean abs grey difference of the stage band between the last and the first frame
  loop: { seamBandMax: 3.0 },
  // save card (P2.6 template contract)
  saveCard: { minS: 2.0, maxS: 2.5, minRows: 3, maxRows: 5, minTextPx: 30 },
  // Instagram UI zones where text may not sit (Stage core/safezone.js; published templates, not checked against the live app: plan 9.3 #8)
  igZones: [{ name: 'ig-bottom', x: 0, y: 1480, w: 1080, h: 440 }, { name: 'ig-rail', x: 930, y: 820, w: 150, h: 1100 }],
  // measuring boxes in 1080x1920 px [x, y, w, h]. The SAME face box is used for v1 and v2 (plan 9.3 #7, BASELINE-v1.2.md).
  boxes: { face: [690, 1320, 260, 280], stage: [0, 330, 1080, 870] },
  // the hook/loop analysis band of hook.py / loop.py (270x480 analysis frame = 1/4 scale): y 340-1240, x 96-984 of 1080x1920
  band: { y0: 340, y1: 1240, x0: 96, x1: 984 },
  // mouth guard (P1.4): FAIL under 1 cue per 2 s of voiced audio or < 30 % open voiced frames; WARN under 0.15 correlation with the voice level
  mouthGuard: { cuesPerVoicedS: 0.5, voicedOpenMin: 0.30, corrWarn: 0.15, voicedDb: -34 },
  // voice-driven mouth (P1.9, opt-in presenter.mouthSource "voice"): its own gate profile. v1.3b: rate cap 8 -> 10 changes/s (coordinator decision 18 Nov;
  // the approved 81 s reel's voice measured 18.6 % shape-change frames at 8/s, 21.7 % at 10/s; ceiling 10/30 = 33 %)
  mouthVoice: { minHoldFrames: 2, maxChangesPerS: 10, openMin: 0.30, openMax: 0.85, floorDbfs: -60 },
  // pose planner (P1.7)
  poses: { swapMinS: 1.5, swapMaxS: 2.0, distinctMin: 10, silent: ['facepalm', 'finger_lips'] },
  // sfx-cues (P1.8): Stage mix profile + limits
  sfx: { profile: { profile: 'stage', music_db: -24, duck_db: 9, sfx_gain_db: 6, sfx_vary: true }, maxPerS: 6, minGapS: 0.09, hushS: 0.3, stingHookS: 0.05,
    riserLeadS: 0.42, defaultLvl: -16 },
});

// closed enums and the name pattern for every new agent-written string (plan 9.3 #5)
export const LINT_PROFILES = Object.freeze(['v1', 'v2']);
export const MOUTH_SOURCES = Object.freeze(['rhubarb', 'voice']);
export const PROP_KINDS = Object.freeze(['bulb', 'question', 'check', 'cross', 'spark', 'arrow', 'clock', 'heart']);   // reaction props (P2.3, drawn by page/reactprops.js since v1.3b)
export const CHIP_POPS = Object.freeze(['linear', 'spring']);          // v1.3b motion.chipPop: 'linear' = the v1.2 pop (default), 'spring' = popIn (+7 % overshoot)
export const IDLE_MAX = 1;                                             // v1.3b presenter.idle: scale of the rig's breathing + sway, 0..1 (never above the shipped motion: plan section 6)
export const NAME_RE = /^[a-z0-9-]{1,24}$/;
export const BEAT_FLAGS = Object.freeze(['hero', 'reveal', 'cta', 'proof', 'rehook', 'payoff']);   // booleans a beat may carry for lint-v2 / sfx-cues
export const BAR_V2_VERSION = 'bar-v2.0';
