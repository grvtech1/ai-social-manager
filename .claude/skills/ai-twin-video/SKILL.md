---
name: ai-twin-video
description: Make an @aipop_up video on the avatar route — Gaurav's reusable synthetic presenter from his own reference recordings (real face motion, AI lip-sync, cloned voice) — from reference selection through voice, lip-sync, finishing, real screens, app assembly and the creator's review. Use when he asks for a video without recording, "with my face and voice", or for an avatar/twin video.
---

# Avatar route, end to end

> **PARKED (28 Oct 2026).** Use this route only when he asks for it by name.
> - The HOM Stage 2 avatar (run-11) was rejected.
> - The best engine (InfiniteTalk) costs ~$7–8 a video, which breaks the ₹0 rule.
> - The next step, if he revives it, is a still-base recording + a 5–10 s test clip first (memory `hom-stage2-avatar`).
>
> His current routes are the camera route and full-AI reels (skill `aipop-reel`).

Policy (spending, uploads, labels, approval, previews) is in `CLAUDE.md` → "Current policy". This skill is the mechanics. Old takes, numbers and incidents are in `knowledge/production-history.md`: evidence only, never defaults.

What this route can and cannot do (say it plainly when asked):
- It reuses his real face motion and puts a generated mouth on it, speaking a cloned voice. It is reference-conditioned synthesis, not a trained model of him.
- New expressions, gestures or posture are not created: they come from the source stretch chosen for each line.
- The generated mouth has been the weak point (softer lips, lighter corners). Whether a run keeps his lips and teeth is decided by him on the exact render, not by numbers.

## 1. References (local, no permission needed)
- The only source list is the reference manifest: `Documents\AI-PopUp-twin-kit\v2-2026-10-07\reference-manifest.json`.
  - 546: no glasses, closest face, the first technical candidate.
  - 544: glasses variant; a green reflection covers part of one eye. Never repaint it.
  - 547: smile/teeth/expression reference, a short clean stretch only; never a loop.
- Check it before every use: `node scripts/creator/twin/check-references.mjs <manifest>`. It verifies hashes, lengths, and that every range sits inside the clean runs on that source's own clock.
- New recordings: hash them, then measure with `scripts/creator/twin/survey/` (`observe.py` → `summarize.py`, `audio.py`; needs a local MediaPipe venv, which is a download: ask first). Add the clean runs, exclusions and unknowns to a new manifest version. Never edit an old one in place.
- **Choosing a stretch for a line:**
  - eyes visible; the relative-gaze rule holds (it is not calibrated eye contact)
  - a sharp mouth and no hand at the mouth
  - an expression that fits the words (his judgment when unsure)
  - long enough for the generated line
- Never mix glasses and no-glasses inside one continuous take. Never force eye contact or repaint eyes.
- **Base derivative (`in/base.mp4`):**
  - 25 fps CFR made from timestamps: FFmpeg's `fps=25` filter keeps duration and timing; no speed change, no generative interpolation.
  - Rotation applied, 1080×1920, no audio.
  - The source tags are contradictory (yuvj420p with a "tv" range): compare a decoded original frame with the derivative before use. Never regrade silently.
- **`in/sources.json`:** `{ "sources": [{ "id", "path", "sha256", "from", "to" }], "baseMap": [{ "baseFrom", "baseTo", "source", "from" }] }`. This is the only place assembled-base times appear. The runner also protects these originals' folders.

## 2. Script and voice input (local)
- **Facts.** Check every number on the live source page and read the sentence around it (see the `hinglish-script` skill).
- **`speech.json`:**
  - Hindi in Devanagari, English in Latin. Brand names the model mispronounces in Devanagari; numbers in words.
  - Each unit may be a connected thought of 1–3 short sentences. Do not glue single sentences into a read-out cadence.
  - `pauseAfter` (seconds) from his real pause pattern when known; `"hook": true` on hook scenes.
- **Optional `job` settings in `speech.json`:**
  - `takes`: default 2 for a first proof.
  - `paceRange`: [low, high] words/s, measured on his real speech.
  - `allowSpeedUp`: default false. Hooks are never stretched, and the unstretched narration is always kept.
- **`ref.wav`:** a curated excerpt from the manifest's `voice_reference`, with its transcript once one exists.
  - Keep the original audio master; make 24-bit PCM copies.
  - Light gain or high-pass on a copy only if justified, and compare raw against cleaned.
  - Keep `held_out_voice` out of the model, for listening side by side.

## 3. Cloud run (needs his go for each bounded run)
- Before asking, state:
  - what goes up (which files and sizes)
  - where (a private Kaggle dataset + private notebook)
  - the runtime (about 65 GPU-s per video second; a 10 s proof about 15–25 min with setup)
  - cost (free weekly quota)
  - retention (both are deleted and the deletion checked; `cleanup.json`)
- The command: `node scripts/creator/twin/run-kaggle.mjs <work> [--protect <dir>]`.
  - It refuses a bad plan before any upload: scenes must be "all" or one unbroken run such as [2, 3].
  - Each attempt writes to a new `<work>/runs/run-<id>/` and never deletes anything.
  - Exit 0 = technical output (still needs review). Exit 1 = failed: reasons are in `outcome.json`, and diagnostics are kept. Exit 2 = refused before upload.
- **Versions:** `report.json` → `provenance` records the code commits, Hugging Face snapshots and InsightFace files used.
  - To repeat a run exactly, put them in `plan.json` `"pins"`: `latentsync_commit`, `chatterbox_space_commit`, `latentsync_weights_revision`, `vae_revision`.
  - InsightFace's pretrained models are stated for non-commercial research: their use for a monetised channel is unresolved. That is a publication question to raise, not a reason to hide it.
- **First run on new references:** the original-audio reconstruction control (manifest `reconstruction_control`): the source segment driven by its own audio. Then one 8–12 s unseen-script proof (`unseen_script_base`). No full episode before both are reviewed by him.

## 4. Local finishing (each stage its own file; keep the raw generator output)
- Keep, per run, every stage as its own file:
  1. raw lip-sync (as downloaded)
  2. each local stage
  3. the export
- Never call post-processed footage "raw". Attribute a defect only to a stage that was isolated (A/B of the same generation).
- **Lip texture:** `python -I lipfix.py <twin> base.mp4 report.json out.mp4`.
  - It warps his real lips (same frame) onto the generated lip ring: texture 70 %, kept 3 px inside the lip line.
  - `--inner-edge 1` also covers the band where the lips meet.
  - Test on `--from/--to` first, then judge against the real take.
  - It cannot create teeth that the source frame does not show.
- **Hands at the mouth:** `handfix.py` lays the real hand back over the generated mouth. Check 4× crops.
- **Not to use on his mouth:** face restoration (GFPGAN rejected 7 Oct: it changed his teeth and drew a lipstick line), extra sharpening or grain to raise a number, a smaller face to hide a defect, painted teeth.
- **Screens:** `node scripts/creator/page-bands.cjs <clips.json> <out>`. Card shape 1700×742; fixed/sticky elements hidden; highlights on the spoken words; real pages only.
- **Look (candidate edits, only after the identity proof passes):** `python -I scripts/creator/look/look_test.py <twin> <backdrop.png> <out> --shirt none|navy|black|olive|grey`.
  - Only background pixels change; face alpha is locked.
  - The shirt mask in it was built for the old crimson tee. The blue tee needs a new mask, tested at the collar and skin edges, before any recolour. Default `--shirt none`.
  - Firefly backdrops from his existing trial; no visible generator watermark is ever removed.

## 5. Into the app
- Copy `examples/apply-ai-agents.mjs` and edit `ID`, `PLAN` and the script fixes. It:
  - pauses the worker only if it was running, and restores its earlier state
  - uploads the avatar clip (`avatar_video`, `voice=clone`: AI labels set)
  - saves the transcript with `method` (asr / mixed / estimated; estimated words carry `est`)
  - attaches the screens
- **Render on the laptop:** enqueue `content.render` with `{ local: true, force: true }` when the cloud batch is not healthy; check Operations first.
- After app code changes: `scripts\stop.ps1`, then `scripts\start.ps1`.

## 6. Review and approval
- **Diagnostics I prepare:**
  - lip-sync lag and opening (`lipcheck.py`) against the same numbers measured on the matching real source stretch, not against fixed thresholds
  - mouth/teeth crops at the same source moments: real / raw / each stage / export, open, closed and rounded states
  - continuous playback at normal and half speed, at native size and phone size
  - captions vs lips position
  - A/V offset by frame matching (±1 frame = ±40 ms at 25 fps)
  - `review.mjs --source <real source>` as an alarm only
- **Preview packet to him** (needs-review, not an approval):
  - the file path
  - what is AI (mouth, voice) and what is real (eyes, expressions, room, screens)
  - what was measured
  - exactly what only he can judge, with timestamps
- **His judgments in the app** (manual checks on the exact render): `creator.avatar_identity` (lips, teeth, corners, beard), `creator.voice`, `creator.delivery`, `creator.visuals`, `creator.payoff`.
  - Claude never ticks them; a new render needs them again.
  - Human-only, if on, blocks this route: tell him, do not change it.
- **When the control damages his lips/teeth**, or the unseen-script proof fails his review:
  - stop before more videos
  - name the first failing stage
  - propose the smallest next benchmark, with its capability, input, licence, compute and cost
  - "a more powerful AI" is not a plan
