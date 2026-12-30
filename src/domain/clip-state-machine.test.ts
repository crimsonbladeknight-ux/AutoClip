import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  jaccardSimilarity,
  overlapRatio,
  reduce,
  type MachineAction,
  type MachineState,
} from './clip-state-machine.ts';

function runSeq(initial: MachineState, actions: MachineAction[]) {
  let state = initial;
  let lastOutcome = null;
  for (const action of actions) {
    const res = reduce(state, action);
    state = res.state;
    lastOutcome = res.outcome;
  }
  return { state, lastOutcome };
}

describe('AutoClip deduplication helpers', () => {
  it('does not treat two empty/non-speech transcripts as identical duplicates', () => {
    assert.equal(jaccardSimilarity('', ''), 0);
    assert.equal(jaccardSimilarity('!!! ...', '???'), 0);
  });

  it('handles Unicode transcripts without stripping non-ASCII words', () => {
    const sim = jaccardSimilarity(
      'Cómo ganar dinero con clips cortos',
      'cómo ganar dinero con clips cortos!'
    );
    assert.equal(sim, 1);
  });

  it('computes overlap ratio safely for disjoint, partial, and invalid spans', () => {
    assert.equal(overlapRatio(0, 30_000, 30_000, 60_000), 0);
    assert.equal(overlapRatio(120_000, 155_000, 130_000, 165_000), 25_000 / 35_000);
    assert.equal(overlapRatio(10_000, 10_000, 10_000, 20_000), 0);
  });
});

describe('Clip generation & Bounty rules', () => {
  it('blocks spans that violate Bounty minSec/maxSec or are negative', () => {
    const s0 = createInitialState();
    const tooShort = reduce(s0, {
      type: 'GENERATE_CLIP',
      sourceAssetId: 'src_1',
      startMs: 10_000,
      endMs: 20_000, // 10s < 15s
      transcript: 'short clip test',
    });
    assert.equal(tooShort.outcome.code, 'INVALID_CLIP_SPAN');

    const tooLong = reduce(s0, {
      type: 'GENERATE_CLIP',
      sourceAssetId: 'src_1',
      startMs: 0,
      endMs: 75_000, // 75s > 60s
      transcript: 'long clip test',
    });
    assert.equal(tooLong.outcome.code, 'INVALID_CLIP_SPAN');

    const negative = reduce(s0, {
      type: 'GENERATE_CLIP',
      sourceAssetId: 'src_1',
      startMs: -1000,
      endMs: 20_000,
      transcript: 'negative start',
    });
    assert.equal(negative.outcome.code, 'INVALID_CLIP_SPAN');
  });

  it('blocks >30% span overlap and >0.75 transcript similarity even against rejected clips unless unlocked', () => {
    const { state } = runSeq(createInitialState(), [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 120_000,
        endMs: 155_000,
        transcript: 'nobody talks about how compounding tiny daily clips beats one viral video',
      },
      { type: 'REJECT_CLIP', clipId: 'clip_1' },
    ]);

    const overlap = reduce(state, {
      type: 'GENERATE_CLIP',
      sourceAssetId: 'src_1',
      startMs: 130_000,
      endMs: 165_000,
      transcript: 'completely unrelated words here for span check',
    });
    assert.equal(overlap.outcome.code, 'DUPLICATE_SPAN');

    const mirror = reduce(state, {
      type: 'GENERATE_CLIP',
      sourceAssetId: 'src_2',
      startMs: 5_000,
      endMs: 40_000,
      transcript: 'nobody talks about how compounding tiny daily clips beats one viral video',
    });
    assert.equal(mirror.outcome.code, 'DUPLICATE_TRANSCRIPT');

    const unlocked = reduce(state, { type: 'UNLOCK_DEDUP', clipId: 'clip_1' });
    assert.equal(unlocked.outcome.code, 'DEDUP_UNLOCKED');

    const afterUnlock = reduce(unlocked.state, {
      type: 'GENERATE_CLIP',
      sourceAssetId: 'src_1',
      startMs: 120_000,
      endMs: 155_000,
      transcript: 'nobody talks about how compounding tiny daily clips beats one viral video',
    });
    assert.equal(afterUnlock.outcome.code, 'CLIP_GENERATED');
  });
});

describe('Rejection, render failure, and paused-Bounty invariants', () => {
  it('prevents a rejected Clip from completing render or being uploaded', () => {
    const { state } = runSeq(createInitialState(), [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 120_000,
        endMs: 155_000,
        transcript: 'clip that gets rejected while rendering',
      },
      { type: 'REJECT_CLIP', clipId: 'clip_1' },
    ]);

    assert.equal(state.clips[0].versions[0].status, 'rejected');

    const renderRes = reduce(state, { type: 'COMPLETE_RENDER', clipId: 'clip_1' });
    assert.equal(renderRes.outcome.code, 'CLIP_REJECTED');

    const uploadRes = reduce(state, {
      type: 'APPROVE_AND_START_UPLOAD',
      clipId: 'clip_1',
      versionId: 'clip_1_v1',
      channelId: 'ch_main',
    });
    assert.equal(uploadRes.outcome.code, 'CLIP_REJECTED');
  });

  it('supports render failure and retry, and blocks revisions/remakes when Bounty is paused', () => {
    const { state: s1 } = runSeq(createInitialState(), [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 500,
        endMs: 20_500,
        transcript: 'clip starting near zero timestamp for clamp test',
      },
      {
        type: 'FAIL_RENDER',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        reason: 'NVENC OOM',
      },
    ]);
    assert.equal(s1.clips[0].versions[0].status, 'render_failed');

    const retried = reduce(s1, {
      type: 'RETRY_RENDER',
      clipId: 'clip_1',
      versionId: 'clip_1_v1',
    });
    assert.equal(retried.outcome.code, 'RENDER_RETRIED');

    const { state: rendered } = runSeq(retried.state, [
      { type: 'COMPLETE_RENDER', clipId: 'clip_1' },
      {
        type: 'ADD_REVISION_COMMENT',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        text: 'Make hook punchier',
      },
      { type: 'SET_BOUNTY_STATUS', status: 'paused' },
    ]);

    assert.equal(
      reduce(rendered, {
        type: 'APPLY_CHANGES',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
      }).outcome.code,
      'BOUNTY_NOT_ACTIVE'
    );
    assert.equal(
      reduce(rendered, {
        type: 'REMAKE_CLIP',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
      }).outcome.code,
      'BOUNTY_NOT_ACTIVE'
    );

    const resumed = reduce(rendered, { type: 'SET_BOUNTY_STATUS', status: 'active' });
    const remade = reduce(resumed.state, {
      type: 'REMAKE_CLIP',
      clipId: 'clip_1',
      versionId: 'clip_1_v1',
    });
    assert.equal(remade.outcome.code, 'CLIP_REMADE');
    // Verifies startMs clamped to >= 0 (500 - 1000 would have gone negative!)
    assert.equal(remade.state.clips[0].versions[2].recipe.startMs, 0);
  });
});

describe('Upload failure retry, same-Channel block, cross-Channel guard & 30-min submission', () => {
  it('allows retrying an upload_failed version on the same Channel, then hard-blocks duplicates once published', () => {
    const { state } = runSeq(createInitialState(), [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 120_000,
        endMs: 155_000,
        transcript: 'compounding daily clips builds distribution fast',
      },
      { type: 'COMPLETE_RENDER', clipId: 'clip_1' },
      {
        type: 'APPROVE_AND_START_UPLOAD',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        channelId: 'ch_main',
      },
      {
        type: 'FAIL_UPLOAD',
        pubId: 'pub_2',
        reason: '403 quotaExceeded',
      },
    ]);

    assert.equal(state.clips[0].versions[0].status, 'upload_failed');

    // Retry on SAME channel succeeds
    const retry = reduce(state, {
      type: 'APPROVE_AND_START_UPLOAD',
      clipId: 'clip_1',
      versionId: 'clip_1_v1',
      channelId: 'ch_main',
    });
    assert.equal(retry.outcome.code, 'UPLOAD_STARTED');

    const completed = reduce(retry.state, {
      type: 'COMPLETE_UPLOAD',
      pubId: 'pub_3',
      youtubeVideoId: 'yt_abc123',
    });
    assert.equal(completed.outcome.code, 'UPLOAD_COMPLETED');

    // Uploading v2 of SAME Clip to SAME Channel is hard-blocked
    const dupSameChannel = reduce(completed.state, {
      type: 'APPROVE_AND_START_UPLOAD',
      clipId: 'clip_1',
      versionId: 'clip_1_v2',
      channelId: 'ch_main',
    });
    assert.equal(dupSameChannel.outcome.code, 'SAME_CHANNEL_DUPLICATE');
  });

  it('prevents submitting Pre-post Review MP4 drafts via MCP and handles legacy Bounties', () => {
    const { state: draftState } = runSeq(createInitialState(), [
      { type: 'TOGGLE_PRE_POST_REVIEW' },
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 10_000,
        endMs: 40_000,
        transcript: 'pre post review campaign clip',
      },
      { type: 'COMPLETE_RENDER', clipId: 'clip_1' },
      {
        type: 'APPROVE_AND_START_UPLOAD',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        channelId: 'ch_main',
      },
    ]);

    const subDraft = reduce(draftState, {
      type: 'SUBMIT_TO_CR',
      pubId: 'pub_2',
    });
    assert.equal(subDraft.outcome.code, 'PUBLICATION_NOT_PUBLISHED');

    const legacyInit = createInitialState({
      bounty: {
        ...createInitialState().bounty,
        isLegacy: true,
      },
    });
    const { state: legacyPub, lastOutcome } = runSeq(legacyInit, [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 10_000,
        endMs: 40_000,
        transcript: 'legacy whop bounty clip',
      },
      { type: 'COMPLETE_RENDER', clipId: 'clip_1' },
      {
        type: 'APPROVE_AND_START_UPLOAD',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        channelId: 'ch_main',
      },
      {
        type: 'COMPLETE_UPLOAD',
        pubId: 'pub_2',
        youtubeVideoId: 'yt_legacy1',
      },
    ]);
    assert.equal(lastOutcome?.code, 'UPLOAD_COMPLETED_LEGACY');
    assert.equal(legacyPub.publications[0].submission.status, 'manual_handoff_required');
  });

  it('reuses idempotencyKey across 504 retries, escalates past 30 min, and syncs submission status', () => {
    const { state } = runSeq(createInitialState(), [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 10_000,
        endMs: 40_000,
        transcript: 'idempotent submission test clip',
      },
      { type: 'COMPLETE_RENDER', clipId: 'clip_1' },
      {
        type: 'APPROVE_AND_START_UPLOAD',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        channelId: 'ch_main',
      },
      {
        type: 'COMPLETE_UPLOAD',
        pubId: 'pub_2',
        youtubeVideoId: 'yt_sub1',
      },
      { type: 'SUBMIT_TO_CR', pubId: 'pub_2', simulate504: true },
    ]);

    const keyAfter504 = state.publications[0].submission.idempotencyKey;
    assert.ok(keyAfter504);
    assert.equal(state.publications[0].submission.status, 'submission_failed');

    const retried = reduce(state, {
      type: 'SUBMIT_TO_CR',
      pubId: 'pub_2',
      simulate504: false,
      externalSubmissionId: 'sub_999',
    });
    assert.equal(retried.outcome.code, 'SUBMISSION_CREATED');
    assert.equal(retried.state.publications[0].submission.idempotencyKey, keyAfter504);
    assert.equal(retried.state.publications[0].submission.attempts, 2);

    const synced = reduce(retried.state, {
      type: 'SYNC_SUBMISSION_STATUS',
      pubId: 'pub_2',
      status: 'approved',
      trackingWindowEndsAt: '2027-01-15T00:00:00Z',
    });
    assert.equal(synced.outcome.code, 'SUBMISSION_SYNCED');
    assert.equal(synced.state.publications[0].submission.status, 'approved');
    assert.equal(
      synced.state.publications[0].submission.trackingWindowEndsAt,
      '2027-01-15T00:00:00Z'
    );

    // Separate check: >30m window escalation
    const late = runSeq(state, [
      { type: 'ADVANCE_CLOCK', pubId: 'pub_2', minutes: 35 },
      { type: 'SUBMIT_TO_CR', pubId: 'pub_2', simulate504: false },
    ]);
    assert.equal(late.lastOutcome?.code, 'SUBMISSION_WINDOW_MISSED');
    assert.equal(
      late.state.publications[0].submission.status,
      'manual_handoff_required'
    );
  });

  it('requires rendering before approval on YouTube viewer-comment revisions and warns on cross-Channel', () => {
    const { state } = runSeq(createInitialState(), [
      {
        type: 'GENERATE_CLIP',
        sourceAssetId: 'src_1',
        startMs: 10_000,
        endMs: 40_000,
        transcript: 'viewer comment synthesis clip',
      },
      { type: 'COMPLETE_RENDER', clipId: 'clip_1' },
      {
        type: 'APPROVE_AND_START_UPLOAD',
        clipId: 'clip_1',
        versionId: 'clip_1_v1',
        channelId: 'ch_main',
      },
      {
        type: 'COMPLETE_UPLOAD',
        pubId: 'pub_2',
        youtubeVideoId: 'yt_v1',
      },
      {
        type: 'SYNTHESIZE_YT_COMMENTS',
        pubId: 'pub_2',
        viewerComment: 'Audio too quiet at 0:04',
        timestampSec: 4,
      },
    ]);

    const v3 = state.clips[0].versions[2];
    assert.equal(v3.status, 'rendering');

    // Cannot approve while still rendering
    const premature = reduce(state, {
      type: 'APPROVE_AND_START_UPLOAD',
      clipId: 'clip_1',
      versionId: v3.id,
      channelId: 'ch_alt',
      confirmCrossChannel: true,
    });
    assert.equal(premature.outcome.code, 'INVALID_VERSION_STATUS');

    // Finish render -> cross-Channel warn -> confirm succeeds
    const rendered = reduce(state, {
      type: 'COMPLETE_RENDER',
      clipId: 'clip_1',
      versionId: v3.id,
    });
    const warned = reduce(rendered.state, {
      type: 'APPROVE_AND_START_UPLOAD',
      clipId: 'clip_1',
      versionId: v3.id,
      channelId: 'ch_alt',
      confirmCrossChannel: false,
    });
    assert.equal(warned.outcome.code, 'CROSS_CHANNEL_CONFIRM_REQUIRED');

    const confirmed = reduce(rendered.state, {
      type: 'APPROVE_AND_START_UPLOAD',
      clipId: 'clip_1',
      versionId: v3.id,
      channelId: 'ch_alt',
      confirmCrossChannel: true,
    });
    assert.equal(confirmed.outcome.code, 'UPLOAD_STARTED');
  });
});
