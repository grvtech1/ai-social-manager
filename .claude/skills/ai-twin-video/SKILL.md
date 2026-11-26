---
name: ai-twin-video
description: "[PARKED 28 Oct 2026 per CLAUDE.md] Make an @aipop_up avatar video from reference kit recordings (real face motion, cloned voice, AI lip-sync). Keep only for reference or if the creator explicitly un-parks the avatar route."
---

# AI Twin / Avatar Video Route [PARKED]

> **PARKED (28 Oct 2026 per `CLAUDE.md`).** Use this route only when the creator explicitly un-parks it by name:
> - The HOM Stage 2 avatar (`run-11`) was rejected.
> - The higher-quality engine (InfiniteTalk) costs ~$7–8/video, breaking the ₹0 budget rule.
> - Next revival test (if un-parked): a still-base recording + 5–10 s unseen-script proof clip first.
> - Active production routes are **Camera route** (`take-cleanup`) and **Full-AI / 3D Reel route** (`full-ai-and-reels`).

What this route can and cannot do: reuses his real face motion with a generated mouth and cloned voice (reference-conditioned synthesis, not a trained model of him). Expressions/gestures come solely from the chosen reference stretch, and the generated mouth/corners require human review on the exact render rather than metric pass thresholds. See `knowledge/production-history.md` for historical run evidence.

## If Explicitly Un-Parked by the Creator
All `CLAUDE.md` policy gates apply: ask once per bounded Kaggle upload/run, never alter originals in `Documents\AI-PopUp-twin-kit`, and label outputs honestly as synthetic/AI voice + mouth.

### 1. References & Base Assembly (`in/base.mp4`, `in/sources.json`)
- **Single source manifest:** `Documents\AI-PopUp-twin-kit\v2-2026-10-07\reference-manifest.json` (`546` no glasses closest face candidate; `544` glasses with green eye reflection — never repaint; `547` smile/expression short clean stretch only, never loop).
- Validate before every use:
  ```powershell
  node scripts/creator/twin/check-references.mjs "C:\Users\Gaurav\Documents\AI-PopUp-twin-kit\v2-2026-10-07\reference-manifest.json"
  ```
- Survey new recordings first (`scripts/creator/twin/survey/` `observe.py` -> `summarize.py`, `audio.py`; ask before creating any local MediaPipe venv) and record exclusions/unknowns in a **new** manifest version.
- Choose stretches with eyes visible (relative gaze holds), sharp mouth, no hand at mouth, fitting expression, long enough for generated audio. Never mix glasses and no-glasses inside one continuous take; never force eye contact or repaint eyes.
- Build `in/base.mp4`: 25 fps CFR via FFmpeg `fps=25` filter (no speed change, no generative interpolation), rotated 1080×1920, no audio. Note `yuvj420p` vs `"tv"` range tag conflict — compare decoded original vs derivative frame before use; never regrade silently. Record source-local intervals in `in/sources.json`.

### 2. Script (`speech.json`) & Reference Audio (`ref.wav`)
- Verify facts on live sources (`hinglish-script`). In `speech.json`: Hindi in Devanagari, English in Latin (tricky brand names phonetically in Devanagari, numbers in words), connected thoughts of 1–3 sentences, realistic `pauseAfter`, `"hook": true` on hooks.
- Optional `job` settings: `takes: 2`, `paceRange` from his real speech, `allowSpeedUp: false` (never stretch hooks; keep unstretched narration).
- `ref.wav`: curated `voice_reference` excerpt copied to 24-bit PCM (keep original master untouched; keep `held_out_voice` out of model for A/B listening).

### 3. Bounded Cloud Run (`run-kaggle.mjs`)
- State uploaded files/sizes, private Kaggle destination, estimated runtime (~65 GPU-s/video-second; 10 s proof ~15–25 min), free weekly quota cost, and guaranteed dataset/notebook deletion receipt (`cleanup.json`) before asking approval:
  ```powershell
  node scripts/creator/twin/run-kaggle.mjs <work> [--protect <dir>]
  ```
- Writes into a fresh empty `<work>/runs/run-<id>/` and deletes nothing. Exit `0` = technical output (needs review); `1` = failed (`outcome.json`); `2` = refused before upload.
- Provenance (`report.json` / `plan.json` `pins`: `latentsync_commit`, `chatterbox_space_commit`, `latentsync_weights_revision`, `vae_revision`). Note InsightFace pretrained models carry a non-commercial research licence (raise before monetized publishing).
- On new references, run `reconstruction_control` + one 8–12 s `unseen_script_base` proof for creator review before any full episode. Immediately clean up Kaggle assets via `scripts/creator/kaggle-cleanup.mjs`.

### 4. Local Finishing (`lipfix.py`, `handfix.py`, Screens, Look)
- Keep each pipeline stage as its own file (`raw lip-sync`, each local post step, export) — never mislabel processed video as `"raw"`.
- **Lip texture (`scripts/creator/twin/lipfix.py`):** Warps real source lips onto generated lip ring (`70 %` texture, `3 px` inside lip line, `--inner-edge 1`); test `--from/--to` first against real take. Cannot invent teeth absent from the source frame.
- **Hand overlap (`scripts/creator/twin/handfix.py`):** Restores real hand over generated mouth; verify 4× crops.
- **Forbidden on mouth:** GFPGAN/face restoration (altered teeth and drew lipstick line on 7 Oct), extra sharpening/grain to boost metrics, shrinking face to hide defects, or painted teeth.
- **Screens & Look:** Use `scripts/creator/page-bands.cjs` (1700×742 cards); only try studio/shirt candidate edits after identity proof passes (`scripts/creator/look/look_test.py --shirt none` — existing crimson mask does not fit blue tee without a new collar/edge mask; keep Firefly watermarks intact).

### 5. App Import & Review (`video-review`)
- Adapt `examples/apply-ai-agents.mjs` (pauses worker only if running, imports `avatar_video` + `voice=clone` AI disclosures, transcript `asr`/`mixed`/`estimated` with `est` words, attaches screens; render locally with `{ local: true, force: true }` if cloud unhealthy; restart app after code edits).
- Compare `lipcheck.py` lag/opening against the matching **real source segment**, inspect open/closed/rounded mouth/teeth crops at normal and 0.5× speed across native + phone sizes, check caption clearance and ±1 frame A/V offset, run `review.mjs --source <real>`, send preview packet clearly distinguishing AI (mouth/voice) vs real (eyes/expressions/room/screens). Human-only (`review.humanOnly`) blocks synthetic routes if active — state plainly, never modify the setting, and stop/isolate first failing stage if proofs fail review.
