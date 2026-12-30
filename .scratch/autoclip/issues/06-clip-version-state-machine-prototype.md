# 06: Clip Version & Revision State Machine Prototype

Type: prototype
Status: resolved
Blocked by: 05

## Question

Does the **Bounty → Clip → Clip Version → Revision Comment → Approval → Publication** state machine (including deduplication checks, targeted revision vs full re-make branching, and rejection/retry paths) hold up under real edge cases?

Build a throwaway single-file logic prototype (`LOGIC.md`) to walk through multi-version generation, duplicate rejection, comment-driven re-makes, and partial channel publish failures before locking the model into the spec.

## Answer

Validated via throwaway single-file logic prototype preserved on branch `prototype/clip-state-machine` (`prototype-clip-state-machine.html`, commit `0978942`).

The pure `AutoClipMachine` reducer is approved for lifting into the v1 implementation:
- **Two-layer generation dedup** (>30% span overlap on same **Source Asset**, >0.75 normalized transcript similarity within same **Bounty**) checks active, published, and rejected **Clips**.
- **Immutable Clip Version lineage**: `APPLY_CHANGES` and `REMAKE_CLIP` spawn `v(N+1)` under the same **Clip** (bypassing dedup) while preserving prior versions for side-by-side comparison or reverting to an earlier version.
- **Pre-upload guards**: enforces Bounty `active` status, `linkedToContentRewards` per **Channel** (overridable), hard-blocks same-**Channel** duplicate **Clip** uploads, warns with explicit confirmation on cross-**Channel** uploads, and branches Pre-post Review (Draft) campaigns to MP4 export handoff.
- **30-minute Content Rewards submission**: persists `idempotencyKey` per **Publication** for safe `504` retries and escalates to `manual_handoff_required` if >30 min elapsed.
- **YouTube viewer comment loop**: `SYNTHESIZE_YT_COMMENTS` always creates a `pending_approval` **Clip Version** (never auto-uploads).

### Hardened invariants adopted into `src/domain/clip-state-machine.ts`
- **Rejected Clip lock:** `REJECT_CLIP` rejects `rendering` versions too; `COMPLETE_RENDER` & `APPROVE_AND_UPLOAD` guard `clip.status !== 'rejected'`.
- **Paused Bounty guard:** `APPLY_CHANGES` and `REMAKE_CLIP` require `bounty.status === 'active'`.
- **Span & duration bounds:** `GENERATE_CLIP` enforces `startMs >= 0`, `endMs > startMs`, and `bounty.rules.minSec`/`maxSec`; `REMAKE_CLIP` clamps `startMs >= 0`.
- **Unicode & empty transcript dedup:** Empty transcript sets return `0` similarity (no false-positive blocks on non-speech clips); Unicode-aware tokenization preserves non-ASCII text.
- **Render/upload failure & retry states:** Explicit `uploading`, `upload_failed`, and `render_failed` states; same-**Channel** hard-block only matches `uploading`/`published` so failed uploads can retry.
- **Submission & legacy guards:** `SUBMIT_TO_CR` rejects Pre-post Review drafts (`youtubeVideoId: null`) and legacy Bounties (`bounty.isLegacy`); `SYNTHESIZE_YT_COMMENTS` requires `youtubeVideoId !== null` and starts in `rendering`; `SYNC_SUBMISSION_STATUS` handles `list_my_submissions` updates.
- **Cross-Channel near-duplicate warning:** Checks both same `clipId` and near-duplicate transcript (>0.75) from the same **Source Asset**.
