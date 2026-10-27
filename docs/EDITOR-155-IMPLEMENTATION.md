# Production editor 155: implementation and release evidence

This branch starts at `main` `0befbd6`. It implements an initial usable editing workflow from plan 155 v3.1 and reconciliation 156. It has not been merged, loaded into the live worker, or approved for publication. The complete roadmap is larger than this implementation.

## Editing workflow

Studio has **Edit room**, **Shots**, and **Formats & delivery** tabs alongside the existing production controls.

- Edit room saves a persistent package-derived draft. Commands autosave without creating versions or queueing renders. Undo/redo survives a close/reopen. A revision check rejects concurrent or stale clients.
- Apply creates one immutable version, revokes its earlier approval through the existing store, and queues a preview or a source join followed by preview. A failed source join cannot render the previous presenter against the new edit.
- Reorder/remove/split/duplicate points, make line decisions, choose a measured line telling, exclude source words, adjust layout/cards/captions/music/SFX, restore a saved version, and relink a missing file to an identical verified hash.
- Splits that would lose a spoken anchor, source choice, fixed caption clock or animated card timing are refused. Sentence/source-reuse notices persist in the package and must be reviewed.
- Caption text, line breaks and times use the applied narration clock. Both caption builders consume position/size settings and preserve measured face clearance and split seams. Unknown face bounds still need visual review.
- Silhouette measurements require a visible head-to-neck-to-shoulder transition. Empty rows and cropped rectangular masks cannot become measured anatomy. Unknown clearance adds a manual exact-render check; caption and studio cache versions invalidate prior guessed placement.
- An unavailable lower caption band uses measured free space above the head, or a reserved header containing the whole picture below it. All cues share a required header; titles/pop-ups cannot silently share the upper caption band. Fallback framing remains a creator check.
- Motion cards expose actual scene-local rendered pixels and a safe-area drag/resize canvas. Presenter pixels, source chips and generator watermarks are outside the movable card body. Keyframes use scene-local seconds and explicit easing.
- Timeline blocks, caption/voice/music/event lanes, frame stepping and optional source waveform support inspection. Estimates are labelled until an applied render supplies timing. Source waveform timing cannot stand in for an unapplied draft clock.
- The original-source waveform is explicitly reference-only: it does not seek an edited render or draw a misleading render playhead. Reset asks before discarding unapplied edits and their undo history.
- Source media remain immutable. Portable packages list only referenced assets, hashes, rights and missing files, with optional copies; credentials, approvals and unrelated files are excluded.

The quick preview retains the existing reduced-resolution/room fallback behavior and is labelled accordingly. The accurate range sample is cut from an already completed full render; it is not a fast draft-range composition engine.

## Narration and shots

- Future IndicF5 runs can preserve up to three verified candidates per unit before private cleanup. Existing runs without recovered candidate files cannot acquire alternatives retroactively.
- Candidate selection is local, source-hash checked and version bound. It reassembles each unit once in order, keeps the continuous narration clock and creates a version needing fresh review. Dirty drafts and active edits block replacement.
- Scene timing and audio duration are measured. IndicF5 word timing is proportional after silence tightening, not forced ASR alignment or a claim of natural delivery.
- The Shots tab uses an existing measured continuous narration. A story scene can contain several independently selected shots, including a 6+4-second selection for a 10-second interval. Missing/short footage blocks assembly rather than stretching the voice or silently inserting filler.
- Real opening/demo/proof footage is protected from generated substitution. Asset provenance is checked at the runtime boundary as well as in the picker.
- Local multi-shot assembly produces a labelled **needs-review derivative**. It does not borrow a prior approval, file itself as the canonical master, or trigger publication. The pilot uses whole-frame shots; presenter split composition continues through the existing renderer.
- Active assemblies stay singleflight. A new request after a terminal attempt verifies the cached MP4; failed attempts or missing/corrupt derivatives can rebuild into separate owned files while preserving prior evidence.

## Optional Veo adapter

The official Cloud REST adapter, capability validation, exact-input consent, price/access checks, cost reservations, safe import and durable operation recovery are implemented with mocked tests. Production construction supplies no configuration/token callbacks, so remote generation defaults disabled. No account, billing, allowance or live model access was checked.

`veo.submit` is non-idempotent. Lost operation identity enters reconciliation instead of blind resubmission. Known operation status can be polled safely; local cancellation does not promise remote cancellation or a refund. Reference/media inputs are owned, hashed and rechecked. The existing Flow import remains available.

Capability evidence is dated 27 October 2026, with an explicit recheck boundary. Old Gemini preview model IDs are not used. Flow credits are not assumed to fund a Cloud API call. Nothing here authorizes spending, uploads, downloads or a live pilot.

## Delivery and safety

Three format recipes offer selectable before/after draft changes. They are local rules, not an LLM evaluation of storytelling quality. Shared music and per-video caption settings flow into shot assembly.

Alternate 9:16, 1:1 and 16:9 deliveries contain the complete master on a light background. They preserve watermarks and burned captions, copy verified subtitle files and produce source-bound manifests. These are framing candidates, not optimized per-shot aspect-ratio layouts or approved publishing packages. Missing/corrupt delivery outputs can be recreated without duplicating active jobs.

Safety fixes add creator judgments to faceless videos, truthful queued/needs-review/skipped states, explicit unavailable-visual handling, Facebook image-post crash protection, per-video paid-voice preview guards and render-cache invalidation for cutaways.

Review 157 adds publisher-owned atomic follow-up retries for classified video errors and protects the crash-after-handoff boundary. Image posts intentionally resume manually after rate limits. Detailed policy, regression evidence and local real-take caption diagnostics are recorded in `REVIEW-157-RESOLUTION.md`.

## Verification and release

Focused tests cover persistence, CAS conflicts, rollback, no gesture renders, source selection, relinking, caption pixels, shot planning, mocked provider calls/recovery, synthetic voice/MP4 import and local assembly. A real headless browser exercises edit/undo/reopen/Apply and import binding at desktop/mobile sizes. The full suite is run through `node scripts/check-production-editor.mjs`, which invokes `npm test` and retains a bounded summary plus a local log.

A consistent read-only snapshot of the live migration-26 database migrated to 27 in an isolated folder. All 47 current projects opened as drafts without errors. A real copied project passed command autosave, undo/redo and close/reopen, with no new versions, jobs or approvals. This checks stored-project compatibility, not the full media-render/export acceptance gate. The depth-versus-polish render pixel comparison and browser flow passed. Final G1: 3,047 tests, 3,046 passed, zero failed and one opt-in live-web capture test skipped. Two real source takes also produced eight short caption-fallback diagnostics with unchanged original hashes; the packet remains needs-review.

Remaining roadmap work must not be reported as shipped:

- The full real-project edit → Apply → preview → final render → approved export acceptance, beyond the completed DB compatibility and short source-take caption diagnostics; the creator's exact-render delivery/visual/payoff judgments.
- A canonical reviewed-master filing path for the new whole-frame shot assembly, and presenter split assembly through that shot project.
- A final-composition draft-range renderer, richer independent track/clip editing, filmstrip/proxy caching and per-output crop/caption layout authoring.
- Pronunciation glossary and bounded one-line voice regeneration, explicit voice mixer controls and broader reusable effects/templates.
- AI edit suggestions as inspectable reversible proposals; the existing edit-chat path remains separate.
- Portable project import/reopen on another installation, media tags and additional library management.
- Live Veo authentication/configuration/access/billing verification, exact bounded authorization and a real pilot.
- Reconciliation of the existing analytics branch with the corrected audit; no causal performance claim is introduced here.

Migration 27 must be renumbered if another branch has taken that number before merge. Review, a passing full suite and the creator's go are required before merging, restarting or deploying. Human-only policy and manual creator checks stay unchanged.
