import type { LlmAttributionContext } from '../infra/schema.ts';
import { normalizeGeminiUsage, type LlmUsageEvent } from '../app/cost-service.ts';
import { DeepLlmSelector, parseJsonFromText, type LlmJsonTransport } from './llm-core.ts';

export interface GeminiAdapterOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (event: LlmUsageEvent) => void;
}

class GeminiJsonTransport implements LlmJsonTransport {
  private readonly apiKey: string;
  readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onUsage?: (event: LlmUsageEvent) => void;

  constructor(options: GeminiAdapterOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? 'gemini-3.5-flash-lite';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.onUsage = options.onUsage;
  }

  async completeJson<T>(input: {
    prompt: string;
    operation: string;
    context?: LlmAttributionContext;
  }): Promise<T> {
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
        contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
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
      const normalized = normalizeGeminiUsage(payload.usageMetadata);
      this.onUsage({
        provider: 'gemini',
        model: this.model,
        resolvedModel: payload.modelVersion ?? this.model,
        operation: input.operation,
        bountyId: input.context?.bountyId ?? null,
        clipId: input.context?.clipId ?? null,
        clipVersionId: input.context?.clipVersionId ?? null,
        ...normalized,
      });
    }

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
    return parseJsonFromText<T>(rawText);
  }
}

export class GeminiLlmSelectorAdapter extends DeepLlmSelector {
  readonly model: string;

  constructor(options: GeminiAdapterOptions) {
    const transport = new GeminiJsonTransport(options);
    super(transport);
    this.model = transport.model;
  }
}
