import type { TranscriberAdapter } from '../infra/schema.ts';

export interface WhisperWebGpuOptions {
  model?: 'tiny' | 'base' | 'small' | 'medium' | 'large-v3-turbo';
}

/**
 * Local GPU word-level transcriber backed by `@remotion/whisper-webgpu` (zero API key).
 * Loaded dynamically so offline test suites and non-GPU environments remain cleanly isolated.
 */
export class WhisperWebGpuTranscriberAdapter implements TranscriberAdapter {
  private readonly model: string;

  constructor(options: WhisperWebGpuOptions = {}) {
    this.model = options.model ?? 'base';
  }

  async transcribeAudio(
    audioPath: string,
  ): Promise<{ words: Array<{ word: string; startSec: number; endSec: number }> }> {
    let mod: Record<string, unknown>;
    try {
      const pkgName = '@remotion/whisper-webgpu';
      mod = (await import(pkgName)) as Record<string, unknown>;
    } catch {
      throw new Error(
        `Local transcriber requires "@remotion/whisper-webgpu" (model: ${this.model}). Install it to run local GPU transcription on ${audioPath}.`,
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
