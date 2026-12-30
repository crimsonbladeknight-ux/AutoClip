import type { LlmAttributionContext, LlmSelectorAdapter } from '../infra/schema.ts';
import type { LlmUsageEvent } from '../app/cost-service.ts';
import { GeminiLlmSelectorAdapter } from './llm-gemini.ts';
import { AnthropicLlmSelectorAdapter } from './llm-anthropic.ts';

export type LlmProvider = 'gemini' | 'anthropic';

export const DEFAULT_MODELS: Record<LlmProvider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  anthropic: 'claude-sonnet-5-6',
};

export const MODEL_PRESETS: Record<LlmProvider, string[]> = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'],
  anthropic: ['claude-sonnet-5-6', 'claude-haiku-5-5'],
};

export interface LlmRouterConfig {
  provider: LlmProvider;
  model: string;
  available: {
    gemini: boolean;
    anthropic: boolean;
  };
  presets: Record<LlmProvider, string[]>;
}

/**
 * Runtime-switchable LlmSelectorAdapter allowing the operator to toggle
 * between Google Gemini and Anthropic Claude (and model IDs) on the fly,
 * caching the active adapter instance instead of allocating per call.
 */
export class SwitchableLlmSelectorAdapter implements LlmSelectorAdapter {
  private provider: LlmProvider;
  private model: string;
  private readonly geminiApiKey: string;
  private readonly anthropicApiKey: string;
  private readonly fetchImpl?: typeof fetch;
  private readonly onUsage?: (event: LlmUsageEvent) => void;
  private readonly customAdapters?: Partial<Record<LlmProvider, LlmSelectorAdapter>>;
  private cachedAdapter: LlmSelectorAdapter | null = null;

  constructor(options: {
    geminiApiKey: string;
    anthropicApiKey?: string;
    initialProvider?: LlmProvider;
    initialModel?: string;
    fetchImpl?: typeof fetch;
    onUsage?: (event: LlmUsageEvent) => void;
    customAdapters?: Partial<Record<LlmProvider, LlmSelectorAdapter>>;
  }) {
    this.geminiApiKey = options.geminiApiKey ?? '';
    this.anthropicApiKey = options.anthropicApiKey ?? '';
    this.provider = options.initialProvider ?? 'gemini';
    this.model = options.initialModel ?? DEFAULT_MODELS[this.provider];
    this.fetchImpl = options.fetchImpl;
    this.onUsage = options.onUsage;
    this.customAdapters = options.customAdapters;
  }

  getConfig(): LlmRouterConfig {
    return {
      provider: this.provider,
      model: this.model,
      available: {
        gemini: Boolean(this.geminiApiKey || this.customAdapters?.gemini),
        anthropic: Boolean(this.anthropicApiKey || this.customAdapters?.anthropic),
      },
      presets: MODEL_PRESETS,
    };
  }

  setConfig(input: { provider: LlmProvider; model?: string }): LlmRouterConfig {
    if (input.provider !== 'gemini' && input.provider !== 'anthropic') {
      throw new Error(`Unsupported LLM provider: ${String(input.provider)}`);
    }
    this.provider = input.provider;
    this.model = input.model?.trim() || DEFAULT_MODELS[input.provider];
    this.cachedAdapter = null;
    return this.getConfig();
  }

  private activeAdapter(): LlmSelectorAdapter {
    if (this.cachedAdapter) return this.cachedAdapter;
    const custom = this.customAdapters?.[this.provider];
    if (custom) {
      this.cachedAdapter = custom;
      return custom;
    }
    this.cachedAdapter =
      this.provider === 'anthropic'
        ? new AnthropicLlmSelectorAdapter({
            apiKey: this.anthropicApiKey,
            model: this.model,
            fetchImpl: this.fetchImpl,
            onUsage: this.onUsage,
          })
        : new GeminiLlmSelectorAdapter({
            apiKey: this.geminiApiKey,
            model: this.model,
            fetchImpl: this.fetchImpl,
            onUsage: this.onUsage,
          });
    return this.cachedAdapter;
  }

  extractRules(rawDescription: string, context?: LlmAttributionContext) {
    return this.activeAdapter().extractRules(rawDescription, context);
  }

  selectClips(input: {
    transcript: string;
    rulesJson: string;
    count: number;
    context?: LlmAttributionContext;
  }) {
    return this.activeAdapter().selectClips(input);
  }

  patchRecipe(input: {
    currentRecipeJson: string;
    comments: string[];
    context?: LlmAttributionContext;
  }) {
    return this.activeAdapter().patchRecipe(input);
  }
}
