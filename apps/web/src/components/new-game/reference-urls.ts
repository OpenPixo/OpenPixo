import { useEffect, useRef } from 'react';
import type { WizardReference } from './wizard-state';

/**
 * Let go of the picture previews (`blob:` URLs) a dialog still holds when it
 * really unmounts. StrictMode unmounts and remounts every effect at once in
 * development; the release waits a microtask, so that remount keeps the
 * thumbnails instead of showing broken images.
 */
export function useReleaseReferenceUrls(references: readonly WizardReference[]): void {
  const latest = useRef(references);
  latest.current = references;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void Promise.resolve().then(() => {
        if (mounted.current) return;
        for (const reference of latest.current) if (reference.url) URL.revokeObjectURL(reference.url);
      });
    };
  }, []);
}

/**
 * Let go of each picture preview (`blob:` URL) a component made once it no longer shows it:
 * at once when it leaves `urls` (replaced or removed), and the rest when the component really
 * unmounts. As above, the unmount release waits a microtask so StrictMode's remount keeps
 * them. `urls` lists every preview the component still shows; anything but `blob:` is skipped.
 */
export function useReleaseObjectUrls(urls: readonly (string | null | undefined)[]): void {
  const held = useRef<ReadonlySet<string>>(new Set());
  const mounted = useRef(false);
  useEffect(() => {
    const next = new Set(urls.filter((url): url is string => typeof url === 'string' && url.startsWith('blob:')));
    for (const url of held.current) if (!next.has(url)) URL.revokeObjectURL(url);
    held.current = next;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void Promise.resolve().then(() => {
        if (mounted.current) return;
        for (const url of held.current) URL.revokeObjectURL(url);
        held.current = new Set();
      });
    };
  }, []);
}
