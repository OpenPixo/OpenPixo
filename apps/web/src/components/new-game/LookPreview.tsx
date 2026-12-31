import { useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { ArtStyle } from '@openpixo/contracts';
import styles from './LookPreview.module.css';

/** Long enough that crossing the grid on the way to something else shows nothing. */
const HOVER_DELAY_MS = 250;
const WIDTH = 460;
/** Picture (16:9) plus its two lines of text, for choosing the side with room. */
const HEIGHT = WIDTH * 9 / 16 + 72;
const GAP = 10;

interface Shown { look: ArtStyle; left: number; top: number; width: number }

function place(tile: DOMRect): Omit<Shown, 'look'> {
  const width = Math.min(WIDTH, window.innerWidth - GAP * 2);
  const left = Math.min(Math.max(GAP, tile.left + tile.width / 2 - width / 2), window.innerWidth - width - GAP);
  const below = tile.bottom + GAP;
  const above = tile.top - GAP - HEIGHT;
  const top = below + HEIGHT <= window.innerHeight || above < GAP ? Math.min(below, Math.max(GAP, window.innerHeight - HEIGHT - GAP)) : above;
  return { left, top, width };
}

/**
 * A look's picture at a size where pixels, brushwork and polygons can be told
 * apart, beside the tile under the pointer or the keyboard focus. It is only a
 * closer view of that tile: it takes no clicks, and screen readers skip it.
 */
export function useLookPreview() {
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = useCallback(() => { window.clearTimeout(timer.current); setShown(null); }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  /** The page was scrolled and the mouse has rested since: the tiles come to it, it does not go to a tile. */
  const resting = useRef(false);
  useEffect(() => {
    const scrolled = () => { resting.current = true; };
    const moved = () => { resting.current = false; };
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('pointermove', moved);
    return () => { window.removeEventListener('scroll', scrolled, true); window.removeEventListener('pointermove', moved); };
  }, []);
  useEffect(() => {
    if (!shown) return;
    // The tile moves away from its preview, so the preview goes.
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => { window.removeEventListener('scroll', hide, true); window.removeEventListener('resize', hide); };
  }, [shown, hide]);

  const show = (look: ArtStyle, tile: HTMLElement) => setShown({ look, ...place(tile.getBoundingClientRect()) });
  const enter = (look: ArtStyle, event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch') return;
    const tile = event.currentTarget;
    window.clearTimeout(timer.current);
    if (shown) show(look, tile); else timer.current = window.setTimeout(() => show(look, tile), HOVER_DELAY_MS);
  };
  const triggers = (look: ArtStyle) => (look.previews?.length ? {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => { if (!resting.current) enter(look, event); },
    // The first move after a scroll. The listener on the window hears it after this one.
    onPointerMove: (event: PointerEvent<HTMLElement>) => { if (resting.current) enter(look, event); },
    onFocus: (event: FocusEvent<HTMLElement>) => { if (event.currentTarget.matches(':focus-visible')) show(look, event.currentTarget); },
    onBlur: hide,
  } : { onPointerEnter: hide });

  const preview = shown ? createPortal(
    <div className={styles.preview} style={{ left: shown.left, top: shown.top, width: shown.width }} aria-hidden="true" data-testid="look-preview">
      <img src={`/api/styles/${encodeURIComponent(shown.look.id)}/previews/0`} alt="" onError={hide} />
      <div className={styles.text}>
        <strong>{shown.look.title}</strong>
        {shown.look.description ? <span>{shown.look.description}</span> : null}
      </div>
    </div>,
    document.body,
  ) : null;
  return { preview, triggers, hide };
}
