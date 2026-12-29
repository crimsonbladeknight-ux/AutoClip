import { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  KeyRound,
  Link2,
  RefreshCw,
  Unplug,
  Youtube,
} from 'lucide-react';
import type { ProvidersStatusResponse } from '../data/types';

export interface ConnectionsPanelProps {
  status: ProvidersStatusResponse | null;
  onConnectContentRewards: () => Promise<void>;
  onSyncContentRewards: () => Promise<string>;
  onDisconnectContentRewards?: () => Promise<void>;
  onConnectWhop: (apiKey: string, companyId?: string) => Promise<void>;
  onSyncWhop: () => Promise<string>;
  onDisconnectWhop: () => Promise<void>;
  onConnectGoogleDrive: () => Promise<void>;
  onConnectYouTube: () => Promise<void>;
}

export function ConnectionsPanel({
  status,
  onConnectContentRewards,
  onSyncContentRewards,
  onDisconnectContentRewards,
  onConnectWhop,
  onSyncWhop,
  onDisconnectWhop,
  onConnectGoogleDrive,
  onConnectYouTube,
}: ConnectionsPanelProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [showWhopForm, setShowWhopForm] = useState(false);
  const [whopKey, setWhopKey] = useState('');
  const [whopCompanyId, setWhopCompanyId] = useState('');

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice({ kind: 'ok', text: msg });
    } catch (err) {
      setNotice({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const crConnected = Boolean(status?.contentRewards.connected);
  const whopConnected = Boolean(status?.whop.connected);
  const driveConnected = Boolean(status?.googleDrive.connected);
  const ytCount = status?.youtube.channelCount ?? 0;

  return (
    <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold text-[#111827]">
            Platform Connections
          </h2>
          <p className="text-[12px] text-[#6B7280]">
            Tokens and keys are encrypted at rest with Windows DPAPI.
          </p>
        </div>
        {notice && (
          <div
            className={`rounded-lg border px-3 py-1 text-[12px] font-medium ${
              notice.kind === 'err'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-indigo-200 bg-indigo-50 text-indigo-800'
            }`}
          >
            {notice.text}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {/* Content Rewards */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-[#111827]">
                <Link2 className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                Content Rewards
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                  crConnected
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                {crConnected && <CheckCircle2 className="h-3 w-3" />}
                {crConnected ? 'Connected' : 'Not connected'}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[#6B7280]">
              OAuth 2.1 PKCE · sync joined bounties, submit clips, pull payouts.
            </p>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {!crConnected ? (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  void run('cr-connect', async () => {
                    await onConnectContentRewards();
                    return 'Opened Content Rewards sign-in tab. Complete OAuth to connect.';
                  })
                }
                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#6366F1] px-2.5 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-50"
              >
                <Link2 className="h-3.5 w-3.5" />
                {busy === 'cr-connect' ? 'Opening...' : 'Connect'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void run('cr-sync', onSyncContentRewards)}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#6366F1] px-2.5 text-[12px] font-semibold text-white hover:bg-indigo-600 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${busy === 'cr-sync' ? 'animate-spin' : ''}`}
                  />
                  {busy === 'cr-sync' ? 'Syncing...' : 'Sync Bounties'}
                </button>
                {onDisconnectContentRewards && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    title="Disconnect Content Rewards"
                    onClick={() =>
                      void run('cr-disconnect', async () => {
                        await onDisconnectContentRewards();
                        return 'Disconnected Content Rewards.';
                      })
                    }
                    className="inline-flex h-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-red-600 disabled:opacity-50"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Whop Bounties */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-[#111827]">
                <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                Whop Bounties
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                  whopConnected
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                {whopConnected && <CheckCircle2 className="h-3 w-3" />}
                {whopConnected ? 'Connected' : 'Not connected'}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[#6B7280]">
              API key · sync legacy Whop bounties into the same workspace.
            </p>
            {showWhopForm && !whopConnected && (
              <div className="mt-2.5 space-y-1.5">
                <input
                  type="password"
                  value={whopKey}
                  onChange={(e) => setWhopKey(e.target.value)}
                  placeholder="Whop API key"
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px]"
                />
                <input
                  type="text"
                  value={whopCompanyId}
                  onChange={(e) => setWhopCompanyId(e.target.value)}
                  placeholder="Company ID (optional)"
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px]"
                />
              </div>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {!whopConnected ? (
              showWhopForm ? (
                <>
                  <button
                    type="button"
                    disabled={busy !== null || !whopKey.trim()}
                    onClick={() =>
                      void run('whop-save', async () => {
                        await onConnectWhop(
                          whopKey.trim(),
                          whopCompanyId.trim() || undefined,
                        );
                        setWhopKey('');
                        setWhopCompanyId('');
                        setShowWhopForm(false);
                        return 'Connected Whop API key.';
                      })
                    }
                    className="inline-flex h-8 flex-1 items-center justify-center rounded-lg bg-[#111827] px-2.5 text-[12px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-50"
                  >
                    {busy === 'whop-save' ? 'Saving...' : 'Save Key'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWhopForm(false)}
                    className="inline-flex h-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px] font-medium text-[#4B5563] hover:bg-[#F3F4F6]"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowWhopForm(true)}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6]"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Connect Whop
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void run('whop-sync', onSyncWhop)}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${busy === 'whop-sync' ? 'animate-spin' : ''}`}
                  />
                  {busy === 'whop-sync' ? 'Syncing...' : 'Sync Whop'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  title="Disconnect Whop"
                  onClick={() =>
                    void run('whop-disconnect', async () => {
                      await onDisconnectWhop();
                      return 'Disconnected Whop.';
                    })
                  }
                  className="inline-flex h-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-2 text-[#6B7280] hover:bg-[#F3F4F6] hover:text-red-600 disabled:opacity-50"
                >
                  <Unplug className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Google Drive */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-[#111827]">
                <Cloud className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                Google Drive
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                  driveConnected
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                {driveConnected && <CheckCircle2 className="h-3 w-3" />}
                {driveConnected ? 'Cloud-only active' : 'Not connected'}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[#6B7280]">
              Narrow <code className="font-mono text-[10.5px]">drive.file</code>{' '}
              scope · auto-uploads clips and frees local disk.
            </p>
          </div>
          <div className="mt-3">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run('gdrive-connect', async () => {
                  await onConnectGoogleDrive();
                  return 'Opened Google Drive OAuth tab.';
                })
              }
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
            >
              <Cloud className="h-3.5 w-3.5" />
              {driveConnected ? 'Reconnect Drive' : 'Connect Google Drive'}
            </button>
          </div>
        </div>

        {/* YouTube Channels */}
        <div className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[12.5px] font-semibold text-[#111827]">
                <Youtube className="h-3.5 w-3.5 shrink-0 text-red-600" />
                YouTube
              </span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                  ytCount > 0
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                {ytCount > 0 && <CheckCircle2 className="h-3 w-3" />}
                {ytCount > 0 ? `${ytCount} connected` : 'No channels'}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] text-[#6B7280]">
              Desktop OAuth PKCE · upload Shorts, poll views &amp; viewer comments.
            </p>
          </div>
          <div className="mt-3">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                void run('yt-connect', async () => {
                  await onConnectYouTube();
                  return 'Opened YouTube OAuth tab.';
                })
              }
              className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[12px] font-medium text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-50"
            >
              <Youtube className="h-3.5 w-3.5" />
              {ytCount > 0 ? 'Add YouTube Channel' : 'Connect YouTube'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
