export type NavSection =
  | 'dashboard'
  | 'bounties'
  | 'studio'
  | 'cost'
  | 'analytics'
  | 'channels'
  | 'jobs';

export interface ExploreBountyItem {
  id: string;
  title: string;
  url: string;
  cpmCents: number;
  budgetCents: number | null;
  remainingBudgetCents: number | null;
  platforms: string[];
  summary: string;
}

export interface ExploreBountiesResponse {
  items: ExploreBountyItem[];
  sourceUrl: string;
  fetchedAt: string;
  fallbackOnly?: boolean;
}

export interface SourceHotspot {
  id: string;
  sourceAssetId: string;
  startSec: number;
  endSec: number;
  score: number;
  signalType: 'comment_cluster' | 'heatmap' | 'hybrid';
  commentCount: number;
  totalLikes: number;
  totalReplies: number;
  heatmapValue: number | null;
  sampleComment: string | null;
  pinned: boolean;
  excluded: boolean;
}

export interface CostSummaryResponse {
  totals: {
    totalCostUsd: number;
    totalCostNanodollars: number;
    totalEarningsUsd: number;
    netRoiUsd: number;
    roiMultiple: number | null;
    totalCalls: number;
    totalInputTokens: number;
    totalOutputTokens: number;
  };
  byModel: Array<{
    provider: string;
    model: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  }>;
  byBounty: Array<{
    bountyId: string;
    bountyName: string;
    costUsd: number;
    earningsUsd: number;
    netRoiUsd: number;
    clipCount: number;
  }>;
  byClip: Array<{
    clipId: string;
    bountyId: string;
    hook: string;
    status: string;
    views: number;
    costUsd: number;
    earningsUsd: number;
    netRoiUsd: number;
    versionCount: number;
  }>;
}

export interface ModelCostRate {
  model: string;
  provider: string;
  inputPerMtokUsd: number;
  outputPerMtokUsd: number;
  cacheReadPerMtokUsd: number;
  isOverride: boolean;
}

export type BountyStatus = 'active' | 'paused' | 'archived' | 'budget_exhausted';
export type BountyType = 'cpm' | 'per_post' | 'pool';
export type ClipPreset = 'bold-pop' | 'clean-box' | 'split-focus';

export type ClipVersionStatus =
  | 'rendering'
  | 'render_failed'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'uploading'
  | 'published'
  | 'upload_failed';

export type SubmissionStatus =
  | 'not_submitted'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'flagged'
  | 'manual_handoff_required';

export interface Bounty {
  id: string;
  name: string;
  brand: string;
  status: BountyStatus;
  type: BountyType;
  cpmCents: number;
  minPayoutCents: number;
  maxPayoutCents: number;
  prePostReview: boolean;
  isLegacy: boolean;
  rules: {
    minSec: number;
    maxSec: number;
    requiredHashtags: string[];
    notes: string;
  };
  sourceAssets: Array<{
    id: string;
    title: string;
    url: string;
    durationSec: number;
  }>;
}

export interface Channel {
  id: string;
  name: string;
  handle: string;
  linkedToContentRewards: boolean;
  color: string;
  subscribers: number;
  uploadsToday: number;
  dailyQuotaLimit: number;
}

export interface RevisionComment {
  id: string;
  source: 'operator' | 'youtube_viewer';
  author: string;
  timestampSec: number | null;
  text: string;
  createdAt: string;
}

export interface ClipRecipe {
  startMs: number;
  endMs: number;
  hook: string;
  preset: ClipPreset;
  accentColor: string;
  fontSize: 'md' | 'lg' | 'xl';
  showHookBanner: boolean;
}

export interface ClipVersion {
  id: string;
  versionNumber: number;
  parentVersionId: string | null;
  kind: 'initial' | 'targeted_revision' | 'remake' | 'viewer_comment_revision';
  status: ClipVersionStatus;
  recipe: ClipRecipe;
  changeSummary: string;
  captionPreview: string[];
  videoPath?: string | null;
  cloudStorageKey?: string | null;
  cloudStorageUrl?: string | null;
  errorMessage?: string | null;
  revisionComments: RevisionComment[];
}

export interface Clip {
  id: string;
  bountyId: string;
  sourceAssetId: string;
  title: string;
  startMs: number;
  endMs: number;
  transcript: string;
  status: 'active' | 'rejected' | 'published';
  versions: ClipVersion[];
}

export interface Publication {
  id: string;
  bountyId: string;
  clipId: string;
  clipVersionId: string;
  channelId: string;
  title: string;
  youtubeVideoId: string | null;
  publishedAt: string;
  minutesSincePublish: number;
  views: number;
  estNetEarningsCents: number;
  settledPayoutCents: number;
  submissionStatus: SubmissionStatus;
  reviewComment: string | null;
  topViewerComment: string | null;
}

export interface WorkerJob {
  id: string;
  lane:
    | 'download'
    | 'transcribe'
    | 'llm_select'
    | 'render'
    | 'upload'
    | 'submit_cr'
    | 'poll_stats'
    | 'sync_cr'
    | 'stats';
  label: string;
  status: 'running' | 'queued' | 'done' | 'retrying' | 'failed';
  attempts: number;
  lastError: string | null;
  detail: string;
  updatedAt: string;
}

export interface DailyMetricPoint {
  date: string;
  earningsUsd: number;
  views: number;
  clipsPublished: number;
}

export interface ProvidersStatusResponse {
  contentRewards: {
    connected: boolean;
    authStartUrl: string;
    syncUrl: string;
  };
  whop: {
    connected: boolean;
    connectUrl: string;
    syncUrl: string;
  };
  googleDrive: {
    connected: boolean;
    folderId: string | null;
    deleteLocalAfterUpload: boolean;
    authStartUrl: string;
  };
  youtube: {
    channelCount: number;
    authStartUrl: string;
  };
}
