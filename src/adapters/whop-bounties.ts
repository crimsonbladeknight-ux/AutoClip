import type { AutoClipDb } from '../infra/db.ts';
import type { SecretStore } from '../infra/secrets.ts';

export interface WhopBountySummary {
  externalId: string;
  name: string;
  status: 'active' | 'paused' | 'archived' | 'budget_exhausted';
  payoutCents: number;
  description: string;
  companyId: string | null;
}

export interface WhopBountiesAdapterOptions {
  secrets: SecretStore;
  envApiKey?: string;
  envCompanyId?: string;
  tokenRef?: string;
  fetchImpl?: typeof fetch;
}

const WHOP_BOUNTIES_API = 'https://api.whop.com/api/v1/bounties';

interface StoredWhopCreds {
  apiKey: string;
  companyId?: string;
}

/**
 * Official Whop API v1 Bounties adapter (`GET https://api.whop.com/api/v1/bounties`).
 * Stores the operator's Whop API key encrypted in Windows DPAPI (`SecretStore`) or reads `WHOP_API_KEY` from `.env`.
 */
export class WhopBountiesAdapter {
  private readonly secrets: SecretStore;
  private readonly envApiKey: string;
  private readonly envCompanyId: string;
  private readonly tokenRef: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WhopBountiesAdapterOptions) {
    this.secrets = options.secrets;
    this.envApiKey = options.envApiKey?.trim() ?? '';
    this.envCompanyId = options.envCompanyId?.trim() ?? '';
    this.tokenRef = options.tokenRef ?? 'whop_api_creds';
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async getCreds(): Promise<StoredWhopCreds | null> {
    const raw = await this.secrets.getToken(this.tokenRef);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as StoredWhopCreds;
        if (parsed.apiKey) return parsed;
      } catch {
        // ignore corrupted secret
      }
    }
    if (this.envApiKey) {
      return { apiKey: this.envApiKey, companyId: this.envCompanyId || undefined };
    }
    return null;
  }

  async isConnected(): Promise<boolean> {
    return (await this.getCreds()) !== null;
  }

  async saveCredentials(input: { apiKey: string; companyId?: string }): Promise<void> {
    const apiKey = input.apiKey.trim();
    if (!apiKey) throw new Error('Whop API key is required');
    await this.secrets.putToken(
      this.tokenRef,
      JSON.stringify({ apiKey, companyId: input.companyId?.trim() || undefined }),
    );
  }

  async disconnect(): Promise<void> {
    await this.secrets.deleteToken(this.tokenRef);
  }

  async listBounties(): Promise<WhopBountySummary[]> {
    const creds = await this.getCreds();
    if (!creds) {
      throw new Error('Whop is not connected. Add your Whop API key in Connections or .env (WHOP_API_KEY).');
    }

    const url = new URL(WHOP_BOUNTIES_API);
    if (creds.companyId) {
      url.searchParams.set('company_id', creds.companyId);
    }

    const res = await this.fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`Whop API error (${res.status}): ${await res.text()}`);
    }

    const payload = (await res.json()) as {
      data?: Array<{
        id: string;
        title?: string;
        name?: string;
        description?: string;
        status?: string;
        reward_amount?: number;
        amount?: number;
        company_id?: string | null;
      }>;
    };

    return (payload.data ?? []).map((b) => {
      const rawStatus = (b.status ?? 'active').toLowerCase();
      const status: WhopBountySummary['status'] =
        rawStatus === 'paused'
          ? 'paused'
          : rawStatus === 'archived' || rawStatus === 'closed' || rawStatus === 'completed'
            ? 'archived'
            : rawStatus === 'budget_exhausted'
              ? 'budget_exhausted'
              : 'active';
      const rawAmount = Number(b.reward_amount ?? b.amount ?? 0);
      // Whop API reports integer cents or decimal dollars depending on endpoint version; normalize cleanly
      const payoutCents = Number.isInteger(rawAmount) && rawAmount >= 100 ? rawAmount : Math.round(rawAmount * 100);
      return {
        externalId: `whop:${b.id}`,
        name: (b.title ?? b.name ?? `Whop Bounty ${b.id}`).trim(),
        status,
        payoutCents,
        description: (b.description ?? '').trim(),
        companyId: b.company_id ?? null,
      };
    });
  }
}

export async function syncWhopBounties(input: {
  db: AutoClipDb;
  whop: WhopBountiesAdapter;
  nowIso: string;
}): Promise<{ synced: number; created: number; updated: number }> {
  const remote = await input.whop.listBounties();
  let created = 0;
  let updated = 0;

  for (const item of remote) {
    const existing = input.db.db
      .prepare(`SELECT id, rules_json FROM bounties WHERE external_id = ?`)
      .get(item.externalId) as { id: string; rules_json: string } | undefined;

    if (existing) {
      input.db.db
        .prepare(`UPDATE bounties SET name = ?, status = ?, per_post_cents = ?, updated_at = ? WHERE id = ?`)
        .run(item.name, item.status, item.payoutCents, input.nowIso, existing.id);
      updated += 1;
    } else {
      const id = `bty_whop_${item.externalId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      input.db.upsertBounty({
        id,
        externalId: item.externalId,
        name: item.name,
        status: item.status,
        type: 'per_post',
        isLegacy: false,
        prePostReview: false,
        perPostCents: item.payoutCents,
        rulesJson: JSON.stringify({
          provider: 'whop',
          minSec: 15,
          maxSec: 60,
          requiredHashtags: [],
          rawDescription: item.description,
        }),
        updatedAt: input.nowIso,
      });
      created += 1;
    }
  }

  return { synced: remote.length, created, updated };
}
