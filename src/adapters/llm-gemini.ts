import type { LlmSelectorAdapter } from '../infra/schema.ts';
import { normalizeGeminiUsage, type LlmUsageEvent } from '../app/cost-service.ts';

export interface GeminiAdapterOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (event: LlmUsageEvent) => void;
}

function clampDuration(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeHashtags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const s = String(item ?? '').trim();
    if (!s) continue;
    const tag = s.startsWith('#') ? s : `#${s}`;
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

export class GeminiLlmSelectorAdapter implements LlmSelectorAdapter {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onUsage?: (event: LlmUsageEvent) => void;

  constructor(options: GeminiAdapterOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? 'gemini-3.5-flash-lite';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onUsage = options.onUsage;
  }

  private async generateJson<T>(prompt: string, operation: string): Promise<T> {
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is not configured in .env');
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.model,
    )}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Gemini API error (${res.status}): ${await res.text()}`);
    }
    const payload = (await res.json()) as {
      modelVersion?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
        cachedContentTokenCount?: number;
      };
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    if (this.onUsage && payload.usageMetadata) {
      this.onUsage({
        provider: 'gemini',
        model: this.model,
        resolvedModel: payload.modelVersion ?? this.model,
        operation,
        ...normalizeGeminiUsage(payload.usageMetadata),
      });
    }
    const text = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    return JSON.parse(text) as T;
  }

  async extractRules(rawDescription: string): Promise<{
    minSec: number;
    maxSec: number;
    requiredHashtags: string[];
  }> {
    const parsed = await this.generateJson<{
      minSec?: number;
      maxSec?: number;
      requiredHashtags?: string[];
    }>(
      [
        'Extract YouTube Shorts clipping campaign rules from the description below.',
        'Return strict JSON: {"minSec": number, "maxSec": number, "requiredHashtags": string[]}.',
        'Defaults if unspecified: minSec=15, maxSec=60, requiredHashtags=[].',
        `Description:\n${rawDescription}`,
      ].join('\n\n'),
      'extract_rules',
    );

    const minSec = clampDuration(parsed.minSec, 15, 5, 180);
    const maxSec = Math.max(minSec + 1, clampDuration(parsed.maxSec, 60, 10, 180));
    return {
      minSec,
      maxSec,
      requiredHashtags: normalizeHashtags(parsed.requiredHashtags),
    };
  }

  async selectClips(input: {
    transcript: string;
    rulesJson: string;
    count: number;
  }): Promise<Array<{ startMs: number; endMs: number; hook: string; transcript: string }>> {
    const parsed = await this.generateJson<{
      clips?: Array<{ startMs: number; endMs: number; hook: string; transcript: string }>;
    }>(
      [
        `Select ${input.count} distinct, non-overlapping viral Shorts moments from this transcript.`,
        `Campaign rules: ${input.rulesJson}`,
        'Return strict JSON: {"clips": [{"startMs": number, "endMs": number, "hook": string, "transcript": string}]}.',
        `Transcript:\n${input.transcript}`,
      ].join('\n\n'),
      'select_clips',
    );
    return Array.isArray(parsed.clips) ? parsed.clips : [];
  }

  async patchRecipe(input: {
    currentRecipeJson: string;
    comments: string[];
  }): Promise<{ patchedRecipeJson: string; changeSummary: string }> {
    const parsed = await this.generateJson<{
      patchedRecipe?: Record<string, unknown>;
      changeSummary?: string;
    }>(
      [
        'Patch this Clip Recipe JSON according to the operator/viewer Revision Comments.',
        `Current recipe:\n${input.currentRecipeJson}`,
        `Comments:\n${input.comments.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
        'Return strict JSON: {"patchedRecipe": object, "changeSummary": string}.',
      ].join('\n\n'),
      'patch_recipe',
    );
    return {
      patchedRecipeJson: JSON.stringify(parsed.patchedRecipe ?? JSON.parse(input.currentRecipeJson)),
      changeSummary: parsed.changeSummary ?? 'Applied Revision Comments to Clip Recipe.',
    };
  }
}
