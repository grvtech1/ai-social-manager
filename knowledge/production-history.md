# Production history (evidence, not rules)

Dated incidents and old settings, kept so the reasons behind the current policy stay traceable. The current rules are in `CLAUDE.md` → "Current policy". Nothing here is a default to copy into a new video: re-measure on the current sources.

## 6 Oct 2026
- **Studio cut-out, camera route.** The first studio composite regraded his face: blurry, dark, haloed. Since then only background pixels are replaced and his face pixels stay original (`look_test.py` face alpha lock).
- **AI B-roll.** Metaphor clips (a switch, a chai stall, dominoes) were rejected as "not related". B-roll must be literal (`broll-shots`).
- **Old avatar base (twin kit v1, superseded 7 Oct).**
  - Take 1 = `PXL_20261006_095227287.mp4` (79.18 s), take 2 = `PXL_20261006_095640995.mp4` (60.40 s), grey wall, daylight, crimson tee.
  - `base.mp4` = take 2 4–56 s, then take 1 13–76 s, 25 fps; `switchAt` 52 s on the base clock.
  - Take 1's first 12 s had children in frame and were never used.
  - Take 1's face sat 57 px lower than take 2's and was re-aligned.
  - Voice reference: 10 s of the 3:31 PM voice note.
- **Cloud batch.** A render batch stayed in "collecting" from 6 Oct; renders were run locally with `{ local: true, force: true }`. That was the state then, not a permanent rule: check worker/queue health now.

## 7 Oct 2026
- **AI-agents twin (video 08).** The YouGov "4%" was among people interested in AI shopping, not all Americans; the script was wrong for two days. Short questions such as "India ke liye kya?" were unintelligible in every voice take.
- **Hook gaze (09 look test).** The hook used base 0–8.4 s, on-lens about 56 % of the time; the whole base measured 88 %. The stretches at 100 % were on the **assembled base clock** 72–108 s, i.e. take 1 source time about 33–69 s (take 1 is only 79.18 s long). The measure was relative iris position + head yaw, not calibrated eye contact.
- **Mouth (09/10).** Soft, pale mouth after LatentSync 1.6 (512 px) plus `match_detail` grain/unsharp. Lip zones matched the real take in colour; detail was lower. Which stage causes how much was never isolated (no raw pre-paste output was kept): see `Documents\AI-PopUp-review\10-MOUTH-FIX-REVIEW.md`.
- **GFPGAN 1.4 (FaceFusion ONNX) on the mouth: rejected.** Alone it removed lip texture and whitened the lips; after lipfix it looked better on stills, but in motion it replaced his teeth with whiter, even ones and drew a red inner-lip line. Not to be retried by default.
- **Old numeric gates (from the old base, not universal):** mouth-opening p90 0.102, flutter 1.37 reversals/s, lip flicker ratio 0.95–1.05, lag 0–1 frame, A/V 0 ± 20 ms by frame matching at 25 fps (one frame is 40 ms, so ±20 ms is below what frame matching resolves).
- **Old voice heuristics (replaced in `voice.py`):** widest-pitch reference window, 6 takes per sentence, a 3.1 words/s target, automatic ×1.15 speed-up (it hit the hook), preset jittered gaps.
- **Crimson-tee recolour mask (old footage only):** hue 163–179, saturation ≥ 150, minus face and hands, grown 2 px. The new recordings have a blue tee: never reuse this mask.
- **Session scratchpad lost.** The session's temporary folder was cleared around 16:48; the working copies of the v3 twin run and the survey CSVs went with it. The review exports in `Documents\AI-PopUp-review\` and the kits were unaffected. Keep anything needed later outside the temporary folder.
- **Configuration audit (Codex, 7 Oct).** Found the runner deleting its output folder, failures looking like success, missing privacy answers printed as "none", avatar renders without creator checks, and contradictory instructions. Fixed the same day; see `CLAUDE.md` and the tests `twin-runner`, `inspect-summary`, `creator-review`, `transcript`.
