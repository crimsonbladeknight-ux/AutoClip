# Local Clipping, Transcription & Rendering Stack (Windows + TypeScript)

**Date:** 2026-12-29  
**Scope:** Primary-source technical evaluation for AutoClip v1's in-house ingest, word-level transcription, and 9:16 vertical rendering pipeline on Windows with a TypeScript-first codebase.

---

## Executive Recommendation (AutoClip v1)

| Pipeline Stage | Recommended Primary Choice | Optional / Fallback Choice | Why |
| --- | --- | --- | --- |
| **Source Download** | `yt-dlp.exe` (official standalone) + `ffmpeg.exe` + `--js-runtimes node` | Local file ingest / direct HTTP download | Official `yt-dlp.exe` bundles `yt-dlp-ejs` (required for YouTube JS challenges); two-phase audio-first → padded `--download-sections` avoids multi-GB full-VOD downloads. |
| **Word-Level Transcription** | **Deepgram Nova-3** (`@deepgram/sdk`) for v1 default | **Local GPU:** `@remotion/whisper-webgpu` (TS-native) or `whisper.cpp` (`--dtw`) / `faster-whisper` (CUDA) | Deepgram gives sub-word-accurate timestamps, 2 GB file limit (no chunking), ~$0.26/hr ($200 free credit), and zero Windows CUDA/DLL friction. OpenAI `whisper-1` shuts down **Feb 26, 2027**, and `gpt-transcribe` lacks word timestamps. |
| **9:16 Rendering + Captions** | **Remotion** (`@remotion/renderer`, `@remotion/captions`, `@remotion/media` `<Video>`) with Windows NVENC (`hardwareAcceleration: 'if-possible'`) | **FFmpeg** (`crop` + `scale` + `ass` + `h264_nvenc`) for fast drafts / license-free fallback | Remotion makes Clip Versions and Revision Comments a pure typed `inputProps` JSON diff with live preview. Free for individuals/teams ≤ 3 people; keep a renderer adapter boundary in case team headcount reaches 4+. |

---

## 1. Source Download on Windows (`yt-dlp`)

### 1.1 Platform & Source Coverage

- **YouTube (EJS JS Runtime & PO Tokens):**
  - To download from YouTube, `yt-dlp` must solve YouTube JavaScript challenges using an external JS runtime and the `yt-dlp-ejs` challenge solver scripts ([yt-dlp EJS Wiki](https://github.com/yt-dlp/yt-dlp/wiki/EJS)).
  - **Runtime requirement:** `deno` (≥ 2.3.0, enabled by default) is recommended; `node` (≥ 22.0.0) is supported via `--js-runtimes node` (or in `yt-dlp.conf`). `bun` support is deprecated (`> 1.3.14` unsupported) ([yt-dlp EJS Wiki](https://github.com/yt-dlp/yt-dlp/wiki/EJS)).
  - **Distribution:** The official PyInstaller-bundled Windows executable (`yt-dlp.exe`) **bundles `yt-dlp-ejs` automatically**, avoiding Python/pip version-sync issues ([yt-dlp EJS Wiki](https://github.com/yt-dlp/yt-dlp/wiki/EJS)).
  - **PO Tokens & rate limits:** YouTube is gradually enforcing Proof-of-Origin (PO) Tokens on some clients/formats; default clients attempt tokenless extraction, with `mweb` + external PO Token provider as fallback. Default rate limits are ~300 videos/hr for guest sessions and ~2,000 videos/hr for authenticated accounts; `yt-dlp` recommends `-t sleep` (5–10s delay) to avoid `This content isn't available, try again later` ([yt-dlp Extractors Wiki](https://github.com/yt-dlp/yt-dlp/wiki/Extractors)).
  - **FFmpeg requirement:** YouTube serves high-resolution formats as separate video and audio streams, so `ffmpeg.exe` must be on `PATH` or alongside `yt-dlp.exe` for merging ([yt-dlp FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ)).
- **Twitch VODs:**
  - Supported via the built-in Twitch extractor (including VODs and clips).
  - **Caveat for partial downloads:** `--download-sections` on Twitch HLS VODs has documented timestamp/ended-stream quirks (e.g., [Issue #9233](https://github.com/yt-dlp/yt-dlp/issues/9233), [Issue #8754](https://github.com/yt-dlp/yt-dlp/issues/8754)), so AutoClip should validate downloaded clip duration via `ffprobe` and fall back to full-VOD download if a Twitch section range fails or drifts.
- **Direct MP4 & Google Drive Links:**
  - `yt-dlp` includes a `generic` extractor that handles direct media URLs and embedded players ([yt-dlp FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ)).
  - Individual public/shared Google Drive video file URLs are supported, though Google Drive **folders** are not supported natively ([Issue #3388](https://github.com/yt-dlp/yt-dlp/issues/3388)).

### 1.2 Fast Two-Phase Download (Audio-First → Targeted Video)

For long-form podcasts and VODs (1–4 hours), downloading full 1080p/4K video before identifying clip candidates wastes bandwidth and disk:

1. **Phase 1 — Audio-only ingest for transcription:**
   - Download only the best audio track (`-f "bestaudio/best"`). For Deepgram, upload compressed `m4a`/`opus`/`mp3` directly; for local `whisper.cpp`, transcode to 16 kHz mono 16-bit WAV (`-ar 16000 -ac 1 -c:a pcm_s16le`) ([whisper.cpp README](https://github.com/ggml-org/whisper.cpp)).
2. **Phase 2 — Section-based video fetch (`--download-sections`):**
   - `yt-dlp --download-sections "*MM:SS-MM:SS"` delegates range cutting to `ffmpeg` ([commit 5ec1b6b](https://github.com/yt-dlp/yt-dlp/commit/5ec1b6b71689d2f0cbdcd2b6c4dd861fb2fcf911)).
   - **Keyframe behavior:** By default, `yt-dlp` does **not** re-encode, so cuts snap backward to the nearest keyframe ([yt-dlp FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ), [Issue #10970](https://github.com/yt-dlp/yt-dlp/issues/10970)). Adding `--force-keyframes-at-cuts` forces full re-encoding and is slow ([Issue #10181](https://github.com/yt-dlp/yt-dlp/issues/10181)).
   - **AutoClip pattern:** Request `--download-sections` padded by ±5–10 seconds **without** `--force-keyframes-at-cuts` (fast stream copy), then perform exact frame-accurate trimming during the 9:16 FFmpeg/Remotion render pass.

### 1.3 Cookies & Authentication on Windows

- **Avoid cookies by default:** `yt-dlp` warns that using a YouTube account risks temporary or permanent account bans; cookies are only needed for private, age-restricted, or members-only videos. OAuth login for YouTube is no longer supported ([yt-dlp Extractors Wiki](https://github.com/yt-dlp/yt-dlp/wiki/Extractors)).
- **Windows Chrome `--cookies-from-browser` is broken/unreliable:**
  1. Chrome locks its SQLite cookie database while running on Windows (`Permission denied` / `Could not copy Chrome cookie database`, [Issue #7271](https://github.com/yt-dlp/yt-dlp/issues/7271)).
  2. Chrome v20+ App-Bound Encryption (DPAPI) blocks decryption by `yt-dlp` on Windows ([Issue #15401](https://github.com/yt-dlp/yt-dlp/issues/15401), [Issue #15636](https://github.com/yt-dlp/yt-dlp/issues/15636)).
- **Recommended Windows cookie workflow (when auth is required):**
  - Export a Netscape-format `cookies.txt` from a fresh private/incognito session (navigating to `https://www.youtube.com/robots.txt`, exporting via `Get cookies.txt LOCALLY`, then closing the incognito window so YouTube does not rotate the session cookies) and pass `--cookies cookies.txt` with Windows `CRLF` line endings ([yt-dlp Extractors Wiki](https://github.com/yt-dlp/yt-dlp/wiki/Extractors), [yt-dlp FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ)).

---

## 2. Word-Level Transcription: Local vs. Cloud

### 2.1 Comparison Matrix

| Option | Runtime / Language | Word-Level Timestamps | Windows CPU vs. NVIDIA GPU Speed | Windows Setup Friction | Cost |
| --- | --- | --- | --- | --- | --- |
| **Deepgram Nova-3** (`@deepgram/sdk`) | Cloud REST API (TS SDK) | **Native** (`words[].start`, `end`, `punctuated_word`, `confidence`, free pre-recorded diarization) | Cloud (~seconds per hour of audio; 10 min max timeout, 2 GB file limit) | **Zero** (API key + npm package) | **$0.0043/min** (~$0.26/hr) monolingual; **$200 free credit** (~700+ hrs) |
| **OpenAI Audio API** (`whisper-1` / `gpt-transcribe`) | Cloud REST API (TS SDK) | **`whisper-1` only** (shutting down **Feb 26, 2027**); `gpt-transcribe` does **not** support `timestamp_granularities[]` | Cloud (25 MB file size limit requires chunking) | Low, but **dead end** for word timestamps | Paid per minute / token |
| **`@remotion/whisper-webgpu`** | Local Node.js / Browser (TS + `onnxruntime-node` Dawn WebGPU) | **Yes** (`toCaptions()` → `@remotion/captions`) | **GPU required** (no CPU fallback; speed depends on GPU) | **Low** (npm install, no Python, no CUDA toolkit; experimental ONNX WebGPU provider) | Free (MIT) |
| **`@remotion/install-whisper-cpp`** | Local Node.js wrapper over `whisper.cpp` | **Yes** via `--dtw` (`tokenLevelTimestamps: true`, `t_dtw`, `--split-on-word`) | **CPU-only** with Remotion's prebuilt Windows binaries (capped at v1.6.0) | **Low** for CPU; **High** for GPU (must self-build `whisper.cpp` v1.7.4+ with CMake/MSVC + CUDA/Vulkan) | Free (MIT) |
| **`whisper.cpp`** (self-built CLI) | Native C/C++ binary (`whisper-cli.exe`) | **Yes** (`--dtw`, `--split-on-word`) | 13-min audio: **1m05s** GPU (`large-v2` fp16, Flash Attention, RTX 3070 Ti); **2m05s** CPU (`small` fp32, i7-12700K) | **Medium–High** (CMake + MSVC + CUDA (`-DGGML_CUDA=1`) or Vulkan (`-DGGML_VULKAN=1`); requires 16 kHz WAV) | Free (MIT) |
| **`faster-whisper`** (CTranslate2) | Python 3.9+ (bundles FFmpeg via PyAV) | **Yes** (`word_timestamps=True` via DTW; optional Silero VAD) | 13-min audio: **16s–17s** GPU (`large-v2`, `batch_size=8`, RTX 3070 Ti); **51s** CPU (`small` int8, `batch_size=8`, i7-12700K) | **High** in a TS app (Python sidecar + CUDA 12 `cuBLAS`/`cuDNN 9` DLLs on `PATH`, or `whisper-standalone-win` exe) | Free (MIT) |
| **`nodejs-whisper`** | Node.js wrapper over `whisper.cpp` | Depends on `whisper.cpp` flags | Same as `whisper.cpp` | **Medium** (native builds/submodules; prior shell-injection CVE-2026-110644 fixed in newer releases) | Free (MIT) |

### 2.2 Key Primary-Source Findings

1. **OpenAI Whisper Cloud is disqualified for AutoClip v1:**
   - OpenAI's official file transcription docs state that `whisper-1`, `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `gpt-4o-transcribe-diarize`, and `/v1/audio/translations` are **deprecated and will shut down on February 26, 2027** ([OpenAI File Transcription Docs](https://developers.openai.com/api/docs/guides/speech-to-text)).
   - The replacement model, `gpt-transcribe`, does **not** support `timestamp_granularities[]` (`The timestamp_granularities[] parameter is only supported for whisper-1`), and the endpoint enforces a **25 MB** file limit ([OpenAI File Transcription Docs](https://developers.openai.com/api/docs/guides/speech-to-text)).
2. **Deepgram Nova-3 is the strongest cloud option:**
   - Returns word-level `start`, `end`, `confidence`, and `punctuated_word` by default on `/v1/listen` with `model=nova-3&smart_format=true` ([Deepgram Pre-Recorded Audio Docs](https://developers.deepgram.com/docs/pre-recorded-audio)).
   - Supports files up to **2 GB** (10-minute processing timeout, 100 concurrent requests), eliminating audio chunking for multi-hour streams/podcasts ([Deepgram Pre-Recorded Audio Docs](https://developers.deepgram.com/docs/pre-recorded-audio), [Deepgram Whisper Cloud Limits](https://developers.deepgram.com/docs/deepgram-whisper-cloud)).
   - Pre-recorded pricing is **$0.0043/min** (Nova-3 Monolingual) / **$0.0052/min** (Multilingual), billed per second with **Speaker Diarization and Smart Formatting included at no extra cost**, plus a **$200 non-expiring free credit** (~700+ hours, no credit card required) ([Deepgram Pricing](https://deepgram.com/pricing)).
3. **Remotion's local transcription landscape shifted:**
   - `@remotion/whisper-web` is **deprecated** and will not be published in Remotion 5.0; Remotion now recommends **`@remotion/whisper-webgpu`** ([Remotion Transcribing Docs](https://www.remotion.dev/docs/captions/transcribing), [@remotion/whisper-web Docs](https://www.remotion.dev/docs/whisper-web)).
   - `@remotion/whisper-webgpu` runs in Node.js via `@huggingface/transformers` and `onnxruntime-node`'s experimental Dawn WebGPU execution provider, requiring a compatible GPU (`canUseWhisperWebGpu()`) ([Using @remotion/whisper-webgpu in Node.js](https://www.remotion.dev/docs/whisper-webgpu/node)).
   - `@remotion/install-whisper-cpp` downloads prebuilt Windows binaries only up to **v1.6.0** ([installWhisperCpp() Docs](https://www.remotion.dev/docs/install-whisper-cpp/install-whisper-cpp)), which excludes `large-v3-turbo` (needs Nov 2024+ builds, [transcribe() Docs](https://www.remotion.dev/docs/install-whisper-cpp/transcribe)) and GPU acceleration.
4. **Local GPU speed benchmark (`faster-whisper` vs `whisper.cpp`):**
   - Official `faster-whisper` benchmarks on 13 minutes of audio (NVIDIA RTX 3070 Ti, CUDA 12.4, `large-v2`, beam size 5) show `faster-whisper` (`batch_size=8`, int8) at **16s** (4.5 GB VRAM) vs `whisper.cpp` (Flash Attention, fp16) at **1m05s** (4.1 GB VRAM). On CPU (i7-12700K, 8 threads, `small`), `faster-whisper` (`batch_size=8`, int8) runs in **51s** vs `whisper.cpp` (fp32) in **2m05s** ([faster-whisper README](https://github.com/SYSTRAN/faster-whisper)).
   - `faster-whisper` on Windows GPU requires matching CUDA 12 `cuBLAS` + `cuDNN 9` DLLs on `PATH` (or Purfview's `whisper-standalone-win` archive) ([faster-whisper README](https://github.com/SYSTRAN/faster-whisper)).

---

## 3. Vertical 9:16 Rendering + Animated Captions: FFmpeg vs. Remotion

### 3.1 Comparison Matrix

| Dimension | FFmpeg (`crop` + `scale` + `ass` + NVENC/x264) | Remotion (`@remotion/renderer` + `@remotion/captions`) |
| --- | --- | --- |
| **Architecture** | Single native C process (`libass` + video filters + encoder) | Headless Chromium renders React frames in parallel (`concurrency`) → piped to bundled FFmpeg |
| **Render Speed (Windows)** | **Fastest** — pure native pipeline; `h264_nvenc` or `libx264` encodes 30–60s 1080×1920 clips in a few seconds | **Slower** due to browser frame rendering, but significantly improved via `@remotion/media` `<Video>`, browser reuse (`openBrowser()` + `puppeteerInstance`), and **Windows x64 NVENC** (`hardwareAcceleration: 'if-possible'`, supported from v4.0.484) |
| **Disk Usage** | **Minimal** — only source clip + tiny `.ass` file + final `.mp4` | **Moderate** — bundled Chromium + Webpack bundle + render buffers (shared-memory capture avoids temp JPEG/PNG frames when active) |
| **Animated Captions & Templates** | `libass` supports word-level karaoke/color/scale tags (`\k`, `\kf`, `\t`), but complex layouts (hooks, B-roll PiP, progress bars, split-screen, brand overlays) are brittle in `filter_complex` + ASS. Windows requires `ass` path escaping & Fontconfig setup. | **Best-in-class** — full React/CSS/SVG/Canvas templates; `@remotion/captions` provides `createTikTokStyleCaptions()` with `combineTokensWithinMilliseconds` and `breakOnSilenceAfterMilliseconds` |
| **Clip Versions & Revision Comments** | Easy for trim/crop/ASS color swaps; poor for layout/motion-graphics variants or interactive preview | **Native fit** — every Clip Version and Revision Comment maps to typed JSON `inputProps` (caption preset, hook text, crop/reframe, timing, word overrides) with live preview in Player/Studio |
| **Licensing** | LGPL / GPL (free, no per-render fees) | **Proprietary:** **Free** for individuals and teams/companies **≤ 3 people** (unlimited commercial automations). **4+ people** requires Company License ("Remotion for Automators": **$0.01/render**, **$100/mo min**, mandatory telemetry in Remotion 5.0) |

### 3.2 Key Primary-Source Details

- **FFmpeg (`ass` filter & Windows NVENC):**
  - The `ass` filter burns ASS subtitles via `libass` (`--enable-libass`); when seeking (`-ss`) in the same command, `-copyts` and dual `-ss` are required to keep subtitle timestamps aligned ([FFmpeg HowToBurnSubtitlesIntoVideo](https://trac.ffmpeg.org/wiki/HowToBurnSubtitlesIntoVideo)).
  - On Windows with NVIDIA GPUs, FFmpeg supports `h264_nvenc` / `hevc_nvenc` and `d3d11va`/`cuda` hardware decoding ([FFmpeg HWAccelIntro](https://trac.ffmpeg.org/wiki/HWAccelIntro)).
- **Remotion (`renderMedia`, `@remotion/media`, `@remotion/captions`, Licensing):**
  - **Video tag performance:** Use `<Video>` from `@remotion/media` — Remotion explicitly notes that both `<Html5Video>` and `<OffthreadVideo>` are not as optimized ([Remotion Performance Tips](https://www.remotion.dev/docs/performance)).
  - **Windows NVENC in Remotion:** From Remotion v4.0.484, bundled Windows x64 FFmpeg includes `h264_nvenc` / `hevc_nvenc`. Set `hardwareAcceleration: 'if-possible'` with `videoBitrate` (e.g., `'8M'`), because `crf` is incompatible with hardware encoders and falls back to software if set ([Remotion Hardware Acceleration](https://www.remotion.dev/docs/hardware-acceleration)).
  - **TikTok-style captions:** `createTikTokStyleCaptions()` groups word-level `Caption` tokens into timed `TikTokPage` objects with per-token `fromMs`/`toMs` and silence-based page breaking (`breakOnSilenceAfterMilliseconds`) ([createTikTokStyleCaptions() Docs](https://www.remotion.dev/docs/captions/create-tiktok-style-captions)).
  - **Batching renders:** Pass a reused `puppeteerInstance` from `openBrowser()` into `renderMedia()` to eliminate browser cold-start between Clip Versions ([renderMedia() Docs](https://www.remotion.dev/docs/renderer/render-media)).
  - **License boundary:** Free for solo developers and organizations with ≤ 3 people, including commercial SaaS and automated pipelines; 4+ headcount triggers the Company License ($0.01/render, $100/month minimum) ([Remotion License FAQ](https://www.remotion.dev/docs/license/faq)).

---

## 4. Recommended Pipeline Architecture for AutoClip v1

1. **Ingest Service (TypeScript → child process):**
   - Bundle/configure `yt-dlp.exe`, `ffmpeg.exe`, and `ffprobe.exe` (passing `--js-runtimes node` using the existing Node ≥ 22 runtime).
   - Run **audio-only** extraction first; only invoke padded `--download-sections` (stream copy, no `--force-keyframes-at-cuts`) after clip timestamps are chosen.
   - Support optional `--cookies <path>` for user-supplied Netscape `cookies.txt`; do **not** rely on `--cookies-from-browser chrome` on Windows.
2. **Transcription Adapter (`Transcriber` interface):**
   - Default to **Deepgram Nova-3** (`@deepgram/sdk`) returning normalized `@remotion/captions`-compatible `Caption[]` word tokens (startMs, endMs, text, speaker).
   - Provide an offline/zero-cost local adapter using **`@remotion/whisper-webgpu`** (GPU TypeScript-native) or a local **`whisper-cli.exe` (`--dtw`)** binary for machines without Deepgram credentials.
3. **Render Adapter (`ClipRenderer` interface):**
   - Use **FFmpeg** for pre-trimming padded downloads, audio extraction/normalization, and optional instant draft exports.
   - Use **Remotion** (`@remotion/renderer` + `@remotion/media` `<Video>` + `@remotion/captions` + `hardwareAcceleration: 'if-possible'`) for production 9:16 Clip Versions and Revision Comment re-renders driven by versioned JSON `inputProps`.
   - Keep `ClipRenderer` behind a clean interface so an FFmpeg+ASS implementation can be swapped in without touching upstream clip/version logic if team size exceeds Remotion's 3-person free tier.

---

## Primary Sources

- `yt-dlp` EJS External JS Setup Guide: https://github.com/yt-dlp/yt-dlp/wiki/EJS
- `yt-dlp` Extractors Wiki (YouTube PO Tokens, Cookies, Rate Limits): https://github.com/yt-dlp/yt-dlp/wiki/Extractors
- `yt-dlp` FAQ (FFmpeg, `--download-sections`, `--cookies`): https://github.com/yt-dlp/yt-dlp/wiki/FAQ
- `yt-dlp` Windows Chrome Cookie Issues: [#7271](https://github.com/yt-dlp/yt-dlp/issues/7271), [#15401](https://github.com/yt-dlp/yt-dlp/issues/15401), [#15636](https://github.com/yt-dlp/yt-dlp/issues/15636)
- `yt-dlp` `--download-sections` Keyframes & Twitch/Drive Issues: [#10970](https://github.com/yt-dlp/yt-dlp/issues/10970), [#10181](https://github.com/yt-dlp/yt-dlp/issues/10181), [#9233](https://github.com/yt-dlp/yt-dlp/issues/9233), [#8754](https://github.com/yt-dlp/yt-dlp/issues/8754), [#3388](https://github.com/yt-dlp/yt-dlp/issues/3388)
- `whisper.cpp` Official Repository: https://github.com/ggml-org/whisper.cpp
- `faster-whisper` Official Repository & Benchmarks: https://github.com/SYSTRAN/faster-whisper
- `nodejs-whisper` Releases & Security Advisory: https://github.com/ChetanXpro/nodejs-whisper/releases, https://github.com/advisories/GHSA-2f48-3555-fpx6
- Remotion Transcribing Overview: https://www.remotion.dev/docs/captions/transcribing
- Remotion `@remotion/whisper-webgpu` & Node.js Guide: https://www.remotion.dev/docs/whisper-webgpu, https://www.remotion.dev/docs/whisper-webgpu/node
- Remotion `@remotion/whisper-web` Deprecation: https://www.remotion.dev/docs/whisper-web
- Remotion `@remotion/install-whisper-cpp`, `installWhisperCpp()`, `transcribe()`: https://www.remotion.dev/docs/install-whisper-cpp, https://www.remotion.dev/docs/install-whisper-cpp/install-whisper-cpp, https://www.remotion.dev/docs/install-whisper-cpp/transcribe
- Deepgram Pre-Recorded Audio & Pricing: https://developers.deepgram.com/docs/pre-recorded-audio, https://deepgram.com/pricing, https://developers.deepgram.com/docs/deepgram-whisper-cloud
- OpenAI File Transcription & Deprecation Notice: https://developers.openai.com/api/docs/guides/speech-to-text
- FFmpeg Burn Subtitles (`ass` / `libass`) & Hardware Acceleration (`h264_nvenc`): https://trac.ffmpeg.org/wiki/HowToBurnSubtitlesIntoVideo, https://trac.ffmpeg.org/wiki/HWAccelIntro
- Remotion `renderMedia()`, Performance Tips, Hardware Acceleration, `createTikTokStyleCaptions()`, License FAQ: https://www.remotion.dev/docs/renderer/render-media, https://www.remotion.dev/docs/performance, https://www.remotion.dev/docs/hardware-acceleration, https://www.remotion.dev/docs/captions/create-tiktok-style-captions, https://www.remotion.dev/docs/license/faq
