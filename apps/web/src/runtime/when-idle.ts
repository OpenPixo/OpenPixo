const IDLE_TIMEOUT_MS = 2000;
const NO_IDLE_CALLBACK_DELAY_MS = 200;

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

export function whenIdle(run: () => void): () => void {
  const target = window as IdleWindow;
  if (typeof target.requestIdleCallback === 'function') {
    const handle = target.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    return () => target.cancelIdleCallback?.(handle);
  }
  const timer = setTimeout(run, NO_IDLE_CALLBACK_DELAY_MS);
  return () => clearTimeout(timer);
}
