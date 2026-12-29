# AutoClip

AutoClip is a single-operator local automation tool that ingests Whop Content Rewards bounties, generates non-duplicate clip versions, runs a human approval and comment-driven revision loop, publishes approved clips to YouTube channels, submits published links back to bounties, and tracks views and estimated earnings.

## Language

**Bounty**:
A paid clipping campaign ingested from Whop Content Rewards, carrying source media links, campaign rules, CPM payout rate, and budget or view caps.
_Avoid_: Campaign, offer, gig, job

**Channel**:
A connected YouTube channel owned by the operator that can receive uploaded **Publications**.
_Avoid_: Account, profile

**Clip**:
A distinct, non-duplicate candidate moment or concept extracted from a **Bounty**'s source media.
_Avoid_: Segment, cut, idea

**Clip Version**:
A concrete rendered video file produced for a **Clip** (such as an initial variant or a revision/re-make generated from **Revision Comments**), awaiting approval or approved for upload.
_Avoid_: Draft, render, variant, video

**Revision Comment**:
Structured or free-text feedback attached to a **Clip Version** (from operator review, or—if enabled—audience comments) that directs targeted changes or a full re-make into a new **Clip Version**.
_Avoid_: Note, feedback, edit request

**Publication**:
An approved **Clip Version** uploaded to a specific **Channel**, tracking its external YouTube video ID, **Bounty** link-submission state, view counts, and estimated earnings.
_Avoid_: Upload, post, submission
