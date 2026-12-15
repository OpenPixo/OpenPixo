import { TERMINAL_SESSION_HEADER } from '@openpixo/contracts';
import { parseSseFrame } from './sse';

// Credentials live only in this page. A page reload must obtain approval to
// resume a terminal. Neither the URL nor the project tab state can drive it.
const access = new Map<string, Promise<string>>();
const key = (projectId: string, id: string) => JSON.stringify([projectId, id]);

export function rememberTerminal(projectId: string, id: string, response: Response): void {
  const secret = response.headers.get(TERMINAL_SESSION_HEADER);
  if (secret) access.set(key(projectId, id), Promise.resolve(secret));
}

export function forgetTerminal(projectId: string, id: string): void {
  access.delete(key(projectId, id));
}

export async function terminalHeaders(projectId: string, id: string): Promise<Record<string, string>> {
  const k = key(projectId, id);
  let grant = access.get(k);
  if (!grant) {
    grant = fetch('/api/projects/' + encodeURIComponent(projectId) + '/terminals/' + encodeURIComponent(id) + '/attach',
      { method: 'POST', redirect: 'error', cache: 'no-store' }).then(response => {
      const token = response.headers.get(TERMINAL_SESSION_HEADER);
      if (!response.ok || !token) throw new Error('Could not attach to terminal');
      return token;
    }).catch(error => { access.delete(k); throw error; });
    access.set(k, grant);
  }
  return { [TERMINAL_SESSION_HEADER]: await grant };
}

/** EventSource cannot send a private header. Replay only the stream, never terminal input. */
export class TerminalStream extends EventTarget {
  private readonly controller = new AbortController();
  private lastId = '';
  private timer?: ReturnType<typeof setTimeout>;
  readyState: number = EventSource.CONNECTING;

  constructor(private url: string, private projectId: string, private id: string) {
    super();
    void this.connect();
  }

  close(): void {
    this.readyState = EventSource.CLOSED;
    this.controller.abort();
    clearTimeout(this.timer);
  }

  private async connect(): Promise<void> {
    const { signal } = this.controller;
    try {
      const headers = await terminalHeaders(this.projectId, this.id);
      if (this.lastId) headers['Last-Event-ID'] = this.lastId;
      const response = await fetch(this.url, { headers, signal, cache: 'no-store', redirect: 'error' });
      if (!response.ok || !response.body) { this.close(); this.dispatchEvent(new Event('error')); return; }
      this.readyState = EventSource.OPEN;
      this.dispatchEvent(new Event('open'));
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        const frames = (buffer + value).split(/\r?\n\r?\n/u);
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const event = parseSseFrame(frame);
          if (event?.kind !== 'event') continue;
          if (event.id) this.lastId = event.id;
          if (event.event === 'data' || event.event === 'exit') {
            this.dispatchEvent(new MessageEvent(event.event, { data: JSON.stringify(event.data) }));
          }
        }
      }
    } catch {
      if (!access.has(key(this.projectId, this.id)) && !signal.aborted) {
        this.close();
        this.dispatchEvent(new Event('error'));
        return;
      }
    }
    if (signal.aborted) return;
    this.readyState = EventSource.CONNECTING;
    this.dispatchEvent(new Event('error'));
    this.timer = setTimeout(() => { void this.connect(); }, 2_000);
  }
}
