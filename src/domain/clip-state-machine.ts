export const OVERLAP_THRESHOLD = 0.30;
export const TRANSCRIPT_SIM_THRESHOLD = 0.75;
export const CR_SUBMISSION_WINDOW_MIN = 30;

export type BountyStatus = 'active' | 'paused' | 'archived' | 'budget_exhausted';
export type BountyType = 'cpm' | 'per_post' | 'pool';
export type VisualPreset = 'bold-pop' | 'clean-box' | 'split-focus';
export type ClipStatus = 'active' | 'published' | 'rejected';
export type ClipVersionKind =
  | 'initial'
  | 'targeted_revision'
  | 'remake'
  | 'viewer_comment_revision';
export type ClipVersionStatus =
  | 'rendering'
  | 'render_failed'
  | 'pending_approval'
  | 'approved'
  | 'uploading'
  | 'upload_failed'
  | 'published'
  | 'rejected';
export type PublicationStatus =
  | 'uploading'
  | 'upload_failed'
  | 'published'
  | 'exported_for_draft';
export type SubmissionStatus =
  | 'not_submitted'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'submission_failed'
  | 'manual_handoff_required';
export type OutcomeSeverity = 'ok' | 'warn' | 'err';

export interface BountyRules {
  minSec: number;
  maxSec: number;
  requiredHashtags: string[];
}

export interface Bounty {
  id: string;
  name: string;
  status: BountyStatus;
  type: BountyType;
  isLegacy: boolean;
  prePostReview: boolean;
  cpmCents: number;
  rules: BountyRules;
}

export interface Channel {
  id: string;
  name: string;
  linkedToContentRewards: boolean;
}

export interface ClipRecipe {
  startMs: number;
  endMs: number;
  hook: string;
  preset: VisualPreset;
  accentColor: string;
  showHookBanner?: boolean;
  fontSize?: number;
}

export interface RevisionComment {
  source: 'operator' | 'youtube_viewer';
  timestampSec: number | null;
  text: string;
}

export interface ClipVersion {
  id: string;
  versionNumber: number;
  parentVersionId: string | null;
  kind: ClipVersionKind;
  status: ClipVersionStatus;
  recipe: ClipRecipe;
  changeSummary: string;
  revisionComments: RevisionComment[];
  errorMessage?: string | null;
}

export interface Clip {
  id: string;
  sourceAssetId: string;
  startMs: number;
  endMs: number;
  transcript: string;
  status: ClipStatus;
  dedupUnlocked: boolean;
  versions: ClipVersion[];
}

export interface Submission {
  status: SubmissionStatus;
  externalSubmissionId: string | null;
  idempotencyKey: string | null;
  attempts: number;
  flagged: boolean;
  reviewComment: string | null;
  trackingWindowEndsAt: string | null;
}

export interface Publication {
  id: string;
  clipId: string;
  clipVersionId: string;
  channelId: string;
  status: PublicationStatus;
  youtubeVideoId: string | null;
  minutesSincePublish: number;
  errorMessage?: string | null;
  submission: Submission;
}

export interface LogEntry {
  severity: OutcomeSeverity;
  message: string;
}

export interface MachineState {
  seq: number;
  bounty: Bounty;
  channels: Channel[];
  clips: Clip[];
  publications: Publication[];
  lastChangedId: string | null;
  log: LogEntry[];
}

export interface TransitionOutcome {
  severity: OutcomeSeverity;
  code: string;
  message: string;
}

export interface TransitionResult {
  state: MachineState;
  outcome: TransitionOutcome;
}

export type MachineAction =
  | { type: 'SET_BOUNTY_STATUS'; status: BountyStatus }
  | { type: 'TOGGLE_PRE_POST_REVIEW' }
  | {
      type: 'GENERATE_CLIP';
      sourceAssetId: string;
      startMs: number;
      endMs: number;
      transcript: string;
    }
  | { type: 'COMPLETE_RENDER'; clipId: string; versionId?: string }
  | { type: 'FAIL_RENDER'; clipId: string; versionId: string; reason: string }
  | { type: 'RETRY_RENDER'; clipId: string; versionId: string }
  | {
      type: 'ADD_REVISION_COMMENT';
      clipId: string;
      versionId?: string;
      source?: 'operator' | 'youtube_viewer';
      timestampSec?: number | null;
      text: string;
    }
  | {
      type: 'APPLY_CHANGES';
      clipId: string;
      versionId?: string;
      recipePatch?: Partial<ClipRecipe>;
      changeSummary?: string;
    }
  | {
      type: 'REMAKE_CLIP';
      clipId: string;
      versionId?: string;
      recipeOverride?: Partial<ClipRecipe>;
      changeSummary?: string;
    }
  | { type: 'REJECT_CLIP'; clipId: string }
  | { type: 'UNLOCK_DEDUP'; clipId: string }
  | {
      type: 'APPROVE_AND_START_UPLOAD';
      clipId: string;
      versionId?: string;
      channelId: string;
      confirmCrossChannel?: boolean;
      overrideUnlinkedChannel?: boolean;
    }
  | { type: 'COMPLETE_UPLOAD'; pubId: string; youtubeVideoId: string }
  | { type: 'FAIL_UPLOAD'; pubId: string; reason: string }
  | { type: 'ADVANCE_CLOCK'; pubId: string; minutes: number }
  | {
      type: 'SUBMIT_TO_CR';
      pubId: string;
      simulate504?: boolean;
      externalSubmissionId?: string;
    }
  | {
      type: 'SYNC_SUBMISSION_STATUS';
      pubId: string;
      status: 'pending' | 'approved' | 'rejected';
      flagged?: boolean;
      reviewComment?: string | null;
      trackingWindowEndsAt?: string | null;
    }
  | {
      type: 'SYNTHESIZE_YT_COMMENTS';
      pubId: string;
      viewerComment: string;
      timestampSec?: number | null;
      recipePatch?: Partial<ClipRecipe>;
    };

export interface DedupCandidate {
  sourceAssetId: string;
  startMs: number;
  endMs: number;
  transcript: string;
}

export interface DedupCheckResult {
  duplicate: boolean;
  reason?: 'span_overlap' | 'transcript_similarity';
  matchedClipId?: string;
  matchedClipStatus?: ClipStatus;
  score?: number;
}

export function normalizeTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean)
  );
}

export function jaccardSimilarity(aText: string, bText: string): number {
  const a = normalizeTokens(aText);
  const b = normalizeTokens(bText);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

export function overlapRatio(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number
): number {
  const aLen = aEndMs - aStartMs;
  const bLen = bEndMs - bStartMs;
  if (aLen <= 0 || bLen <= 0) return 0;
  const inter = Math.max(0, Math.min(aEndMs, bEndMs) - Math.max(aStartMs, bStartMs));
  return inter / Math.min(aLen, bLen);
}

export function checkGenerationDedup(
  candidate: DedupCandidate,
  existingClips: readonly Clip[]
): DedupCheckResult {
  for (const existing of existingClips) {
    if (existing.dedupUnlocked) continue;
    if (existing.sourceAssetId === candidate.sourceAssetId) {
      const ov = overlapRatio(
        candidate.startMs,
        candidate.endMs,
        existing.startMs,
        existing.endMs
      );
      if (ov > OVERLAP_THRESHOLD) {
        return {
          duplicate: true,
          reason: 'span_overlap',
          matchedClipId: existing.id,
          matchedClipStatus: existing.status,
          score: ov,
        };
      }
    }
    const sim = jaccardSimilarity(candidate.transcript, existing.transcript);
    if (sim > TRANSCRIPT_SIM_THRESHOLD) {
      return {
        duplicate: true,
        reason: 'transcript_similarity',
        matchedClipId: existing.id,
        matchedClipStatus: existing.status,
        score: sim,
      };
    }
  }
  return { duplicate: false };
}

export function createInitialState(overrides?: Partial<MachineState>): MachineState {
  const base: MachineState = {
    seq: 1,
    bounty: {
      id: 'cmp_whop_01',
      name: 'Creator Economy Podcast — $1.50 CPM',
      status: 'active',
      type: 'cpm',
      isLegacy: false,
      prePostReview: false,
      cpmCents: 150,
      rules: {
        minSec: 15,
        maxSec: 60,
        requiredHashtags: ['#podcast', '#business'],
      },
    },
    channels: [
      { id: 'ch_main', name: 'Main Shorts (@DailyClips)', linkedToContentRewards: true },
      { id: 'ch_alt', name: 'Alt Shorts (@BizNuggets)', linkedToContentRewards: true },
      { id: 'ch_unlinked', name: 'New Channel (@Unlinked)', linkedToContentRewards: false },
    ],
    clips: [],
    publications: [],
    lastChangedId: null,
    log: [],
  };
  return {
    ...base,
    ...overrides,
    bounty: { ...base.bounty, ...(overrides?.bounty ?? {}) },
  };
}

function ok(
  state: MachineState,
  code: string,
  message: string,
  changedId: string | null = null,
  severity: OutcomeSeverity = 'ok'
): TransitionResult {
  state.lastChangedId = changedId;
  state.log.unshift({ severity, message });
  return { state, outcome: { severity, code, message } };
}

function blocked(
  prevState: MachineState,
  code: string,
  message: string,
  severity: OutcomeSeverity = 'err'
): TransitionResult {
  const next = structuredClone(prevState);
  next.log.unshift({ severity, message });
  return { state: next, outcome: { severity, code, message } };
}

function findClipAndVersion(
  state: MachineState,
  clipId: string,
  versionId?: string
): { clip?: Clip; ver?: ClipVersion } {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip) return {};
  const ver = versionId
    ? clip.versions.find((v) => v.id === versionId)
    : clip.versions[clip.versions.length - 1];
  return { clip, ver };
}

function validateSpan(
  startMs: number,
  endMs: number,
  rules: BountyRules
): string | null {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return 'Clip timestamps must be finite numbers.';
  }
  if (startMs < 0) {
    return `startMs (${startMs}) cannot be negative.`;
  }
  if (endMs <= startMs) {
    return `endMs (${endMs}) must be greater than startMs (${startMs}).`;
  }
  const durationSec = (endMs - startMs) / 1000;
  if (durationSec < rules.minSec) {
    return `Clip duration ${durationSec.toFixed(1)}s is below Bounty minimum (${rules.minSec}s).`;
  }
  if (durationSec > rules.maxSec) {
    return `Clip duration ${durationSec.toFixed(1)}s exceeds Bounty maximum (${rules.maxSec}s).`;
  }
  return null;
}

export function reduce(
  prevState: MachineState,
  action: MachineAction
): TransitionResult {
  const s = structuredClone(prevState);

  switch (action.type) {
    case 'SET_BOUNTY_STATUS': {
      s.bounty.status = action.status;
      return ok(
        s,
        'BOUNTY_STATUS_UPDATED',
        `Bounty status changed to "${action.status}".${action.status !== 'active' ? ' Generation & uploads are now halted.' : ''}`,
        s.bounty.id,
        action.status === 'active' ? 'ok' : 'warn'
      );
    }

    case 'TOGGLE_PRE_POST_REVIEW': {
      s.bounty.prePostReview = !s.bounty.prePostReview;
      return ok(
        s,
        'PRE_POST_REVIEW_TOGGLED',
        `Pre-post Review (Draft) mode is now ${s.bounty.prePostReview ? 'ON (MP4 export handoff)' : 'OFF (auto YouTube upload)'}.`,
        s.bounty.id,
        'warn'
      );
    }

    case 'GENERATE_CLIP': {
      if (s.bounty.status !== 'active') {
        return blocked(
          prevState,
          'BOUNTY_NOT_ACTIVE',
          `BLOCKED: Cannot generate clips while Bounty is "${s.bounty.status}".`
        );
      }

      const spanError = validateSpan(action.startMs, action.endMs, s.bounty.rules);
      if (spanError) {
        return blocked(prevState, 'INVALID_CLIP_SPAN', `BLOCKED: ${spanError}`);
      }

      const dedup = checkGenerationDedup(action, s.clips);
      if (dedup.duplicate) {
        const pct = Math.round((dedup.score ?? 0) * 100);
        if (dedup.reason === 'span_overlap') {
          return blocked(
            prevState,
            'DUPLICATE_SPAN',
            `DUPLICATE BLOCKED: Overlaps ${dedup.matchedClipId} (${dedup.matchedClipStatus}) by ${pct}% (limit 30%).`
          );
        }
        return blocked(
          prevState,
          'DUPLICATE_TRANSCRIPT',
          `DUPLICATE BLOCKED: Transcript similarity ${pct}% with ${dedup.matchedClipId} (${dedup.matchedClipStatus}, limit 75%).`
        );
      }

      const clipId = `clip_${s.seq++}`;
      const v1: ClipVersion = {
        id: `${clipId}_v1`,
        versionNumber: 1,
        parentVersionId: null,
        kind: 'initial',
        status: 'rendering',
        recipe: {
          startMs: action.startMs,
          endMs: action.endMs,
          hook: 'Wait till you hear this…',
          preset: 'bold-pop',
          accentColor: '#facc15',
        },
        changeSummary: 'Initial cut (bold-pop preset)',
        revisionComments: [],
      };
      const v2: ClipVersion = {
        id: `${clipId}_v2`,
        versionNumber: 2,
        parentVersionId: null,
        kind: 'initial',
        status: 'rendering',
        recipe: {
          startMs: action.startMs,
          endMs: action.endMs,
          hook: 'Most people miss this rule',
          preset: 'clean-box',
          accentColor: '#38bdf8',
        },
        changeSummary: 'Initial variant (clean-box preset + alt hook)',
        revisionComments: [],
      };

      s.clips.push({
        id: clipId,
        sourceAssetId: action.sourceAssetId,
        startMs: action.startMs,
        endMs: action.endMs,
        transcript: action.transcript,
        status: 'active',
        dedupUnlocked: false,
        versions: [v1, v2],
      });

      return ok(
        s,
        'CLIP_GENERATED',
        `Generated ${clipId} with 2 initial Clip Versions (v1 bold-pop, v2 clean-box).`,
        v1.id
      );
    }

    case 'COMPLETE_RENDER': {
      const { clip } = findClipAndVersion(s, action.clipId);
      if (!clip) {
        return blocked(prevState, 'CLIP_NOT_FOUND', 'No Clip found to finish rendering.');
      }
      if (clip.status === 'rejected') {
        return blocked(
          prevState,
          'CLIP_REJECTED',
          `BLOCKED: Cannot complete render for rejected Clip ${clip.id}.`
        );
      }

      const targets = action.versionId
        ? clip.versions.filter((v) => v.id === action.versionId)
        : clip.versions;
      let count = 0;
      let lastId: string | null = null;
      for (const v of targets) {
        if (v.status === 'rendering') {
          v.status = 'pending_approval';
          v.errorMessage = null;
          count++;
          lastId = v.id;
        }
      }
      if (count === 0) {
        return blocked(
          prevState,
          'NO_RENDERING_VERSIONS',
          `No matching versions in ${clip.id} are currently rendering.`,
          'warn'
        );
      }
      return ok(
        s,
        'RENDER_COMPLETED',
        `${count} Clip Version(s) of ${clip.id} finished rendering → awaiting approval.`,
        lastId
      );
    }

    case 'FAIL_RENDER': {
      const { clip, ver } = findClipAndVersion(s, action.clipId, action.versionId);
      if (!clip || !ver) {
        return blocked(prevState, 'VERSION_NOT_FOUND', 'Clip Version not found.');
      }
      if (ver.status !== 'rendering') {
        return blocked(
          prevState,
          'INVALID_STATE',
          `BLOCKED: ${ver.id} is "${ver.status}", expected "rendering".`
        );
      }
      ver.status = 'render_failed';
      ver.errorMessage = action.reason;
      return ok(
        s,
        'RENDER_FAILED',
        `Render failed for ${ver.id}: ${action.reason}.`,
        ver.id,
        'err'
      );
    }

    case 'RETRY_RENDER': {
      if (s.bounty.status !== 'active') {
        return blocked(
          prevState,
          'BOUNTY_NOT_ACTIVE',
          `BLOCKED: Cannot retry render while Bounty is "${s.bounty.status}".`
        );
      }
      const { clip, ver } = findClipAndVersion(s, action.clipId, action.versionId);
      if (!clip || !ver) {
        return blocked(prevState, 'VERSION_NOT_FOUND', 'Clip Version not found.');
      }
      if (clip.status === 'rejected') {
        return blocked(
          prevState,
          'CLIP_REJECTED',
          `BLOCKED: Cannot retry render on rejected Clip ${clip.id}.`
        );
      }
      if (ver.status !== 'render_failed') {
        return blocked(
          prevState,
          'INVALID_STATE',
          `BLOCKED: Only "render_failed" versions can be retried (${ver.id} is "${ver.status}").`
        );
      }
      ver.status = 'rendering';
      ver.errorMessage = null;
      return ok(s, 'RENDER_RETRIED', `Retrying render for ${ver.id}.`, ver.id);
    }

    case 'ADD_REVISION_COMMENT': {
      const { clip, ver } = findClipAndVersion(s, action.clipId, action.versionId);
      if (!clip || !ver) {
        return blocked(
          prevState,
          'VERSION_NOT_FOUND',
          'No Clip Version found to comment on.'
        );
      }
      if (clip.status === 'rejected' || ver.status === 'rejected') {
        return blocked(
          prevState,
          'CLIP_REJECTED',
          `BLOCKED: Cannot comment on rejected ${ver.id}.`
        );
      }
      const text = action.text.trim();
      if (!text) {
        return blocked(
          prevState,
          'EMPTY_COMMENT',
          'BLOCKED: Revision Comment text cannot be empty.',
          'warn'
        );
      }
      ver.revisionComments.push({
        source: action.source ?? 'operator',
        timestampSec: action.timestampSec ?? null,
        text,
      });
      return ok(
        s,
        'REVISION_COMMENT_ADDED',
        `Added ${action.source ?? 'operator'} Revision Comment to ${ver.id}: "${text}".`,
        ver.id
      );
    }

    case 'APPLY_CHANGES': {
      if (s.bounty.status !== 'active') {
        return blocked(
          prevState,
          'BOUNTY_NOT_ACTIVE',
          `BLOCKED: Cannot apply changes while Bounty is "${s.bounty.status}".`
        );
      }
      const { clip, ver } = findClipAndVersion(s, action.clipId, action.versionId);
      if (!clip || !ver) {
        return blocked(
          prevState,
          'VERSION_NOT_FOUND',
          'No Clip Version found to revise.'
        );
      }
      if (clip.status === 'rejected' || ver.status === 'rejected') {
        return blocked(
          prevState,
          'CLIP_REJECTED',
          `BLOCKED: Cannot revise rejected ${ver.id}.`
        );
      }
      if (ver.status === 'rendering' || ver.status === 'render_failed') {
        return blocked(
          prevState,
          'VERSION_NOT_READY',
          `BLOCKED: Cannot revise ${ver.id} while status is "${ver.status}".`
        );
      }
      if (ver.revisionComments.length === 0) {
        return blocked(
          prevState,
          'NO_REVISION_COMMENTS',
          `BLOCKED: Add at least one Revision Comment to ${ver.id} before clicking Apply Changes.`,
          'warn'
        );
      }

      const defaultStartMs = Math.min(
        ver.recipe.startMs + 2000,
        ver.recipe.endMs - s.bounty.rules.minSec * 1000
      );
      const nextRecipe: ClipRecipe = {
        ...ver.recipe,
        startMs: Math.max(0, defaultStartMs),
        hook: 'STOP doing this one mistake',
        ...(action.recipePatch ?? {}),
      };

      const spanError = validateSpan(
        nextRecipe.startMs,
        nextRecipe.endMs,
        s.bounty.rules
      );
      if (spanError) {
        return blocked(prevState, 'INVALID_CLIP_SPAN', `BLOCKED: ${spanError}`);
      }

      const nextNum = clip.versions.length + 1;
      const newVer: ClipVersion = {
        id: `${clip.id}_v${nextNum}`,
        versionNumber: nextNum,
        parentVersionId: ver.id,
        kind: 'targeted_revision',
        status: 'rendering',
        recipe: nextRecipe,
        changeSummary:
          action.changeSummary ??
          `Patched from ${ver.id} per ${ver.revisionComments.length} Revision Comment(s).`,
        revisionComments: [],
      };
      clip.versions.push(newVer);
      return ok(
        s,
        'CHANGES_APPLIED',
        `Created immutable ${newVer.id} from ${ver.id} (${ver.id} preserved) → rendering.`,
        newVer.id
      );
    }

    case 'REMAKE_CLIP': {
      if (s.bounty.status !== 'active') {
        return blocked(
          prevState,
          'BOUNTY_NOT_ACTIVE',
          `BLOCKED: Cannot re-make clip while Bounty is "${s.bounty.status}".`
        );
      }
      const { clip, ver } = findClipAndVersion(s, action.clipId, action.versionId);
      if (!clip || !ver) {
        return blocked(
          prevState,
          'VERSION_NOT_FOUND',
          'No Clip Version found to re-make.'
        );
      }
      if (clip.status === 'rejected') {
        return blocked(
          prevState,
          'CLIP_REJECTED',
          `BLOCKED: Cannot re-make rejected Clip ${clip.id}.`
        );
      }

      const defaultStartMs = Math.max(0, ver.recipe.startMs - 1000);
      const maxEndMs = defaultStartMs + s.bounty.rules.maxSec * 1000;
      const defaultEndMs = Math.min(ver.recipe.endMs + 3000, maxEndMs);

      const nextRecipe: ClipRecipe = {
        startMs: defaultStartMs,
        endMs: defaultEndMs,
        hook: 'Here is why 99% of clippers quit',
        preset: 'split-focus',
        accentColor: '#fb7185',
        ...(action.recipeOverride ?? {}),
      };

      const spanError = validateSpan(
        nextRecipe.startMs,
        nextRecipe.endMs,
        s.bounty.rules
      );
      if (spanError) {
        return blocked(prevState, 'INVALID_CLIP_SPAN', `BLOCKED: ${spanError}`);
      }

      const nextNum = clip.versions.length + 1;
      const newVer: ClipVersion = {
        id: `${clip.id}_v${nextNum}`,
        versionNumber: nextNum,
        parentVersionId: ver.id,
        kind: 'remake',
        status: 'rendering',
        recipe: nextRecipe,
        changeSummary:
          action.changeSummary ??
          `Full Re-Make of ${clip.id} (fresh framing + split-focus preset; prior versions kept).`,
        revisionComments: [],
      };
      clip.versions.push(newVer);
      return ok(
        s,
        'CLIP_REMADE',
        `Triggered Full Re-Make → ${newVer.id} (same Clip lineage, bypasses duplicate block).`,
        newVer.id
      );
    }

    case 'REJECT_CLIP': {
      const { clip } = findClipAndVersion(s, action.clipId);
      if (!clip) {
        return blocked(prevState, 'CLIP_NOT_FOUND', 'No Clip found to reject.');
      }
      clip.status = 'rejected';
      for (const v of clip.versions) {
        if (
          v.status === 'rendering' ||
          v.status === 'render_failed' ||
          v.status === 'pending_approval' ||
          v.status === 'upload_failed'
        ) {
          v.status = 'rejected';
        }
      }
      return ok(
        s,
        'CLIP_REJECTED',
        `Rejected ${clip.id}. It remains in the deduplication registry so future runs won't re-generate it.`,
        clip.id,
        'warn'
      );
    }

    case 'UNLOCK_DEDUP': {
      const { clip } = findClipAndVersion(s, action.clipId);
      if (!clip) {
        return blocked(prevState, 'CLIP_NOT_FOUND', 'No Clip found to unlock.');
      }
      if (clip.status !== 'rejected') {
        return blocked(
          prevState,
          'INVALID_STATE',
          `BLOCKED: Only rejected Clips can be unlocked from dedup (${clip.id} is "${clip.status}").`
        );
      }
      clip.dedupUnlocked = true;
      return ok(
        s,
        'DEDUP_UNLOCKED',
        `Unlocked ${clip.id} from deduplication registry.`,
        clip.id,
        'warn'
      );
    }

    case 'APPROVE_AND_START_UPLOAD': {
      const { clip, ver } = findClipAndVersion(s, action.clipId, action.versionId);
      if (!clip || !ver) {
        return blocked(
          prevState,
          'VERSION_NOT_FOUND',
          'No Clip Version found to approve.'
        );
      }
      if (clip.status === 'rejected') {
        return blocked(
          prevState,
          'CLIP_REJECTED',
          `BLOCKED: Cannot approve/upload rejected Clip ${clip.id}.`
        );
      }
      if (ver.status !== 'pending_approval' && ver.status !== 'upload_failed') {
        return blocked(
          prevState,
          'INVALID_VERSION_STATUS',
          `BLOCKED: ${ver.id} is "${ver.status}" — must be "pending_approval" or "upload_failed".`
        );
      }
      if (s.bounty.status !== 'active') {
        return blocked(
          prevState,
          'BOUNTY_NOT_ACTIVE',
          `PRE-UPLOAD GUARD BLOCKED: Bounty is "${s.bounty.status}". Uploads are halted.`
        );
      }

      const channel = s.channels.find((c) => c.id === action.channelId);
      if (!channel) {
        return blocked(prevState, 'CHANNEL_NOT_FOUND', 'Unknown Channel.');
      }

      // Same-Channel hard block (only active/completed uploads block; upload_failed can be retried)
      const sameChannelPub = s.publications.find(
        (p) =>
          p.clipId === clip.id &&
          p.channelId === channel.id &&
          (p.status === 'uploading' || p.status === 'published')
      );
      if (sameChannelPub) {
        return blocked(
          prevState,
          'SAME_CHANNEL_DUPLICATE',
          `HARD-BLOCKED: ${clip.id} is already ${sameChannelPub.status} on ${channel.name} (${sameChannelPub.clipVersionId}).`
        );
      }

      // Cross-Channel warning: same Clip OR near-duplicate transcript from same Source Asset
      const crossChannelConflict = s.publications.find((p) => {
        if (p.channelId === channel.id) return false;
        if (p.status !== 'uploading' && p.status !== 'published') return false;
        if (p.clipId === clip.id) return true;
        const otherClip = s.clips.find((c) => c.id === p.clipId);
        if (!otherClip || otherClip.sourceAssetId !== clip.sourceAssetId) {
          return false;
        }
        return (
          jaccardSimilarity(clip.transcript, otherClip.transcript) >
          TRANSCRIPT_SIM_THRESHOLD
        );
      });
      if (crossChannelConflict && !action.confirmCrossChannel) {
        return blocked(
          prevState,
          'CROSS_CHANNEL_CONFIRM_REQUIRED',
          `CROSS-CHANNEL WARNING: ${clip.id} (or a near-duplicate from the same Source Asset) is already published on another Channel. Explicit confirmation required.`,
          'warn'
        );
      }

      // Linked-to-Content-Rewards guard (applies to non-legacy Content Rewards bounties)
      if (
        !s.bounty.isLegacy &&
        !channel.linkedToContentRewards &&
        !action.overrideUnlinkedChannel
      ) {
        return blocked(
          prevState,
          'UNLINKED_CHANNEL',
          `CHANNEL GUARD BLOCKED: ${channel.name} is not marked linkedToContentRewards. Link it in Content Rewards first or override manually.`
        );
      }

      // Pre-post Review (Draft) branch
      if (s.bounty.prePostReview) {
        ver.status = 'approved';
        const pub: Publication = {
          id: `pub_${s.seq++}`,
          clipId: clip.id,
          clipVersionId: ver.id,
          channelId: channel.id,
          status: 'exported_for_draft',
          youtubeVideoId: null,
          minutesSincePublish: 0,
          submission: {
            status: 'manual_handoff_required',
            externalSubmissionId: null,
            idempotencyKey: null,
            attempts: 0,
            flagged: false,
            reviewComment:
              'Pre-post Review campaign: exported approved MP4 for manual draft upload.',
            trackingWindowEndsAt: null,
          },
        };
        s.publications.push(pub);
        return ok(
          s,
          'EXPORTED_FOR_DRAFT',
          `Approved ${ver.id} → Pre-post Review mode: exported MP4 for manual draft handoff.`,
          pub.id,
          'warn'
        );
      }

      ver.status = 'uploading';
      ver.errorMessage = null;
      const pub: Publication = {
        id: `pub_${s.seq++}`,
        clipId: clip.id,
        clipVersionId: ver.id,
        channelId: channel.id,
        status: 'uploading',
        youtubeVideoId: null,
        minutesSincePublish: 0,
        submission: {
          status: 'not_submitted',
          externalSubmissionId: null,
          idempotencyKey: `idem_${s.bounty.id}_${clip.id}_${ver.id}_${channel.id}`,
          attempts: 0,
          flagged: false,
          reviewComment: null,
          trackingWindowEndsAt: null,
        },
      };
      s.publications.push(pub);
      return ok(
        s,
        'UPLOAD_STARTED',
        `Approved ${ver.id} → uploading to ${channel.name}.`,
        pub.id
      );
    }

    case 'COMPLETE_UPLOAD': {
      const pub = s.publications.find((p) => p.id === action.pubId);
      if (!pub) {
        return blocked(prevState, 'PUBLICATION_NOT_FOUND', 'Publication not found.');
      }
      if (pub.status !== 'uploading') {
        return blocked(
          prevState,
          'INVALID_STATE',
          `BLOCKED: Publication ${pub.id} is "${pub.status}", expected "uploading".`
        );
      }
      const { clip, ver } = findClipAndVersion(s, pub.clipId, pub.clipVersionId);
      if (!clip || !ver) {
        return blocked(prevState, 'VERSION_NOT_FOUND', 'Clip Version not found.');
      }

      pub.status = 'published';
      pub.youtubeVideoId = action.youtubeVideoId;
      pub.minutesSincePublish = 0;
      pub.errorMessage = null;
      ver.status = 'published';
      clip.status = 'published';

      if (s.bounty.isLegacy) {
        pub.submission.status = 'manual_handoff_required';
        pub.submission.reviewComment =
          'Legacy Whop-hosted Bounty: submit published YouTube URL manually.';
        return ok(
          s,
          'UPLOAD_COMPLETED_LEGACY',
          `Uploaded ${ver.id} (${action.youtubeVideoId}). Legacy Bounty requires manual submission handoff.`,
          pub.id,
          'warn'
        );
      }

      return ok(
        s,
        'UPLOAD_COMPLETED',
        `Uploaded ${ver.id} (${action.youtubeVideoId}). Ready for immediate Content Rewards MCP submission (30-min window).`,
        pub.id
      );
    }

    case 'FAIL_UPLOAD': {
      const pub = s.publications.find((p) => p.id === action.pubId);
      if (!pub) {
        return blocked(prevState, 'PUBLICATION_NOT_FOUND', 'Publication not found.');
      }
      if (pub.status !== 'uploading') {
        return blocked(
          prevState,
          'INVALID_STATE',
          `BLOCKED: Publication ${pub.id} is "${pub.status}", expected "uploading".`
        );
      }
      const { ver } = findClipAndVersion(s, pub.clipId, pub.clipVersionId);
      pub.status = 'upload_failed';
      pub.errorMessage = action.reason;
      if (ver) {
        ver.status = 'upload_failed';
        ver.errorMessage = action.reason;
      }
      return ok(
        s,
        'UPLOAD_FAILED',
        `Upload failed for ${pub.id}: ${action.reason}. Retry is permitted without triggering same-Channel block.`,
        pub.id,
        'err'
      );
    }

    case 'ADVANCE_CLOCK': {
      const pub = s.publications.find((p) => p.id === action.pubId);
      if (!pub) {
        return blocked(prevState, 'PUBLICATION_NOT_FOUND', 'No Publication found.');
      }
      if (!Number.isFinite(action.minutes) || action.minutes <= 0) {
        return blocked(
          prevState,
          'INVALID_DURATION',
          'Minutes to advance must be a positive number.'
        );
      }
      pub.minutesSincePublish += action.minutes;
      return ok(
        s,
        'CLOCK_ADVANCED',
        `Advanced clock on ${pub.id} to ${pub.minutesSincePublish} min post-publish.`,
        pub.id,
        'warn'
      );
    }

    case 'SUBMIT_TO_CR': {
      const pub = s.publications.find((p) => p.id === action.pubId);
      if (!pub) {
        return blocked(
          prevState,
          'PUBLICATION_NOT_FOUND',
          'No Publication found to submit.'
        );
      }
      if (pub.status !== 'published' || !pub.youtubeVideoId) {
        return blocked(
          prevState,
          'PUBLICATION_NOT_PUBLISHED',
          `BLOCKED: ${pub.id} has status "${pub.status}" (no published YouTube video to submit via MCP).`
        );
      }
      if (s.bounty.isLegacy) {
        pub.submission.status = 'manual_handoff_required';
        pub.submission.reviewComment =
          'Legacy Whop-hosted Bounty cannot be submitted via Content Rewards MCP.';
        return ok(
          s,
          'MANUAL_HANDOFF_REQUIRED',
          `${pub.id} belongs to a legacy Bounty — escalated to manual handoff.`,
          pub.id,
          'warn'
        );
      }
      if (
        pub.submission.status === 'pending' ||
        pub.submission.status === 'approved' ||
        pub.submission.status === 'manual_handoff_required'
      ) {
        return blocked(
          prevState,
          'SUBMISSION_ALREADY_FINALIZED',
          `${pub.id} submission is already "${pub.submission.status}".`,
          'warn'
        );
      }
      if (pub.minutesSincePublish > CR_SUBMISSION_WINDOW_MIN) {
        pub.submission.status = 'manual_handoff_required';
        pub.submission.reviewComment = `Missed 30-min post-publish window (${pub.minutesSincePublish}m elapsed). Manual check required.`;
        return ok(
          s,
          'SUBMISSION_WINDOW_MISSED',
          `WINDOW MISSED: ${pub.id} is ${pub.minutesSincePublish}m old (>30m). Escalated to urgent manual fallback.`,
          pub.id,
          'err'
        );
      }

      pub.submission.attempts += 1;
      if (action.simulate504) {
        pub.submission.status = 'submission_failed';
        pub.submission.reviewComment = `504 timeout on attempt #${pub.submission.attempts} — safe to retry with same idempotencyKey (${pub.submission.idempotencyKey}).`;
        return ok(
          s,
          'SUBMISSION_TIMEOUT_504',
          `MCP 504 timeout on ${pub.id} (attempt #${pub.submission.attempts}). Preserved idempotencyKey for retry.`,
          pub.id,
          'warn'
        );
      }

      pub.submission.status = 'pending';
      pub.submission.externalSubmissionId =
        action.externalSubmissionId ?? `sub_cr_${s.seq++}`;
      pub.submission.reviewComment = `Submitted via MCP create_my_submission on attempt #${pub.submission.attempts} (key: ${pub.submission.idempotencyKey}).`;
      return ok(
        s,
        'SUBMISSION_CREATED',
        `Submitted ${pub.id} to Content Rewards via MCP (attempt #${pub.submission.attempts}, ${pub.minutesSincePublish}m after publish) → pending review.`,
        pub.id
      );
    }

    case 'SYNC_SUBMISSION_STATUS': {
      const pub = s.publications.find((p) => p.id === action.pubId);
      if (!pub) {
        return blocked(prevState, 'PUBLICATION_NOT_FOUND', 'Publication not found.');
      }
      if (!pub.submission.externalSubmissionId) {
        return blocked(
          prevState,
          'NOT_SUBMITTED',
          `BLOCKED: ${pub.id} has no external Submission ID to sync.`
        );
      }
      pub.submission.status = action.status;
      pub.submission.flagged = action.flagged ?? pub.submission.flagged;
      if (action.reviewComment !== undefined) {
        pub.submission.reviewComment = action.reviewComment;
      }
      if (action.trackingWindowEndsAt !== undefined) {
        pub.submission.trackingWindowEndsAt = action.trackingWindowEndsAt;
      }
      return ok(
        s,
        'SUBMISSION_SYNCED',
        `Synced ${pub.id} Submission status → "${action.status}"${pub.submission.flagged ? ' (FLAGGED)' : ''}.`,
        pub.id,
        action.status === 'rejected' || pub.submission.flagged ? 'warn' : 'ok'
      );
    }

    case 'SYNTHESIZE_YT_COMMENTS': {
      if (s.bounty.status !== 'active') {
        return blocked(
          prevState,
          'BOUNTY_NOT_ACTIVE',
          `BLOCKED: Cannot synthesize viewer-comment revision while Bounty is "${s.bounty.status}".`
        );
      }
      const pub = s.publications.find((p) => p.id === action.pubId);
      if (!pub) {
        return blocked(
          prevState,
          'PUBLICATION_NOT_FOUND',
          'No published Publication found.'
        );
      }
      if (pub.status !== 'published' || !pub.youtubeVideoId) {
        return blocked(
          prevState,
          'PUBLICATION_NOT_PUBLISHED',
          `BLOCKED: Cannot synthesize YouTube comments for ${pub.id} (status "${pub.status}").`
        );
      }
      const { clip, ver } = findClipAndVersion(s, pub.clipId, pub.clipVersionId);
      if (!clip || !ver) {
        return blocked(prevState, 'VERSION_NOT_FOUND', 'Clip Version not found.');
      }
      const commentText = action.viewerComment.trim();
      if (!commentText) {
        return blocked(
          prevState,
          'EMPTY_COMMENT',
          'BLOCKED: Viewer comment text cannot be empty.',
          'warn'
        );
      }

      const nextRecipe: ClipRecipe = {
        ...ver.recipe,
        hook: 'Fixed hook + boosted voice gain',
        ...(action.recipePatch ?? {}),
      };
      const spanError = validateSpan(
        nextRecipe.startMs,
        nextRecipe.endMs,
        s.bounty.rules
      );
      if (spanError) {
        return blocked(prevState, 'INVALID_CLIP_SPAN', `BLOCKED: ${spanError}`);
      }

      const nextNum = clip.versions.length + 1;
      const newVer: ClipVersion = {
        id: `${clip.id}_v${nextNum}`,
        versionNumber: nextNum,
        parentVersionId: ver.id,
        kind: 'viewer_comment_revision',
        status: 'rendering',
        recipe: nextRecipe,
        changeSummary: `Synthesized from YouTube viewer comments on ${pub.youtubeVideoId} → rendering for approval queue (never auto-uploaded).`,
        revisionComments: [
          {
            source: 'youtube_viewer',
            timestampSec: action.timestampSec ?? null,
            text: commentText,
          },
        ],
      };
      clip.versions.push(newVer);
      return ok(
        s,
        'YT_COMMENT_REVISION_CREATED',
        `Synthesized ${newVer.id} from YouTube comments on ${pub.youtubeVideoId} → rendering (awaits approval).`,
        newVer.id
      );
    }

    default: {
      const exhaustive: never = action;
      const unknownAction: unknown = exhaustive;
      const actionType =
        unknownAction &&
        typeof unknownAction === 'object' &&
        'type' in unknownAction
          ? String(unknownAction.type)
          : String(unknownAction);
      return blocked(
        prevState,
        'UNKNOWN_ACTION',
        `Unknown action: ${actionType}`
      );
    }
  }
}
