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
  trimStartSec?: number;
  captions?: Array<{ text: string; startSec: number; endSec: number }>;
}

function hexToAssColor(hex: string): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '&H0015CCFA';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

function formatAssTime(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const cs = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function buildHookAssSubtitle(recipe: RenderRecipe, durationSec: number): string {
  const accent = hexToAssColor(recipe.accentColor || '#FACC15');
  const fontSize = recipe.fontSize === 'xl' ? 76 : recipe.fontSize === 'md' ? 54 : 64;
  const alignment = recipe.preset === 'split-focus' ? 2 : 8;
  const marginV = recipe.preset === 'split-focus' ? 260 : 210;
  const safeHook = (recipe.hook || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[{}\\]/g, '')
    .trim();

  const captionEvents = (recipe.captions ?? [])
    .map((c) => {
      const safeText = String(c.text ?? '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/[{}\\]/g, '')
        .trim()
        .toUpperCase();
      if (!safeText) return null;
      return `Dialogue: 1,${formatAssTime(c.startSec)},${formatAssTime(c.endSec)},Caption,,0,0,0,,${safeText}`;
    })
    .filter((line): line is string => line !== null);

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1080',
    'PlayResY: 1920',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Hook,Arial,${fontSize},${accent},&H00FFFFFF,&H00111827,&H96000000,1,0,0,0,100,100,0,0,3,6,2,${alignment},72,72,${marginV},1`,
    `Style: Caption,Arial,62,&H00FFFFFF,${accent},&H00000000,&H96000000,1,0,0,0,100,100,0,0,1,5,2,2,72,72,340,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...(safeHook && recipe.showHookBanner !== false
      ? [`Dialogue: 0,${formatAssTime(0)},${formatAssTime(Math.min(4.5, Math.max(1, durationSec)))},Hook,,0,0,0,,${safeHook}`]
      : []),
    ...captionEvents,
    '',
  ].join('\n');
}

export function buildFfmpegVerticalArgs(params: {
  sourceSectionPath: string;
  outPath: string;
  durationSec: number;
  trimStartSec?: number;
  assSubtitlePath?: string;
  useNvenc?: boolean;
}): string[] {
  const codec = params.useNvenc ? 'h264_nvenc' : 'libx264';
  const duration = Math.max(1, params.durationSec);
  const trimStart = Math.max(0, params.trimStartSec ?? 0);
  const fadeOutStart = Math.max(0, Number((duration - 0.25).toFixed(3)));
  const filters = ['scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920'];
  if (params.assSubtitlePath) {
    const escaped = params.assSubtitlePath.replace(/\\/g, '/').replace(/:/g, '\\:');
    filters.push(`ass='${escaped}'`);
  }
  const args = ['-y', '-i', params.sourceSectionPath];
  if (trimStart > 0) {
    args.push('-ss', String(Number(trimStart.toFixed(3))));
  }
  args.push(
    '-t',
    String(Number(duration.toFixed(3))),
    '-vf',
    filters.join(','),
    '-af',
    `afade=t=in:st=0:d=0.15,afade=t=out:st=${fadeOutStart}:d=0.25`,
    '-c:v',
    codec,
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    '8M',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    params.outPath,
  );
  return args;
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
    const assPath = `${input.outPath}.ass`;
    await fs.writeFile(assPath, buildHookAssSubtitle(recipe, durationSec), 'utf8');
    try {
      const args = buildFfmpegVerticalArgs({
        sourceSectionPath: input.sourceSectionPath,
        outPath: input.outPath,
        durationSec,
        trimStartSec: recipe.trimStartSec ?? 0,
        assSubtitlePath: assPath,
        useNvenc: false,
      });
      await execFileAsync(this.ffmpegBin, args);
    } finally {
      await fs.unlink(assPath).catch(() => undefined);
    }
  }
}
