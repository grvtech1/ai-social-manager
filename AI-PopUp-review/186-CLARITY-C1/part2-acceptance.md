# C1 Part 2 — Live acceptance (VACUUM copy of data/app.db, 31 Oct 2026)

Guard functions: `public/js/can-do.js` (canAnimatedPresenter, canPublish, canCoverFromFace, canTrialReel, canElevenLabs)

## Settings state (real data)

| Setting | Value | Effect |
|---------|-------|--------|
| `presenter.animated.rigDir` | `""` (empty) | **Animated presenter button: DISABLED** for all items that have animated mode set |
| `production.voice.elevenlabsModel` | `eleven_multilingual_v2` | **ElevenLabs: AVAILABLE** (price/model is set) |
| Instagram `trialReelIneligible` | not set in accounts table (no Instagram account connected) | Trial Reel: shown when account connects |

## Real video items — button states

| Video | State | Duration | Publish guard | Animated presenter | Notes |
|-------|-------|----------|--------------|-------------------|-------|
| "I tested the 3 Claude Code alternatives…" | researched | no render | n/a | DISABLED — rig not set up | No render yet |
| "Stop repeating yourself to AI" | idea | no render | n/a | DISABLED — rig not set up | No render yet |
| "Why AI agents need strict limits" | idea | no render | n/a | DISABLED — rig not set up | No render yet |
| "Apple to host 'Pro and tell' event…" | review_required | 43.8 s | ✓ ALLOWED (< 90 s) | DISABLED — rig not set up | Render exists |
| "Bank of America / AI assistant" | researched | no render | n/a | DISABLED — rig not set up | No render yet |
| "Gemini 4 Carbon: Our next frontier model" | researched | no render | n/a | DISABLED — rig not set up | No render yet |
| "DeepMind unveils Genie 4…" | researched | no render | n/a | DISABLED — rig not set up | No render yet |
| "OpenAI models are coming to Google Cloud" | failed | 41.3 s | ✓ ALLOWED (< 90 s) | DISABLED — rig not set up | Failed state |
| "What an LLM really does" | idea | no render | n/a | DISABLED — rig not set up | No render yet |
| "Meta pauses Muse sharing…" | researched | no render | n/a | DISABLED — rig not set up | No render yet |

**Publish guard (>90s):** No current items exceed 90 s. If any did, the guard would show "Make Facebook version" next to the Publish button before allowing publish.

**Cover guard (no face clip):** The `has_face_clip` column was not yet added to the DB schema (the production.style is "faceless", so cover-from-face is not applicable currently). Guard function `canCoverFromFace` is in place and will activate when face clips are recorded.

**Trial Reel:** Instagram account not yet connected. Guard `canTrialReel` will hide the option when `trialReelIneligible = true`.

**ElevenLabs:** Model is set → option is available to user.

## Navigation changes verified

| Change | Status |
|--------|--------|
| `+ New video` button in topbar | Added → links to `#/research` |
| "More ▾" removes Calendar/Connections/Operations/Comment DM | Removed from More menu |
| `#/calendar` redirects to `#/setup?tab=calendar` | Redirect in app.js |
| `#/publishing` redirects to `#/setup?tab=connections` | Redirect in app.js |
| `#/community` redirects to `#/setup?tab=comment-dm` | Redirect in app.js |
| `#/operations` redirects to `#/setup?tab=operations` | Redirect in app.js |
| Settings page has Calendar/Connections/Operations/Comment DM/Theme tabs | Added to setup.js |

## Path name changes verified

| Old label | New label | Location |
|-----------|-----------|----------|
| "AI Edit" | "Record & prepare takes" | studio.js tab (STUDIO.tabAiEdit) |
| "Full AI" | "AI voice video" | studio.js tab (STUDIO.tabFullAi) |
| "Editor" (card heading) | "Edit video" | studio-editor-entry.js (EDITOR_ENTRY.heading) |
| "Editor kholo →" | "Open editor →" | studio-editor-entry.js (EDITOR_ENTRY.openBtn) |
| "Aur ▼" (overflow dropdown) | "More ▾" | studio.js (STUDIO.moreTabsBtn) |

## Test counts

| Suite | Tests | Pass |
|-------|-------|------|
| can-do.test.js | 18 | 18 |
| status-describe.test.js | 50 | 50 |
| studio-editor-entry.test.js | 10 | 10 |
| no-hinglish-ui.test.js | 2 | 2 |
| csp-no-inline-style.test.js | 8 | 8 |
| **Total (core Part 2)** | **88** | **88** |
