import type { LlmSelectorAdapter } from '../infra/schema.ts';
import { normalizeAnthropicUsage, type LlmUsageEvent } from '../app/cost-service.ts';

export interface AnthropicAdapterOptions {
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

function parseJsonFromText<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1] : trimmed;
  return JSON.parse(candidate) as T;
}

export class AnthropicLlmSelectorAdapter implements LlmSelectorAdapter {
  private readonly apiKey: string;
  readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onUsage?: (event: LlmUsageEvent) => void;

  constructor(options: AnthropicAdapterOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? 'claude-sonnet-5-6';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onUsage = options.onUsage;
  }

  private async generateJson<T>(prompt: string, operation: string): Promise<T> {
    if (!this.apiKey) {
      throw new Error('ANTHROPIC_API_KEY is not configured in .env');
    }
    const res = await this.fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 2048,
        system: 'You are a strict JSON generator for AutoClip. Respond with raw valid JSON only, no markdown commentary.',
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) {
      throw new Error(`Anthropic API error (${res.status}): ${await res.text()}`);
    }
    const payload = (await res.json()) as {
      model?: string;
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
        cache_creation_input_tokens?: number;
        cache_creation?: {
          ephemeral_5m_input_tokens?: number;
          ephemeral_1h_input_tokens?: number;
        };
        output_tokens_details?: {
          thinking_tokens?: number;
        };
      };
      content?: Array<{ type?: string; text?: string }>;
    };
    if (this.onUsage && payload.usage) {
      this.onUsage({
        provider: 'anthropic',
        model: this.model,
        resolvedModel: payload.model ?? this.model,
        operation,
        ...normalizeAnthropicUsage(payload.usage),
      });
    }
    const textBlock = payload.content?.find((b) => b.type === 'text')?.text ?? '{}';
    return parseJsonFromText<T>(textBlock);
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
