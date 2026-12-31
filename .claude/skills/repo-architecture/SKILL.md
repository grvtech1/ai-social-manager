---
name: repo-architecture
description: Engineering architecture and safe development rules for ai-social-manager — mandatory git worktree isolation, the boundary between the three UI shells (new screens by default), CSP/no-Hinglish guardrails, hot-file discipline, fast domain test subsets, and deploy.ps1 release flow. Use before planning or editing codebase features.
---

# Architecture & Engineering Guide (`ai-social-manager`)

## 1. Live App & Mandatory Worktree Rule
`c:\Users\Gaurav\Documents\ai-social-manager` runs the **live production app** (`scripts\start.ps1`, dashboard on `http://127.0.0.1:8787`, default `-Ui 3`, the new screens).
- **Never leave uncommitted edits in the root checkout** and never restart/bounce the live app directly during development.
- Always branch inside an isolated worktree:
  ```powershell
  git worktree add .worktrees/<name> -b <branch> main
  ```
- Merge and deploy only after full `npm test` passes and the user approves (`scripts\deploy.ps1`).
- Keep root-level `AGENTS.md` / `.agents/skills/` synchronized with `CLAUDE.md` / `.claude/skills/` when updating project policies or skills (`scripts/check-skills.mjs`).

## 2. Layered System Architecture
- **Server & HTTP (`src/server.js`, `src/web/api-*.js`, `src/web/http.js`, `src/web/phone.js`):** Single Node 24 ESM process serving API endpoints, SSE/polling state, Tailscale mobile access (`phone.js` write locks on laptop-only ops), and static assets (`public/`, `public/v2/` and `public/v5/`).
- **Content & Editor Core (`src/content/`, `src/edit/`, `src/scripting/`, `src/research/`, `src/community/`, `src/publishing/`):**
  - State machine & approvals (`src/content/states.js`, `src/content/store.js`, `src/content/next-step.js`).
  - CAS draft engine with undo/redo/apply & AI proposals (`src/content/edit-project.js`, `src/content/edit-drafts.js`, `src/content/edit-chat.js`, `src/content/edit-propose/job.js`).
  - Acyclic community/publishing dependency split: `src/core/errors.js` holds `PausedError`, `src/community/classify.js` holds pure Hinglish/English comment triage so `comments.js`, `keyword-dm.js`, and `publisher.js` form a clean DAG.
- **Image posts (`src/imageposts/`):** a design made outside the app (his PNG + JPEG per slide) goes in by the checked import (tools `import-post-preflight.mjs`, then `import-post-save.mjs --expected <manifest>`), never by editing the database and never by the old `import-post.mjs` / `import-post-custom.mjs` (kept for history, not to be run).
  - Files-only check: `import-manifest.js` (no database, no network; a test walks its imports). One replayable save: `import-save.js` (same operation id + same pictures = the same post; same id + other pictures = 409 `operation_payload_mismatch`; a picture changed since the preflight = `source_changed`; the post starts in `review`).
  - Status is `importStatus` (`store.js`): `saved_unchecked` (new import) cannot be approved until `imagepost.import_check` passes (`POST /api/image-posts/:id/run-checks` runs it again); `verified` after it passes; `legacy_unverified` is an older import with no manifest.
  - Every imported design is frozen: `updateSpec`, re-making and `POST /api/image-posts/:id/rewrite` refuse it (`assertNotImported`). `POST /api/image-posts/:id/copy-to-template` makes an editable copy.
  - Cover hook: `flagSpec` (`src/content/hook-answer.js`) records a cover hook he types as his pick (`hookChoice`); regeneration of the same post keeps and re-links it, while `/rewrite` makes a new post with no carry-over.
- **Media, Moves & QC Engines (`src/media/`, `src/moves/`, `src/qc/`, `src/critic/`):**
  - FFmpeg pipeline (`src/media/render.js`, `src/media/edit-settings.js`, `src/media/ffmpeg.js`).
  - 16 deterministic SVG/HTML overlays (`src/moves/index.js`, `src/moves/lib/`).
  - Pre-approval diagnostics (`src/qc/run.js`, `src/critic/index.js`).
- **Three-Shell Frontend Boundary (`public/v5/`, `public/v2/`, `public/js/`):**
  - **v5 (the new screens, default, `ui.version` 3):** route table `public/v5/core/routes.js`, screens in `public/v5/features/*`. It imports models and helpers from `public/v2/` and `public/js/`, so a change there can show in both. `?ui=2` opens the older look, `?ui=1` the classic pages.
  - **v2 ("Reel Pop", the older look):** Hash router (`public/v2/core/routes.js`, `router.js`) + standalone views (`public/v2/features/*`), strict zero-inline-style CSP (`style-src 'self'`), zero inline event handlers, zero Hinglish literals (`test/no-hinglish-ui.test.js`), `< 400` lines per view file (`test/v2-videos-logic.test.js`).
  - **Shared v1 ES modules (`public/js/views/editor-workspace*.js`, `studio-*.js`) & Bridges (`public/v2/features/bridges/`):** Mounted inside v2 (`#/videos/<id>/edit`, `#/videos/<id>/tools`). Use `public/js/app-links.js` (`isV2Shell()`) so links resolve natively inside v2 without breaking standalone v1 tests.

## 3. Shared Hot Files Discipline
Avoid bloated diffs to `src/media/render.js`, `public/js/views/studio.js`, `src/core/settings.js`, `config/default-settings.json`, and `public/js/views/setup.js`. Extract pure helpers into small dedicated modules (`app-links.js`, `ai.suggest.js`, etc.).

## 4. Verification Commands (`package.json`)
- Fast skills validation: `npm run check:skills`
- Targeted subsets during iteration:
  - `npm run test:editor` (editor drafts, workspace, timeline, propose/changes, editroom)
  - `npm run test:v2` (v2 routes, UI views, tokens, keyboard, no-Hinglish guard)
  - `npm run test:qc` (QC rules, Hinglish voice/script checks)
  - Single file: `node --disable-warning=ExperimentalWarning --import ./test/env.mjs --test test/<file>.test.js`
- Full pre-merge gate: `npm test` (750+ tests). Never claim full pass without running `npm test` after the final edit.
