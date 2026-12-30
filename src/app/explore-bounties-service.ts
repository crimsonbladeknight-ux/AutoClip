export interface ExploreBountyItem {
  id: string;
  title: string;
  url: string;
  cpmCents: number | null;
  budgetCents: number | null;
  remainingBudgetCents: number | null;
  platforms: string[];
  summary: string;
}

export interface ExploreBountiesResult {
  items: ExploreBountyItem[];
  sourceUrl: string;
  fetchedAt: string;
  cached: boolean;
  fallbackOnly?: boolean;
}

const DISCOVER_YOUTUBE_MD = 'https://contentrewards.com/c/discover/youtube.md';
const DISCOVER_CLIPPING_MD = 'https://contentrewards.com/c/discover/clipping.md';
const DISCOVER_WEB_URL = 'https://contentrewards.com/c/discover/youtube';

function parseUsdToCents(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '').toLowerCase();
  const mult = cleaned.endsWith('k') ? 1000 : cleaned.endsWith('m') ? 1_000_000 : 1;
  const num = Number.parseFloat(cleaned.replace(/[km]$/, ''));
  if (!Number.isFinite(num)) return null;
  return Math.round(num * mult * 100);
}

/**
 * Parse Content Rewards first-party Markdown Discover feeds into structured Explore cards.
 * Supports markdown links to `/c/campaigns/<id>` plus inline rate/budget metadata.
 */
export function parseExploreMarkdownFeed(markdown: string): ExploreBountyItem[] {
  const items: ExploreBountyItem[] = [];
  const seen = new Set<string>();
  const lines = markdown.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const linkMatch = line.match(/\[([^\]]{2,140})\]\((https?:\/\/contentrewards\.com\/c\/campaigns\/([a-zA-Z0-9_-]+)|\/c\/campaigns\/([a-zA-Z0-9_-]+))\)/);
    if (!linkMatch) continue;

    const title = linkMatch[1].trim();
    const rawUrl = linkMatch[2];
    const id = linkMatch[3] || linkMatch[4];
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const url = rawUrl.startsWith('http') ? rawUrl : `https://contentrewards.com${rawUrl}`;
    const contextBlock = lines.slice(i, Math.min(lines.length, i + 4)).join(' ');

    const cpmMatch = contextBlock.match(/\$([\d,.]+)\s*(?:\/\s*1k|per\s*1k|cpm)/i);
    const budgetMatch = contextBlock.match(/(?:budget|pool|total)[^$]{0,20}\$([\d,.]+[km]?)/i);
    const remainingMatch = contextBlock.match(/(?:remaining|left)[^$]{0,20}\$([\d,.]+[km]?)/i);

    const platforms: string[] = [];
    if (/youtube|shorts/i.test(contextBlock)) platforms.push('YouTube');
    if (/tiktok/i.test(contextBlock)) platforms.push('TikTok');
    if (/instagram|reels/i.test(contextBlock)) platforms.push('Instagram');
    if (platforms.length === 0) platforms.push('YouTube');

    const summary = contextBlock
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[#*_`>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);

    items.push({
      id,
      title,
      url,
      cpmCents: cpmMatch ? parseUsdToCents(cpmMatch[1]) : null,
      budgetCents: budgetMatch ? parseUsdToCents(budgetMatch[1]) : null,
      remainingBudgetCents: remainingMatch ? parseUsdToCents(remainingMatch[1]) : null,
      platforms,
      summary,
    });
  }

  return items;
}

export class ExploreBountiesService {
  private cache: { fetchedAtMs: number; items: ExploreBountyItem[]; sourceUrl: string } | null = null;
  private readonly ttlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;

  constructor(options?: { ttlMs?: number; fetchImpl?: typeof fetch; nowMs?: () => number }) {
    this.ttlMs = options?.ttlMs ?? 15 * 60 * 1000;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  async explore(params?: { query?: string; platform?: string; forceRefresh?: boolean }): Promise<ExploreBountiesResult> {
    const now = this.nowMs();
    const useCache = !params?.forceRefresh && this.cache && now - this.cache.fetchedAtMs < this.ttlMs;

    let items: ExploreBountyItem[];
    let sourceUrl = DISCOVER_WEB_URL;
    let cached = false;
    let fallbackOnly = false;

    if (useCache && this.cache) {
      items = this.cache.items;
      sourceUrl = this.cache.sourceUrl;
      cached = true;
    } else {
      const feedUrl = params?.platform === 'clipping' ? DISCOVER_CLIPPING_MD : DISCOVER_YOUTUBE_MD;
      try {
        const res = await this.fetchImpl(feedUrl, {
          headers: {
            Accept: 'text/markdown, text/plain;q=0.9',
            'User-Agent': 'AutoClip-Local/0.2 (+https://contentrewards.com)',
          },
        });
        if (!res.ok) {
          throw new Error(`Feed HTTP ${res.status}`);
        }
        const md = await res.text();
        items = parseExploreMarkdownFeed(md);
        sourceUrl = DISCOVER_WEB_URL;
        this.cache = { fetchedAtMs: now, items, sourceUrl };
      } catch {
        items = this.cache?.items ?? [];
        sourceUrl = DISCOVER_WEB_URL;
        fallbackOnly = items.length === 0;
      }
    }

    const q = (params?.query ?? '').trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.summary.toLowerCase().includes(q) ||
            item.platforms.some((p) => p.toLowerCase().includes(q)),
        )
      : items;

    return {
      items: filtered,
      sourceUrl,
      fetchedAt: new Date(now).toISOString(),
      cached,
      ...(fallbackOnly ? { fallbackOnly: true } : {}),
    };
  }
}
