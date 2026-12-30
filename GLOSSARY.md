# AutoClip

AutoClip is a single-operator local automation tool that ingests Whop Content Rewards bounties, generates non-duplicate clip versions, runs a human approval and comment-driven revision loop, publishes approved clips to YouTube channels, submits published links back to bounties, and tracks views and estimated earnings.

## Language

**Bounty**:
A paid clipping campaign ingested from Whop Content Rewards, carrying campaign rules, CPM or per-post payout rates, caps, and lifecycle status.
_Avoid_: Campaign, offer, gig, job

**Source Asset**:
A raw video URL or local media file attached to a **Bounty** from which **Clips** are extracted.
_Avoid_: Raw video, source link, input media

**Channel**:
A connected YouTube channel owned by the operator that can receive uploaded **Publications**.
_Avoid_: Account, profile

**Clip**:
A distinct, non-duplicate candidate moment or concept extracted from a **Bounty**'s source media.
_Avoid_: Segment, cut, idea

**Clip Recipe**:
The immutable, versioned rendering instructions (source trim range, hook text, caption tokens, visual preset, framing) that produce a single **Clip Version** and can be patched from **Revision Comments**.
_Avoid_: Config, template params, render spec

**Clip Version**:
A concrete rendered video file produced from a **Clip Recipe** for a **Clip** (such as an initial variant or a revision/re-make generated from **Revision Comments**), awaiting approval or approved for upload.
_Avoid_: Draft, render, variant, video

**Revision Comment**:
Structured or free-text feedback attached to a **Clip Version** (from operator review, or—if enabled—audience comments) that directs targeted changes or a full re-make into a new **Clip Version**.
_Avoid_: Note, feedback, edit request

**Publication**:
An approved **Clip Version** uploaded to a specific **Channel**, carrying its external YouTube video ID, view counts, and estimated earnings.
_Avoid_: Upload, post, upload record

**Submission**:
The Content Rewards record linking a **Publication** to a **Bounty**, tracking its external submission ID, review state (`pending`, `approved`, `rejected`), flags, review comments, and tracking window end time.
_Avoid_: Entry, claim, post submission

**Source Hotspot**:
A candidate timestamp window on a **Source Asset** surfaced from audience engagement signals—specifically comment timestamp mentions weighted by likes and replies, or YouTube "Most Replayed" heatmap peaks—used to guide **Clip** selection.
_Avoid_: Peak, highlight, viral moment, timestamp hit

**Cost Ledger Entry**:
An immutable record of metered external API spend (provider, model, token or media units, and USD cost) attributed to a **Bounty**, **Clip**, or **Clip Version** for overall and per-video cost and ROI analytics.
_Avoid_: Usage log, billing row, expense
