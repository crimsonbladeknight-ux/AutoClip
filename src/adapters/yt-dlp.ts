import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { MediaDownloaderAdapter } from '../infra/schema.ts';

const execFileAsync = promisify(execFile);

export function resolveVenvBinary(binName: string, cwd = process.cwd()): string {
  const winCandidate = path.join(cwd, '.venv', 'Scripts', `${binName}.exe`);
  if (existsSync(winCandidate)) return winCandidate;
  const posixCandidate = path.join(cwd, '.venv', 'bin', binName);
  if (existsSync(posixCandidate)) return posixCandidate;
  return process.platform === 'win32' ? `${binName}.exe` : binName;
}

export function formatYtDlpTimestamp(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  return hrs > 0
    ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildAudioDownloadArgs(sourceUrl: string, outPath: string, cookiesPath?: string): string[] {
  const args = [
    '--js-runtimes',
    'node',
    '--remote-components',
    'ejs:github',
    '--no-playlist',
    '-f',
    'bestaudio/best',
    '-o',
    outPath,
  ];
  if (cookiesPath) args.push('--cookies', cookiesPath);
  args.push(sourceUrl);
  return args;
}

/**
 * Phase 2 padded section download (fast stream copy, intentionally omits `--force-keyframes-at-cuts`).
 */
export function buildSectionDownloadArgs(
  sourceUrl: string,
  startSec: number,
  endSec: number,
  outPath: string,
  paddingSec = 5,
  cookiesPath?: string,
): string[] {
  const paddedStart = Math.max(0, startSec - paddingSec);
  const paddedEnd = Math.max(paddedStart + 1, endSec + paddingSec);
  const section = `*${formatYtDlpTimestamp(paddedStart)}-${formatYtDlpTimestamp(paddedEnd)}`;
  const args = [
    '--js-runtimes',
    'node',
    '--remote-components',
    'ejs:github',
    '--no-playlist',
    '--download-sections',
    section,
    '-f',
    'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best',
    '--merge-output-format',
    'mp4',
    '-o',
    outPath,
  ];
  if (cookiesPath) args.push('--cookies', cookiesPath);
  args.push(sourceUrl);
  return args;
}

export class YtDlpMediaDownloaderAdapter implements MediaDownloaderAdapter {
  private readonly ytDlpBin: string;
  private readonly ffprobeBin: string;
  private readonly ffmpegBin: string;
  private readonly cookiesPath?: string;

  constructor(options?: {
    ytDlpBin?: string;
    ffprobeBin?: string;
    ffmpegBin?: string;
    cookiesPath?: string;
  }) {
    this.ytDlpBin = options?.ytDlpBin ?? resolveVenvBinary('yt-dlp');
    this.ffprobeBin = options?.ffprobeBin ?? 'ffprobe.exe';
    this.ffmpegBin = options?.ffmpegBin ?? 'ffmpeg.exe';
    this.cookiesPath = options?.cookiesPath;
  }

  private async probeDurationSec(filePath: string): Promise<number> {
    const { stdout } = await execFileAsync(this.ffprobeBin, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      filePath,
    ]);
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) ? parsed : 0;
  }

  async downloadAudio(sourceUrl: string, outPath: string): Promise<{ durationSec: number }> {
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    const isRemote = /^https?:\/\//i.test(sourceUrl);
    if (!isRemote) {
      // Local file: extract compressed audio track directly via ffmpeg
      await execFileAsync(this.ffmpegBin, [
        '-y',
        '-i',
        sourceUrl,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'pcm_s16le',
        outPath,
      ]);
      const durationSec = await this.probeDurationSec(outPath);
      return { durationSec };
    }

    const args = buildAudioDownloadArgs(sourceUrl, outPath, this.cookiesPath);
    await execFileAsync(this.ytDlpBin, args);
    const durationSec = await this.probeDurationSec(outPath);
    return { durationSec };
  }

  async downloadSection(
    sourceUrl: string,
    startSec: number,
    endSec: number,
    outPath: string,
  ): Promise<void> {
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    const isRemote = /^https?:\/\//i.test(sourceUrl);
    if (!isRemote) {
      const paddedStart = Math.max(0, startSec - 5);
      const duration = Math.max(1, endSec - startSec + 10);
      await execFileAsync(this.ffmpegBin, [
        '-y',
        '-ss',
        String(paddedStart),
        '-i',
        sourceUrl,
        '-t',
        String(duration),
        '-c',
        'copy',
        outPath,
      ]);
      return;
    }

    const args = buildSectionDownloadArgs(sourceUrl, startSec, endSec, outPath, 5, this.cookiesPath);
    await execFileAsync(this.ytDlpBin, args);
  }
}
