import type http from 'node:http';
import type { WorkerRunner } from '../worker/runner.ts';
import type { LlmProvider, SwitchableLlmSelectorAdapter } from '../adapters/llm-router.ts';

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export function createSettingsRouteHandler(ctx: {
  llmRouter: SwitchableLlmSelectorAdapter;
  worker: WorkerRunner;
}) {
  return async function handleSettingsRoutes(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    reqUrl: URL,
    method: string,
  ): Promise<boolean> {
    if (reqUrl.pathname !== '/api/settings/llm') return false;

    if (method === 'GET') {
      sendJson(res, 200, ctx.llmRouter.getConfig());
      return true;
    }

    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const provider = body.provider as LlmProvider | undefined;
      if (provider !== 'gemini' && provider !== 'anthropic') {
        sendJson(res, 400, { error: "provider must be 'gemini' or 'anthropic'" });
        return true;
      }
      const model = typeof body.model === 'string' ? body.model : undefined;
      const updated = ctx.llmRouter.setConfig({ provider, model });
      ctx.worker.emitEvent('state.changed', {
        reason: 'settings.llm_updated',
        provider: updated.provider,
        model: updated.model,
      });
      sendJson(res, 200, updated);
      return true;
    }

    return false;
  };
}
