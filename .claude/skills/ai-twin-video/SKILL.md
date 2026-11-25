---
name: ai-twin-video
description: "[PARKED 28 Oct 2026 per CLAUDE.md] Make an @aipop_up avatar video from reference kit recordings (real face motion, cloned voice, AI lip-sync). Keep only for reference or if the creator explicitly un-parks the avatar route."
---

# AI Twin / Avatar Video Route [PARKED]

> **Policy Notice (`CLAUDE.md`):** The avatar route is **parked** as of 28 Oct 2026 while quality reliability and creator workflow focus remain on the **Camera route** (`take-cleanup`) and **Full-AI / 3D Reel route** (`full-ai-and-reels`). **Do not start new Kaggle avatar runs, downloads, or uploads** unless the creator explicitly instructs you to un-park this route for a specific test.

## If Explicitly Un-Parked by the Creator
All `CLAUDE.md` rules apply strictly: ask once per bounded Kaggle job or media upload, never touch original files in `Documents\AI-PopUp-twin-kit`, never mix glasses and no-glasses footage in one continuous take, and mark every output honestly as AI-voiced / AI lip-synced.

### 1. Validate Reference Sources
Check the reference manifest before assembling a base sequence:
```powershell
node scripts/creator/twin/check-references.mjs "C:\Users\Gaurav\Documents\AI-PopUp-twin-kit\v2-2026-10-07\reference-manifest.json"
```

### 2. Twin Pipeline Modules (`scripts/creator/twin/`)
- **Kaggle execution harness:** `scripts/creator/twin/run-kaggle.mjs` and `scripts/creator/twin/runner-lib.mjs` (always targets an empty fresh run folder).
- **Voice & rules:** `scripts/creator/twin/voice.py` and `scripts/creator/twin/voice_rules.py`.
- **Lip-sync & finishing:** `scripts/creator/twin/kernel.py`, `scripts/creator/twin/lipsync_driver.py`, `scripts/creator/twin/lipfix.py`, `scripts/creator/twin/handfix.py`, and diagnostic `scripts/creator/twin/lipcheck.py`.
- **Word timing & survey helpers:** `scripts/creator/twin/asr-words.mjs`, `scripts/creator/twin/survey/observe.py`, `scripts/creator/twin/survey/audio.py`, `scripts/creator/twin/survey/summarize.py`.

### 3. Clean Up & Honest Review
- Immediately run `scripts/creator/kaggle-cleanup.mjs` after pulling run outputs so private Kaggle datasets/notebooks are removed with a receipt.
- Every synthetic voice and mouth output keeps full AI disclosures (`creator.avatar_identity`, `creator.voice`, `creator.delivery`, `creator.visuals`, `creator.payoff`) and goes through `video-review` without exception.
