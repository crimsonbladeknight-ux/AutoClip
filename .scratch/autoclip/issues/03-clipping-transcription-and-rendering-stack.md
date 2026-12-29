# 03: Local Clipping, Transcription & Rendering Stack Research

Type: research
Status: resolved
Blocked by: None

## Question

What is the best local Windows + TypeScript-first stack for AutoClip's in-house clipping and version-generation pipeline?

Investigate primary docs/repos for:
1. **Source download**: `yt-dlp` on Windows (handling YouTube, Twitch VODs, direct MP4/Drive links, cookies/auth, audio-only fast download for transcription before full video fetch).
2. **Word-level transcription**: Local options (`whisper.cpp` / `faster-whisper` / `@remotion/whisper-web` / `nodejs-whisper`) vs cloud Whisper/Deepgram API — word-level timestamp accuracy, Windows CPU vs GPU speed, and setup friction.
3. **Vertical 9:16 rendering + animated captions**: `FFmpeg` (ASS/SRT subtitles + crop/reframe) vs `Remotion` (React-based templates for dynamic captions, hooks, overlays, and easy style variants) — render speed, disk usage, and ease of generating multiple **Clip Versions** and applying **Revision Comments**.

## Answer

Recommended Windows + TypeScript-first stack for AutoClip v1:

1. **Source Download (`yt-dlp.exe` + `ffmpeg.exe` + `--js-runtimes node`):**
   - Use the official standalone `yt-dlp.exe` (bundles `yt-dlp-ejs` needed for YouTube JS challenges) with Node ≥ 22 (`--js-runtimes node`) or Deno ≥ 2.3.0.
   - Use a **two-phase download**: fast audio-only fetch (`-f "bestaudio/best"`) for transcription/moment selection, then padded `--download-sections "*MM:SS-MM:SS"` **without** `--force-keyframes-at-cuts` (fast stream copy) and exact frame-accurate trimming during render. Validate Twitch VOD section durations via `ffprobe` (known HLS section quirks).
   - Do **not** rely on `--cookies-from-browser chrome` on Windows (broken by Chrome DB locking and v20 App-Bound Encryption/DPAPI). Support optional user-exported Netscape `--cookies cookies.txt` only when auth is required.

2. **Word-Level Transcription (Deepgram Nova-3 primary + local GPU fallback):**
   - **Primary (v1 default): Deepgram Nova-3 (`@deepgram/sdk`)** — native word-level timestamps (`start`, `end`, `punctuated_word`, free pre-recorded diarization), **2 GB** file limit (no chunking), **$0.0043/min** (~$0.26/hr) with **$200 non-expiring free credit** (~700+ hrs), zero Windows CUDA/DLL friction.
   - **Disqualified: OpenAI Audio API** — `whisper-1` is deprecated and shuts down **February 26, 2027**; its replacement `gpt-transcribe` does **not** support `timestamp_granularities[]`, and the API has a 25 MB file limit.
   - **Local fallback:** `@remotion/whisper-webgpu` (replaces deprecated `@remotion/whisper-web`; pure TS/Node via `onnxruntime-node` Dawn WebGPU, requires GPU) or self-built `whisper.cpp` (`--dtw`, CUDA/Vulkan) / `faster-whisper` (fastest local GPU at ~45x real-time with `batch_size=8`, but adds Python + CUDA 12/cuDNN 9 Windows setup friction). Note `@remotion/install-whisper-cpp` only ships CPU-only Windows prebuilts up to v1.6.0.

3. **Vertical 9:16 Rendering + Animated Captions (Hybrid FFmpeg + Remotion):**
   - Use **FFmpeg** for ingest pre-trimming, audio extraction, and optional ultra-fast ASS draft renders (`h264_nvenc`).
   - Use **Remotion** (`@remotion/renderer` + `@remotion/media` `<Video>` + `@remotion/captions` `createTikTokStyleCaptions()` + `hardwareAcceleration: 'if-possible'` for Windows x64 NVENC) for production **Clip Versions** and **Revision Comments**, since every variant/revision is a typed JSON `inputProps` update with live preview.
   - **License note:** Remotion is free for individuals and teams of **≤ 3 people** (unlimited commercial automations); at 4+ people it requires a Company License ($0.01/render, $100/mo min). Keep rendering behind a clean adapter interface so FFmpeg+ASS remains a zero-license fallback.

Full cited research report: [docs/research/clipping-stack.md](../../docs/research/clipping-stack.md)
