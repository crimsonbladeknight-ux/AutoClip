import type { AutoClipDb } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';

export interface BountyRules {
  minSec: number;
  maxSec: number;
  requiredHashtags: string[];
  notes?: string;
  operatorEdited?: boolean;
}

export interface SyncBountiesResult {
  syncedCount: number;
  archivedCount: number;
  extractedAssetsCount: number;
}

const URL_REGEX = /https?:\/\/[^\s<>"')\]]+/gi;

export function extractCandidateUrls(text: string): string[] {
  const matches = text.match(URL_REGEX) ?? [];
  return [...new Set(matches.map((u) => u.replace(/[.,;:!?]+$/, '')))];
}

function normalizeStatus(raw: string): 'active' | 'paused' | 'archived' | 'budget_exhausted' {
  if (raw === 'active' || raw === 'paused' || raw === 'archived' || raw === 'budget_exhausted') {
    return raw;
  }
  return 'paused';
}

function parseRules(raw: string): BountyRules {
  try {
    const parsed = JSON.parse(raw) as Partial<BountyRules>;
    return {
      minSec: Number(parsed.minSec ?? 15),
      maxSec: Number(parsed.maxSec ?? 60),
      requiredHashtags: Array.isArray(parsed.requiredHashtags) ? parsed.requiredHashtags : [],
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      operatorEdited: Boolean(parsed.operatorEdited),
    };
  } catch {
    return { minSec: 15, maxSec: 60, requiredHashtags: [], notes: '', operatorEdited: false };
  }
}

/**
 * Syncs joined Content Rewards Bounties via `bountySource.listJoinedBounties()`,
 * extracts structured rules via `llmSelector.extractRules()` for new/unedited Bounties,
 * preserves operator-edited rules and remaining-budget overrides on existing Bounties,
 * auto-extracts candidate URLs into `source_assets`, and archives missing synced Bounties.
 */
export async function syncJoinedBounties(params: {
  db: AutoClipDb;
  adapters: ExternalAdapters;
}): Promise<SyncBountiesResult> {
  const { db, adapters } = params;
  const nowIso = new Date(adapters.clock.nowMs()).toISOString();
  const remote = await adapters.bountySource.listJoinedBounties();
  const seenExternalIds = new Set<string>();

  let extractedAssetsCount = 0;

  for (const item of remote) {
    seenExternalIds.add(item.externalId);
    const existing = db.db
      .prepare(`SELECT * FROM bounties WHERE external_id = ?`)
      .get(item.externalId) as Record<string, unknown> | undefined;

    const existingRules = existing ? parseRules(String(existing.rules_json)) : null;
    let rulesToSave: BountyRules;

    if (existingRules?.operatorEdited) {
      // Never wipe operator-edited rules on re-sync
      rulesToSave = existingRules;
    } else {
      try {
        const targetBountyId = existing ? String(existing.id) : `bty_${item.externalId}`;
        const extracted = await adapters.llmSelector.extractRules(item.rawDescription, {
          bountyId: targetBountyId,
        });
        rulesToSave = {
          minSec: extracted.minSec,
          maxSec: extracted.maxSec,
          requiredHashtags: extracted.requiredHashtags,
          notes: item.rawDescription.slice(0, 280),
          operatorEdited: false,
        };
      } catch {
        const fallbackTags = [...new Set((item.rawDescription.match(/#[A-Za-z0-9_]+/g) ?? []))];
        rulesToSave = {
          minSec: existingRules?.minSec ?? 15,
          maxSec: existingRules?.maxSec ?? 60,
          requiredHashtags: existingRules?.requiredHashtags.length
            ? existingRules.requiredHashtags
            : fallbackTags,
          notes: item.rawDescription.slice(0, 280),
          operatorEdited: false,
        };
      }
    }

    const bountyId = existing ? String(existing.id) : `bty_${item.externalId}`;
    const existingBudget =
      existing && existing.remaining_budget_cents != null
        ? Number(existing.remaining_budget_cents)
        : null;

    db.upsertBounty({
      id: bountyId,
      externalId: item.externalId,
      name: item.name,
      status: normalizeStatus(item.status),
      type: existing ? (existing.type as 'cpm' | 'per_post' | 'pool') : 'cpm',
      isLegacy: existing ? Boolean(existing.is_legacy) : false,
      prePostReview: existing ? Boolean(existing.pre_post_review) : false,
      cpmCents: existing ? Number(existing.cpm_cents) : 0,
      perPostCents: existing ? Number(existing.per_post_cents) : 0,
      minViews: existing ? Number(existing.min_views) : 0,
      minPayoutCents: existing?.min_payout_cents != null ? Number(existing.min_payout_cents) : null,
      maxPayoutCents: existing?.max_payout_cents != null ? Number(existing.max_payout_cents) : null,
      creatorFeeBps: existing ? Number(existing.creator_fee_bps) : 1000,
      remainingBudgetCents: existingBudget,
      rulesJson: JSON.stringify(rulesToSave),
      updatedAt: nowIso,
    });

    // Auto-extract candidate URLs from description if not already attached
    const candidateUrls = extractCandidateUrls(item.rawDescription);
    for (const url of candidateUrls) {
      const dup = db.db
        .prepare(`SELECT id FROM source_assets WHERE bounty_id = ? AND source_url = ?`)
        .get(bountyId, url);
      if (!dup) {
        db.insertSourceAsset({
          id: `src_${bountyId}_${extractedAssetsCount}_${adapters.clock.nowMs()}`,
          bountyId,
          sourceUrl: url,
          createdAt: nowIso,
        });
        extractedAssetsCount++;
      }
    }
  }

  // Mark previously-synced non-legacy Bounties that disappeared from list_my_campaigns as archived
  const syncedRows = db.db
    .prepare(`SELECT id, external_id FROM bounties WHERE external_id IS NOT NULL AND is_legacy = 0 AND status != 'archived'`)
    .all() as Array<{ id: string; external_id: string }>;

  let archivedCount = 0;
  for (const row of syncedRows) {
    if (!seenExternalIds.has(row.external_id)) {
      db.db
        .prepare(`UPDATE bounties SET status = 'archived', updated_at = ? WHERE id = ?`)
        .run(nowIso, row.id);
      archivedCount++;
    }
  }

  return {
    syncedCount: remote.length,
    archivedCount,
    extractedAssetsCount,
  };
}
