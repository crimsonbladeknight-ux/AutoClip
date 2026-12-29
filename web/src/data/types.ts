export type NavSection =
  | 'dashboard'
  | 'studio'
  | 'analytics'
  | 'bounties'
  | 'channels'
  | 'jobs';

export type BountyStatus = 'active' | 'paused' | 'archived' | 'budget_exhausted';
export type BountyType = 'cpm' | 'per_post' | 'pool';
export type ClipPreset = 'bold-pop' | 'clean-box' | 'split-focus';

export type ClipVersionStatus =
  | 'rendering'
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
  lane: 'transcribe' | 'render' | 'upload' | 'submit_cr' | 'stats';
  label: string;
  status: 'running' | 'queued' | 'done' | 'retrying';
  detail: string;
  updatedAt: string;
}

export interface DailyMetricPoint {
  date: string;
  earningsUsd: number;
  views: number;
  clipsPublished: number;
}
