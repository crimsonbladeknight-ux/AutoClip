# 05: Clip Generation, Deduplication & Comment-Driven Revision Design

Type: grilling
Status: resolved
Blocked by: 03

## Question

Given the findings from [03: Local Clipping, Transcription & Rendering Stack Research](./03-clipping-transcription-and-rendering-stack.md), how should AutoClip design:
1. **Multi-version generation**: How many initial **Clip Versions** are generated per **Clip** / **Bounty**, and what varies across versions (hook text, caption style, start/end trim, framing)?
2. **Deduplication**: How does AutoClip guarantee generated **Clips** are never duplicates — across versions of the same source video, across re-runs of the same **Bounty**, and across re-makes (e.g. time-range overlap thresholds + transcript/semantic similarity + perceptual/source-span registry)?
3. **Comment-driven changes & re-makes**: How do **Revision Comments** (both operator review comments before upload AND—confirm whether in scope—YouTube viewer comments on published clips) translate into targeted edits (trim/caption/hook/pacing changes) vs full re-makes, while preserving version lineage?

## Answer

1. **Pipeline Stack (v1):**
   - Two-phase `yt-dlp.exe` (audio-only for transcription → padded `--download-sections` stream copy), local **`@remotion/whisper-webgpu`** behind a `Transcriber` adapter (word-level timestamps, zero API key), and **Remotion** (`@remotion/renderer`, `@remotion/captions`, Windows NVENC) behind a `ClipRenderer` adapter so cloud Deepgram or FFmpeg+ASS can plug in later.
   - Ship 3 built-in 9:16 Remotion presets (`bold-pop`, `clean-box`, `split-focus`) with tunable accent color, font size, and hook banner toggle.
2. **Batch & Version Defaults:**
   - Default to **3 distinct Clips × 2 initial Clip Versions** per **Source Asset** run (configurable per run), varying hook text, caption style preset, or framing/pacing.
   - Every **Clip Version** is produced from an immutable **Clip Recipe** (versioned JSON instructions); all prior versions stay immutable for side-by-side comparison.
3. **Deduplication Rules:**
   - **Generation dedup (two-layer):** Against all existing **Clips** (active, published, and rejected, unless explicitly deleted/unlocked) for that **Bounty** / **Source Asset**, reject any candidate with **> 30% time-span overlap** on the same **Source Asset** OR **> 0.75 normalized transcript similarity** within the same **Bounty**.
   - **Lineage exception:** Revisions/re-makes of an existing **Clip** remain under that **Clip**'s version lineage rather than triggering a duplicate block.
   - **Publish dedup guard:** Hard-block uploading two **Clip Versions** of the same **Clip** to the **same Channel**; require explicit confirmation (warning) before uploading a **Clip** (or near-duplicate transcript from the same **Source Asset**) to a **different Channel**.
4. **Comment-Driven Changes & Re-Makes:**
   - **Two comment sources:** (a) Operator **Revision Comments** (general or timestamped) during pre-upload approval, and (b) optional one-click **"Create revised version from YouTube comments"** on published **Publications** (`commentThreads.list`), always landing in the approval queue before any re-upload.
   - **Two actions:**
     - **Apply Changes (Targeted Revision):** LLM patches the current **Clip Recipe** from the **Revision Comments** and renders `v(N+1)` immediately in the background, showing a plain-English *"What changed"* summary beside the player.
     - **Re-Make Clip:** Generates a fresh cut/hook/angle guided by the comments (either re-imagining the same moment as a new **Clip Version**, or picking a brand-new non-duplicate **Clip** from the **Source Asset**).
5. **Glossary Updates:** Added **Clip Recipe** to `GLOSSARY.md`.
