import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Button, SegmentedTabs } from '@openpixo/components';
import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { Icon } from '../Icon';
import { framed, gazeAt, MOTION_FRAMINGS, panBy, showCamera, WHOLE, zoomAt, type MotionCamera, type MotionFraming } from './motion-camera';
import type { MotionActor } from './motion-player';
import { useMotionActor, type MotionPlayback } from './use-motion-actor';
import styles from './Motion.module.css';

export const MOOD_NAMES: Record<string, keyof Dict> = {
  calm: 'motion.mood.calm', smile: 'motion.mood.smile', happy: 'motion.mood.happy', angry: 'motion.mood.angry', sad: 'motion.mood.sad', surprised: 'motion.mood.surprised', shy: 'motion.mood.shy',
};
/** The settings the pose tab offers, in this order; one the player does not have is left out. */
const POSE: [string, keyof Dict][] = [
  ['angleX', 'motion.pose.angleX'], ['angleY', 'motion.pose.angleY'], ['angleZ', 'motion.pose.angleZ'], ['bodyX', 'motion.pose.bodyX'], ['bodyZ', 'motion.pose.bodyZ'],
  ['gazeX', 'motion.pose.gazeX'], ['gazeY', 'motion.pose.gazeY'], ['eyeOpenL', 'motion.pose.eyeOpenL'], ['eyeOpenR', 'motion.pose.eyeOpenR'], ['browY', 'motion.pose.browY'],
  ['mouthOpen', 'motion.pose.mouthOpen'], ['mouthRound', 'motion.pose.mouthRound'], ['blush', 'motion.pose.blush'], ['lightX', 'motion.pose.lightX'],
];
const FRAMING_NAMES: Record<MotionFraming, keyof Dict> = { full: 'motion.view.full', half: 'motion.view.half', face: 'motion.view.face' };
const SPEEDS = [0.5, 1, 2] as const;
type Gaze = 'follow' | 'camera' | 'free' | 'pad';
const GAZES: [Exclude<Gaze, 'pad'>, keyof Dict][] = [['follow', 'motion.gaze.follow'], ['camera', 'motion.gaze.camera'], ['free', 'motion.gaze.free']];
type Backdrop = 'dark' | 'light' | 'check' | 'color';
const BACKDROPS: [Exclude<Backdrop, 'color'>, keyof Dict][] = [['dark', 'motion.bg.dark'], ['light', 'motion.bg.light'], ['check', 'motion.bg.check']];
type Tab = 'moods' | 'pose' | 'use';

/** The backdrop is a convenience of this browser. */
const KEPT = 'openpixo.motion.backdrop';
function keptBackdrop(): { kind: Backdrop; color: string } {
  try {
    const value = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as { kind?: unknown; color?: unknown } | null;
    const kind = ['dark', 'light', 'check', 'color'].includes(String(value?.kind)) ? value!.kind as Backdrop : 'dark';
    const color = typeof value?.color === 'string' && /^#[0-9a-f]{6}$/iu.test(value.color) ? value.color : '#3a6ea5';
    return { kind, color };
  } catch { return { kind: 'dark', color: '#3a6ea5' }; }
}
function keepBackdrop(value: { kind: Backdrop; color: string }): void { try { localStorage.setItem(KEPT, JSON.stringify(value)); } catch { /* a convenience */ } }

/** Where a slider starts: open eyes, everything else at rest. */
const rest = (name: string, [low, high]: readonly [number, number]): number => Math.min(high, Math.max(low, name.startsWith('eyeOpen') ? 1 : 0));

/**
 * One moving character to look at closely: framing and zoom, backdrop, pausing and speed, where it looks, a picture
 * of it, full screen; beside it its moods, its pose, and what to do with it (`use`).
 */
export function MotionViewer({ characterId, name, use }: { characterId: string; name: string; use: ReactNode }) {
  const { t } = useI18n();
  const wrap = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null), playback = useRef<MotionPlayback>({ paused: false, speed: 1 });
  const camera = useRef<MotionCamera>(WHOLE);
  const [zoom, setZoom] = useState(1), [framing, setFraming] = useState<MotionFraming | null>('full');
  const [paused, setPaused] = useState(false), [speed, setSpeed] = useState(1), [gaze, setGaze] = useState<Gaze>('follow');
  const [backdrop, setBackdrop] = useState(keptBackdrop), [tab, setTab] = useState<Tab>('moods');
  const [mood, setMood] = useState('calm'), [held, setHeld] = useState<Record<string, number>>({}), [dot, setDot] = useState({ x: 0.5, y: 0.5 });

  const place = useCallback((actor: MotionActor | null, next?: MotionCamera) => {
    if (next) camera.current = next;
    if (!actor) return;
    showCamera(actor, camera.current);
    setZoom(camera.current.zoom);
    if (playback.current.paused) actor.update(1e-4);
  }, []);
  const { state, actor } = useMotionActor(characterId, host, playback, a => place(a));
  const canFrame = Boolean(actor?.frame);

  useEffect(() => { playback.current = { paused, speed }; }, [paused, speed]);
  useEffect(() => { keepBackdrop(backdrop); }, [backdrop]);
  useEffect(() => { setMood('calm'); setHeld({}); setGaze('follow'); camera.current = WHOLE; setFraming('full'); }, [characterId]);

  const frameTo = (next: MotionFraming): void => {
    if (!actor) return;
    setFraming(next);
    place(actor, framed(next, actor.canvas.width, actor.canvas.height));
  };
  const zoomBy = (factor: number, px?: number, py?: number): void => {
    if (!actor) return;
    const { width, height } = actor.canvas;
    setFraming(null);
    place(actor, zoomAt(camera.current, factor, px ?? width / 2, py ?? height / 2, width, height));
  };

  // the wheel zooms; React's own wheel listener cannot stop the page from scrolling
  useEffect(() => {
    const box = host.current;
    if (!box || !actor?.frame) return;
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = box.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, (event.clientX - rect.left) * actor.canvas.width / rect.width, (event.clientY - rect.top) * actor.canvas.height / rect.height);
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  });

  const drag = useRef<{ x: number; y: number; camera: MotionCamera } | null>(null);
  const toCanvas = (event: PointerEvent<HTMLElement>): { x: number; y: number; nx: number; ny: number } | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height || !actor) return null;
    const nx = (event.clientX - rect.left) / rect.width, ny = (event.clientY - rect.top) / rect.height;
    return { x: nx * actor.canvas.width, y: ny * actor.canvas.height, nx, ny };
  };
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    const at = toCanvas(event);
    if (!at || !canFrame || event.button !== 0) return;
    drag.current = { x: at.x, y: at.y, camera: camera.current };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const at = toCanvas(event);
    if (!at || !actor) return;
    if (drag.current) {
      setFraming(null);
      place(actor, panBy(drag.current.camera, at.x - drag.current.x, at.y - drag.current.y, actor.canvas.width, actor.canvas.height));
    } else if (gaze === 'follow') actor.lookAt(...gazeAt(camera.current, at.x, at.y, actor.canvas.width, actor.canvas.height));
  };
  const up = (): void => { drag.current = null; };

  const lookAs = (next: Gaze): void => {
    setGaze(next);
    if (next === 'camera') actor?.lookAt(0, 0);
    if (next === 'free' || next === 'follow') actor?.lookAway?.();
    if (next !== 'pad') setDot({ x: 0.5, y: 0.5 });
  };
  const aim = (event: PointerEvent<HTMLDivElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)), y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    setDot({ x, y });
    setGaze('pad');
    // the pad is the character's view: its top is up, as the player's y grows downwards
    actor?.lookAt(x * 2 - 1, y * 2 - 1);
  };

  const hold = (key: string, value: number): void => {
    actor?.set?.({ [key]: value });
    setHeld(all => ({ ...all, [key]: value }));
    if (paused) actor?.update(1e-4);
  };
  const letGo = (): void => { actor?.release?.(); setHeld({}); lookAs('follow'); };

  const picture = (): void => {
    actor?.canvas.toBlob(blob => {
      if (!blob) return;
      const link = document.createElement('a'), url = URL.createObjectURL(blob);
      link.href = url;
      link.download = `${name}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  };
  const fullScreen = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void wrap.current?.requestFullscreen?.();
  };

  const moods = actor?.moods ?? Object.keys(MOOD_NAMES);
  const pose = actor?.params && actor.set ? POSE.filter(([key]) => actor.params![key]) : [];
  const shown = state === 'shown';
  const backdropClass = styles[`backdrop_${backdrop.kind}`] ?? '';

  return <div className={styles.detail}>
    <div ref={wrap} className={`${styles.viewer} ${backdropClass}`} style={backdrop.kind === 'color' ? { background: backdrop.color } : undefined} data-backdrop={backdrop.kind}>
      <div ref={host} className={styles.stage} role="img" aria-label={name} data-testid="motion-stage" data-state={state}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => frameTo('full')}
        onPointerLeave={() => { if (gaze === 'follow') actor?.lookAway?.(); }}>
        {state === 'loading' && <p className={styles.stageNote} aria-busy="true">{t('motion.loading')}</p>}
        {state === 'failed' && <p className={styles.stageNote} role="status">{t('motion.cannotPlay')}</p>}
      </div>
      {shown && <>
        {canFrame && <div className={`${styles.toolbar} ${styles.toolbarStart}`} role="toolbar" aria-label={t('motion.view.label')}>
          <div className={styles.toggles}>
            {MOTION_FRAMINGS.map(f => <button key={f} type="button" className={styles.toggle} aria-pressed={framing === f} onClick={() => frameTo(f)} data-testid={`motion-frame-${f}`}>{t(FRAMING_NAMES[f])}</button>)}
          </div>
          <button type="button" className={styles.tool} aria-label={t('motion.view.zoomOut')} onClick={() => zoomBy(1 / 1.2)}><Icon name="minus" size={14} /></button>
          <span className={styles.zoom} data-testid="motion-zoom">{Math.round(zoom * 100)}%</span>
          <button type="button" className={styles.tool} aria-label={t('motion.view.zoomIn')} onClick={() => zoomBy(1.2)}><Icon name="plus" size={14} /></button>
        </div>}
        <div className={`${styles.toolbar} ${styles.toolbarEnd}`} role="group" aria-label={t('motion.bg.label')}>
          <span className={styles.toolLabel}>{t('motion.bg.label')}</span>
          {BACKDROPS.map(([kind, label]) => <button key={kind} type="button" className={`${styles.swatch} ${styles[`swatch_${kind}`] ?? ''}`} aria-label={t(label)} title={t(label)} aria-pressed={backdrop.kind === kind}
            onClick={() => setBackdrop(b => ({ ...b, kind }))} data-testid={`motion-bg-${kind}`} />)}
          <label className={`${styles.swatch} ${styles.swatch_color}`} title={t('motion.bg.color')} data-on={backdrop.kind === 'color' ? 'true' : undefined}>
            <input type="color" value={backdrop.color} aria-label={t('motion.bg.color')} onChange={e => setBackdrop({ kind: 'color', color: e.target.value })} onClick={() => setBackdrop(b => ({ ...b, kind: 'color' }))} />
          </label>
        </div>
        <div className={`${styles.toolbar} ${styles.toolbarBottom}`} role="toolbar" aria-label={t('motion.play.label')}>
          <button type="button" className={styles.tool} onClick={() => setPaused(p => !p)} aria-pressed={paused} data-testid="motion-pause">
            <Icon name={paused ? 'play' : 'pause'} size={14} /> {paused ? t('motion.play.play') : t('motion.play.pause')}
          </button>
          <div className={styles.toggles} role="group" aria-label={t('motion.play.speed')}>
            {SPEEDS.map(s => <button key={s} type="button" className={styles.toggle} aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s}×</button>)}
          </div>
          <span className={styles.toolSep} />
          <span className={styles.toolLabel}>{t('motion.gaze.label')}</span>
          <div className={styles.toggles} role="group" aria-label={t('motion.gaze.label')}>
            {GAZES.map(([g, label]) => <button key={g} type="button" className={styles.toggle} aria-pressed={gaze === g} onClick={() => lookAs(g)} data-testid={`motion-gaze-${g}`}>{t(label)}</button>)}
          </div>
          <span className={styles.toolSep} />
          <button type="button" className={styles.tool} onClick={picture} aria-label={t('motion.play.picture')} title={t('motion.play.picture')} data-testid="motion-picture"><Icon name="image" size={15} /></button>
          <button type="button" className={styles.tool} onClick={fullScreen} aria-label={t('motion.play.fullScreen')} title={t('motion.play.fullScreen')}><Icon name="maximize" size={15} /></button>
        </div>
        {canFrame && <p className={styles.stageHint}>{t('motion.view.hint')}</p>}
      </>}
    </div>
    <aside className={styles.panel}>
      <SegmentedTabs className={styles.tabs} label={t('motion.tabs.label')} value={tab} onValueChange={v => setTab(v as Tab)}
        items={[{ value: 'moods', label: t('motion.tabs.moods') }, { value: 'pose', label: t('motion.tabs.pose') }, { value: 'use', label: t('motion.tabs.use') }]} />
      {tab === 'moods' && <div className={styles.tabBody}>
        <h3>{t('motion.tabs.moods')}</h3>
        <div className={styles.moods}>
          {moods.map(m => <button key={m} type="button" className={styles.mood} aria-pressed={mood === m} disabled={!shown} onClick={() => setMood(actor?.mood(m) ?? m)}>
            {MOOD_NAMES[m] ? t(MOOD_NAMES[m]) : m}
          </button>)}
        </div>
        <h3>{t('motion.talk')}</h3>
        <div className={styles.row}>
          <Button size="sm" variant="secondary" disabled={!shown} onClick={() => actor?.talk(1.5)} data-testid="motion-talk">{t('motion.talkShort')}</Button>
          <Button size="sm" variant="secondary" disabled={!shown} onClick={() => actor?.talk(5)}>{t('motion.talkLong')}</Button>
        </div>
      </div>}
      {tab === 'pose' && <div className={styles.tabBody}>
        <h3>{t('motion.pose.where')}</h3>
        <div className={styles.pad} role="slider" aria-label={t('motion.pose.where')} aria-valuetext={`${Math.round(dot.x * 100)}%, ${Math.round(dot.y * 100)}%`} tabIndex={0}
          onPointerDown={e => { e.currentTarget.setPointerCapture?.(e.pointerId); aim(e); }} onPointerMove={e => { if (e.buttons) aim(e); }}>
          <span className={styles.padDot} style={{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%` }} />
        </div>
        {pose.length > 0 && <>
          <h3>{t('motion.pose.fine')}</h3>
          <p className={styles.hint}>{t('motion.pose.fineHint')}</p>
          {pose.map(([key, label]) => {
            const range = actor!.params![key]!, value = held[key] ?? rest(key, range);
            return <label key={key} className={styles.slider} data-held={key in held ? 'true' : undefined}>
              <span>{t(label)}</span>
              <input type="range" min={range[0]} max={range[1]} step={(range[1] - range[0]) / 100} value={value} onChange={e => hold(key, Number(e.target.value))} />
            </label>;
          })}
        </>}
        <Button size="sm" variant="secondary" className={styles.wide} onClick={letGo} disabled={!shown}>{t('motion.pose.letGo')}</Button>
      </div>}
      {tab === 'use' && <div className={styles.tabBody}>{use}</div>}
    </aside>
  </div>;
}
