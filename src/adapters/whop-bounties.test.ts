import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AutoClipDb } from '../infra/db.ts';
import { syncWhopBounties, WhopBountiesAdapter } from './whop-bounties.ts';
import type { SecretStore } from '../infra/secrets.ts';

function createMemorySecrets(): SecretStore {
  const map = new Map<string, string>();
  return {
    async putToken(k: string, v: string) {
      map.set(k, v);
    },
    async getToken(k: string) {
      return map.get(k) ?? null;
    },
    async deleteToken(k: string) {
      map.delete(k);
    },
  };
}

describe('WhopBountiesAdapter (Whop API v1 Bounties connection & sync)', () => {
  it('stores Whop API key securely, fetches bounties, and upserts them into SQLite', async () => {
    const db = new AutoClipDb(':memory:');
    const secrets = createMemorySecrets();
    try {
      const whop = new WhopBountiesAdapter({
        secrets,
        fetchImpl: async (url, init) => {
          assert.equal(String(url), 'https://api.whop.com/api/v1/bounties?company_id=biz_123');
          const headers = (init?.headers ?? {}) as Record<string, string>;
          assert.equal(headers.Authorization, 'Bearer whop_sk_test');
          return new Response(
            JSON.stringify({
              data: [
                {
                  id: 'bnty_001',
                  title: 'Clip Our Launch Keynote',
                  description: 'Post a 30s YouTube Short highlighting the reveal',
                  status: 'active',
                  reward_amount: 5000,
                  company_id: 'biz_123',
                },
              ],
            }),
            { status: 200 },
          );
        },
      });

      assert.equal(await whop.isConnected(), false);
      await whop.saveCredentials({ apiKey: 'whop_sk_test', companyId: 'biz_123' });
      assert.equal(await whop.isConnected(), true);

      const res = await syncWhopBounties({ db, whop, nowIso: '2026-12-30T00:00:00Z' });
      assert.deepEqual(res, { synced: 1, created: 1, updated: 0 });

      const row = db.db
        .prepare(`SELECT name, external_id, per_post_cents FROM bounties WHERE external_id = 'whop:bnty_001'`)
        .get() as { name: string; external_id: string; per_post_cents: number };
      assert.equal(row.name, 'Clip Our Launch Keynote');
      assert.equal(row.per_post_cents, 5000);
    } finally {
      db.close();
    }
  });
});
