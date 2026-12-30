import type { LlmAttributionContext, LlmSelectorAdapter } from '../infra/schema.ts';

export interface LlmJsonTransport {
  completeJson<T>(input: {
    prompt: string;
    operation: string;
    context?: LlmAttributionContext;
  }): Promise<T>;
}

export function clampDuration(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeHashtags(raw: unknown): string[] {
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

export function parseJsonFromText<T>(rawText: string): T {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced ? fenced[1] : trimmed;
  return JSON.parse(candidate) as T;
}

/**
 * Single deep implementation of AutoClip's LLM prompting & schema normalization.
 * Provider adapters (Gemini, Anthropic) implement only `LlmJsonTransport.completeJson`.
 */
export class DeepLlmSelector implements LlmSelectorAdapter {
  private readonly transport: LlmJsonTransport;

  constructor(transport: LlmJsonTransport) {
    this.transport = transport;
  }

  async extractRules(
    rawDescription: string,
    context?: LlmAttributionContext,
  ): Promise<{ minSec: number; maxSec: number; requiredHashtags: string[] }> {
    const parsed = await this.transport.completeJson<{
      minSec?: number;
      maxSec?: number;
      requiredHashtags?: string[];
    }>({
      operation: 'extract_rules',
      context,
      prompt: [
        'Extract YouTube Shorts clipping rules from this Bounty description.',
        'Return JSON ONLY matching {"minSec": number, "maxSec": number, "requiredHashtags": string[]}.',
        'Default minSec=15, maxSec=60 when unspecified. Prefix every hashtag with #.',
        '',
        rawDescription,
      ].join('\n'),
    });

    const minSec = clampDuration(parsed.minSec, 15, 5, 180);
    const maxSec = clampDuration(parsed.maxSec, 60, minSec, 180);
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
    context?: LlmAttributionContext;
  }): Promise<Array<{ startMs: number; endMs: number; hook: string; transcript: string }>> {
    const parsed = await this.transport.completeJson<{
      clips?: Array<{ startMs: number; endMs: number; hook: string; transcript: string }>;
    }>({
      operation: 'select_clips',
      context: input.context,
      prompt: [
        `Select ${input.count} distinct high-retention YouTube Shorts moments from the transcript below.`,
        'Follow these Bounty rules JSON:',
        input.rulesJson,
        'Return JSON ONLY: {"clips":[{"startMs":number,"endMs":number,"hook":string,"transcript":string}]}',
        '',
        input.transcript.slice(0, 24_000),
      ].join('\n'),
    });
    return Array.isArray(parsed.clips) ? parsed.clips : [];
  }

  async patchRecipe(input: {
    currentRecipeJson: string;
    comments: string[];
    context?: LlmAttributionContext;
  }): Promise<{ patchedRecipeJson: string; changeSummary: string }> {
    const parsed = await this.transport.completeJson<{
      patchedRecipe?: Record<string, unknown>;
      changeSummary?: string;
    }>({
      operation: 'patch_recipe',
      context: input.context,
      prompt: [
        'Apply these Revision Comments to the current Clip Recipe JSON.',
        'Return JSON ONLY: {"patchedRecipe": object, "changeSummary": string}.',
        `Current recipe: ${input.currentRecipeJson}`,
        `Comments: ${JSON.stringify(input.comments)}`,
      ].join('\n'),
    });
    return {
      patchedRecipeJson: JSON.stringify(parsed.patchedRecipe ?? JSON.parse(input.currentRecipeJson)),
      changeSummary: parsed.changeSummary ?? 'Updated recipe from Revision Comments.',
    };
  }
}
