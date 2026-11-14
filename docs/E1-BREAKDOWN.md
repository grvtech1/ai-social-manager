# E1 Editor Workspace — Package Breakdown

Branch: `feat/editor-e1`  Worktree: `D:\ai-wt\editor-e1`  Date: 2026-11-14

## Packages and file ownership (disjoint)

### E1-A — Store, data, top bar, keys  (12 h)
Route entry point, API calls, immutable store, keyboard map, top bar, banners, versions sheet.

**Files owned (new unless noted):**
```
public/v2/features/editor/editor.route.js
public/v2/features/editor/editor.api.js
public/v2/features/editor/store.js
public/v2/features/editor/keys.js
public/v2/features/editor/top-bar.js
public/v2/features/editor/banners.js
public/v2/features/editor/versions-sheet.js
public/v2/core/routes.js         (one row changed: edit legacy → v2)
public/v2/strings/en.js          (editor strings block added)
```
(publish-sheet.js Export edit deferred: publish-sheet.js is a P4 file; tagging it here as a backlog item.)

**Tests (dependency-free, run in this worktree):**
- `test/v2-editor-store.test.js` — 409 → conflict banner, no replay; Restore disabled when dirty; one in-flight command; cursor = N
- `test/v2-editor-commands.test.js` — 23 command builders produce the right shape; unknown type throws
- `test/v2-editor-keys.test.js` — pure key → action map; ignored while typing or in a dialog

---

### E1-B — Timeline + preview  (15 h)
Pure timeline model, the `<pp-timeline>` custom element, the preview stage, player bar.

**Files owned:**
```
public/v2/features/editor/timeline-model.js
public/v2/features/editor/pp-timeline.js
public/v2/features/editor/preview.js
public/v2/features/editor/player-bar.js
```

**Tests:**
- `test/v2-timeline-model.test.js` — blocks, rows, px-per-second, warning positions; phone = 3 tracks at 36 px/s, min-block ≥ 44 px
- `test/v2-editor-browser.test.js` — one tab stop; arrow keys; Enter selects; warning jump; zoom 25→38→fit; 0 animations with reduced motion

---

### E1-C — Panels + inspector  (13 h)
Four panels (Story/Media/Cards/Moves), inspector groups per selection, phone tool-row, editor CSS.

**Files owned:**
```
public/v2/features/editor/panels/story.js
public/v2/features/editor/panels/media.js
public/v2/features/editor/panels/cards.js
public/v2/features/editor/panels/moves.js
public/v2/features/editor/inspector/caption.js
public/v2/features/editor/inspector/scene.js
public/v2/features/editor/inspector/voice.js
public/v2/features/editor/inspector/music.js
public/v2/features/editor/inspector/move.js
public/v2/features/editor/tool-row.js
public/v2/css/features/editor.css
```

**Tests:**
- `test/v2-editor-inspector.test.js` — pure: which groups show for each selection; numeric limits
- `test/v2-editor-phone.test.js` — browser: 0 targets < 44 px, no sideways scroll, height ≤ 1 900 px at 390 px

---

## Merge order
E1-A → E1-B → E1-C  (each merged after Opus keyboard/canvas review)

## Session scope (this run)
E1-A: complete (tests + all files)  
E1-B: timeline-model.js + tests (pure; pp-timeline, preview, player-bar = next session)  
E1-C: starts next session
