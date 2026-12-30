import type { AgentImageModelsResponse } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../../daemon-url.js';
import { mediaPainter, type Painter } from './painter.js';

/** What a command that paints pictures asks the daemon for, as the one who runs it. */
export interface Caller {
  /** The project's address in the API. */ project: string;
  get<T>(url: string): Promise<T>;
  /** Paints with the model that was named, or with the one set for agents. */
  painter(model?: string): Promise<Painter>;
}
export async function callerOf(projectId: string, daemonUrl?: string): Promise<Caller> {
  const base = (await resolveDaemonUrl({ flagUrl: daemonUrl ?? null })).replace(/\/$/u, ''), token = process.env.PIXO_TOOL_TOKEN;
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin, ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const get = async <T>(url: string): Promise<T> => {
    const response = await fetch(base + url, { headers }), data = await response.json() as T & { error?: { message?: string } };
    if (!response.ok) throw new Error(data?.error?.message ?? `The request failed (${response.status})`);
    return data;
  };
  return { project: `/api/projects/${encodeURIComponent(projectId)}`, get, painter: async model => mediaPainter({ base, projectId, model: model ?? await agentImageModel(get), headers, agent: Boolean(token) }) };
}
async function agentImageModel(get: Caller['get']): Promise<string> {
  const { selected, automatic, selectedUnavailable } = await get<AgentImageModelsResponse>('/api/media/agent-image-models'), model = selectedUnavailable ? automatic : selected ?? automatic;
  if (!model) throw new Error('No image model can run here. Connect one, or pass --model.');
  return model;
}
