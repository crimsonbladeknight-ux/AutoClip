import fs from 'node:fs/promises';
import type {
  BountySourceAdapter,
  ClipRendererAdapter,
  Clock,
  CloudMediaStorageAdapter,
  DiskSpaceProbe,
  LlmSelectorAdapter,
  MediaDownloaderAdapter,
  TranscriberAdapter,
  YouTubeStatsAdapter,
  YouTubeUploadAdapter,
} from './schema.ts';
import { InMemorySecretStore, type SecretStore } from './secrets.ts';

/**
 * Single dependency-injection seam for every external boundary in AutoClip v1.
 * Production boots with real OS/API adapters; tests inject offline fakes here.
 */
export interface ExternalAdapters {
  clock: Clock;
  disk: DiskSpaceProbe;
  secrets: SecretStore;
  bountySource: BountySourceAdapter;
  mediaDownloader: MediaDownloaderAdapter;
  transcriber: TranscriberAdapter;
  llmSelector: LlmSelectorAdapter;
  clipRenderer: ClipRendererAdapter;
  youtubeUpload: YouTubeUploadAdapter;
  youtubeStats: YouTubeStatsAdapter;
  mediaStorage: CloudMediaStorageAdapter;
}

export class NodeDiskSpaceProbe implements DiskSpaceProbe {
  async freeBytes(dirPath: string): Promise<number> {
    await fs.mkdir(dirPath, { recursive: true });
    const stats = await fs.statfs(dirPath);
    return Number(stats.bavail) * Number(stats.bsize);
  }
}

export function createFakeAdapters(overrides: Partial<ExternalAdapters> = {}): ExternalAdapters {
  let now = Date.parse('2026-12-29T12:00:00Z');
  return {
    clock: { nowMs: () => now },
    disk: { freeBytes: async () => 50 * 1024 * 1024 * 1024 },
    secrets: new InMemorySecretStore(),
    bountySource: {
      listJoinedBounties: async () => [],
      createSubmission: async ({ externalBountyId }) => ({
        externalSubmissionId: `sub_${externalBountyId}_${++now}`,
      }),
      listSubmissions: async () => [],
      listPayouts: async () => [],
    },
    mediaDownloader: {
      downloadAudio: async () => ({ durationSec: 120 }),
      downloadSection: async () => {},
    },
    transcriber: {
      transcribeAudio: async () => ({
        words: [
          { word: 'hello', startSec: 0, endSec: 0.5 },
          { word: 'world', startSec: 0.6, endSec: 1.1 },
        ],
      }),
    },
    llmSelector: {
      extractRules: async () => ({ minSec: 15, maxSec: 60, requiredHashtags: [] }),
      selectClips: async () => [],
      patchRecipe: async ({ currentRecipeJson }) => ({
        patchedRecipeJson: currentRecipeJson,
        changeSummary: 'Patched recipe from Revision Comments.',
      }),
    },
    clipRenderer: {
      renderVersion: async () => {},
    },
    youtubeUpload: {
      uploadShort: async () => ({ youtubeVideoId: `yt_${++now}` }),
    },
    youtubeStats: {
      batchGetStats: async () => [],
      listComments: async () => [],
    },
    mediaStorage: {
      deleteLocalAfterUpload: false,
      isConnected: async () => false,
      uploadClipFile: async () => {
        throw new Error('Cloud media storage is not connected');
      },
      fetchMediaStream: async () => {
        throw new Error('Cloud media storage is not connected');
      },
      downloadToTempFile: async () => {
        throw new Error('Cloud media storage is not connected');
      },
      deleteObject: async () => {},
    },
    ...overrides,
  };
}
