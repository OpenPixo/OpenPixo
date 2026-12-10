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
        for (const reference of latest.current) URL.revokeObjectURL(reference.url);
      });
    };
  }, []);
}
