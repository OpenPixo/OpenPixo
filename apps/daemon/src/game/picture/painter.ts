import { setTimeout as delay } from 'node:timers/promises';
import { isOpenPixoHostedModel } from '../../media/openpixo-hosted-cli.js';

/** One picture edit asked of an image model. Nothing here knows about games or cutting. */
export interface PaintOrder { prompt: string; /** Project-relative. */ input: string; output: string; width: number; height: number }
export interface Painter {
  /** Starts an edit and returns its task. */
  order(edit: PaintOrder): Promise<string>;
  /** True when the output is there, false when the time was up first. Throws when it failed. */
  finished(task: string, until: number): Promise<boolean>;
}
export interface MediaPainterOptions { base: string; projectId: string; model: string; headers: Record<string, string>; /** An agent's requests are paid from the art budget, which only the daemon counts. */ agent: boolean }

/** Paints through the same route as `pixo media generate`, so approvals, limits and the art budget hold. */
export function mediaPainter({ base, projectId, model, headers, agent }: MediaPainterOptions): Painter {
  if (!agent && isOpenPixoHostedModel(model)) throw new Error('This would spend credits without a price you confirmed. Ask the agent to run it, or pass --model with an image model of your own.');
  const send = async <T>(url: string, body: unknown): Promise<T> => {
    const response = await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await response.json().catch(() => null) as (T & { error?: { message?: string } | string }) | null;
    if (!response.ok || !data) throw new Error((typeof data?.error === 'string' ? data.error : data?.error?.message) ?? `The image request failed (${response.status})`);
    return data;
  };
  return {
    async order({ prompt, input, output, width, height }) {
      const { taskId } = await send<{ taskId?: string }>(agent ? '/api/tools/media/generate' : `/api/projects/${encodeURIComponent(projectId)}/media/generate`, {
        surface: 'image', model, prompt, output, image: input, images: [input], noReference: true, styleId: null,
        // Codex keeps the shape of what it edits. A final size would make it draw bars around the picture for the host to cut.
        ...(model === 'codex-image' ? { resolution: `${width}x${height}` } : { width, height }),
      });
      if (!taskId) throw new Error('The image request returned no task.');
      return taskId;
    },
    async finished(task, until) {
      for (let since = 0; ;) {
        const left = until - Date.now();
        const state = await send<{ status: string; nextSince?: number; error?: { message?: string }; file?: { providerError?: string } }>(`/api/media/tasks/${encodeURIComponent(task)}/wait`, { since, timeoutMs: Math.max(0, Math.min(10_000, left)) });
        since = state.nextSince ?? since;
        if (state.status === 'done') {
          if (state.file?.providerError) throw new Error(state.file.providerError);
          return true;
        }
        if (state.status === 'failed' || state.status === 'interrupted') throw new Error(state.error?.message ?? `The image request was ${state.status}.`);
        if (Date.now() >= until) return false;
        await delay(200);
      }
    },
  };
}
