import path from 'node:path';

export const SCHEMA_DDL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS bounties (
  id TEXT PRIMARY KEY,
  external_id TEXT UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','paused','archived','budget_exhausted')),
  type TEXT NOT NULL CHECK (type IN ('cpm','per_post','pool')),
  is_legacy INTEGER NOT NULL DEFAULT 0,
  pre_post_review INTEGER NOT NULL DEFAULT 0,
  cpm_cents INTEGER NOT NULL DEFAULT 0,
  per_post_cents INTEGER NOT NULL DEFAULT 0,
  min_views INTEGER NOT NULL DEFAULT 0,
  min_payout_cents INTEGER,
  max_payout_cents INTEGER,
  creator_fee_bps INTEGER NOT NULL DEFAULT 1000,
  remaining_budget_cents INTEGER,
  rules_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS source_assets (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL REFERENCES bounties(id) ON DELETE CASCADE,
  source_url TEXT,
  local_video_path TEXT,
  local_audio_path TEXT,
  transcript_path TEXT,
  duration_sec REAL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  youtube_channel_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  linked_to_content_rewards INTEGER NOT NULL DEFAULT 0,
  token_ref TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL REFERENCES bounties(id) ON DELETE CASCADE,
  source_asset_id TEXT NOT NULL REFERENCES source_assets(id) ON DELETE CASCADE,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  transcript TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','published','rejected')),
  dedup_unlocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clip_versions (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  parent_version_id TEXT REFERENCES clip_versions(id),
  kind TEXT NOT NULL CHECK (kind IN ('initial','targeted_revision','remake','viewer_comment_revision')),
  status TEXT NOT NULL CHECK (status IN ('rendering','render_failed','pending_approval','approved','uploading','upload_failed','published','rejected')),
  recipe_json TEXT NOT NULL,
  change_summary TEXT NOT NULL,
  video_path TEXT,
  cloud_storage_key TEXT,
  cloud_storage_url TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (clip_id, version_number)
);

CREATE TABLE IF NOT EXISTS revision_comments (
  id TEXT PRIMARY KEY,
  clip_version_id TEXT NOT NULL REFERENCES clip_versions(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('operator','youtube_viewer')),
  timestamp_sec REAL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publications (
  id TEXT PRIMARY KEY,
  bounty_id TEXT NOT NULL REFERENCES bounties(id) ON DELETE CASCADE,
  clip_id TEXT NOT NULL REFERENCES clips(id) ON DELETE CASCADE,
  clip_version_id TEXT NOT NULL REFERENCES clip_versions(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES channels(id),
  status TEXT NOT NULL CHECK (status IN ('uploading','upload_failed','published','exported_for_draft')),
  youtube_video_id TEXT UNIQUE,
  latest_views INTEGER NOT NULL DEFAULT 0,
  latest_likes INTEGER NOT NULL DEFAULT 0,
  latest_comments INTEGER NOT NULL DEFAULT 0,
  est_gross_cents INTEGER,
  est_net_cents INTEGER,
  last_stats_polled_at TEXT,
  published_at TEXT,
  error_message TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_publications_clip_channel_active
  ON publications (clip_id, channel_id)
  WHERE status IN ('uploading', 'published');

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  publication_id TEXT NOT NULL UNIQUE REFERENCES publications(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('not_submitted','pending','approved','rejected','submission_failed','manual_handoff_required')),
  external_submission_id TEXT UNIQUE,
  idempotency_key TEXT UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0,
  review_comment TEXT,
  tracking_window_ends_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publication_metric_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  publication_id TEXT NOT NULL REFERENCES publications(id) ON DELETE CASCADE,
  polled_at TEXT NOT NULL,
  views INTEGER NOT NULL,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  est_net_cents INTEGER
);

CREATE INDEX IF NOT EXISTS idx_snapshots_pub_time
  ON publication_metric_snapshots (publication_id, polled_at);

CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY,
  bounty_id TEXT REFERENCES bounties(id),
  external_payout_id TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL,
  settled_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  lane TEXT NOT NULL,
  channel_id TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed','dead_letter','parked')),
  attempts INTEGER NOT NULL DEFAULT 0,
  available_at TEXT NOT NULL,
  lease_expires_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_claim
  ON jobs (status, available_at);

CREATE TABLE IF NOT EXISTS api_quota_ledger (
  bucket TEXT NOT NULL,
  pt_date TEXT NOT NULL,
  units_used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, pt_date)
);

CREATE TABLE IF NOT EXISTS source_hotspots (
  id TEXT PRIMARY KEY,
  source_asset_id TEXT NOT NULL REFERENCES source_assets(id) ON DELETE CASCADE,
  start_sec REAL NOT NULL,
  end_sec REAL NOT NULL,
  score REAL NOT NULL,
  signal_type TEXT NOT NULL CHECK (signal_type IN ('comment_cluster','heatmap','hybrid')),
  comment_count INTEGER NOT NULL DEFAULT 0,
  total_likes INTEGER NOT NULL DEFAULT 0,
  total_replies INTEGER NOT NULL DEFAULT 0,
  heatmap_value REAL,
  sample_comment TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  excluded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_source_hotspots_asset
  ON source_hotspots (source_asset_id, score DESC);

CREATE TABLE IF NOT EXISTS cost_ledger (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  resolved_model TEXT NOT NULL,
  operation TEXT NOT NULL,
  bounty_id TEXT REFERENCES bounties(id) ON DELETE SET NULL,
  clip_id TEXT REFERENCES clips(id) ON DELETE SET NULL,
  clip_version_id TEXT REFERENCES clip_versions(id) ON DELETE SET NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  thinking_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_5m_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_1h_tokens INTEGER NOT NULL DEFAULT 0,
  cost_nanodollars INTEGER NOT NULL DEFAULT 0,
  rate_snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cost_ledger_bounty ON cost_ledger (bounty_id);
CREATE INDEX IF NOT EXISTS idx_cost_ledger_clip ON cost_ledger (clip_id);

CREATE TABLE IF NOT EXISTS model_price_overrides (
  model TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  input_per_mtok_nanodollars INTEGER NOT NULL,
  output_per_mtok_nanodollars INTEGER NOT NULL,
  cache_read_per_mtok_nanodollars INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
`;

export function mediaPaths(mediaRoot: string) {
  return {
    sourceDir: (sourceAssetId: string) => path.join(mediaRoot, 'sources', sourceAssetId),
    sourceAudio: (sourceAssetId: string) => path.join(mediaRoot, 'sources', sourceAssetId, 'audio.m4a'),
    sourceTranscript: (sourceAssetId: string) => path.join(mediaRoot, 'sources', sourceAssetId, 'transcript.json'),
    versionVideo: (clipId: string, versionId: string) => path.join(mediaRoot, 'versions', clipId, `${versionId}.mp4`),
    draftExport: (publicationId: string) => path.join(mediaRoot, 'exports', `${publicationId}.mp4`),
  };
}

// ---------------------------------------------------------------------------
// External Boundary Testing Seams (Ticket 10 §4)
// ---------------------------------------------------------------------------
export interface Clock {
  nowMs(): number;
}

export interface DiskSpaceProbe {
  freeBytes(dirPath: string): Promise<number>;
}

export interface BountySourceAdapter {
  listJoinedBounties(): Promise<Array<{ externalId: string; name: string; status: string; rawDescription: string }>>;
  createSubmission(input: { externalBountyId: string; videoUrl: string; idempotencyKey: string }): Promise<{ externalSubmissionId: string }>;
  listSubmissions(): Promise<Array<{ externalSubmissionId: string; status: string; flagged: boolean; reviewComment: string | null }>>;
  listPayouts(): Promise<Array<{ externalPayoutId: string; externalBountyId: string | null; amountCents: number; status: string; settledAt: string }>>;
}

export interface MediaDownloaderAdapter {
  downloadAudio(sourceUrl: string, outPath: string): Promise<{ durationSec: number }>;
  downloadSection(sourceUrl: string, startSec: number, endSec: number, outPath: string): Promise<void>;
}

/** Default v1 implementation: local `@remotion/whisper-webgpu` (zero API key). */
export interface TranscriberAdapter {
  transcribeAudio(audioPath: string): Promise<{ words: Array<{ word: string; startSec: number; endSec: number }> }>;
}

export interface LlmAttributionContext {
  bountyId?: string | null;
  clipId?: string | null;
  clipVersionId?: string | null;
}

export interface LlmSelectorAdapter {
  extractRules(
    rawDescription: string,
    context?: LlmAttributionContext,
  ): Promise<{ minSec: number; maxSec: number; requiredHashtags: string[] }>;
  selectClips(input: {
    transcript: string;
    rulesJson: string;
    count: number;
    context?: LlmAttributionContext;
  }): Promise<Array<{ startMs: number; endMs: number; hook: string; transcript: string }>>;
  patchRecipe(input: {
    currentRecipeJson: string;
    comments: string[];
    context?: LlmAttributionContext;
  }): Promise<{ patchedRecipeJson: string; changeSummary: string }>;
}

export interface ClipRendererAdapter {
  renderVersion(input: { recipeJson: string; sourceSectionPath: string; outPath: string }): Promise<void>;
}

export interface YouTubeUploadAdapter {
  uploadShort(input: { channelTokenRef: string; videoPath: string; title: string; description: string; privacyStatus: 'public' | 'unlisted' }): Promise<{ youtubeVideoId: string }>;
}

export interface YouTubeStatsAdapter {
  batchGetStats(videoIds: string[]): Promise<Array<{ youtubeVideoId: string; views: number; likes: number; comments: number }>>;
  listComments(youtubeVideoId: string, maxPages?: number): Promise<Array<{ author: string; text: string; likeCount: number }>>;
}

export interface CloudMediaStorageAdapter {
  readonly deleteLocalAfterUpload: boolean;
  isConnected(): Promise<boolean>;
  uploadClipFile(input: {
    localPath: string;
    key: string;
    contentType?: string;
  }): Promise<{ key: string; url: string; bytes: number; deletedLocal: boolean }>;
  fetchMediaStream(key: string, rangeHeader?: string): Promise<Response>;
  downloadToTempFile(key: string, destPath: string): Promise<string>;
  deleteObject(key: string): Promise<void>;
}

