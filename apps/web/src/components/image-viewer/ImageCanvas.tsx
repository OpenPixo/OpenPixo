import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Button } from '@openpixo/components';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { copyToClipboard } from '../../lib/copy-to-clipboard';
import { Icon } from '../Icon';
import {
  CHANNEL_MODES,
  IDENTITY_TRANSFORM,
  PIXEL_GRID_MIN_SCALE,
  applyChannelFilter,
  centeredView,
  channelSvgMatrix,
  clampPan,
  displayToSourcePixel,
  effectiveSize,
  fitScale,
  formatDistance,
  formatHexColor,
  formatZoom,
  isIdentityTransform,
  measureMetrics,
  nextChannelMode,
  pixelAt,
  rotateTransform,
  snapGridPoint,
  snapMeasurementAngle,
  stepZoom,
  zoomAt,
  type ChannelMode,
  type ImageTransform,
  type ImageView,
  type Measurement,
  type Point,
  type Size,
} from './image-view';
import styles from './ImageCanvas.module.css';

export type ViewerBackground = 'checker' | 'light' | 'dark';
const BACKGROUNDS: readonly ViewerBackground[] = ['checker', 'light', 'dark'];
const BACKGROUND_KEY = 'openpixo.imageViewer.background';
const GRID_KEY = 'openpixo.imageViewer.grid';
/** Pointer travel below this is a click (copy the colour), above it a drag (pan). */
const DRAG_THRESHOLD = 3;
/** Wheel travel that makes one zoom step, so a trackpad does not race through the stops. */
const WHEEL_STEP = 40;
/** Colour sampling and pixel-exact channel canvases keep a copy of the image; above this, fall back to SVG matrix. */
const MAX_SAMPLED_PIXELS = 40_000_000;

function readPreference<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const value = window.localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

function writePreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* per-viewer convenience only */
  }
}

interface HoverPixel extends Point {
  color: string | null;
  alpha: number | null;
}

const CHANNEL_LABEL: Record<ChannelMode, string> = {
  rgba: 'RGBA',
  rgb: 'RGB',
  r: 'R',
  g: 'G',
  b: 'B',
  a: 'A',
};

const CHANNEL_TITLE_KEY: Record<ChannelMode, keyof Dict> = {
  rgba: 'fileViewer.imageViewer.channelRgba',
  rgb: 'fileViewer.imageViewer.channelRgb',
  r: 'fileViewer.imageViewer.channelR',
  g: 'fileViewer.imageViewer.channelG',
  b: 'fileViewer.imageViewer.channelB',
  a: 'fileViewer.imageViewer.channelA',
};

export interface ImageCanvasProps {
  src: string;
  alt: string;
  className?: string;
  /** Listen on `document` for keyboard shortcuts (true inside modals/lightboxes). */
  globalShortcuts?: boolean;
  /** Suspend keyboard shortcuts while a nested modal or text input owns them. */
  shortcutsDisabled?: boolean;
  /** Optional stepper invoked by ArrowLeft / ArrowRight. */
  onStep?: (direction: 'previous' | 'next') => void;
  /** Optional Expand/Fullscreen action (also bound to `F`). */
  onExpand?: () => void;
  /** Called once the image reports its natural dimensions (or null on failure). */
  onNaturalSize?: (size: Size | null) => void;
  onLoadError?: () => void;
  /** When true, displays `customStage` inside the framed backdrop (e.g. sprite animation playback). */
  customStage?: ReactNode;
  customStageActive?: boolean;
}

/**
 * Shared interactive image inspection surface used identically across
 * FileViewer, Chat (AssetGallery + inline markdown lightbox), and Generate.
 *
 * Mount keyed by image identity (`src` / `name:mtime`) so switching images
 * cleanly resets zoom, measurement, and transform state.
 */
export function ImageCanvas({
  src,
  alt,
  className,
  globalShortcuts = false,
  shortcutsDisabled = false,
  onStep,
  onExpand,
  onNaturalSize,
  onLoadError,
  customStage,
  customStageActive = false,
}: ImageCanvasProps) {
  const t = useT();
  const filterId = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const samplerRef = useRef<CanvasRenderingContext2D | null>(null);
  const sourceImageDataRef = useRef<ImageData | null>(null);
  const channelCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [natural, setNatural] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [viewport, setViewport] = useState<Size | null>(null);
  const [view, setView] = useState<ImageView | null>(null);
  const [fitted, setFitted] = useState(true);
  const [background, setBackground] = useState<ViewerBackground>(() =>
    readPreference(BACKGROUND_KEY, BACKGROUNDS, 'checker'),
  );
  const [grid, setGrid] = useState<boolean>(() => readPreference(GRID_KEY, ['on', 'off'], 'off') === 'on');
  const [channel, setChannel] = useState<ChannelMode>('rgba');
  const [hasPixelBuffer, setHasPixelBuffer] = useState(false);
  const [transform, setTransform] = useState<ImageTransform>(IDENTITY_TRANSFORM);
  const [measuring, setMeasuring] = useState(false);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const [hover, setHover] = useState<HoverPixel | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const panDrag = useRef<{ start: Point; origin: ImageView; moved: boolean; pointerId: number } | null>(null);
  const measureDrag = useRef<{ start: Point; pointerId: number } | null>(null);
  const wheelTravel = useRef(0);

  const displaySize = useMemo(
    () => (natural ? effectiveSize(natural, transform.rotation) : null),
    [natural, transform.rotation],
  );

  // Measure the viewport container with ResizeObserver so resizing the split pane or window refits smoothly.
  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = (width: number, height: number) => {
      if (width > 0 && height > 0) {
        setViewport((current) =>
          current && current.width === width && current.height === height ? current : { width, height },
        );
      }
    };
    measure(element.clientWidth, element.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Keep fitted view aligned with viewport and rotated bounding dimensions.
  useEffect(() => {
    if (!displaySize || !viewport) return;
    if (fitted) {
      setView(centeredView(displaySize, viewport, fitScale(displaySize, viewport)));
    } else {
      setView((current) => (current ? clampPan(current, displaySize, viewport) : current));
    }
  }, [displaySize, viewport, fitted]);

  const viewRef = useRef(view);
  viewRef.current = view;

  const applyScale = useCallback((scale: number, anchor?: Point) => {
    const current = viewRef.current;
    if (!displaySize || !viewport || !current) return;
    const point = anchor ?? { x: viewport.width / 2, y: viewport.height / 2 };
    setFitted(false);
    setView(zoomAt(current, scale, point, displaySize, viewport));
  }, [displaySize, viewport]);

  const zoomBy = useCallback((direction: 1 | -1, anchor?: Point) => {
    const current = viewRef.current;
    if (current) applyScale(stepZoom(current.scale, direction), anchor);
  }, [applyScale]);

  const fit = useCallback(() => {
    setFitted(true);
    if (displaySize && viewport) {
      setView(centeredView(displaySize, viewport, fitScale(displaySize, viewport)));
    }
  }, [displaySize, viewport]);

  const actualSize = useCallback((anchor?: Point) => {
    if (!displaySize || !viewport) return;
    setFitted(false);
    setView(
      anchor && viewRef.current
        ? zoomAt(viewRef.current, 1, anchor, displaySize, viewport)
        : centeredView(displaySize, viewport, 1),
    );
  }, [displaySize, viewport]);

  // Non-passive wheel listener for smooth zoom toward pointer.
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || customStageActive) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      wheelTravel.current += event.deltaY * unit;
      if (Math.abs(wheelTravel.current) < WHEEL_STEP) return;
      const direction = wheelTravel.current < 0 ? 1 : -1;
      wheelTravel.current = 0;
      const box = element.getBoundingClientRect();
      zoomBy(direction, { x: event.clientX - box.left, y: event.clientY - box.top });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [zoomBy, customStageActive]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // Track Spacebar for temporary pan while Ruler/Measure mode is active.
  useEffect(() => {
    if (!measuring) {
      setSpaceDown(false);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      setSpaceDown(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpaceDown(false);
    };
    const onBlur = () => setSpaceDown(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [measuring]);

  const loaded = useRef(false);
  const onImageLoad = (image: HTMLImageElement) => {
    if (loaded.current) return;
    loaded.current = true;
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    if (size.width <= 0 || size.height <= 0) {
      setFailed(true);
      onNaturalSize?.(null);
      onLoadError?.();
      return;
    }
    setNatural(size);
    onNaturalSize?.(size);
    if (size.width * size.height > MAX_SAMPLED_PIXELS) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return;
      context.drawImage(image, 0, 0);
      const imageData = context.getImageData(0, 0, size.width, size.height);
      samplerRef.current = context;
      sourceImageDataRef.current = imageData;
      setHasPixelBuffer(true);
    } catch {
      samplerRef.current = null;
      sourceImageDataRef.current = null;
      setHasPixelBuffer(false);
    }
  };

  // Render pixel-exact isolated channel canvas whenever channel mode or image changes.
  useEffect(() => {
    if (channel === 'rgba' || !hasPixelBuffer || !natural) return;
    const source = sourceImageDataRef.current;
    const canvas = channelCanvasRef.current;
    if (!source || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const filtered = ctx.createImageData(source.width, source.height);
    applyChannelFilter(source.data, filtered.data, channel);
    ctx.putImageData(filtered, 0, 0);
  }, [channel, hasPixelBuffer, natural]);

  const sample = (sourcePixel: Point): { color: string | null; alpha: number | null } => {
    const data = sourceImageDataRef.current;
    if (data) {
      const offset = (sourcePixel.y * data.width + sourcePixel.x) * 4;
      const r = data.data[offset] ?? 0;
      const g = data.data[offset + 1] ?? 0;
      const b = data.data[offset + 2] ?? 0;
      const a = data.data[offset + 3] ?? 255;
      return { color: formatHexColor(r, g, b, a), alpha: a };
    }
    const context = samplerRef.current;
    if (!context) return { color: null, alpha: null };
    try {
      const [r, g, b, a] = context.getImageData(sourcePixel.x, sourcePixel.y, 1, 1).data;
      return { color: formatHexColor(r ?? 0, g ?? 0, b ?? 0, a ?? 255), alpha: a ?? 255 };
    } catch {
      return { color: null, alpha: null };
    }
  };

  const localPoint = (event: ReactPointerEvent<HTMLDivElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  const updateHover = (point: Point) => {
    if (!view || !natural || !displaySize) {
      setHover(null);
      return;
    }
    const displayPixel = pixelAt(view, point, displaySize);
    if (!displayPixel) {
      setHover(null);
      return;
    }
    const sourcePixel = displayToSourcePixel(displayPixel, natural, transform);
    const { color, alpha } = sample(sourcePixel);
    setHover({ ...sourcePixel, color, alpha });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (customStageActive || !view || !displaySize) return;
    const isMiddle = event.button === 1;
    const isLeft = event.button === 0;
    if (!isLeft && !isMiddle) return;

    const pt = localPoint(event);
    const shouldMeasure = isLeft && measuring && !spaceDown;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      /* continue without capture */
    }

    if (shouldMeasure) {
      const start = snapGridPoint(view, pt, displaySize);
      measureDrag.current = { start, pointerId: event.pointerId };
      setMeasurement({ start, end: start });
      return;
    }

    panDrag.current = { start: pt, origin: view, moved: false, pointerId: event.pointerId };
    if (isMiddle || spaceDown) setPanning(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (customStageActive) return;
    const point = localPoint(event);

    const activeMeasure = measureDrag.current;
    if (activeMeasure && view && displaySize) {
      const rawEnd = snapGridPoint(view, point, displaySize);
      const end = event.shiftKey
        ? snapMeasurementAngle(activeMeasure.start, rawEnd, displaySize)
        : rawEnd;
      setMeasurement({ start: activeMeasure.start, end });
      updateHover(point);
      return;
    }

    const activePan = panDrag.current;
    if (activePan && displaySize && viewport) {
      const dx = point.x - activePan.start.x;
      const dy = point.y - activePan.start.y;
      if (!activePan.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
        activePan.moved = true;
        setPanning(true);
      }
      if (activePan.moved) {
        setFitted(false);
        setView(clampPan({ ...activePan.origin, x: activePan.origin.x + dx, y: activePan.origin.y + dy }, displaySize, viewport));
        return;
      }
    }
    updateHover(point);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (measureDrag.current && measureDrag.current.pointerId === event.pointerId) {
      const { start } = measureDrag.current;
      measureDrag.current = null;
      try {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      } catch {
        /* not captured */
      }
      if (view && displaySize) {
        const rawEnd = snapGridPoint(view, localPoint(event), displaySize);
        const end = event.shiftKey ? snapMeasurementAngle(start, rawEnd, displaySize) : rawEnd;
        if (start.x === end.x && start.y === end.y) {
          setMeasurement(null);
        } else {
          setMeasurement({ start, end });
        }
      }
      return;
    }

    const activePan = panDrag.current;
    panDrag.current = null;
    setPanning(false);
    if (!activePan || activePan.pointerId !== event.pointerId) return;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      /* not captured */
    }
    if (activePan.moved || event.button !== 0 || !view || !natural || !displaySize) return;
    const displayPixel = pixelAt(view, localPoint(event), displaySize);
    if (!displayPixel) return;
    const sourcePixel = displayToSourcePixel(displayPixel, natural, transform);
    const { color } = sample(sourcePixel);
    if (color) {
      void copyToClipboard(color).then((ok) => {
        if (ok) setCopied(color);
      });
    }
  };

  const chooseBackground = (value: ViewerBackground) => {
    setBackground(value);
    writePreference(BACKGROUND_KEY, value);
  };

  const toggleGrid = useCallback(() => {
    setGrid((value) => {
      writePreference(GRID_KEY, value ? 'off' : 'on');
      return !value;
    });
  }, []);

  const updateTransform = useCallback((updater: (current: ImageTransform) => ImageTransform) => {
    setTransform(updater);
    setMeasurement(null);
  }, []);

  const flipH = useCallback(() => updateTransform((c) => ({ ...c, flipH: !c.flipH })), [updateTransform]);
  const flipV = useCallback(() => updateTransform((c) => ({ ...c, flipV: !c.flipV })), [updateTransform]);
  const rotateCw = useCallback(() => updateTransform((c) => rotateTransform(c, 90)), [updateTransform]);
  const rotateCcw = useCallback(() => updateTransform((c) => rotateTransform(c, -90)), [updateTransform]);
  const resetTransform = useCallback(() => updateTransform(() => IDENTITY_TRANSFORM), [updateTransform]);

  const handleKeyEvent = useCallback((event: KeyboardEvent | ReactKeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || shortcutsDisabled) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

    if (event.key === 'Escape') {
      if (measurement) {
        setMeasurement(null);
        event.preventDefault();
        return;
      }
      if (measuring) {
        setMeasuring(false);
        event.preventDefault();
        return;
      }
      return;
    }

    if (customStageActive) {
      if (event.key === 'ArrowLeft' && onStep) {
        onStep('previous');
        event.preventDefault();
      } else if (event.key === 'ArrowRight' && onStep) {
        onStep('next');
        event.preventDefault();
      }
      return;
    }

    const handled = (() => {
      switch (event.key) {
        case '+': case '=': zoomBy(1); return true;
        case '-': case '_': zoomBy(-1); return true;
        case '0': fit(); return true;
        case '1': actualSize(); return true;
        case 'g': case 'G': toggleGrid(); return true;
        case 'm': case 'M':
          setMeasuring((value) => {
            if (value) setMeasurement(null);
            return !value;
          });
          return true;
        case 'c':
          setChannel((current) => nextChannelMode(current));
          return true;
        case 'C':
          setChannel((current) => (event.shiftKey ? 'rgba' : nextChannelMode(current)));
          return true;
        case 'h': case 'H': flipH(); return true;
        case 'v': case 'V': flipV(); return true;
        case 'r':
          rotateCw();
          return true;
        case 'R':
          if (event.shiftKey) rotateCcw(); else rotateCw();
          return true;
        case 'f': case 'F':
          if (onExpand) {
            onExpand();
            return true;
          }
          return false;
        case 'ArrowLeft':
          if (onStep) {
            onStep('previous');
            return true;
          }
          return false;
        case 'ArrowRight':
          if (onStep) {
            onStep('next');
            return true;
          }
          return false;
        default:
          return false;
      }
    })();
    if (handled) event.preventDefault();
  }, [
    shortcutsDisabled,
    measurement,
    measuring,
    customStageActive,
    onStep,
    zoomBy,
    fit,
    actualSize,
    toggleGrid,
    flipH,
    flipV,
    rotateCw,
    rotateCcw,
    onExpand,
  ]);

  useEffect(() => {
    if (!globalShortcuts) return;
    const listener = (event: KeyboardEvent) => handleKeyEvent(event);
    // Capture phase so Esc clears measurement before Dialog's document bubble handler closes the modal.
    document.addEventListener('keydown', listener, true);
    return () => document.removeEventListener('keydown', listener, true);
  }, [globalShortcuts, handleKeyEvent]);

  const scale = view?.scale ?? 1;
  const gridVisible = grid && scale >= PIXEL_GRID_MIN_SCALE && !customStageActive;
  const stageBoxStyle = view && displaySize
    ? {
        width: displaySize.width * view.scale,
        height: displaySize.height * view.scale,
        transform: `translate(${view.x}px, ${view.y}px)`,
      }
    : undefined;

  const useCanvasForChannel = channel !== 'rgba' && hasPixelBuffer;
  const fallbackMatrix = !useCanvasForChannel ? channelSvgMatrix(channel) : null;
  const mediaStyle = view && natural
    ? {
        width: natural.width * view.scale,
        height: natural.height * view.scale,
        transform: `translate(-50%, -50%) scale(${transform.flipH ? -1 : 1}, ${transform.flipV ? -1 : 1}) rotate(${transform.rotation}deg)`,
        ...(fallbackMatrix ? { filter: `url(#${filterId})` } : {}),
      }
    : undefined;

  const backgroundClass =
    background === 'checker' ? styles.checker : background === 'light' ? styles.light : styles.dark;

  const transformed = !isIdentityTransform(transform);
  const transformSummary = [
    transform.rotation ? `${transform.rotation}°` : '',
    transform.flipH ? '↔' : '',
    transform.flipV ? '↕' : '',
  ].filter(Boolean).join(' ');

  const metrics = measurement ? measureMetrics(measurement) : null;
  const hasVisibleMeasurement = Boolean(metrics && (metrics.width > 0 || metrics.height > 0));
  const measureOverlay = measurement && view && metrics && hasVisibleMeasurement ? (() => {
    const x1 = view.x + measurement.start.x * view.scale;
    const y1 = view.y + measurement.start.y * view.scale;
    const x2 = view.x + measurement.end.x * view.scale;
    const y2 = view.y + measurement.end.y * view.scale;
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    const midX = (x1 + x2) / 2;
    const midY = Math.min(y1, y2) - 10;
    const clampedX = viewport ? Math.max(70, Math.min(viewport.width - 70, midX)) : midX;
    const clampedY = viewport ? Math.max(32, Math.min(viewport.height - 12, midY)) : midY;
    const label = metrics.width > 0 && metrics.height > 0
      ? `${metrics.width} × ${metrics.height} px · ${formatDistance(metrics.distance)} px`
      : `${formatDistance(metrics.distance)} px`;
    return { x1, y1, x2, y2, rx, ry, rw, rh, clampedX, clampedY, label };
  })() : null;

  const measureCopyValue = metrics ? `${metrics.width}×${metrics.height}` : '';

  return (
    <div
      className={[styles.root, className].filter(Boolean).join(' ')}
      onKeyDown={globalShortcuts ? undefined : handleKeyEvent}
    >
      {fallbackMatrix ? (
        <svg className={styles.svgDefs} aria-hidden="true">
          <defs>
            <filter id={filterId} colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values={fallbackMatrix} />
            </filter>
          </defs>
        </svg>
      ) : null}

      <div
        ref={viewportRef}
        className={`${styles.viewport} ${backgroundClass}`}
        data-testid="image-viewer-viewport"
        data-mode={measuring ? 'measure' : 'pan'}
        data-channel={channel}
        data-rotation={transform.rotation}
        data-flip-h={transform.flipH ? 'true' : undefined}
        data-flip-v={transform.flipV ? 'true' : undefined}
        data-panning={panning ? 'true' : undefined}
        data-space-pan={measuring && spaceDown ? 'true' : undefined}
        role="group"
        tabIndex={0}
        aria-label={t('fileViewer.imageViewer.canvas')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          panDrag.current = null;
          measureDrag.current = null;
          setPanning(false);
        }}
        onPointerLeave={() => {
          if (!panDrag.current && !measureDrag.current) setHover(null);
        }}
        onDoubleClick={(event) => {
          if (customStageActive || measuring) return;
          const box = event.currentTarget.getBoundingClientRect();
          const point = { x: event.clientX - box.left, y: event.clientY - box.top };
          if (fitted) actualSize(point); else fit();
        }}
      >
        {customStageActive && customStage ? (
          <div className={styles.customStage}>{customStage}</div>
        ) : null}

        {failed ? (
          <div className={styles.empty} role="status">{t('fileViewer.imageViewer.loadFailed')}</div>
        ) : (
          <div
            className={[styles.stageBox, stageBoxStyle ? '' : styles.pending].filter(Boolean).join(' ')}
            style={stageBoxStyle}
            hidden={customStageActive}
          >
            <img
              ref={(node) => {
                if (node?.complete && node.naturalWidth > 0) onImageLoad(node);
              }}
              alt={alt}
              src={src}
              draggable={false}
              className={[
                styles.media,
                scale > 1 ? styles.pixelated : '',
                useCanvasForChannel ? styles.hiddenMedia : '',
              ].filter(Boolean).join(' ')}
              style={mediaStyle}
              onLoad={(event) => onImageLoad(event.currentTarget)}
              onError={() => {
                setFailed(true);
                onNaturalSize?.(null);
                onLoadError?.();
              }}
            />
            {useCanvasForChannel && natural ? (
              <canvas
                ref={channelCanvasRef}
                width={natural.width}
                height={natural.height}
                data-testid="image-viewer-channel-canvas"
                aria-hidden="true"
                className={[styles.media, styles.channelCanvas, scale > 1 ? styles.pixelated : ''].filter(Boolean).join(' ')}
                style={mediaStyle}
              />
            ) : null}
            {gridVisible && stageBoxStyle ? (
              <div
                aria-hidden="true"
                className={styles.grid}
                style={{ backgroundSize: `${scale}px ${scale}px` }}
              />
            ) : null}
          </div>
        )}

        {measureOverlay && !customStageActive ? (
          <>
            <svg className={styles.measureLayer} data-testid="image-viewer-measure-overlay" aria-hidden="true">
              {measureOverlay.rw > 0 && measureOverlay.rh > 0 ? (
                <>
                  <rect
                    x={measureOverlay.rx}
                    y={measureOverlay.ry}
                    width={measureOverlay.rw}
                    height={measureOverlay.rh}
                    className={styles.measureRectShadow}
                  />
                  <rect
                    x={measureOverlay.rx}
                    y={measureOverlay.ry}
                    width={measureOverlay.rw}
                    height={measureOverlay.rh}
                    className={styles.measureRect}
                  />
                </>
              ) : null}
              <line
                x1={measureOverlay.x1}
                y1={measureOverlay.y1}
                x2={measureOverlay.x2}
                y2={measureOverlay.y2}
                className={styles.measureLineShadow}
              />
              <line
                x1={measureOverlay.x1}
                y1={measureOverlay.y1}
                x2={measureOverlay.x2}
                y2={measureOverlay.y2}
                className={styles.measureLine}
              />
              <circle cx={measureOverlay.x1} cy={measureOverlay.y1} r={5.5} className={styles.measurePointOuter} />
              <circle cx={measureOverlay.x1} cy={measureOverlay.y1} r={3.5} className={styles.measurePointInner} />
              <circle cx={measureOverlay.x2} cy={measureOverlay.y2} r={5.5} className={styles.measurePointOuter} />
              <circle cx={measureOverlay.x2} cy={measureOverlay.y2} r={3.5} className={styles.measurePointInner} />
            </svg>
            <div
              className={styles.measureTag}
              style={{ left: measureOverlay.clampedX, top: measureOverlay.clampedY }}
            >
              {measureOverlay.label}
            </div>
          </>
        ) : null}
      </div>

      <div className={styles.controls} role="toolbar" aria-label={t('fileViewer.imageViewer.tools')}>
        <span className={styles.readout} aria-live="polite">
          {copied ? (
            <span className={styles.copied}>{t('fileViewer.imageViewer.copied', { color: copied })}</span>
          ) : hasVisibleMeasurement && metrics ? (
            <span className={styles.measureReadout} data-testid="image-viewer-measure-readout">
              <button
                type="button"
                className={styles.measureCopyBtn}
                title={t('fileViewer.imageViewer.measureCopy', { value: measureCopyValue })}
                onClick={() => {
                  void copyToClipboard(measureCopyValue).then((ok) => {
                    if (ok) setCopied(measureCopyValue);
                  });
                }}
              >
                {t('fileViewer.imageViewer.measureReadout', {
                  width: metrics.width,
                  height: metrics.height,
                  distance: formatDistance(metrics.distance),
                  angle: metrics.angle,
                })}
              </button>
              <Button
                variant="ghost"
                size="icon"
                className={styles.iconButton}
                aria-label={t('fileViewer.imageViewer.measureClear')}
                title={t('fileViewer.imageViewer.measureClear')}
                onClick={() => setMeasurement(null)}
              >
                <Icon name="close" size={12} />
              </Button>
            </span>
          ) : hover && !customStageActive ? (
            <>
              <span className={styles.position}>
                {t('fileViewer.imageViewer.position', { x: hover.x, y: hover.y })}
              </span>
              {hover.color ? (
                <span className={styles.color} title={t('fileViewer.imageViewer.copyColor', { color: hover.color })}>
                  <span className={styles.swatch} style={{ background: hover.color }} />
                  {hover.color}
                  {hover.alpha !== null && (channel === 'a' || hover.alpha < 255) ? (
                    <span className={styles.alphaTag}>A {Math.round((hover.alpha / 255) * 100)}%</span>
                  ) : null}
                </span>
              ) : null}
            </>
          ) : measuring && !customStageActive ? (
            <span className={styles.hintText}>{t('fileViewer.imageViewer.measureHint')}</span>
          ) : null}
        </span>

        <div className={styles.toolGroups}>
          {/* Backdrop */}
          <span className={styles.group} role="radiogroup" aria-label={t('fileViewer.imageViewer.background')}>
            {BACKGROUNDS.map((value) => {
              const label = t(
                value === 'checker'
                  ? 'fileViewer.imageViewer.bgChecker'
                  : value === 'light'
                    ? 'fileViewer.imageViewer.bgLight'
                    : 'fileViewer.imageViewer.bgDark',
              );
              return (
                <Button
                  key={value}
                  variant="ghost"
                  size="icon"
                  role="radio"
                  aria-checked={background === value}
                  aria-label={label}
                  title={label}
                  className={`${styles.iconButton} ${styles.bgChoice}`}
                  onClick={() => chooseBackground(value)}
                >
                  <span className={`${styles.bgSample} ${styles[`sample_${value}`]}`} />
                </Button>
              );
            })}
          </span>

          {!customStageActive ? (
            <>
              <span className={styles.divider} aria-hidden="true" />

              {/* Channel / Alpha inspection */}
              <span
                className={styles.channelGroup}
                role="radiogroup"
                aria-label={t('fileViewer.imageViewer.channels')}
                data-testid="image-viewer-channels"
              >
                {CHANNEL_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={channel === mode}
                    data-channel={mode}
                    disabled={!natural || failed}
                    className={styles.channelBtn}
                    title={t(CHANNEL_TITLE_KEY[mode])}
                    aria-label={t(CHANNEL_TITLE_KEY[mode])}
                    onClick={() => setChannel(mode)}
                  >
                    {CHANNEL_LABEL[mode]}
                  </button>
                ))}
              </span>

              <span className={styles.divider} aria-hidden="true" />

              {/* Ruler / Pixel grid */}
              <span className={styles.group}>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  data-testid="image-viewer-measure"
                  aria-pressed={measuring}
                  aria-label={t('fileViewer.imageViewer.measure')}
                  title={t('fileViewer.imageViewer.measure')}
                  disabled={!view}
                  onClick={() => {
                    setMeasuring((value) => {
                      if (value) setMeasurement(null);
                      return !value;
                    });
                  }}
                >
                  <Icon name="ruler" size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  aria-pressed={grid}
                  aria-label={t('fileViewer.imageViewer.grid')}
                  title={t(scale >= PIXEL_GRID_MIN_SCALE ? 'fileViewer.imageViewer.grid' : 'fileViewer.imageViewer.gridHint')}
                  onClick={toggleGrid}
                >
                  <Icon name="grid" size={15} />
                </Button>
              </span>

              <span className={styles.divider} aria-hidden="true" />

              {/* Flip & Rotate preview */}
              <span className={styles.group}>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  data-testid="image-viewer-flip-h"
                  aria-pressed={transform.flipH}
                  aria-label={t('fileViewer.imageViewer.flipH')}
                  title={t('fileViewer.imageViewer.flipH')}
                  disabled={!view}
                  onClick={flipH}
                >
                  <Icon name="flip-horizontal" size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  data-testid="image-viewer-flip-v"
                  aria-pressed={transform.flipV}
                  aria-label={t('fileViewer.imageViewer.flipV')}
                  title={t('fileViewer.imageViewer.flipV')}
                  disabled={!view}
                  onClick={flipV}
                >
                  <Icon name="flip-vertical" size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  data-testid="image-viewer-rotate-ccw"
                  aria-label={t('fileViewer.imageViewer.rotateCcw')}
                  title={t('fileViewer.imageViewer.rotateCcw')}
                  disabled={!view}
                  onClick={rotateCcw}
                >
                  <Icon name="rotate-ccw" size={15} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  data-testid="image-viewer-rotate-cw"
                  aria-label={t('fileViewer.imageViewer.rotateCw')}
                  title={t('fileViewer.imageViewer.rotateCw')}
                  disabled={!view}
                  onClick={rotateCw}
                >
                  <Icon name="rotate-cw" size={15} />
                </Button>
                {transformed ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={styles.transformBadge}
                    data-testid="image-viewer-reset-transform"
                    aria-label={t('fileViewer.imageViewer.resetTransform')}
                    title={t('fileViewer.imageViewer.resetTransform')}
                    onClick={resetTransform}
                  >
                    <span>{transformSummary}</span>
                    <Icon name="close" size={11} />
                  </Button>
                ) : null}
              </span>

              <span className={styles.divider} aria-hidden="true" />

              {/* Zoom */}
              <span className={styles.group}>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  aria-label={t('fileViewer.imageViewer.zoomOut')}
                  title={t('fileViewer.imageViewer.zoomOut')}
                  disabled={!view}
                  onClick={() => zoomBy(-1)}
                >
                  <Icon name="zoom-out" size={14} />
                </Button>
                <output className={styles.zoom} aria-label={t('fileViewer.imageViewer.zoomLevel')}>
                  {formatZoom(scale)}
                </output>
                <Button
                  variant="ghost"
                  size="icon"
                  className={styles.iconButton}
                  aria-label={t('fileViewer.imageViewer.zoomIn')}
                  title={t('fileViewer.imageViewer.zoomIn')}
                  disabled={!view}
                  onClick={() => zoomBy(1)}
                >
                  <Icon name="zoom-in" size={14} />
                </Button>
              </span>

              <span className={styles.group}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.textButton}
                  aria-pressed={fitted}
                  disabled={!view}
                  title={t('fileViewer.imageViewer.fitTitle')}
                  onClick={fit}
                >
                  {t('fileViewer.imageViewer.fit')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.textButton}
                  aria-pressed={!fitted && scale === 1}
                  disabled={!view}
                  title={t('fileViewer.imageViewer.actualSizeTitle')}
                  onClick={() => actualSize()}
                >
                  1:1
                </Button>
              </span>
            </>
          ) : null}

          {onExpand ? (
            <>
              <span className={styles.divider} aria-hidden="true" />
              <Button
                variant="ghost"
                size="icon"
                className={styles.iconButton}
                data-testid="image-viewer-expand"
                aria-label={t('fileViewer.imageViewer.expand')}
                title={t('fileViewer.imageViewer.expand')}
                onClick={onExpand}
              >
                <Icon name="maximize" size={14} />
              </Button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
