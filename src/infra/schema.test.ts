import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_DDL, mediaPaths } from './schema.ts';

describe('SQLite schema & media layout', () => {
  it('initializes all 15 tables and enforces same-Channel active Publication uniqueness while allowing retry after upload_failed', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(SCHEMA_DDL);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => (r && typeof r === 'object' && 'name' in r && typeof r.name === 'string' ? r.name : ''));

    assert.deepEqual(tables, [
      'api_quota_ledger',
      'bounties',
      'channels',
      'clip_versions',
      'clips',
      'cost_ledger',
      'jobs',
      'model_price_overrides',
      'payouts',
      'publication_metric_snapshots',
      'publications',
      'revision_comments',
      'source_assets',
      'source_hotspots',
      'submissions',
    ]);

    const now = '2026-12-29T00:00:00Z';
    db.prepare(`INSERT INTO bounties (id, name, status, type, rules_json, updated_at) VALUES ('b1','Apex','active','cpm','{}',?)`).run(now);
    db.prepare(`INSERT INTO source_assets (id, bounty_id, created_at) VALUES ('sa1','b1',?)`).run(now);
    db.prepare(`INSERT INTO channels (id, youtube_channel_id, name, token_ref, created_at) VALUES ('ch1','UC1','Main','dpapi:ch1',?)`).run(now);
    db.prepare(`INSERT INTO clips (id, bounty_id, source_asset_id, start_ms, end_ms, transcript, status, created_at) VALUES ('c1','b1','sa1',0,30000,'hello','active',?)`).run(now);
    db.prepare(`INSERT INTO clip_versions (id, clip_id, version_number, kind, status, recipe_json, change_summary, created_at) VALUES ('v1','c1',1,'initial','pending_approval','{}','init',?)`).run(now);

    // Failed upload should NOT block a retry on the same Channel
    db.prepare(`INSERT INTO publications (id, bounty_id, clip_id, clip_version_id, channel_id, status) VALUES ('p_fail','b1','c1','v1','ch1','upload_failed')`).run();
    db.prepare(`INSERT INTO publications (id, bounty_id, clip_id, clip_version_id, channel_id, status, youtube_video_id) VALUES ('p_ok','b1','c1','v1','ch1','published','yt123')`).run();

    // Second active/published upload of same Clip to same Channel MUST be rejected by partial unique index
    assert.throws(() => {
      db.prepare(`INSERT INTO publications (id, bounty_id, clip_id, clip_version_id, channel_id, status, youtube_video_id) VALUES ('p_dup','b1','c1','v1','ch1','uploading','yt456')`).run();
    });

    db.close();
  });

  it('builds deterministic media paths', () => {
    const p = mediaPaths('C:/autoclip/media');
    assert.ok(p.sourceAudio('sa1').endsWith('audio.m4a'));
    assert.ok(p.sourceTranscript('sa1').endsWith('transcript.json'));
    assert.ok(p.versionVideo('c1', 'v2').endsWith('v2.mp4'));
    assert.ok(p.draftExport('pub1').endsWith('pub1.mp4'));
  });
});
