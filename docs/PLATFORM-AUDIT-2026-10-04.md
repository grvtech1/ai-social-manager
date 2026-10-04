# AI PopUp platform review — 4 October 2026

The manager has a useful production workflow and stronger safety checks after this review. Treat it as a reviewed local production assistant. Live automated publishing is still unproven for your accounts: the saved installation is export-only and contains no connected platform accounts.

This review covered application code, an isolated dashboard, real FFmpeg rendering, simulated platform failures, and a read-only snapshot of the saved installation. No social posts, credentials, paid generations or production settings were changed. The browser preview used separate data and ports with publishing, generation, scheduler and worker paused.

Additional working-tree changes appeared during the audit and were preserved. Verification covers a full source snapshot plus focused tests for two later media-module changes. At final source inspection, the current source hashes matched that verified coverage. The fixes below describe this audit's changes; separate additions such as pause-based sentence timing, recording advice, haze correction and the secret-store transport were not authored by this audit. The [change manifest](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/changes.json) records the baseline comparison and attribution limits.

## Actual saved setup

| Area | Observed state | Implication |
|---|---|---|
| Brand | AI PopUp | Brand identity is present. |
| Publishing | `export_only`; automatic publishing disabled | The manager packages approved videos for manual upload. Browser login to Instagram/YouTube does not connect the manager's official API adapters. |
| Connected accounts | No rows in the manager's accounts table | Neither platform's OAuth, upload permissions or public delivery was proven. |
| Voice | `upload` | The workflow waits for your actual recording. |
| Human review | `humanOnly=true` | Synthetic narration and AI avatars are blocked by QC. Labelled illustrative AI B-roll is currently permitted. |
| Language | `hi` (Hindi) | Standardise the channel's Hinglish writing convention in a future setup pass; do not assume the stored value says Hinglish. |
| Presenter default | `none` | Your camera/face still needs attaching per video or a deliberate default change. |
| Content | 7 awaiting review, 5 scripted, 2 researched, 3 cancelled | Review existing drafts before increasing generation volume. |
| Jobs | 4 historical `content.script` failures; no queued/running jobs in the snapshot | Diagnose those failures before enabling unattended drafting. They were not retried during the review. |
| Posts | None recorded in this manager | Posts created elsewhere have not become tracked publication history here. |

Snapshot: [redacted local readiness](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/live-readiness-redacted.json). These are saved local records, not live account permission checks.

The four saved script failures were classified from their error messages as provider/network unavailable. The snapshot's current drafting provider is `template`, which requires no drafting API credential. This does not prove the historical failures' root cause: review their job history before choosing whether to retry. [Redacted failure summary](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/script-failures-redacted.json).

## Changes implemented

| Finding | Change | Why it matters |
|---|---|---|
| A request scheduling both platforms could leave YouTube queued when Instagram failed | Scheduling now runs as one database transaction; repeated platform entries are rejected | A failed request cannot silently leave half the requested publication running. |
| Upload requests and requested schedules could be reported as public success | YouTube outcomes now use returned visibility, processing status and actual `publishAt` | Private, unlisted, still-processing and confirmed-public uploads have distinct statuses. |
| Processing could tie up the publish worker | Processing is checked with durable follow-up jobs and a bounded retry count | Restarting or processing delays do not require uploading another copy. |
| Reconciliation could infer a schedule solely from the old request | Verification uses the remote schedule; a known missing video ID stays in reconciliation | Prevents invented schedule confirmations and blind retries of a known upload. |
| Private uploads could influence public-content learning | The learning pool now includes only published posts | Private test uploads do not steer the channel's content recommendations. |
| Private uploads have no public timestamp, making the auto daily cap ineffective | The cap counts accepted upload attempts, including private/unlisted/processing/scheduled outcomes | Non-public uploads still consume the automation limit. |
| Failed source checks could refresh a successful-check timestamp; missing evidence was silently dropped | Failed checks preserve the previous successful timestamp; missing IDs are explicitly unverifiable | A blocked source cannot pass as recently verified. |
| Unavailable news sources could pass the final publishing gate | Time-sensitive publishing holds removed, changed, missing and unverifiable evidence for review | The app cannot publish fresh-news claims when their evidence cannot be checked. |
| Repeated unchanged fetches could report unresolved disputed evidence as OK | Editorial flags remain unresolved until explicitly reviewed | A successful HTTP request cannot clear a factual dispute. |
| The later QC report could lose to an earlier report at the same timestamp | Latest render/QC/approval selection has a deterministic insertion-order tie breaker | The newest blocking check wins. |
| Content could change during asynchronous approval hashing | Approval rechecks current version, state and render before committing | The approval remains tied to what was actually reviewed. |
| A failed QC rerun could leave an earlier approval publishable | The publishing step checks the latest QC and acknowledgements and revokes stale approval when needed | New blocking findings require a new review. |
| An automated source quote match was marked as human confirmation | Automated quote results remain separate; generated sources keep their manual verification pending | “Confirmed by a person” retains its meaning. A live quote contradiction now rejects the draft. |
| Feed-link trust treated unrelated `*.co.uk` sites as one publisher | Trust requires the same hostname, allowing only the `www` alias automatically | Public suffixes cannot be mistaken for a publisher's domain. Other legitimate subdomains require deliberate handling. |
| A fixed brighter/warmer studio grade worsened some phone clips | This audit added Neutral (default), Gentle contrast/detail and Brighter/warmer choices | Choose the grade for the actual recording. Your recorded face, motion and audio remain the source. The combined tree also has a separately added Clear haze profile; see its limits below. |
| Studio cache ignored grade and backdrop changes | Cache includes clip hash, profile/filter, backdrop, matte configuration, model identifier and pipeline version | New appearance settings generate a new studio clip and master render. |
| Studio compositor did not explicitly convert/tag the output colour matrix | SDR composition converts to limited-range Rec.709 and writes matching tags; HDR input asks for SDR export | Reduces colour/range interpretation errors in this compositor. This is not an HDR grading workflow. |
| Calendar rescheduling used the UTC calendar day | Calendar dates now use the configured publishing timezone; related updates are atomic | Late-night IST slots keep the intended local date. |

Primary implementation: [publisher](C:/Users/Gaurav/Documents/ai-social-manager/src/publishing/publisher.js), [YouTube outcome classification](C:/Users/Gaurav/Documents/ai-social-manager/src/publishing/youtube-outcome.js), [evidence](C:/Users/Gaurav/Documents/ai-social-manager/src/research/evidence.js), [QC](C:/Users/Gaurav/Documents/ai-social-manager/src/qc/checks.js), [approval store](C:/Users/Gaurav/Documents/ai-social-manager/src/content/store.js), [idea verification](C:/Users/Gaurav/Documents/ai-social-manager/src/research/idea-refill.js), [studio compositor](C:/Users/Gaurav/Documents/ai-social-manager/src/media/matte.js).

YouTube's documented API-project private restriction requires an audit to lift. Changing a UI visibility setting is not a promised workaround. The app now explains the audit/native-upload options and the need to check for duplicates. [Official upload documentation](https://developers.google.com/youtube/v3/docs/videos/insert), [official video status fields](https://developers.google.com/youtube/v3/docs/videos#status).

## Functionality worth keeping

- Immutable script versions and file hashes make approvals reviewable and reproducible.
- SQLite jobs, leases, saved upload sessions and reconciliation provide a useful recovery foundation.
- The dashboard is bound to localhost, has a session cookie and CSRF checks; Windows API secrets use DPAPI.
- Paid operations have a cost ledger, pause controls and budgets.
- Camera recordings can supply both real narration and real expressions. Phone recording, teleprompter, uploaded media and caption timing already exist.
- Platform-specific metrics, snapshot ages, sample-size thresholds and conservative learning weights avoid treating one lucky post as a strategy.
- Export bundles provide a practical route to native platform scheduling while the PC is off.

A read-only ACL review found inherited Modify permission on `data/session.key` and `data/secrets` for `CodexSandboxUsers` and two unresolved SIDs, in addition to the current user, System and Administrators. This does not establish whether the unresolved principals can currently authenticate, and the sandbox group's access may be intentional. It does mean user-only protection of the plaintext dashboard session key was not proven. Identify and review these grants before connecting publishing accounts; preserve authorised application access and do not remove unknown entries blindly. No ACLs or credentials were changed. [Permission evidence](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/acl-review.json), [principal identification](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/acl-principal-review.json).

The combined working tree also includes pause-based sentence timing, punctuation-aware caption chunks, quiz-card layout, a hook/ending continuity check, recording-quality advice and fixed-script/stdin transport for Windows secret encryption. These checks provide useful signals; script-based Hinglish captions still need listening against the recording, and a raised dark level alone cannot establish that a lens is smudged. The separately added **Clear and match** option adjusts tone, colour and simulated lighting towards the backdrop, even when haze removal is not selected. It can substantially alter shadows and skin tones; compare it with Neutral and watch the full result before approval. The final verification section records which version was tested.

## Remaining priorities

These are enhancements or account-dependent checks, not completed features.

| Priority | Gap and code basis | Recommended improvement | Acceptance test |
|---|---|---|---|
| P1 — before automatic posting | Official-account connection/public reach is unproven; no local account records | Add a publishing readiness panel for account/channel identity, scopes, token health, upload access and last confirmed public result. Perform one controlled upload per platform when authorised. | Correct account verified, expected visibility confirmed through API and signed-out playback, failed/expired tokens stop with a usable recovery action. |
| P1 — production workflow | Assets are attached by browser upload (`api-content.js`); no stable mobile-recording inbox | Add a watched recording inbox with completed-file detection, content ID manifest, file hash deduplication and unmatched-file review. Queue render only after a file stops changing. | Slow/incomplete copy never renders; duplicate copy makes one asset/job; unassigned files wait for selection; restart resumes safely. |
| P1 — credibility | Most generic package checks establish links/labels, not semantic support for every spoken claim (`qc/checks.js`, `media/facts.js`) | Carry supporting excerpt, source revision and reviewer decision with each factual claim through script, spoken transcript and metadata. Reject contradictory units/dates/names; retain a human review for meaning. | A linked but irrelevant source fails; a changed statistic or unit is caught in speech/caption/metadata; unsupported claims cannot be acknowledged into a fact. |
| P1 — recovered publication | Fallback search still matches recent uploads by title/caption (`publisher.js`, `youtubeFindRecentUpload`, `instagramFindRecent`) | Treat matches as candidates and add verified owner resolution. Strengthen identity with persisted remote IDs and unique upload correlation; a negative recent-list search is not proof of absence. | Two posts with the same title/caption cannot be mistaken for each other; ambiguous results never trigger a blind second publication. |
| P1 — visual quality | Studio mattes are 256×448 at 15 fps; phone softness/glare and all final composition paths remain a visual concern (`matte.js`, `split.js`, `render.js`) | Add fast/high-quality matte modes after CPU benchmarks, per-clip comparison preview, skin/highlight checks and explicit colour handling across every intermediate. Keep cache pipeline versions in step with worker, edge and composition changes, and pin the model revision. Integrate the previous manually calibrated 507 edit as a source-specific preset only after testing. | Inspect real glasses/hair/hand motion on a phone; measure skin/highlight drift and frame continuity in full exported masters; no clipped skin or visible edge flicker; algorithm updates cannot reuse an old cached appearance. |
| P1 — operability | Four failed script jobs; invalid stored settings fall back to defaults (`settings.js`) | Show why a job failed and which setup step fixes it. Expose invalid-settings recovery clearly instead of silently presenting defaults. Keep failed jobs and their evidence visible. | Missing provider/model, invalid settings and a render failure each produce one specific, actionable next step; no retry spends money without the configured rules. |
| P2 — niche fit | General news-feed filtering is AI-specific (`collector.js: AI_TERMS`) | Add configurable AI/tech/DevOps topics, primary source lists and series. Start with two AI lessons, one tech fix and one DevOps concept each week, changing the mix from actual results. | A relevant Kubernetes/Git/Linux item is retained without needing an AI keyword; off-topic headlines are rejected; series mix remains explicit. |
| P2 — user experience | Presenter/publishing screens display many technical choices and setup instructions | Make the main flow Topic → Record → Review → Schedule; put API setup in expandable details. Show waiting inputs, quality failures and next action on each card. Offer a strict real-voice/real-face preference separately from illustrative B-roll. | A new user finds the blocking step without opening logs; disabled capabilities explain the missing input; camera upload preserves chosen colour settings. |
| P2 — growth learning | Reach ranking and outliers are signals, not causal proof (`learning-loop.js`, `score.js`) | Track first-seconds retention where available, saves/shares per reach, profile visits/follows, production minutes and one experiment per week. Show sample size, metric age and missing values. | Missing metrics stay unavailable; compare within platform and matched ages; one outlier cannot force a content strategy change. |
| P2 — local hardening/recovery; resolve session access before account connection | Session-key/secrets ACLs include an inherited sandbox group and two unresolved principals; research DNS is checked before the fetch; source files are currently untracked in Git | Resolve which principals need access and protect the session credential while retaining authorised app workflows. Pin safe DNS resolution through the actual fetch, perform a disposable backup/restore drill, and establish a reviewed source baseline. | An unauthorised ordinary Windows account cannot read session credentials; authorised app workflows still work; redirect/DNS rebinding cannot fetch LAN targets; restore recovers source/DB/assets in isolation. |

No reach or virality guarantee follows from these features. The useful goal is more repeatable production, clearer facts and observable publication/results.

## Recommended operating flow

```mermaid
flowchart LR
  R[Primary sources and audience questions] --> E[Claim evidence and practical topic]
  E --> S[Short Hinglish script and real demo]
  S --> V[Your camera and voice recording]
  V --> Q[Edit, captions and quality checks]
  Q --> A[Watch and approve exact version]
  A --> P[Official publish or native schedule]
  P --> C[Confirm public result]
  C --> L[72-hour and 7-day observations]
  L --> E
```

Start by reviewing the existing seven drafts awaiting review. Use a result-first hook, show one real useful action, keep the explanation conversational, and finish with one specific viewer action. Record each new topic rather than reusing speech that says something else. Keep AI-generated app demos and synthetic versions of your expressions out of the main teaching demonstration.

Before switching from export-only, prove account identity, permissions and delivery. Instagram app-driven schedules require the computer and manager to be running. Native scheduling is the practical fallback for PC downtime. Fresh news now stops when a source is blocked, so use an accessible primary source or move the item back to review.

## Verification and recovery

- Full-suite command: `node scripts/verify-platform-audit.mjs --snapshot`. It copies source/configuration/tests/assets into a fixed verification tree, shares installed dependencies, uses disposable test databases, requires zero failed/skipped/cancelled/todo tests, and captures the complete TAP output and source hashes. Production data and secrets are excluded. Without `--snapshot`, a source change during the run invalidates the result.
- Full snapshot result: **154/154 passed; zero failed, skipped, cancelled or todo**, Node v24.13.1, completed 4 October 2026 at 04:36:09 UTC (10:06:09 IST). The snapshot's source was unchanged during testing. See [test results](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/test-results.json), [full test log](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/tests.tap) and the `testedRoot` recorded in the results.
- Verification history: an earlier version passed 149/149 tests. A subsequent mutable-tree run finished with 153/154 passing, one local HTTP upload connection error and three changed source files; that run was rejected. The same camera-upload test passed in the fixed snapshot without a retry wrapper. Its earlier connection error's root cause was not established. [Historical summaries](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/verification-history.json).
- Later media changes: `matte.js` and `studio-match.js` changed outside this audit after the snapshot was taken. **28/28 focused tests passed, with zero failed/skipped/cancelled/todo**, at 04:42:06 UTC (10:12:06 IST); their source was stable during the check. The selected tests exercise haze, actual neutral/matched FFmpeg composition, audio preservation, cache behaviour and publishing/evidence regressions. Current source hashes matched the full snapshot plus these verified late changes at final inspection, 04:43:01 UTC. This is not a claim that the entire suite was repeated on that later combined version. [Focused results](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/late-media-results.json), [focused log](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/late-media-tests.tap), [source comparison](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/changes.json).
- Platform publishing responses are simulated; tests do not prove live account delivery. Installed dependencies were shared with the snapshot; this was not a fresh-machine installation test.
- Regressions include atomic scheduling, actual remote visibility, a missing known video, bounded processing, blocked/missing evidence, stale approval, failed QC, auto limits, source-domain trust, colour cache invalidation and actual FFmpeg output.
- The SDR compositor test uses a full-range Rec.601 fixture, checks limited-range Rec.709 output, 30 frames, neutral RGB drift within 6 channel values, complete decoding and identical copied AAC bytes. This is a measurable technical check; it does not establish how your real footage looks or sounds on every device.
- In the isolated browser, the Gentle contrast/detail profile was selected, saved as a new version and reopened successfully. Publishing rows show private/unlisted/processing/scheduled statuses and their Check platform action. The later Clear and match addition was assessed through source and rendering checks; a fresh browser refresh could not attach to the in-app browser. The saved screenshots show the earlier verified controls. The disposable preview was shut down afterwards.
- Preview evidence: [studio](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/studio-preview.png), [publishing](C:/Users/Gaurav/Documents/ai-social-manager/.unlazy/platform-audit/publishing-preview.png).
- Recoverable source baseline: `C:/Users/Gaurav/Documents/Codex/2026-10-01/i-n/outputs/platform-audit-2026-10-03/baseline` with `baseline-sha256.json` beside it. It contains 160 source/config/test/document files; it excludes production data, secrets and dependencies. This source snapshot is not a complete data backup.

Load these backend changes by restarting the manager when production jobs are idle, using its normal stop/start scripts. This review used an isolated process and did not restart the live manager or enable any publication.
