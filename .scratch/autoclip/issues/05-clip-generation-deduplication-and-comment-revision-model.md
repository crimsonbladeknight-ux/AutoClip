# 05: Clip Generation, Deduplication & Comment-Driven Revision Design

Type: grilling
Status: open
Blocked by: 03

## Question

Given the findings from [03: Local Clipping, Transcription & Rendering Stack Research](./03-clipping-transcription-and-rendering-stack.md), how should AutoClip design:
1. **Multi-version generation**: How many initial **Clip Versions** are generated per **Clip** / **Bounty**, and what varies across versions (hook text, caption style, start/end trim, framing)?
2. **Deduplication**: How does AutoClip guarantee generated **Clips** are never duplicates — across versions of the same source video, across re-runs of the same **Bounty**, and across re-makes (e.g. time-range overlap thresholds + transcript/semantic similarity + perceptual/source-span registry)?
3. **Comment-driven changes & re-makes**: How do **Revision Comments** (both operator review comments before upload AND—confirm whether in scope—YouTube viewer comments on published clips) translate into targeted edits (trim/caption/hook/pacing changes) vs full re-makes, while preserving version lineage?
