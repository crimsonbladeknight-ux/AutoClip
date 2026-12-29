import test from 'node:test';
import assert from 'node:assert/strict';
import { ContentRewardsMcpAdapter } from '../adapters/content-rewards-mcp.ts';
import { GeminiLlmSelectorAdapter } from '../adapters/llm-gemini.ts';
import { InMemorySecretStore } from '../infra/secrets.ts';
import { createFakeAdapters } from '../infra/adapters.ts';
import { createAutoClipServer } from '../server/index.ts';

test('ContentRewardsMcpAdapter runs RFC 7591 + PKCE OAuth, persists token, and single-flights refresh', async () => {
  const secrets = new InMemorySecretStore();
  let refreshCalls = 0;
  let now = 1_000_000;

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/oauth2/register')) {
      return new Response(JSON.stringify({ client_id: 'dyn_client_1' }), { status: 200 });
    }
    if (url.endsWith('/oauth2/token')) {
      const body = String(init?.body ?? '');
      if (body.includes('grant_type=authorization_code')) {
        return new Response(
          JSON.stringify({ access_token: 'acc_1', refresh_token: 'ref_1', expires_in: 60 }),
          { status: 200 },
        );
      }
      refreshCalls++;
      return new Response(
        JSON.stringify({ access_token: 'acc_2', refresh_token: 'ref_2', expires_in: 600 }),
        { status: 200 },
      );
    }
    if (url.endsWith('/mcp')) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: '1',
          result: {
            structuredContent: {
              campaigns: [
                {
                  id: 'cmp_42',
                  name: 'Podcast Clipping $2 CPM',
                  status: 'active',
                  description: 'Use #founders. Source: https://youtube.com/watch?v=abc123',
                },
              ],
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response('not found', { status: 404 });
  };

  const adapter = new ContentRewardsMcpAdapter({
    secrets,
    fetchImpl: fakeFetch,
    nowMs: () => now,
  });

  const { authUrl, state } = await adapter.beginOAuth('http://127.0.0.1:4310/api/auth/content-rewards/callback');
  assert.ok(authUrl.includes('code_challenge_method=S256'));
  assert.ok(authUrl.includes('client_id=dyn_client_1'));

  await adapter.completeOAuth({ code: 'auth_code_xyz', state });
  assert.equal(await adapter.isConnected(), true);

  // Advance clock past access token expiry and trigger two concurrent calls -> must only refresh ONCE
  now += 61_000;
  const [t1, t2] = await Promise.all([
    adapter.getValidAccessToken(),
    adapter.getValidAccessToken(),
  ]);
  assert.equal(t1, 'acc_2');
  assert.equal(t2, 'acc_2');
  assert.equal(refreshCalls, 1, 'single-use refresh token must only be exchanged once');

  const campaigns = await adapter.listJoinedBounties();
  assert.equal(campaigns.length, 1);
  assert.equal(campaigns[0].externalId, 'cmp_42');
});

test('GeminiLlmSelectorAdapter parses structured Bounty rules and normalizes hashtags', async () => {
  const adapter = new GeminiLlmSelectorAdapter({
    apiKey: 'fake_key',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      minSec: 20,
                      maxSec: 55,
                      requiredHashtags: ['founders', '#Founders', '#clipping'],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
  });

  const rules = await adapter.extractRules('Clips must be 20-55s with #founders and #clipping');
  assert.deepEqual(rules, {
    minSec: 20,
    maxSec: 55,
    requiredHashtags: ['#founders', '#clipping'],
  });
});

test('Bounty sync preserves operator-edited rules & budget caps, supports manual legacy Bounties and URL/local Source Assets', async () => {
  let remoteCampaigns = [
    {
      externalId: 'cmp_1',
      name: 'Creator Pod $1.80 CPM',
      status: 'active',
      rawDescription: '20-50s clips, use #pod. Raw: https://youtube.com/watch?v=source1',
    },
  ];

  const adapters = createFakeAdapters({
    bountySource: {
      listJoinedBounties: async () => remoteCampaigns,
      createSubmission: async () => ({ externalSubmissionId: 's1' }),
      listSubmissions: async () => [],
      listPayouts: async () => [],
    },
    llmSelector: {
      extractRules: async () => ({ minSec: 20, maxSec: 50, requiredHashtags: ['#pod'] }),
      selectClips: async () => [],
      patchRecipe: async ({ currentRecipeJson }) => ({
        patchedRecipeJson: currentRecipeJson,
        changeSummary: 'ok',
      }),
    },
  });

  const app = await createAutoClipServer({
    dbPath: ':memory:',
    port: 0,
    adapters,
    autoStartWorker: false,
  });

  try {
    // 1. Initial sync creates Bounty + extracts rules + auto-extracts Source Asset URL
    const sync1 = await (await fetch(`${app.url}/api/bounties/sync`, { method: 'POST' })).json() as {
      syncedCount: number;
      extractedAssetsCount: number;
    };
    assert.equal(sync1.syncedCount, 1);
    assert.equal(sync1.extractedAssetsCount, 1);

    // 2. Operator edits rules & sets remainingBudgetCents override
    const patchRes = await fetch(`${app.url}/api/bounties/bty_cmp_1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        remainingBudgetCents: 45000,
        rules: { minSec: 25, maxSec: 45, requiredHashtags: ['#pod', '#custom'] },
      }),
    });
    assert.equal(patchRes.status, 200);

    // 3. Re-sync when campaign pauses: status updates, operator-edited rules & budget MUST survive
    remoteCampaigns = [{ ...remoteCampaigns[0], status: 'paused' }];
    await fetch(`${app.url}/api/bounties/sync`, { method: 'POST' });

    const stateAfter = (await (await fetch(`${app.url}/api/state`)).json()) as {
      bounties: Array<{ id: string; status: string; remaining_budget_cents: number; rules_json: string }>;
    };
    const b1 = stateAfter.bounties.find((b) => b.id === 'bty_cmp_1')!;
    assert.equal(b1.status, 'paused');
    assert.equal(b1.remaining_budget_cents, 45000);
    const savedRules = JSON.parse(b1.rules_json) as { minSec: number; requiredHashtags: string[] };
    assert.equal(savedRules.minSec, 25);
    assert.deepEqual(savedRules.requiredHashtags, ['#pod', '#custom']);

    // 4. Create manual legacy Bounty and attach a local file path Source Asset
    const legacyRes = await fetch(`${app.url}/api/bounties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Legacy Whop Campaign', isLegacy: true, cpmCents: 120 }),
    });
    assert.equal(legacyRes.status, 201);
    const { id: legacyId } = (await legacyRes.json()) as { id: string };

    const localAssetRes = await fetch(`${app.url}/api/bounties/${legacyId}/source-assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ localVideoPath: 'C:/Videos/raw-podcast.mp4' }),
    });
    assert.equal(localAssetRes.status, 201);

    // 5. Missing synced campaign gets archived, while legacy Bounty stays active
    remoteCampaigns = [];
    const sync3 = (await (await fetch(`${app.url}/api/bounties/sync`, { method: 'POST' })).json()) as {
      archivedCount: number;
    };
    assert.equal(sync3.archivedCount, 1);
  } finally {
    await app.close();
  }
});
