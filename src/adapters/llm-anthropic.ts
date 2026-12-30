import type { LlmAttributionContext } from '../infra/schema.ts';
import { normalizeAnthropicUsage, type LlmUsageEvent } from '../app/cost-service.ts';
import { DeepLlmSelector, parseJsonFromText, type LlmJsonTransport } from './llm-core.ts';

export interface AnthropicAdapterOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  onUsage?: (event: LlmUsageEvent) => void;
}

class AnthropicJsonTransport implements LlmJsonTransport {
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

  async completeJson<T>(input: {
    prompt: string;
    operation: string;
    context?: LlmAttributionContext;
  }): Promise<T> {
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
        messages: [{ role: 'user', content: input.prompt }],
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
      const normalized = normalizeAnthropicUsage(payload.usage);
      this.onUsage({
        provider: 'anthropic',
        model: this.model,
        resolvedModel: payload.model ?? this.model,
        operation: input.operation,
        bountyId: input.context?.bountyId ?? null,
        clipId: input.context?.clipId ?? null,
        clipVersionId: input.context?.clipVersionId ?? null,
        ...normalized,
      });
    }

    const textBlock = payload.content?.find((b) => b.type === 'text')?.text ?? '{}';
    return parseJsonFromText<T>(textBlock);
  }
}

export class AnthropicLlmSelectorAdapter extends DeepLlmSelector {
  readonly model: string;

  constructor(options: AnthropicAdapterOptions) {
    const transport = new AnthropicJsonTransport(options);
    super(transport);
    this.model = transport.model;
  }
}
