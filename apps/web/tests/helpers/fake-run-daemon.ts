/**
 * A daemon for chat tests: runs with their event logs, answered over `fetch`.
 *
 * The page keeps its real stream reader, reconnect budget and recovery, so a test
 * says what the daemon does ("the connection drops", "the run ends") and looks at
 * what the chat shows. Nothing here starts an agent.
 */
import type { ChatRunAhead, ChatRunStatus } from '@openpixo/contracts';
import type { ChatMessage, ProjectFile } from '../../src/types';

interface FakeRun {
  id: string;
  assistantMessageId: string;
  status: ChatRunStatus;
  createdAt: number;
  updatedAt: number;
  log: Array<{ id: number; event: string; data: unknown }>;
  readers: Set<ReadableStreamDefaultController<Uint8Array>>;
  cancelOrigin?: string;
  artifactPaths?: string[];
  concurrentRun?: boolean;
}

export interface FakeRunOutcome {
  status?: ChatRunStatus;
  artifactPaths?: string[];
  concurrentRun?: boolean;
}

const encoder = new TextEncoder();

/** How long an answer takes. The page renders in between, as in a browser. */
export const ANSWER_MS = 40;

export function projectFile(name: string): ProjectFile {
  return { name, path: name, kind: 'html', mime: 'text/html', size: 40, mtime: Date.now() };
}

export class FakeRunDaemon {
  readonly projectId: string;
  /** False: nothing answers, as when the daemon is down or the computer is offline. */
  online = true;
  /** Every request the page sent, `METHOD path`, also those nobody answered. */
  readonly requests: string[] = [];
  /** The body of every `POST /api/runs`. */
  readonly created: Array<Record<string, unknown>> = [];
  /** The rows a reload reads back. */
  readonly rows = new Map<string, ChatMessage>();
  files: ProjectFile[] = [];
  /** The run of another chat that goes before the next created one. That one has no `start` until the test emits it. */
  ahead: ChatRunAhead | null = null;
  /** True: the event stream opens and never says anything, not even that the run ended. */
  muteStreams = false;
  private readonly runs = new Map<string, FakeRun>();

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  countRequests(text: string): number {
    return this.requests.filter((request) => request === text).length;
  }

  /** The page's `PUT` of a message. Lost while nothing answers. */
  save(message: ChatMessage): ChatMessage | null {
    if (!this.online) return null;
    this.rows.set(message.id, structuredClone(message));
    return structuredClone(message);
  }

  savedMessages(): ChatMessage[] {
    return [...this.rows.values()].map((message) => structuredClone(message));
  }

  /** A run this daemon already knows, for a chat that opens on a saved message. */
  adopt(message: ChatMessage, status: ChatRunStatus = 'running'): void {
    this.rows.set(message.id, structuredClone(message));
    this.runs.set(message.runId!, this.newRun(message.runId!, message.id, status));
  }

  lastRunId(): string {
    const id = [...this.runs.keys()].at(-1);
    if (!id) throw new Error('no run was created');
    return id;
  }

  /** The agent says or does something. */
  emit(event: string, data: unknown, runId = this.lastRunId()): void {
    const run = this.runs.get(runId)!;
    if (event === 'start') run.status = 'running';
    const record = { id: run.log.length + 1, event, data };
    run.log.push(record);
    if (this.muteStreams) return;
    for (const reader of run.readers) reader.enqueue(frame(record));
  }

  say(text: string, runId?: string): void {
    this.emit('agent', { type: 'text_delta', delta: text }, runId);
  }

  /** The run ends. Like the real daemon this also completes the saved row. */
  finish(outcome: FakeRunOutcome = {}, runId = this.lastRunId()): void {
    const run = this.runs.get(runId)!;
    run.status = outcome.status ?? 'succeeded';
    run.updatedAt = Date.now();
    run.artifactPaths = outcome.artifactPaths;
    run.concurrentRun = outcome.concurrentRun;
    const row = this.rows.get(run.assistantMessageId);
    if (row) {
      const text = run.log
        .filter((record) => record.event === 'agent')
        .map((record) => (record.data as { delta?: string }).delta ?? '')
        .join('');
      this.rows.set(row.id, { ...row, content: text, events: text ? [{ kind: 'text', text }] : [], runStatus: run.status, endedAt: run.updatedAt });
    }
    this.emit('end', { code: run.status === 'succeeded' ? 0 : 1, signal: null, status: run.status, ...this.facts(run) }, runId);
    if (this.muteStreams) return;
    for (const reader of run.readers) reader.close();
    run.readers.clear();
  }

  /** The event streams stop without an ending. The runs go on. */
  dropConnections(): void {
    for (const run of this.runs.values()) {
      for (const reader of run.readers) reader.close();
      run.readers.clear();
    }
  }

  goOffline(): void {
    this.online = false;
    this.dropConnections();
  }

  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = init?.method ?? 'GET';
    this.requests.push(`${method} ${url.pathname}`);
    await new Promise((resolve) => setTimeout(resolve, ANSWER_MS));
    if (!this.online) throw new TypeError('Failed to fetch');
    if (url.pathname === '/api/runs' && method === 'POST') return this.createRun(JSON.parse(String(init?.body)));
    const [, , resource, runId, action] = url.pathname.split('/');
    if (resource === 'runs' && runId) {
      const run = this.runs.get(runId);
      if (!run) return Response.json({ error: { code: 'NOT_FOUND', message: 'run not found' } }, { status: 404 });
      if (action === 'events') return this.events(run, Number(url.searchParams.get('after') ?? 0), init?.signal ?? null);
      if (action === 'cancel') {
        run.cancelOrigin = 'user_stop';
        this.finish({ status: 'canceled' }, runId);
        return Response.json({ run: this.status(run) });
      }
      return Response.json(this.status(run));
    }
    if (url.pathname === '/api/runs') return Response.json({ runs: [...this.runs.values()].map((run) => this.status(run)) });
    if (url.pathname === `/api/projects/${this.projectId}/files`) {
      if (method !== 'POST') return Response.json({ files: this.files });
      const file = projectFile(JSON.parse(String(init?.body)).name);
      this.files = [...this.files.filter((known) => known.name !== file.name), file];
      return Response.json({ file });
    }
    if (url.pathname.endsWith('/assets')) return Response.json({ assets: [], nextCursor: null });
    return Response.json({});
  };

  private newRun(id: string, assistantMessageId: string, status: ChatRunStatus): FakeRun {
    return { id, assistantMessageId, status, createdAt: Date.now(), updatedAt: Date.now(), log: [], readers: new Set() };
  }

  private createRun(body: Record<string, unknown>): Response {
    this.created.push(body);
    const run = this.newRun(`run-${this.projectId}-${this.runs.size + 1}`, String(body.assistantMessageId), 'queued');
    this.runs.set(run.id, run);
    if (!this.ahead) this.emit('start', { bin: 'fake' }, run.id);
    return Response.json({ runId: run.id, ...(this.ahead ? { waitsFor: this.ahead } : {}) }, { status: 202 });
  }

  private events(run: FakeRun, after: number, signal: AbortSignal | null): Response {
    let reader: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        reader = controller;
        if (!this.muteStreams) for (const record of run.log) if (record.id > after) controller.enqueue(frame(record));
        if (!this.muteStreams && ['succeeded', 'failed', 'canceled'].includes(run.status)) controller.close();
        else run.readers.add(controller);
      },
      cancel: () => { run.readers.delete(reader); },
    });
    signal?.addEventListener('abort', () => {
      if (run.readers.delete(reader)) reader.error(new DOMException('aborted', 'AbortError'));
    }, { once: true });
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  }

  private facts(run: FakeRun): Record<string, unknown> {
    return {
      ...(run.artifactPaths ? { artifactPaths: run.artifactPaths, artifactCount: run.artifactPaths.length } : {}),
      ...(run.concurrentRun ? { concurrentRun: true } : {}),
    };
  }

  private status(run: FakeRun): Record<string, unknown> {
    return {
      id: run.id, projectId: this.projectId, conversationId: null, assistantMessageId: run.assistantMessageId,
      agentId: 'byok-opencode', status: run.status, createdAt: run.createdAt, updatedAt: run.updatedAt,
      exitCode: null, signal: null, cancelOrigin: run.cancelOrigin ?? null, ...this.facts(run),
    };
  }
}

function frame(record: { id: number; event: string; data: unknown }): Uint8Array {
  return encoder.encode(`id: ${record.id}\nevent: ${record.event}\ndata: ${JSON.stringify(record.data)}\n\n`);
}
