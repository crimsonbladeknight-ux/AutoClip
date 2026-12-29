import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { ClipRendererAdapter } from '../infra/schema.ts';

const execFileAsync = promisify(execFile);

export type ClipPreset = 'bold-pop' | 'clean-box' | 'split-focus';

export interface RenderRecipe {
  startMs: number;
  endMs: number;
  hook: string;
  preset: ClipPreset;
  accentColor: string;
  fontSize?: 'md' | 'lg' | 'xl';
  showHookBanner?: boolean;
}

export function buildFfmpegVerticalArgs(params: {
  sourceSectionPath: string;
  outPath: string;
  durationSec: number;
  useNvenc?: boolean;
}): string[] {
  const codec = params.useNvenc ? 'h264_nvenc' : 'libx264';
  return [
    '-y',
    '-i',
    params.sourceSectionPath,
    '-t',
    String(Math.max(1, params.durationSec)),
    '-vf',
    'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920',
    '-c:v',
    codec,
    '-b:v',
    '8M',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    params.outPath,
  ];
}

/**
 * Remotion + Windows NVENC 9:16 renderer (`hardwareAcceleration: 'if-possible'`)
 * with FFmpeg vertical 9:16 fallback when `@remotion/renderer` bundle is not configured.
 */
export class RemotionClipRendererAdapter implements ClipRendererAdapter {
  private readonly serveUrl?: string;
  private readonly compositionId: string;
  private readonly ffmpegBin: string;

  constructor(options?: {
    serveUrl?: string;
    compositionId?: string;
    ffmpegBin?: string;
  }) {
    this.serveUrl = options?.serveUrl;
    this.compositionId = options?.compositionId ?? 'AutoClipShort';
    this.ffmpegBin = options?.ffmpegBin ?? 'ffmpeg.exe';
  }

  async renderVersion(input: {
    recipeJson: string;
    sourceSectionPath: string;
    outPath: string;
  }): Promise<void> {
    await fs.mkdir(path.dirname(input.outPath), { recursive: true });
    const recipe = JSON.parse(input.recipeJson) as RenderRecipe;

    if (this.serveUrl) {
      const pkgName = '@remotion/renderer';
      const remotion = (await import(pkgName)) as {
        selectComposition: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
        renderMedia: (opts: Record<string, unknown>) => Promise<void>;
      };
      const inputProps = {
        ...recipe,
        sourceSectionPath: input.sourceSectionPath,
      };
      const composition = await remotion.selectComposition({
        serveUrl: this.serveUrl,
        id: this.compositionId,
        inputProps,
      });
      await remotion.renderMedia({
        composition,
        serveUrl: this.serveUrl,
        codec: 'h264',
        videoBitrate: '8M',
        hardwareAcceleration: 'if-possible',
        outputLocation: input.outPath,
        inputProps,
      });
      return;
    }

    const durationSec = Math.max(1, (recipe.endMs - recipe.startMs) / 1000);
    const args = buildFfmpegVerticalArgs({
      sourceSectionPath: input.sourceSectionPath,
      outPath: input.outPath,
      durationSec,
      useNvenc: false,
    });
    await execFileAsync(this.ffmpegBin, args);
  }
}
