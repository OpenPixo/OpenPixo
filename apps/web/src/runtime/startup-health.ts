/** Retry only the idempotent health read. Successful startup hydrates once. */
export async function waitForLocalService(
  read: () => Promise<boolean>,
  signal: AbortSignal,
): Promise<boolean> {
  for (const delay of [0, 250, 500, 1000, 2000]) {
    if (signal.aborted) return false;
    if (delay) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, delay);
        signal.addEventListener('abort', done, { once: true });
      });
    }
    if (signal.aborted) return false;
    try {
      if (await read()) return !signal.aborted;
    } catch {
      // A sidecar or reverse proxy may have restarted while connecting.
    }
  }
  return false;
}
