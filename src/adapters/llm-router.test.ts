import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AnthropicLlmSelectorAdapter } from './llm-anthropic.ts';
import { SwitchableLlmSelectorAdapter } from './llm-router.ts';
import type { LlmUsageEvent } from '../app/cost-service.ts';

describe('Anthropic adapter & SwitchableLlmSelectorAdapter (Gemini <-> Anthropic)', () => {
  it('AnthropicLlmSelectorAdapter parses fenced JSON for extractRules, selectClips, and patchRecipe', async () => {
    const adapter = new AnthropicLlmSelectorAdapter({
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-5-6',
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages: Array<{ content: string }> };
        const prompt = body.messages[0]?.content ?? '';
        if (prompt.includes('Extract YouTube Shorts')) {
          return new Response(
            JSON.stringify({
              content: [{ type: 'text', text: '```json\n{"minSec":20,"maxSec":50,"requiredHashtags":["ApexClips","#Shorts"]}\n```' }],
            }),
            { status: 200 },
          );
        }
        if (prompt.includes('Select 2 distinct')) {
          return new Response(
            JSON.stringify({
              content: [{ type: 'text', text: JSON.stringify({ clips: [{ startMs: 1000, endMs: 25000, hook: 'Claude hook', transcript: 'hello' }] }) }],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            content: [{ type: 'text', text: JSON.stringify({ patchedRecipe: { hook: 'Sharper Claude hook' }, changeSummary: 'Tightened hook via Claude' }) }],
          }),
          { status: 200 },
        );
      },
    });

    const rules = await adapter.extractRules('20-50s, use #ApexClips');
    assert.deepEqual(rules, { minSec: 20, maxSec: 50, requiredHashtags: ['#ApexClips', '#Shorts'] });

    const clips = await adapter.selectClips({ transcript: 'hello', rulesJson: '{}', count: 2 });
    assert.equal(clips[0].hook, 'Claude hook');

    const patched = await adapter.patchRecipe({ currentRecipeJson: '{"hook":"old"}', comments: ['make sharper'] });
    assert.equal(patched.changeSummary, 'Tightened hook via Claude');
    assert.equal(JSON.parse(patched.patchedRecipeJson).hook, 'Sharper Claude hook');
  });

  it('SwitchableLlmSelectorAdapter routes calls dynamically between Gemini and Anthropic', async () => {
    const called: string[] = [];
    const router = new SwitchableLlmSelectorAdapter({
      geminiApiKey: 'gem-key',
      anthropicApiKey: 'ant-key',
      customAdapters: {
        gemini: {
          extractRules: async () => {
            called.push('gemini');
            return { minSec: 15, maxSec: 60, requiredHashtags: ['#Gem'] };
          },
          selectClips: async () => [],
          patchRecipe: async ({ currentRecipeJson }) => ({ patchedRecipeJson: currentRecipeJson, changeSummary: 'gem' }),
        },
        anthropic: {
          extractRules: async () => {
            called.push('anthropic');
            return { minSec: 20, maxSec: 45, requiredHashtags: ['#Claude'] };
          },
          selectClips: async () => [],
          patchRecipe: async ({ currentRecipeJson }) => ({ patchedRecipeJson: currentRecipeJson, changeSummary: 'ant' }),
        },
      },
    });

    assert.equal(router.getConfig().provider, 'gemini');
    const r1 = await router.extractRules('desc');
    assert.deepEqual(r1.requiredHashtags, ['#Gem']);

    const updated = router.setConfig({ provider: 'anthropic', model: 'claude-haiku-5-5' });
    assert.equal(updated.provider, 'anthropic');
    assert.equal(updated.model, 'claude-haiku-5-5');

    const r2 = await router.extractRules('desc');
    assert.deepEqual(r2.requiredHashtags, ['#Claude']);
    assert.deepEqual(called, ['gemini', 'anthropic']);
  });

  it('emits normalized onUsage events for Gemini usageMetadata and Anthropic usage', async () => {
    const events: LlmUsageEvent[] = [];
    const router = new SwitchableLlmSelectorAdapter({
      geminiApiKey: 'gem-key',
      anthropicApiKey: 'ant-key',
      onUsage: (ev) => events.push(ev),
      fetchImpl: async (url) => {
        if (String(url).includes('generativelanguage.googleapis.com')) {
          return new Response(
            JSON.stringify({
              modelVersion: 'gemini-3.5-flash-lite-001',
              usageMetadata: {
                promptTokenCount: 1000,
                cachedContentTokenCount: 200,
                candidatesTokenCount: 300,
                thoughtsTokenCount: 50,
              },
              candidates: [
                {
                  content: {
                    parts: [{ text: JSON.stringify({ minSec: 15, maxSec: 45, requiredHashtags: ['#AI'] }) }],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            model: 'claude-sonnet-5-6',
            usage: {
              input_tokens: 800,
              output_tokens: 250,
              cache_read_input_tokens: 100,
            },
            content: [
              {
                type: 'text',
                text: JSON.stringify({ minSec: 20, maxSec: 50, requiredHashtags: ['#Clip'] }),
              },
            ],
          }),
          { status: 200 },
        );
      },
    });

    await router.extractRules('gemini desc', { bountyId: 'bty_gem' });
    router.setConfig({ provider: 'anthropic', model: 'claude-sonnet-5-6' });
    await router.extractRules('anthropic desc', {
      bountyId: 'bty_ant',
      clipId: 'clip_1',
      clipVersionId: 'clip_1_v2',
    });

    assert.equal(events.length, 2);
    assert.equal(events[0].provider, 'gemini');
    assert.equal(events[0].operation, 'extract_rules');
    assert.equal(events[0].bountyId, 'bty_gem');
    assert.equal(events[0].uncachedInputTokens, 800);
    assert.equal(events[0].cacheReadTokens, 200);
    assert.equal(events[0].billableOutputTokens, 350);

    assert.equal(events[1].provider, 'anthropic');
    assert.equal(events[1].bountyId, 'bty_ant');
    assert.equal(events[1].clipId, 'clip_1');
    assert.equal(events[1].clipVersionId, 'clip_1_v2');
    assert.equal(events[1].uncachedInputTokens, 800);
    assert.equal(events[1].cacheReadTokens, 100);
    assert.equal(events[1].billableOutputTokens, 250);
  });
});
