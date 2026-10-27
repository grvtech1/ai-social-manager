# Review 157: publishing retry and caption fallback

Implementation is isolated on `codex/production-editor`, based on main `0befbd6`. No merge, restart, deployment, real publishing, cloud generation, upload or installation was performed.

## Publishing retries

`publish.post` keeps ownership of error classification. Known retryable failures save the scheduled post, finished retry attempt, follow-up job and parent handoff marker in one transaction. The content item leaves `uploading` and returns to `scheduled`. The child retains the upload session, remaining attempt budget, exponential backoff and valid provider `Retry-After` delay.

The generic queue still refuses blind retries of non-idempotent jobs. A crash before classification still requires reconciliation. A crash after the committed handoff recognizes the exact parent/child/post/attempt relationship and completes the old parent without starting a competing reconciliation while its child runs. Uncertain submissions and explicitly unsent/offline failures keep their existing separate recovery paths.

Instagram and Facebook image posts use **manual resume after rate limits**. Saved picture/container progress is retained, and the post records that automatic retry is off. The creator presses Publish later to resume. Unknown transport outcomes remain protected from automatic replay. This policy is intentional and tested for both platforms.

## Caption placement

When readable captions cannot fit below a measured face, both caption builders try a measured empty above-head band. A timed title, card or pop-up makes that upper band unavailable.

If no safe band is available, the compositor reserves a caption header and contains the complete picture beneath it. Every caption then uses the header; no cue keeps face coordinates from before the picture moved. The whole picture, source chips and generator watermarks remain visible. Caption cache version 3 invalidates earlier layout results. Unknown measurements and fallback framing produce a manual exact-render review check.

## Evidence

- Publishing/queue/offline focused gate: **23 tests passed**, including still-processing continuity, four-attempt exhaustion, malformed retry hints, crash handoff and both image-post resume policies.
- Caption fallback gate: **63 tests passed**, including actual burned-caption pixels, all-cue header promotion, title collision, mixed cue indices and preservation of picture corners.
- Safety and silhouette/QC checks: **13 tests passed**. Trial Reel regression: **5 tests passed**.
- Two real source takes: “AI game clones” and the recent Apple face take. Each produced natural and deliberately tight close-up diagnostics with chunk and kinetic captions: **8 clips total**. Output dimensions, duration, audio presence, caption clocks and original hashes were checked. Original hashes stayed unchanged.
- Source comparisons were visually inspected. These are short diagnostic excerpts, not finished episode candidates. ASR spelling, continuous face/mouth clearance, sound and creator visual judgment remain needs-review. Stored face samples are 2 fps with a conservative guard; no continuous mouth-tracking claim is made.
- The first post-review full run had **3,045 pass, 1 fail and 1 skip** across 3,047 tests. Its sole failure was an explicitly reported FFmpeg out-of-memory error in the existing 1080p depth fixture. An isolated rerun passed. The depth stage ran before the presenter's normal encoder thread budget, so decoder, filter and both encoder pools are now bounded to two threads, preserving the resolution, recipe, CRFs and pixel assertions.
- After that bound, the complete depth test file passed **11/11**, including full-resolution room/face pixel comparisons.
- Local packet: `.unlazy/editor155/real-media/run-ASWYZ1/NEEDS-REVIEW.md`; per-project comparison images and MP4/ASS/SRT/VTT files are next to it. No creator checks or approvals were acknowledged.
- Final full `npm test` / G1 after the memory bound: **3,047 tests; 3,046 passed; 0 failed; 1 skipped**, in 1,816,821 ms (about 30 minutes). G1's success token and zero-exit evidence are recorded. The skip is the opt-in live-web page-capture test; the local editor browser test ran. Earlier failed/interrupted logs are retained locally.
- The final audit rechecked all 893 code/test files against the frozen SHA256 `c67e126fad2caaecdff20c51066990fd92a8fb76d5836f3b56c4a1796c1a3b3d`, both original source hashes, all eight diagnostic files and unchanged main `0befbd6`.

These fixes are ready for independent final-commit review. Merge/restart/deploy still require the creator's explicit go. The broader E1 real-project Apply-to-approved-export acceptance and remaining roadmap work are tracked separately in `EDITOR-155-IMPLEMENTATION.md`.
