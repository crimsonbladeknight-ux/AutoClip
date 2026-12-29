# 03: Clip Generation Pipeline & Two-Layer Deduplication (3×2 Versions)

**What to build:** Implement the end-to-end **Generate Clips** pipeline triggered from any **Source Asset**: Phase 1 audio-only download via `yt-dlp.exe` (`--js-runtimes node`), local GPU transcription via `@remotion/whisper-webgpu` (`transcribe: 1`, zero API key), Gemini candidate selection defaulting to **3 Clips × 2 initial Clip Versions** (configurable) gated by two-layer deduplication (`> 30%` span overlap on same **Source Asset**, `> 0.75` Unicode Jaccard transcript similarity within same **Bounty**, empty-transcript safe, explicit dedup unlock), Phase 2 padded `--download-sections` fetch, Remotion NVENC 9:16 rendering (`render: 1`, 3 presets: `bold-pop`, `clean-box`, `split-focus`), `render_failed` one-click retry, and Range-request MP4 streaming in **Split Studio**.

**Blocked by:** 02: Bounty Sync, Legacy Intake & Source Asset Attachment

**Status:** done

- [x] Triggering **Generate Clips** runs download Phase 1 → local `@remotion/whisper-webgpu` → Gemini selection → dedup check → download Phase 2 → Remotion NVENC render as durable worker jobs.
- [x] Candidate **Clips** violating **Bounty** `minSec`/`maxSec`, `> 30%` span overlap, or `> 0.75` transcript similarity (including against published/rejected **Clips**) are blocked unless dedup is explicitly unlocked; empty transcripts never falsely collide.
- [x] Each rendered **Clip Version** stores its immutable **Clip Recipe** JSON and streams smoothly in **Split Studio** via HTTP Range requests.
- [x] Failed renders transition to `render_failed` with error details and can be retried in one click without regenerating the whole batch.
- [x] Full pipeline verified offline with fake media/transcriber/LLM/renderer adapters plus real SQLite persistence.
