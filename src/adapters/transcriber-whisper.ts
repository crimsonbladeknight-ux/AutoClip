import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TranscriberAdapter } from '../infra/schema.ts';
import { resolveVenvBinary } from './yt-dlp.ts';

const execFileAsync = promisify(execFile);

export interface WhisperWebGpuOptions {
  model?: 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo';
  pythonBin?: string;
  scriptPath?: string;
}

/**
 * Local word-level transcriber (zero API key):
 * Prefers project-local `.venv` `faster-whisper` (`scripts/transcribe_whisper.py`),
 * falling back to `@remotion/whisper-webgpu` if installed.
 */
export class WhisperWebGpuTranscriberAdapter implements TranscriberAdapter {
  private readonly model: string;
  private readonly pythonBin: string;
  private readonly scriptPath: string;

  constructor(options: WhisperWebGpuOptions = {}) {
    this.model = options.model ?? 'base';
    this.pythonBin = options.pythonBin ?? resolveVenvBinary('python');
    this.scriptPath =
      options.scriptPath ?? path.join(process.cwd(), 'scripts', 'transcribe_whisper.py');
  }

  async transcribeAudio(
    audioPath: string,
  ): Promise<{ words: Array<{ word: string; startSec: number; endSec: number }> }> {
    if (existsSync(this.scriptPath) && existsSync(this.pythonBin)) {
      const { stdout } = await execFileAsync(
        this.pythonBin,
        [this.scriptPath, audioPath, this.model],
        { maxBuffer: 64 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout) as {
        words?: Array<{ word: string; startSec: number; endSec: number }>;
      };
      return { words: Array.isArray(parsed.words) ? parsed.words : [] };
    }

    let mod: Record<string, unknown>;
    try {
      const pkgName = '@remotion/whisper-webgpu';
      mod = (await import(pkgName)) as Record<string, unknown>;
    } catch {
      throw new Error(
        `Local transcriber requires project .venv faster-whisper (${this.pythonBin}) or "@remotion/whisper-webgpu" to transcribe ${audioPath}.`,
      );
    }

    const transcribeFn = mod.transcribe as
      | ((opts: Record<string, unknown>) => Promise<{
          chunks?: Array<{ text: string; timestamp: [number, number] }>;
        }>)
      | undefined;

    if (typeof transcribeFn !== 'function') {
      throw new Error('@remotion/whisper-webgpu did not export transcribe()');
    }

    const res = await transcribeFn({
      inputPath: audioPath,
      model: this.model,
      returnTimestamps: 'word',
    });

    const words = (res.chunks ?? []).map((c) => ({
      word: c.text.trim(),
      startSec: Number(c.timestamp?.[0] ?? 0),
      endSec: Number(c.timestamp?.[1] ?? 0),
    }));
    return { words };
  }
}
