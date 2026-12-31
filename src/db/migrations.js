// Ordered schema migrations. Never edit a shipped migration; append a new one.
export const migrations = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  publisher TEXT NOT NULL,
  trust_tier TEXT NOT NULL,
  is_vendor INTEGER NOT NULL DEFAULT 0,
  topics_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  last_status TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE research_runs (
  id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  stats_json TEXT,
  error TEXT
);

CREATE TABLE evidence (
  id TEXT PRIMARY KEY,
  source_id TEXT,
  url TEXT NOT NULL UNIQUE,
  publisher TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  excerpt TEXT,
  published_at TEXT,
  event_date TEXT,
  retrieved_at TEXT NOT NULL,
  content_hash TEXT,
  claims_json TEXT NOT NULL DEFAULT '[]',
  what_changed TEXT,
  why_it_matters TEXT,
  availability TEXT,
  pricing TEXT,
  regions TEXT,
  limitations TEXT,
  confidence TEXT NOT NULL DEFAULT 'low',
  open_questions_json TEXT NOT NULL DEFAULT '[]',
  extraction_method TEXT NOT NULL DEFAULT 'heuristic',
  trust_tier TEXT NOT NULL DEFAULT 'community',
  is_vendor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  last_checked_at TEXT,
  check_note TEXT
);
CREATE INDEX idx_evidence_published ON evidence(published_at);

CREATE TABLE topics (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  pillar TEXT NOT NULL,
  series TEXT,
  audience TEXT,
  problem TEXT,
  angle TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'candidate',
  score REAL NOT NULL DEFAULT 0,
  score_breakdown_json TEXT NOT NULL DEFAULT '{}',
  demand_json TEXT NOT NULL DEFAULT '{}',
  label TEXT NOT NULL DEFAULT 'editorial_recommendation',
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  idea_id TEXT,
  cluster_key TEXT,
  origin TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_topics_cluster ON topics(cluster_key) WHERE cluster_key IS NOT NULL;

CREATE TABLE topic_history (
  id TEXT PRIMARY KEY,
  topic_id TEXT,
  content_id TEXT,
  title TEXT NOT NULL,
  keywords_json TEXT NOT NULL,
  angle TEXT,
  covered_at TEXT NOT NULL
);

CREATE TABLE calendar_slots (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  slot_index INTEGER NOT NULL DEFAULT 0,
  pillar TEXT NOT NULL,
  series TEXT,
  topic_id TEXT,
  idea_id TEXT,
  title TEXT NOT NULL,
  audience TEXT,
  problem TEXT,
  hook TEXT,
  format TEXT,
  duration_s INTEGER,
  sources_json TEXT NOT NULL DEFAULT '[]',
  assets_needed TEXT,
  viewer_action TEXT,
  kind TEXT NOT NULL,
  experiment_json TEXT,
  content_id TEXT,
  status TEXT NOT NULL DEFAULT 'planned',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(date, slot_index)
);

CREATE TABLE content_items (
  id TEXT PRIMARY KEY,
  topic_id TEXT,
  slot_id TEXT,
  title TEXT NOT NULL,
  series TEXT,
  pillar TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  state TEXT NOT NULL,
  state_reason TEXT,
  current_version_id TEXT,
  approved_version_id TEXT,
  scheduled_at TEXT,
  target_platforms_json TEXT NOT NULL DEFAULT '["youtube","instagram"]',
  sample INTEGER NOT NULL DEFAULT 0,
  sample_label TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE content_versions (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL REFERENCES content_items(id),
  version_no INTEGER NOT NULL,
  package_json TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_by TEXT NOT NULL,
  change_note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(content_id, version_no)
);

CREATE TABLE renders (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  status TEXT NOT NULL,
  fingerprint TEXT,
  reused_from TEXT,
  dir TEXT,
  video_path TEXT,
  video_sha256 TEXT,
  cover_path TEXT,
  srt_path TEXT,
  vtt_path TEXT,
  ass_path TEXT,
  duration_s REAL,
  probe_json TEXT,
  timings_json TEXT,
  tts_provider TEXT,
  assets_json TEXT NOT NULL DEFAULT '[]',
  cost_usd REAL NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE qc_reports (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  render_id TEXT,
  result TEXT NOT NULL,
  checks_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  render_id TEXT,
  content_hash TEXT NOT NULL,
  video_sha256 TEXT,
  decision TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  note TEXT,
  acknowledged_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_reason TEXT
);

CREATE TABLE state_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  reason TEXT,
  actor TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  original_name TEXT,
  sha256 TEXT,
  origin TEXT NOT NULL,
  license TEXT,
  attribution TEXT,
  usage_rights TEXT NOT NULL,
  rights_note TEXT,
  platforms_allowed_json TEXT NOT NULL DEFAULT '["youtube","instagram"]',
  voice_consent INTEGER NOT NULL DEFAULT 0,
  illustrative INTEGER NOT NULL DEFAULT 0,
  privacy_checked INTEGER NOT NULL DEFAULT 0,
  content_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE accounts (
  platform TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  account_id TEXT,
  account_name TEXT,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  token_expires_at TEXT,
  connected_at TEXT,
  last_checked_at TEXT,
  last_error TEXT,
  details_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  version_id TEXT NOT NULL,
  approval_id TEXT NOT NULL,
  state TEXT NOT NULL,
  mode TEXT NOT NULL,
  scheduled_at TEXT,
  upload_session_json TEXT,
  remote_id TEXT,
  remote_container_id TEXT,
  remote_url TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  recovery_hint TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(content_id, platform, version_id)
);

CREATE TABLE publish_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT,
  error TEXT,
  details_json TEXT
);

CREATE TABLE exports (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  dir_path TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE media_shares (
  token TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  post_id TEXT,
  expires_at TEXT NOT NULL,
  used_count INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE oauth_states (
  state TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  verifier TEXT,
  redirect_uri TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after TEXT NOT NULL,
  lease_owner TEXT,
  lease_expires_at TEXT,
  idempotency_key TEXT,
  last_error TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE UNIQUE INDEX idx_jobs_idem ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_jobs_status ON jobs(status, run_after);

CREATE TABLE job_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id TEXT NOT NULL,
  at TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  data_json TEXT
);
CREATE INDEX idx_job_events_job ON job_events(job_id);

CREATE TABLE cost_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  day TEXT NOT NULL,
  month TEXT NOT NULL,
  provider TEXT NOT NULL,
  operation TEXT NOT NULL,
  model TEXT,
  units_json TEXT,
  estimated_usd REAL NOT NULL DEFAULT 0,
  actual_usd REAL,
  job_id TEXT,
  content_id TEXT,
  cached INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE ai_cache (
  key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE metric_definitions (
  platform TEXT NOT NULL,
  metric TEXT NOT NULL,
  label TEXT NOT NULL,
  definition TEXT NOT NULL,
  unit TEXT NOT NULL,
  source_url TEXT,
  PRIMARY KEY(platform, metric)
);

CREATE TABLE metric_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  collected_at TEXT NOT NULL,
  post_age_hours REAL,
  snapshot_label TEXT,
  source TEXT NOT NULL,
  import_id TEXT,
  raw_json TEXT
);
CREATE INDEX idx_obs_post ON metric_observations(post_id, metric);

CREATE TABLE metric_unavailable (
  post_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  metric TEXT NOT NULL,
  reason TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  PRIMARY KEY(post_id, platform, metric)
);

CREATE TABLE experiments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  hypothesis TEXT NOT NULL,
  variable TEXT NOT NULL,
  variants_json TEXT NOT NULL,
  primary_metric TEXT NOT NULL,
  compare_at_hours INTEGER NOT NULL DEFAULT 72,
  min_posts_per_arm INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'planned',
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE recommendations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  strength TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  body_md TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE learning_log (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  pattern TEXT NOT NULL,
  evidence_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'hypothesis',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  post_id TEXT,
  remote_comment_id TEXT,
  author TEXT,
  text TEXT NOT NULL,
  published_at TEXT,
  fetched_at TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  draft_reply TEXT,
  reply_remote_id TEXT,
  source TEXT NOT NULL,
  UNIQUE(platform, remote_comment_id)
);

CREATE TABLE corrections (
  id TEXT PRIMARY KEY,
  evidence_id TEXT,
  claim_text TEXT NOT NULL,
  reason TEXT NOT NULL,
  affected_json TEXT NOT NULL,
  draft_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'review_required',
  created_at TEXT NOT NULL
);

CREATE TABLE heartbeats (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_tick_at TEXT NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  details_json TEXT
);
`,
  },
  {
    version: 2,
    name: 'phone review, idea inbox, competitor watch, production time',
    sql: `
ALTER TABLE approvals ADD COLUMN minutes_spent INTEGER;

CREATE TABLE telegram_actions (
  token TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  qc_id TEXT,
  created_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE ideas_custom (
  id TEXT PRIMARY KEY,
  idea_json TEXT NOT NULL,
  origin TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE idea_drafts (
  id TEXT PRIMARY KEY,
  idea_json TEXT NOT NULL,
  verification_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  origin TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE competitor_videos (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  video_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  published_at TEXT,
  views INTEGER,
  fetched_at TEXT NOT NULL
);
`,
  },
  {
    version: 3,
    name: 'recording metadata (scene markers)',
    sql: `
-- Per-asset metadata, e.g. the scene markers you set while recording ({"markers":[2.4, 7.9]}).
ALTER TABLE assets ADD COLUMN meta_json TEXT;
`,
  },
  {
    version: 4,
    name: 'cloud render batches',
    sql: `
-- Videos rendered together on a cloud machine (Kaggle): collecting → uploading → processing →
-- running → importing → done | failed. sent_json = the [{contentId, versionId}] packed.
CREATE TABLE cloud_batches (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  status TEXT NOT NULL,
  content_ids_json TEXT NOT NULL DEFAULT '[]',
  sent_json TEXT NOT NULL DEFAULT '[]',
  owner TEXT,
  dataset_ref TEXT,
  kernel_ref TEXT,
  kernel_url TEXT,
  code_hash TEXT,
  kernel_version INTEGER,
  bytes INTEGER,
  polls INTEGER NOT NULL DEFAULT 0,
  poll_errors INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX cloud_batches_status ON cloud_batches(status);
`,
  },
  {
    version: 5,
    name: 'tracked links (posts made outside the app)',
    sql: `
-- Posts you asked the app to follow (Results → Published links). Their numbers go to
-- metric_observations with post_id = this id. Nothing here touches content, approvals or posts.
CREATE TABLE tracked_links (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  remote_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  published_at TEXT,
  duration_s REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(platform, remote_id)
);
`,
  },
  {
    version: 6,
    name: 'my videos on Home (which file a tracked post is)',
    sql: `
-- The file name of the video in data/uploads/my-videos that this post is, so Home can show it with
-- the post's numbers. One video on YouTube and Instagram = two links naming the same file.
ALTER TABLE tracked_links ADD COLUMN video_file TEXT;
`,
  },
  {
    version: 7,
    name: 'cloud batch cleanup tracking',
    sql: `
-- Tracks whether the Kaggle dataset (recordings) and notebook were confirmed deleted.
-- cleanup_pending_json: JSON array of human-readable steps left to verify; null when done.
-- cleanup_verified_at: set when all resources are confirmed gone.
ALTER TABLE cloud_batches ADD COLUMN cleanup_pending_json TEXT;
ALTER TABLE cloud_batches ADD COLUMN cleanup_verified_at TEXT;
`,
  },
  {
    version: 8,
    name: 'the cover he chose for a render',
    sql: `
-- The cover he picked in Studio → Cover: { run, id, look, take, t, line, chosenAt }. Only a chosen cover
-- is ever sent to YouTube or Instagram; null = the render's own automatic cover, never uploaded.
ALTER TABLE renders ADD COLUMN cover_choice_json TEXT;
-- The chosen cover's sha256 when he approved (null: none chosen). A cover changed later holds the post for review.
ALTER TABLE approvals ADD COLUMN cover_sha256 TEXT;
`,
  },
  {
    version: 9,
    name: 'image posts',
    sql: `
-- Image posts (an Instagram carousel / a YouTube image post): AI news and practical AI use-cases, read not heard.
-- Kept apart from content_items: no video, no render/QC pipeline; he approves the exact pictures and caption.
-- state: generating → review → approved → published (any platform posted) | rejected | failed
CREATE TABLE image_posts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                       -- news | daily | work
  title TEXT NOT NULL,
  state TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'manual',    -- manual | auto (the daily draft)
  topic_id TEXT,                            -- news: the research topic it covers
  theme TEXT,                               -- daily/work: the use-case theme
  evidence_ids_json TEXT NOT NULL DEFAULT '[]',
  spec_json TEXT,                           -- slides + caption + hashtags + sources (src/imageposts/spec.js)
  spec_hash TEXT,
  render_dir TEXT,                          -- under data/media/image-posts
  slides_json TEXT NOT NULL DEFAULT '[]',   -- [{ png, jpg, sha256, pngSha256, type }] paths relative to data/media
  render_issues_json TEXT NOT NULL DEFAULT '[]',
  approved_hash TEXT,                       -- sha256 over the spec hash and every slide JPEG at approval
  approved_at TEXT,
  ig_state_json TEXT,                       -- Instagram publish steps (containers, media id), resumable
  ig_posted_at TEXT,
  ig_url TEXT,
  yt_posted_at TEXT,
  yt_url TEXT,
  generation_json TEXT,                     -- { provider, model, at }
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_image_posts_state ON image_posts(state, created_at);
CREATE INDEX idx_image_posts_topic ON image_posts(topic_id);
`,
  },
  {
    version: 10,
    name: 'image posts on a Facebook Page',
    sql: `
-- The same approved pictures and caption as one Facebook Page post (src/publishing/facebook.js).
ALTER TABLE image_posts ADD COLUMN fb_state_json TEXT;   -- Facebook publish steps (photo ids, post id), resumable
ALTER TABLE image_posts ADD COLUMN fb_posted_at TEXT;
ALTER TABLE image_posts ADD COLUMN fb_url TEXT;
`,
  },
  {
    version: 11,
    name: 'AI Edit decisions',
    sql: `
-- His decisions on what AI Edit chose (src/analytics/edit-learning.js): a point he changed after the
-- storyboard, a storyboard he approved, a take he switched, words he cut or kept, a chat request.
-- The next storyboard's prompt learns from them.
CREATE TABLE edit_decisions (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_edit_decisions_kind ON edit_decisions(kind, created_at);
`,
  },
  {
    version: 12,
    name: 'image post templates',
    sql: `
-- The look an image post is made in (src/imageposts/templates/rules.js): breaking, chat, quiz, mistake, top3 or
-- classic. NULL = made before templates = classic.
ALTER TABLE image_posts ADD COLUMN template TEXT;
`,
  },
  {
    version: 13,
    name: 'learning loop: his feedback and the rules he confirms',
    sql: `
-- Every word he gives about a video (src/learning/ledger.js), sorted on this PC; never sent to any AI.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  content_id TEXT,
  version_id TEXT,
  render_id TEXT,
  source TEXT NOT NULL,
  rating TEXT,
  text TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  detail_json TEXT NOT NULL DEFAULT '{}',
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_feedback_content ON feedback(content_id, created_at);
CREATE INDEX idx_feedback_source ON feedback(source, created_at);
-- His own sorting of words the decoder did not know (a chip he picked), used first next time.
CREATE TABLE feedback_phrases (
  phrase TEXT PRIMARY KEY,
  tag TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
-- Rules from the closed list in src/learning/registry.js: suggested, confirmed by him, undone by him, expired.
CREATE TABLE learned_rules (
  key TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('candidate', 'confirmed', 'refuted', 'expired')),
  value_json TEXT NOT NULL DEFAULT 'null',
  evidence_json TEXT NOT NULL DEFAULT '[]',
  history_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at TEXT
);
`,
  },
  {
    version: 14,
    name: 'kaggle accounts: GPU time of the app runs that are not render batches',
    sql: `
-- One row per Kaggle run the app made besides render batches (cloud_batches keeps those): a transcription,
-- an AI clip run. The account is the Kaggle username; the weekly GPU meter adds these up (src/cloud/accounts.js).
CREATE TABLE kaggle_usage (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX kaggle_usage_finished ON kaggle_usage(finished_at);
`,
  },
  {
    version: 15,
    name: 'AI clips: free AI B-roll made on Kaggle, one run per video',
    sql: `
-- One run of free AI clips for a video (src/cloud/ai-clips.js): the shots he approved go up as a private Kaggle
-- dataset, a private notebook makes the clips, they come back as AI-generated clips of their points.
CREATE TABLE ai_clip_runs (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  engine TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'uploading', 'processing', 'running', 'importing', 'done', 'failed', 'cancelled')),
  tasks_json TEXT NOT NULL DEFAULT '[]',
  owner TEXT,
  dataset_ref TEXT,
  kernel_ref TEXT,
  kernel_url TEXT,
  dataset_seen INTEGER NOT NULL DEFAULT 0,
  notebook_seen INTEGER NOT NULL DEFAULT 0,
  polls INTEGER NOT NULL DEFAULT 0,
  poll_errors INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  result_json TEXT,
  cleanup_json TEXT,
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_ai_clip_runs_content ON ai_clip_runs(content_id, created_at);
CREATE INDEX idx_ai_clip_runs_status ON ai_clip_runs(status);
`,
  },
  {
    version: 16,
    name: 'posts: publish options chosen per post (Instagram Trial Reels)',
    sql: `
-- What he chose for one post in Publish, as JSON: { "trial": "MANUAL" | "SS_PERFORMANCE" } for an Instagram Trial Reel.
ALTER TABLE posts ADD COLUMN options_json TEXT;
`,
  },
  {
    version: 17,
    name: 'comment → DM rules and send log',
    sql: `
-- One rule per content item: which keywords trigger an auto-DM to the commenter.
-- Instagram only; Facebook Page needs pages_messaging (not granted); YouTube has no DMs.
CREATE TABLE keyword_dm_rules (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL REFERENCES content_items(id),
  platform TEXT NOT NULL DEFAULT 'instagram',
  keywords_json TEXT NOT NULL,     -- ["plus","link"] — lowercase, stored as normalised
  message TEXT NOT NULL,           -- the DM text, sent exactly as written (never through AI)
  public_reply TEXT,               -- optional comment-reply posted after the DM
  enabled INTEGER NOT NULL DEFAULT 0,
  problem TEXT,                    -- set when a send fails due to token/permission; cleared on save
  checked_json TEXT NOT NULL DEFAULT '{}', -- { "<media_id>": "<ISO timestamp>" } last-checked per post
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(content_id, platform)
);

-- One row per comment that matched a rule (only matching comments are stored).
-- comment_id is UNIQUE: a comment can never receive two DMs.
CREATE TABLE keyword_dm_sends (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES keyword_dm_rules(id),
  post_id TEXT NOT NULL,           -- posts.id
  media_id TEXT NOT NULL,          -- Instagram media id (remote_id)
  comment_id TEXT NOT NULL UNIQUE, -- Instagram comment id
  commenter_id TEXT NOT NULL,
  commenter_username TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending','sent','failed','skipped')),
  reason TEXT,                     -- for failed/skipped
  message_id TEXT,                 -- Instagram message_id on success
  public_reply_id TEXT,            -- remote reply id if a public_reply was posted
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX idx_kds_rule_media_commenter ON keyword_dm_sends(rule_id, media_id, commenter_id);
CREATE INDEX idx_kds_status_sent ON keyword_dm_sends(status, sent_at);
`,
  },
  {
    version: 18,
    name: 'comment → DM: a rule may answer every comment',
    sql: `
-- 1: every comment on the video gets the DM, no keyword needed (his ask, 22 Oct 2026). The other rules still hold:
-- no DM to a comment with a link or to his own comment, one per person, within 7 days, the caps. 0: keywords only.
ALTER TABLE keyword_dm_rules ADD COLUMN every_comment INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    version: 19,
    name: 'comment → DM: attempt counter survives retryable/account failures',
    sql: `
-- One row per DM attempt. failedDm deletes the keyword_dm_sends row on retryable/account errors so the
-- comment stays eligible for the next run, but that erased the attempt from the hourly/daily caps.
-- This table keeps every attempt counted regardless of outcome so the caps are always accurate.
-- Pruned together with keyword_dm_sends: rows older than 40 days (30-day post window + 7-day DM window + margin).
CREATE TABLE keyword_dm_attempts (
  id      TEXT NOT NULL PRIMARY KEY,
  rule_id TEXT NOT NULL,
  at      TEXT NOT NULL,
  outcome TEXT NOT NULL
);
CREATE INDEX idx_kda_at ON keyword_dm_attempts(at);
-- The attempts made before this table existed keep counting towards today's caps (no fresh start on deploy).
INSERT INTO keyword_dm_attempts (id, rule_id, at, outcome)
  SELECT 'kda_m19_' || id, rule_id, created_at, status FROM keyword_dm_sends WHERE status IN ('sent', 'failed');
`,
  },
  {
    version: 20,
    name: 'comment → DM: offer link and auto-enable tracking',
    sql: `
ALTER TABLE keyword_dm_rules ADD COLUMN offer_link TEXT;
ALTER TABLE keyword_dm_rules ADD COLUMN auto_enabled_at TEXT;
`,
  },
  {
    version: 21,
    name: 'comment to DM: retain the latest comment-read result per Reel',
    sql: `ALTER TABLE keyword_dm_rules ADD COLUMN last_check_json TEXT NOT NULL DEFAULT '{}';`,
  },
  {
    version: 22,
    name: 'approvals: store per-check override reasons (Wave F QC override)',
    // Each override is { id, reason }; reasons are stored here only — they never reach any AI,
    // the learning ledger, cloud bundles or Telegram (see src/qc/override.js and src/learning/ledger.js).
    sql: `ALTER TABLE approvals ADD COLUMN overrides_json TEXT NOT NULL DEFAULT '[]';`,
  },
  {
    version: 23,
    name: 'IndicF5 voice runs (Wave H2: free cloned voice on Kaggle)',
    // One run of the IndicF5 voice pipeline for a content version (src/cloud/voice-runs.js):
    // the creator's reference clip goes to his own Kaggle dataset; a private notebook runs
    // IndicF5, picks the best take per unit and joins them; vo.wav and vo_timeline.json come back.
    // ref_asset_id: the voice_ref asset whose clip was uploaded (laptop-only job type).
    // units_json: transliterated units (Devanagari + Roman token pairs per unit), set after transliterateVoice.
    sql: `
CREATE TABLE voice_runs (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'transliterating', 'uploading', 'running', 'downloading', 'done', 'failed', 'cancelled')),
  ref_asset_id TEXT,
  units_json TEXT NOT NULL DEFAULT '[]',
  owner TEXT,
  dataset_ref TEXT,
  kernel_ref TEXT,
  kernel_url TEXT,
  dataset_seen INTEGER NOT NULL DEFAULT 0,
  notebook_seen INTEGER NOT NULL DEFAULT 0,
  polls INTEGER NOT NULL DEFAULT 0,
  poll_errors INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  result_json TEXT,
  cleanup_json TEXT,
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_voice_runs_content ON voice_runs(content_id, created_at);
CREATE INDEX idx_voice_runs_status ON voice_runs(status);
`,
  },
  {
    version: 24,
    name: 'wave-i: cover carry-over field + health alerts table',
    sql: `
-- Wave I item 2: which previous render a cover was inherited from (NULL = not carried over).
ALTER TABLE renders ADD COLUMN cover_carried_from TEXT;

-- Wave I item 3: one row per source per day; INSERT OR IGNORE prevents repeat Telegram pings.
CREATE TABLE health_alerts (
  id      TEXT NOT NULL PRIMARY KEY,  -- 'health:{source}:{YYYY-MM-DD}'
  source  TEXT NOT NULL,
  status  TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
`,
  },
  {
    // Number 25 may be renumbered at merge (other branches may add migrations too); it only has to come after 24.
    version: 25,
    name: 'comment → DM: a rule may target an image post (Instagram carousel)',
    // SQLite cannot drop a foreign key in place, so the table is rebuilt (its 12-step procedure): foreign keys are off
    // while it runs, and the tables named here are checked before it commits (database.js).
    foreignKeyCheck: ['keyword_dm_rules', 'keyword_dm_sends'],
    sql: `
-- content_id is now a video's content_items.id or an image post's image_posts.id (ip_…): the same one rule per target
-- and platform. No foreign key: it may name either table (saveKeywordRule checks the target exists; neither table's
-- rows are ever deleted). Every column and row stays as it was; keyword_dm_sends keeps its key to keyword_dm_rules(id).
CREATE TABLE keyword_dm_rules_new (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'instagram',
  keywords_json TEXT NOT NULL,
  message TEXT NOT NULL,
  public_reply TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  problem TEXT,
  checked_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  every_comment INTEGER NOT NULL DEFAULT 0,
  offer_link TEXT,
  auto_enabled_at TEXT,
  last_check_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE(content_id, platform)
);
INSERT INTO keyword_dm_rules_new (id, content_id, platform, keywords_json, message, public_reply, enabled, problem, checked_json, created_at, updated_at, every_comment, offer_link, auto_enabled_at, last_check_json)
  SELECT id, content_id, platform, keywords_json, message, public_reply, enabled, problem, checked_json, created_at, updated_at, every_comment, offer_link, auto_enabled_at, last_check_json FROM keyword_dm_rules;
DROP TABLE keyword_dm_rules;
ALTER TABLE keyword_dm_rules_new RENAME TO keyword_dm_rules;
`,
  },
  {
    // Number 26 may be renumbered at merge (other branches may add migrations too); it only has to come after 25.
    version: 26,
    name: 'AI muqabla: compare runs, their blind results, and each per-task pick\'s outcome',
    sql: `
-- One "AI muqabla": the same prompt to 2–3 free AIs (src/ai/compare.js). Nothing he types is stored: his verdict is a
-- label (A/B/C) or "none". context_json holds what the job needs (content id, skipped AIs), never prompt text.
CREATE TABLE ai_compare_runs (
  id TEXT PRIMARY KEY,
  task TEXT NOT NULL,
  content_id TEXT,
  privacy_class TEXT NOT NULL DEFAULT 'private',
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'ready', 'failed', 'decided')),
  job_id TEXT,
  verdict TEXT CHECK (verdict IN ('picked', 'none')),
  picked_label TEXT,
  result_ref TEXT,
  context_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  decided_at TEXT
);
CREATE INDEX idx_ai_compare_runs_task ON ai_compare_runs(task, created_at);
CREATE INDEX idx_ai_compare_runs_content ON ai_compare_runs(content_id, created_at);

-- One result per AI in a run, blind (label) until the verdict. output_json keeps the draft for reference.
CREATE TABLE ai_compare_entries (
  run_id TEXT NOT NULL REFERENCES ai_compare_runs(id),
  label TEXT NOT NULL CHECK (label IN ('A', 'B', 'C')),
  provider TEXT NOT NULL,
  model TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'failed', 'busy')),
  json_status TEXT CHECK (json_status IN ('clean', 'repaired', 'failed')),
  ms INTEGER,
  findings INTEGER,
  fact_problems INTEGER,
  checks_json TEXT NOT NULL DEFAULT '[]',
  output_json TEXT,
  error TEXT,
  PRIMARY KEY (run_id, label)
);

-- Daily use: what each per-task pick did (ok / fell_back / failed / skipped), so a busy pick counts as its failure.
CREATE TABLE ai_task_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task TEXT NOT NULL,
  picked TEXT NOT NULL,
  answered TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'fell_back', 'failed', 'skipped')),
  reason TEXT,
  ms INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX idx_ai_task_calls_pick ON ai_task_calls(task, picked, at);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 27,
    name: 'production editor: persistent drafts, personal presets and Veo operation ledger',
    sql: `
CREATE TABLE edit_drafts (
  content_id TEXT PRIMARY KEY REFERENCES content_items(id),
  base_version_id TEXT NOT NULL REFERENCES content_versions(id),
  rev INTEGER NOT NULL DEFAULT 0,
  project_json TEXT NOT NULL,
  base_json TEXT NOT NULL,
  commands_json TEXT NOT NULL DEFAULT '[]',
  cursor INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE editor_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  settings_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE shot_projects (
  content_id TEXT PRIMARY KEY REFERENCES content_items(id),
  version_id TEXT NOT NULL REFERENCES content_versions(id),
  rev INTEGER NOT NULL DEFAULT 0,
  plan_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE veo_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL DEFAULT 0,
  state_json TEXT NOT NULL DEFAULT '{"attempts":{},"spentMicros":0}'
);
INSERT INTO veo_state (id, rev, state_json) VALUES (1, 0, '{"attempts":{},"spentMicros":0}');
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 28,
    name: 'moves engine: move_timelines for word-anchored on-screen motion effects',
    sql: `
-- One approved timeline per video version: director → rules → layout → render.
-- moves_json holds the array of move instances (word-anchored, params, placement).
-- checks_json holds per-instance rule outcomes (literal match, number match, face-free, pacing).
CREATE TABLE move_timelines (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'rejected')),
  director TEXT NOT NULL DEFAULT 'baseline',
  moves_json TEXT NOT NULL DEFAULT '[]',
  checks_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_move_timelines_version ON move_timelines(version_id, status, created_at);
CREATE INDEX idx_move_timelines_content ON move_timelines(content_id, created_at);
`,
  },
  {
    version: 29,
    name: 'moves: UNIQUE(content_id, version_id) on move_timelines',
    sql: `
-- L4: deduplicate before adding the unique index so existing databases with
-- duplicate rows do not fail the migration.  Keep the NEWEST row per pair.
DELETE FROM move_timelines WHERE id NOT IN (
  SELECT id FROM (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY content_id, version_id ORDER BY updated_at DESC) rn
    FROM move_timelines
  ) sub WHERE rn = 1
);
CREATE UNIQUE INDEX idx_move_timelines_unique ON move_timelines(content_id, version_id);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 30,
    name: 'voice engine column: track which Kaggle engine produced each run',
    sql: `
ALTER TABLE voice_runs ADD COLUMN engine TEXT NOT NULL DEFAULT 'indicf5';
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 31,
    name: 'riso: episode registry and step history for the AI-andar-se series',
    sql: `
-- v31 riso: episode registry and immutable step history (Phase 1).
-- riso_voice_runs (Phase 6) is NOT added here: its content_id NOT NULL constraint
-- would clash with the existing voice_runs flow. It gets its own migration (v32).
CREATE TABLE riso_episodes (
  id TEXT PRIMARY KEY,                       -- ep_<base36time><rand>
  reel_rel TEXT NOT NULL UNIQUE,             -- folder name under reelsProjectsRoot(), e.g. ai-moe-ep4
  series TEXT NOT NULL,
  number INTEGER,
  title TEXT NOT NULL,
  manifest_sha TEXT NOT NULL,               -- sha256(episode.json) for drift detection
  content_id TEXT,                           -- set by the filing step (the draft); NULL until filed via the app
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_riso_episodes_series ON riso_episodes(series, number);

CREATE TABLE riso_steps (
  id TEXT PRIMARY KEY,                       -- rs_<base36time><rand>
  episode_id TEXT NOT NULL REFERENCES riso_episodes(id),
  kind TEXT NOT NULL CHECK (kind IN ('voice','pick','timeline','stills','render','gate','file')),
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','accepted','failed','cancelled','superseded')),
  parent_id TEXT,                            -- pick->voice, timeline->pick, stills->timeline, etc.
  input_key TEXT NOT NULL,                   -- sha256(parent_id + stage tree sha + engine sha + options)
  engine_sha TEXT,                           -- the riso engine pack sha used for this step
  job_id TEXT,                               -- the app job id when a worker job was queued
  out_rel TEXT,                              -- relative path to the output (inside reel/app/ or scratch)
  result_json TEXT,                          -- step result (immutable once set)
  error TEXT,
  decided_at TEXT,                           -- timestamp of "Use this narration" / "Stills look right"
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Prevent two live steps of the same kind for the same episode (failed/cancelled/superseded are allowed duplicates).
CREATE UNIQUE INDEX idx_riso_steps_live ON riso_steps(episode_id, kind, input_key)
  WHERE status NOT IN ('failed','cancelled','superseded');
CREATE INDEX idx_riso_steps_episode ON riso_steps(episode_id, kind, created_at);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 32,
    name: 'riso Phase 6: voice runs keyed by episode (not content item)',
    sql: `
-- v32: riso_voice_runs for the series takes pipeline (Phase 6).
-- Separate from voice_runs (which has content_id NOT NULL) so the existing voice flow is untouched.
-- Status lifecycle: queued → uploading → running → downloading → done/failed/cancelled.
CREATE TABLE riso_voice_runs (
  id            TEXT PRIMARY KEY,              -- rvr_<base36time><rand>
  episode_id    TEXT NOT NULL,                 -- references riso_episodes(id)
  step_id       TEXT NOT NULL,                 -- references riso_steps(id)
  status        TEXT NOT NULL CHECK (status IN ('queued','uploading','running','downloading','done','failed','cancelled')),
  owner         TEXT,                          -- Kaggle username (set at dispatch time)
  seeds_json    TEXT NOT NULL,                 -- JSON array of seed integers
  units_sha     TEXT NOT NULL,                 -- sha256(units JSON) — idempotency key
  run_name      TEXT NOT NULL UNIQUE,          -- stable slug used as the Kaggle dataset/notebook name base
  dataset_ref   TEXT,                          -- owner/slug of the Kaggle dataset
  kernel_ref    TEXT,                          -- owner/slug of the Kaggle notebook
  kernel_url    TEXT,                          -- https://www.kaggle.com/code/owner/slug
  dataset_seen  INTEGER NOT NULL DEFAULT 0,
  notebook_seen INTEGER NOT NULL DEFAULT 0,
  polls         INTEGER NOT NULL DEFAULT 0,
  poll_errors   INTEGER NOT NULL DEFAULT 0,
  gpu_retries   INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  result_json   TEXT,
  cleanup_json  TEXT,
  created_at    TEXT NOT NULL,
  submitted_at  TEXT,
  started_at    TEXT,
  finished_at   TEXT,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_riso_voice_runs_episode ON riso_voice_runs(episode_id, status, created_at);
CREATE INDEX idx_riso_voice_runs_step    ON riso_voice_runs(step_id, status);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 33,
    name: 'v3 step 0: tool_calls telemetry (one row per AI provider request)',
    sql: `
-- v33: feeds the scorecard (scripts/scorecard.mjs) and the preflight panel (src/ops/preflight.js). Additive only.
CREATE TABLE tool_calls (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,                 -- 'llm' today (later asr, tts, render)
  provider    TEXT NOT NULL,                 -- gemini, openrouter, anthropic, openai_compatible, local ...
  task        TEXT,                          -- the call's task / cost operation (script, ideas, ...)
  started_at  TEXT NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  ok          INTEGER NOT NULL,              -- 1 answered, 0 failed
  error_code  TEXT,                          -- AppError code of a failed request
  cache_hit   INTEGER NOT NULL DEFAULT 0,    -- 1 = answered from ai_cache, no request sent
  content_id  TEXT
);
CREATE INDEX idx_tool_calls_kind_started ON tool_calls(kind, started_at);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 34,
    name: 'v5 P1B: ai_picks (what the AI changed, with the exact state before, so Undo can put it back)',
    sql: `
-- v34: one row per AI change to looks, the hook or a cover. Additive only.
CREATE TABLE ai_picks (
  id          TEXT PRIMARY KEY,
  content_id  TEXT NOT NULL,
  version_id  TEXT,
  kind        TEXT NOT NULL,              -- 'look' | 'hook' | 'cover' (checked in code; a later 'caption' needs no rebuild)
  target      TEXT NOT NULL,              -- 'looks' | 'hook' | a render id
  before_json TEXT,                       -- exact state before; NULL = there was nothing
  after_json  TEXT NOT NULL,
  reason      TEXT NOT NULL,
  actor       TEXT NOT NULL DEFAULT 'ai',
  created_at  TEXT NOT NULL,
  undone_at   TEXT,
  undone_by   TEXT
);
CREATE INDEX idx_ai_picks_content ON ai_picks(content_id, kind, created_at);
CREATE INDEX idx_ai_picks_open    ON ai_picks(content_id, created_at) WHERE undone_at IS NULL;
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 35,
    name: 'v5 P1B: line_looks (the look of each script line, outside the package so a look never revokes approval)',
    sql: `
-- v35: keyed by (content_id, line_id), not per version. Additive only; 'look' is checked in code (src/looks/catalog.js).
CREATE TABLE line_looks (
  content_id TEXT NOT NULL,
  line_id    TEXT NOT NULL,
  version_id TEXT NOT NULL,               -- version it was last written on (information)
  look       TEXT NOT NULL,               -- face | 3d | screen | riso | clip | text
  source     TEXT NOT NULL CHECK (source IN ('ai','owner')),
  reason     TEXT NOT NULL DEFAULT '',
  text_hash  TEXT NOT NULL,
  words      TEXT NOT NULL DEFAULT '',    -- the line's normalised words when written (max 400 chars): a small edit of his line keeps his pick
  rev        INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (content_id, line_id)
);
CREATE INDEX idx_line_looks_version ON line_looks(content_id, version_id);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 36,
    name: 'W0.4: catch_up_offers (the offers to post a missed slot, and the one click each may use)',
    sql: `
-- v36: one row per miss (post + the time the miss was written), kept so a restart reuses the same key and a key is used once.
-- Additive only. Dropping it loses nothing but the offers: they are worked out again from publish_attempts and approvals.
CREATE TABLE catch_up_offers (
  offer_key   TEXT PRIMARY KEY,           -- post id + '@' + the missed attempt's finished_at
  post_id     TEXT NOT NULL,
  platform    TEXT NOT NULL,
  slot_at     TEXT,                       -- the planned time that was missed
  missed_at   TEXT NOT NULL,              -- when the miss was written
  expires_at  TEXT NOT NULL,              -- missed_at + 12 h
  reason_code TEXT NOT NULL,              -- asleep | worker_busy | approval_revoked | retry | other
  created_at  TEXT NOT NULL,              -- the first time it was offered
  used_at     TEXT,                       -- his click: a key is used once
  used_by     TEXT
);
CREATE INDEX idx_catch_up_offers_post ON catch_up_offers(post_id);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 37,
    name: 'W0.3: voice_words (the word dictionary: script word -> how it is spoken)',
    sql: `
-- v37: one row per script word and engine. Additive only; its down step is DOWN_37 (src/db/migrations-down.js).
CREATE TABLE voice_words (
  rom_key    TEXT NOT NULL,                 -- script word: lower-case, edge punctuation removed
  engine     TEXT NOT NULL DEFAULT 'any',   -- 'any' | 'zonos' | 'voxcpm2' | 'indicf5'
  dev        TEXT NOT NULL,                 -- what is spoken, in Hindi letters; may hold a space or hyphen
  source     TEXT NOT NULL CHECK (source IN ('seed','ai','owner')),
  status     TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','confirmed')),
  readings   INTEGER NOT NULL DEFAULT 1,    -- more than 1: a word with two readings
  uses       INTEGER NOT NULL DEFAULT 0,
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (rom_key, engine)
);
CREATE INDEX idx_voice_words_source ON voice_words(source, status);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 38,
    name: 'W1.1: indexes for the once-a-minute check (the slow statements of the freeze log)',
    sql: `
-- v38: these statements read whole tables every minute and froze the app on a busy laptop. Indexes only; the down step is DOWN_38.
CREATE INDEX IF NOT EXISTS idx_jobs_type_status ON jobs(type, status, updated_at);      -- the last backup (src/ops/backup.js)
CREATE INDEX IF NOT EXISTS idx_jobs_status_finished ON jobs(status, finished_at);       -- the ops pulse (src/ops/pulse.js)
CREATE INDEX IF NOT EXISTS idx_jobs_status_updated ON jobs(status, updated_at);         -- jobs that failed since the last look (src/notify/telegram.js)
CREATE INDEX IF NOT EXISTS idx_qc_version ON qc_reports(version_id, created_at);        -- the newest check of a version
CREATE INDEX IF NOT EXISTS idx_qc_result ON qc_reports(result, created_at);             -- new failed checks (src/notify/telegram.js)
-- The WHERE must stay word for word the one in src/notify/big-story.js, or SQLite does not use the index.
CREATE INDEX IF NOT EXISTS idx_topics_big_story ON topics(status)
  WHERE json_extract(CASE WHEN json_valid(demand_json) THEN demand_json END, '$.bigStory.lane') IS NOT NULL;
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 39,
    name: 'W1.2: indexes for the jobs list and the evidence list',
    sql: `
-- v39: both lists sorted the whole table for their newest rows (61 ms and 122 ms, now under 1 ms). Indexes only; the down step is DOWN_39.
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at);                                       -- src/jobs/queue.js listJobs
CREATE INDEX IF NOT EXISTS idx_evidence_recent ON evidence(COALESCE(published_at, retrieved_at));      -- src/research/evidence.js listEvidence
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 40,
    name: 'word_fixes (what he corrected in his heard words, for the next recording and for asking a video only once)',
    sql: `
-- v40: additive only; its down step is DOWN_40 (src/db/migrations-down.js). An older release does not read it.
CREATE TABLE word_fixes (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('pair','maybe','back','fine')), -- pair: heard -> right, for every video; maybe: the same, but only proposed; back: put back in this video; fine: right as it stands in this video
  content_id TEXT NOT NULL,                 -- the video it comes from
  heard      TEXT NOT NULL,                 -- small letters, no marks, one to three words (fine: with its neighbours)
  right_text TEXT NOT NULL DEFAULT '',      -- as he writes it (pair only)
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_word_fixes_pair ON word_fixes(heard, right_text) WHERE kind IN ('pair','maybe');
CREATE UNIQUE INDEX idx_word_fixes_video ON word_fixes(content_id, kind, heard) WHERE kind NOT IN ('pair','maybe');
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 41,
    name: 'the new screens are the default: a stored ui.version 1 or 2 becomes 3',
    sql: `
-- v41: data only; its down step is DOWN_41 (src/db/migrations-down.js). No screen writes this setting, so a stored 1 or 2 is an old default.
UPDATE settings SET value_json = json_set(value_json, '$.ui.version', 3)
WHERE key = 'app' AND CASE WHEN json_valid(value_json) THEN json_extract(value_json, '$.ui.version') END IN (1, 2);
`,
  },
  {
    // Recheck the number at merge if another branch added a migration meanwhile.
    version: 42,
    name: 'why an AI call failed: its class and the HTTP status of the answer (tool_calls)',
    sql: `
-- v42: additive only; its down step is DOWN_42 (src/db/migrations-down.js). An older release neither reads nor writes these columns.
ALTER TABLE tool_calls ADD COLUMN fail_class TEXT;     -- src/ai/failure-class.js; NULL = answered, or stored before v42
ALTER TABLE tool_calls ADD COLUMN http_status INTEGER; -- of the answer; NULL = no answer arrived
`,
  },
];
