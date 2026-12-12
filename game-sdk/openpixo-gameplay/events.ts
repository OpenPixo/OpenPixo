/** Synchronous events for one game instance. Nested emits run immediately. */
export function createEventBus<Events extends object = Record<string, unknown>>() {
  type Handlers = { [K in keyof Events]?: Set<(payload: Events[K]) => void> };
  const handlers: Handlers = Object.create(null);

  function on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): () => void {
    const current = handlers[event] ??= new Set<(payload: Events[K]) => void>();
    // A callback registered twice has two independent subscriptions.
    const call = (payload: Events[K]) => listener(payload);
    current.add(call);
    return () => {
      if (current.delete(call) && !current.size) delete handlers[event];
    };
  }

  function emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const current = handlers[event];
    if (!current) return;
    // Preserve registration order. New listeners start with the next event,
    // and listeners removed before their turn are skipped.
    for (const call of [...current]) if (current.has(call)) call(payload);
  }

  return { on, emit };
}
