import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TranscriberAdapter } from '../infra/schema.ts';

const execFileAsync = promisify(execFile);

const GROQ_TRANSCRIPTION_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MAX_DIRECT_UPLOAD_BYTES = 24 * 1024 * 1024; // Leave 1 MB headroom below Groq's 25 MB cap

export interface GroqWhisperOptions {
  apiKey: string;
  model?: 'whisper-large-v3-turbo' | 'whisper-large-v3';
  ffmpegBin?: string;
  fetchImpl?: typeof fetch;
}

interface GroqVerboseJson {
  words?: Array<{ word?: string; start?: number; end?: number }>;
  segments?: Array<{ text?: string; start?: number; end?: number }>;
}

/**
 * Fast freemium cloud transcriber backed by Groq Whisper (`whisper-large-v3-turbo`).
 * Automatically re-encodes audio >24 MB to 64 kbps mono MP3 via FFmpeg so 30-50 min videos
 * fit cleanly under Groq's 25 MB upload limit, then deletes the temporary file.
 */
export class GroqWhisperTranscriberAdapter implements TranscriberAdapter {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly ffmpegBin: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GroqWhisperOptions) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model ?? 'whisper-large-v3-turbo';
    this.ffmpegBin = options.ffmpegBin ?? 'ffmpeg';
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async transcribeAudio(
    audioPath: string,
  ): Promise<{ words: Array<{ word: string; startSec: number; endSec: number }> }> {
    if (!this.apiKey) {
      throw new Error('GROQ_API_KEY is not configured');
    }

    let uploadPath = audioPath;
    let tempFile: string | null = null;

    try {
      const stat = fs.statSync(audioPath);
      if (stat.size > MAX_DIRECT_UPLOAD_BYTES) {
        tempFile = path.join(
          os.tmpdir(),
          `autoclip-groq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`,
        );
        await execFileAsync(
          this.ffmpegBin,
          ['-y', '-i', audioPath, '-ac', '1', '-ar', '16000', '-b:a', '64k', tempFile],
          { maxBuffer: 16 * 1024 * 1024 },
        );
        uploadPath = tempFile;
      }

      const fileBytes = fs.readFileSync(uploadPath);
      const ext = path.extname(uploadPath).toLowerCase();
      const mimeType =
        ext === '.mp3'
          ? 'audio/mpeg'
          : ext === '.wav'
            ? 'audio/wav'
            : ext === '.ogg' || ext === '.opus'
              ? 'audio/ogg'
              : 'audio/mp4';

      const form = new FormData();
      form.append('file', new Blob([fileBytes], { type: mimeType }), path.basename(uploadPath));
      form.append('model', this.model);
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');

      const res = await this.fetchImpl(GROQ_TRANSCRIPTION_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: form,
      });

      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Groq Whisper API error (${res.status}): ${errText}`);
      }

      const data = (await res.json()) as GroqVerboseJson;
      if (Array.isArray(data.words) && data.words.length > 0) {
        return {
          words: data.words
            .map((w) => ({
              word: String(w.word ?? '').trim(),
              startSec: Number(w.start ?? 0),
              endSec: Number(w.end ?? 0),
            }))
            .filter((w) => w.word.length > 0),
        };
      }

      // Fallback: distribute segment duration evenly across words if word timestamps were omitted
      const fallbackWords: Array<{ word: string; startSec: number; endSec: number }> = [];
      for (const seg of data.segments ?? []) {
        const tokens = String(seg.text ?? '')
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        if (tokens.length === 0) continue;
        const start = Number(seg.start ?? 0);
        const end = Math.max(start, Number(seg.end ?? start));
        const step = (end - start) / tokens.length;
        for (let i = 0; i < tokens.length; i++) {
          fallbackWords.push({
            word: tokens[i],
            startSec: Number((start + i * step).toFixed(3)),
            endSec: Number((start + (i + 1) * step).toFixed(3)),
          });
        }
      }
      return { words: fallbackWords };
    } finally {
      if (tempFile) {
        try {
          fs.unlinkSync(tempFile);
        } catch {
          // Best-effort cleanup
        }
      }
    }
  }
}

/**
 * Uses Groq Whisper when GROQ_API_KEY is configured, otherwise falls back seamlessly
 * to the local Whisper transcriber.
 */
export class SwitchableTranscriberAdapter implements TranscriberAdapter {
  private readonly groq: TranscriberAdapter | null;
  private readonly local: TranscriberAdapter;

  constructor(options: { groqApiKey?: string; local: TranscriberAdapter; groq?: TranscriberAdapter }) {
    this.local = options.local;
    const key = options.groqApiKey?.trim() ?? '';
    this.groq = options.groq ?? (key ? new GroqWhisperTranscriberAdapter({ apiKey: key }) : null);
  }

  get activeProvider(): 'groq' | 'local' {
    return this.groq ? 'groq' : 'local';
  }

  async transcribeAudio(
    audioPath: string,
  ): Promise<{ words: Array<{ word: string; startSec: number; endSec: number }> }> {
    if (this.groq) {
      return this.groq.transcribeAudio(audioPath);
    }
    return this.local.transcribeAudio(audioPath);
  }
}
