import { useEffect, useRef, useState, type RefObject } from 'react';
import { fetchMotionFile } from '../../providers/motion';
import { canShowMotion, loadMotionPlayer, type MotionActor } from './motion-player';

/** How the character plays; read every frame, so changing it needs no new render. */
export interface MotionPlayback { paused: boolean; speed: number }

/** The size it is drawn at when the page has not laid out yet. */
const FALLBACK = { width: 512, height: 640 } as const;

/** Canvas pixels for this box, sharp on high-density screens. */
function canvasSize(box: HTMLElement | null): { width: number; height: number } {
  const rect = box?.getBoundingClientRect(), ratio = Math.min(2, typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1);
  if (!rect?.width || !rect.height) return { ...FALLBACK };
  return { width: Math.round(rect.width * ratio), height: Math.round(rect.height * ratio) };
}

/** Takes a character out of the page and gives its drawing back to the browser, which keeps only a few at a time. */
function release(actor: MotionActor): void {
  actor.canvas.remove();
  if (actor.destroy) actor.destroy();
  else actor.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * One character, moving inside `host` with the player a game gets. The canvas follows the size of `host`;
 * `onLayout` runs once it is shown and after every change of size, so a camera can be put back.
 */
export function useMotionActor(characterId: string | null, host: RefObject<HTMLElement | null>, playback: RefObject<MotionPlayback>, onLayout?: (actor: MotionActor) => void) {
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading'), [actor, setActor] = useState<MotionActor | null>(null);
  const layout = useRef(onLayout);
  layout.current = onLayout;

  useEffect(() => {
    let left = false, frame = 0, made: MotionActor | null = null, watch: ResizeObserver | null = null;
    setState('loading');
    setActor(null);
    if (!characterId) return;
    if (!canShowMotion()) { setState('failed'); return; }
    void (async () => {
      try {
        const [player, file] = await Promise.all([loadMotionPlayer(), fetchMotionFile(characterId)]);
        if (left) return;
        made = await player.createPixoMotion(file, canvasSize(host.current));
        // closed while it was being made: nothing below takes it back, so give it back here
        if (left || !host.current) { release(made); made = null; return; }
        const shown = made, box = host.current;
        box.append(shown.canvas);
        if (typeof ResizeObserver === 'function') {
          watch = new ResizeObserver(() => {
            const size = canvasSize(box);
            if (size.width === shown.canvas.width && size.height === shown.canvas.height) return;
            shown.canvas.width = size.width;
            shown.canvas.height = size.height;
            shown.fit?.();
            layout.current?.(shown);
            shown.update(1e-4);
          });
          watch.observe(box);
        }
        let last = performance.now();
        const tick = (now: number): void => {
          const play = playback.current;
          if (!play?.paused) shown.update((Math.max(0, now - last) / 1000) * (play?.speed ?? 1));
          last = now;
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        layout.current?.(shown);
        setActor(shown);
        setState('shown');
      } catch (error) {
        console.warn('[motion] could not show the character:', error);
        if (!left) setState('failed');
      }
    })();
    return () => {
      left = true;
      cancelAnimationFrame(frame);
      watch?.disconnect();
      if (made) release(made);
    };
  }, [characterId, host, playback]);

  return { state, actor };
}
