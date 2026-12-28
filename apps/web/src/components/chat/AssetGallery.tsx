/**
 * 这一轮生成的图片、音频、视频,直接摆在消息里 —— 不收进执行记录,不随执行记录收起。
 *
 * 数据源与检测规则在 `runtime/chat/turn-assets.ts`(只收已经出来的文件);这里只管画。
 * 音频是可以拖动的波形(`AudioArtifact`),视频是内联播放器(`VideoArtifact`)。图片:
 *
 *   · 一张图:一格大一点的预览;多张:紧凑的方格网格。
 *   · 底是棋盘格 —— 透明的立绘 / sprite 一眼看得出哪里是透明的(不透明的贴图盖住它)。
 *   · 小图(≤256px,像素画)按最近邻放大,不糊。
 *   · sprite:有帧信息就在格子里循环播放,角上标「N 帧」。帧信息只认 daemon 资产索引的
 *     结论(`/assets/info` 的 `semantics`:Aseprite / TexturePacker JSON、引擎侧车、
 *     用户在资产面板里设的网格),没有声明时只认「≥3 个正方形格子的横条 / 竖条」这一种
 *     几何 —— 两格的宽图更可能是一张横幅,不去猜。
 *   · 点一格:大图浮层(棋盘底、sprite 可暂停、左右键翻页),里面有「在文件中打开」与「下载」。
 *
 * 卡面读这一轮的**快照**(有就用,`artifactRefs` 的 ready 快照),打开永远去工作区最新那份 ——
 * 和产物卡同一条裁决(`runtime/chat/artifact-refs.ts`)。
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import type { AssetFrame, ProjectAsset } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { fetchAssetInfo } from '../../providers/project-assets';
import type { TurnAsset } from '../../runtime/chat/turn-assets';
import { detectFrameGrid, spriteFrames } from '../assets/frame-grid';
import { Icon } from '../Icon';
import { ImageLightbox, type LightboxImageItem } from '../image-viewer/ImageLightbox';
import { sendImageItemToChat } from '../image-viewer/send-image-to-chat';
import { AudioArtifact } from './AudioArtifact';
import { VideoArtifact } from './VideoArtifact';
import { Model3dViewer } from '../Model3dViewer';
import { useContextMenu } from '../context-menu/ContextMenu';
import { projectFileMenuEntries } from '../context-menu/file-actions';
import styles from './AssetGallery.module.css';

export interface AssetGalleryProps {
  assets: readonly TurnAsset[];
  projectId: string;
  /** 卡面用的地址:有当轮快照给快照,没有给工作区当前文件 */
  imageSrc: (path: string) => string;
  /** 在右侧工作区打开(永远是最新那份) */
  onOpenFile?: ((name: string) => void) | undefined;
  /** 这一轮还在做:只摆最新一排,不把正在说的话推走 */
  live?: boolean | undefined;
}

/** 一轮写出几百张切图时,消息里只摆够认出这轮干了什么的那些;其余在改动和文件视图里 */
const MAX_IMAGES = 24;
/** 还在做的时候给最新的一排(堕天,2026-12-29:前 24 张占满聊天十几分钟不变,新图和新话都看不到) */
const LIVE_IMAGES = 4;
const MAX_VIDEOS = 4;
/** 声音是一行行的播放器,摆多了会把这一轮说的话推走:先给几个,其余点开再看 */
const FIRST_AUDIOS = 3;
const MAX_MODELS = 4;

/** 游戏常把同一个声音存成 .ogg 和 .mp3 两份,这里只听一次 */
function eachSoundOnce(sounds: readonly TurnAsset[]): TurnAsset[] {
  const heard = new Set<string>();
  return sounds.filter((asset) => {
    const name = baseName(asset.path).replace(/\.[^.]+$/, '').toLowerCase();
    return !heard.has(name) && Boolean(heard.add(name));
  });
}

interface ImageSeries { first: TurnAsset; count: number }

/**
 * 一轮切出来的几百帧，按「同一个文件夹、去掉末尾编号后同名」收成一组，每组只摆第一张，各文件夹轮着来。
 * 堕天，2026-12-29：用户批了 180 张，聊天里写「本轮生成 · 1841」，摆出来的 24 张全是同一个骷髅弓手的帧。
 */
function imageSeries(images: readonly TurnAsset[]): ImageSeries[] {
  const series = new Map<string, ImageSeries>();
  for (const image of images) {
    const key = image.path.replace(/(?:[-_ ]?\d+)+(?=\.[^./]+$)/, '');
    const known = series.get(key);
    if (known) known.count += 1;
    else series.set(key, { first: image, count: 1 });
  }
  const folders = new Map<string, ImageSeries[]>();
  for (const one of series.values()) {
    const folder = one.first.path.slice(0, one.first.path.lastIndexOf('/') + 1);
    folders.set(folder, [...(folders.get(folder) ?? []), one]);
  }
  const rows = [...folders.values()], longest = Math.max(0, ...rows.map((row) => row.length));
  return Array.from({ length: longest }, (_, at) => rows.flatMap((row) => row[at] ?? [])).flat();
}

export function AssetGallery({ assets, projectId, imageSrc, onOpenFile, live }: AssetGalleryProps): ReactElement | null {
  const t = useT();
  // 按路径记,不按序号:还在做的时候,新图会把这一排往前推
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [allAudios, setAllAudios] = useState(false);
  const contextMenu = useContextMenu();
  if (assets.length === 0) return null;
  const allImages = assets.filter((asset) => asset.kind === 'image');
  // 收了组还摆得满才收：三十张编了号的卡面不该变成一格
  const grouped = imageSeries(allImages);
  const series = grouped.length >= MAX_IMAGES ? grouped : allImages.map((first) => ({ first, count: 1 }));
  const images = live ? allImages.slice(-LIVE_IMAGES).map((first) => ({ first, count: 1 })) : series.slice(0, MAX_IMAGES);
  const openIndex = allImages.findIndex((asset) => asset.path === openPath);
  const videos = assets.filter((asset) => asset.kind === 'video').slice(0, MAX_VIDEOS);
  const sounds = eachSoundOnce(assets.filter((asset) => asset.kind === 'audio'));
  const audios = allAudios ? sounds : sounds.slice(0, FIRST_AUDIOS);
  const repeated = assets.filter((asset) => asset.kind === 'audio').length - sounds.length;
  const models = assets.filter((asset) => asset.kind === 'model3d').slice(0, MAX_MODELS);
  const total = assets.length - allImages.length - repeated + series.length;
  const hidden = total - images.length - videos.length - sounds.length - models.length;
  const single = images.length === 1;
  const download = (path: string) => downloadFile(imageSrc(path), baseName(path));
  // One handler for every item: each one marks itself with its path and kind.
  const onContextMenu = (event: ReactMouseEvent) => {
    const item = (event.target as Element | null)?.closest<HTMLElement>('[data-context-path]');
    const path = item?.dataset.contextPath;
    if (!path) return;
    contextMenu.openAt(event, baseName(path), projectFileMenuEntries({
      projectId,
      path,
      url: imageSrc(path),
      image: item.dataset.contextKind === 'image',
      onOpen: onOpenFile ? () => onOpenFile(path) : undefined,
      t,
      notify: contextMenu.notify,
    }));
  };
  return (
    <section className={styles.gallery} data-testid="chat-asset-gallery" aria-label={t('chat.assets.title', { count: total })}
      onContextMenu={onContextMenu}>
      <div className={styles.head}>{t('chat.assets.title', { count: total })}</div>
      {images.length > 0 ? (
        <div className={single ? styles.single : styles.grid}>
          {images.map(({ first: asset, count }) => (
            <AssetTile
              key={asset.path}
              asset={asset}
              count={count}
              projectId={projectId}
              src={imageSrc(asset.path)}
              large={single}
              onOpen={() => setOpenPath(asset.path)}
            />
          ))}
        </div>
      ) : null}
      {videos.map((asset) => (
        <div key={asset.path} className={styles.contextItem} data-context-path={asset.path} data-context-kind="video">
        <VideoArtifact
          src={imageSrc(asset.path)}
          name={asset.path}
          onOpenFile={onOpenFile ? () => onOpenFile(asset.path) : undefined}
          onDownload={() => download(asset.path)}
        />
        </div>
      ))}
      {audios.map((asset) => (
        <div key={asset.path} className={styles.contextItem} data-context-path={asset.path} data-context-kind="audio">
        <AudioArtifact
          src={imageSrc(asset.path)}
          name={asset.path}
          onOpenFile={onOpenFile ? () => onOpenFile(asset.path) : undefined}
          onDownload={() => download(asset.path)}
        />
        </div>
      ))}
      {audios.length < sounds.length ? (
        <button type="button" className={styles.more} onClick={() => setAllAudios(true)}>
          {t('chat.assets.moreSounds', { count: sounds.length - audios.length })}
        </button>
      ) : null}
      {models.map((asset) => (
        <div key={asset.path} className={styles.contextItem} data-context-path={asset.path} data-context-kind="model3d">
          <Model3dViewer src={imageSrc(asset.path)} name={asset.path} height={280}
            onOpen={onOpenFile ? () => onOpenFile(asset.path) : undefined} />
        </div>
      ))}
      {hidden > 0 ? <div className={styles.head}>{t('chat.assets.more', { count: hidden })}</div> : null}
      {openIndex >= 0 ? (
        <AssetViewer
          assets={allImages}
          index={openIndex}
          projectId={projectId}
          imageSrc={imageSrc}
          onIndex={(index) => setOpenPath(allImages[index]?.path ?? null)}
          onClose={() => setOpenPath(null)}
          onOpenFile={onOpenFile}
        />
      ) : null}
      {contextMenu.menu}
    </section>
  );
}

/* ── 单格 ───────────────────────────────────────────────────── */

function baseName(path: string): string {
  return path.split('/').pop() ?? path;
}

function downloadFile(src: string, name: string): void {
  const link = document.createElement('a');
  link.href = src;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

interface Natural { width: number; height: number }

function AssetTile({ asset, count, projectId, src, large, onOpen }: {
  asset: TurnAsset;
  /** 这一格代表几张图 */
  count: number;
  projectId: string;
  src: string;
  large: boolean;
  onOpen: () => void;
}): ReactElement {
  const t = useT();
  const [natural, setNatural] = useState<Natural | null>(null);
  const [broken, setBroken] = useState(false);
  const frames = useSpriteFrames(projectId, asset.path, natural);
  const ref = useRef<HTMLButtonElement>(null);
  const visible = useInView(ref);
  const frame = useFrameClock(frames, visible && !prefersReducedMotion());
  const name = baseName(asset.path);
  return (
    <button
      ref={ref}
      type="button"
      className={`${styles.tile} ${large ? styles.large : ''}`}
      data-testid={`chat-asset-${asset.path}`}
      data-context-path={asset.path}
      data-context-kind="image"
      data-sprite={frames ? 'true' : undefined}
      data-failed={broken ? 'true' : undefined}
      aria-label={broken ? t('chat.assets.missing', { name }) : t('chat.assets.open', { name })}
      title={name}
      /* 一张加载不出来的图,没有大图可看 */
      disabled={broken}
      onClick={onOpen}
    >
      <span className={styles.checker} aria-hidden hidden={broken} />
      {broken ? (
        <span className={styles.missing}>
          <Icon name="file" size={16} />
          <span className={styles.missingName}>{name}</span>
          <span>{t('chat.assets.missingShort')}</span>
        </span>
      ) : null}
      {frames && natural ? (
        <SpriteFrame src={src} natural={natural} frame={frames[frame]!} />
      ) : null}
      {/* 原图一直挂着:量尺寸靠它,sprite 播放时把它藏起来(不卸载,免得重新加载) */}
      <img
        className={`${styles.media} ${natural && isPixelArt(natural) ? styles.pixel : ''}`}
        src={src}
        alt=""
        loading="lazy"
        hidden={Boolean(frames && natural) || broken}
        onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        onError={() => setBroken(true)}
      />
      {frames ? <span className={styles.badge}>{t('chat.assets.frames', { count: frames.length })}</span>
        : count > 1 ? <span className={styles.badge}>{t('chat.assets.series', { count })}</span> : null}
    </button>
  );
}

function SpriteFrame({ src, natural, frame, className }: {
  src: string;
  natural: Natural;
  frame: AssetFrame;
  className?: string;
}): ReactElement {
  return (
    <svg
      className={`${styles.media} ${styles.pixel} ${className ?? ''}`}
      viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
    >
      <image href={src} width={natural.width} height={natural.height} />
    </svg>
  );
}

/** 像素画(两边都不超过 256px)放大时走最近邻,和资产面板 `isPixelAsset` 同一条线 */
function isPixelArt(natural: Natural): boolean {
  return Math.max(natural.width, natural.height) <= 256;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/* ── sprite 帧 ───────────────────────────────────────────────── */

/**
 * 这张图能不能当 sprite 播。返回帧表,不能播返回 null。
 *
 * 先看几何能不能是一条帧带(避免对每张图都打一次索引请求),再问资产索引要声明:
 *   · 索引里有声明的帧(JSON / 引擎侧车)或用户设过网格 → 用它;
 *   · 没有声明,只认「≥3 个正方形格子」的横条 / 竖条(`detectFrameGrid` 的几何推断)。
 */
export function galleryFrames(asset: Pick<ProjectAsset, 'width' | 'height' | 'semantics'>): AssetFrame[] | null {
  const frames = spriteFrames(asset);
  if (frames.length < 2) return null;
  const declared = asset.semantics.some((semantic) => semantic.frames?.length || semantic.grid);
  if (declared) return frames;
  const grid = detectFrameGrid(asset);
  return grid && grid.source === 'dimensions' && grid.cols * grid.rows >= 3 ? frames : null;
}

function mightBeSheet(natural: Natural): boolean {
  const { width, height } = natural;
  if (!width || !height || width === height) return false;
  const long = Math.max(width, height), short = Math.min(width, height);
  return long % short === 0 || long / short >= 2;
}

function useSpriteFrames(projectId: string, path: string, natural: Natural | null): AssetFrame[] | null {
  const [frames, setFrames] = useState<AssetFrame[] | null>(null);
  const probe = natural != null && mightBeSheet(natural);
  useEffect(() => {
    setFrames(null);
    if (!probe || typeof fetch !== 'function') return undefined;
    const controller = new AbortController();
    fetchAssetInfo(projectId, path, controller.signal)
      .then((asset) => { if (!controller.signal.aborted) setFrames(galleryFrames(asset)); })
      .catch(() => { /* 帧信息是锦上添花,拿不到就当一张普通图 */ });
    return () => controller.abort();
  }, [projectId, path, probe]);
  return frames;
}

/** 循环播放;每帧自己的时长优先,没有就 10fps */
function useFrameClock(frames: AssetFrame[] | null, playing: boolean): number {
  const [index, setIndex] = useState(0);
  const count = frames?.length ?? 0;
  useEffect(() => { setIndex(0); }, [frames]);
  useEffect(() => {
    if (!playing || count < 2) return undefined;
    const duration = frames?.[index % count]?.durationMs;
    const delay = typeof duration === 'number' && duration > 0 ? duration : 100;
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % count), delay);
    return () => window.clearTimeout(timer);
  }, [playing, frames, index, count]);
  return count ? index % count : 0;
}

/** 滚出视口的格子不跑帧 —— 一条长会话里可能挂着几十张 sprite */
function useInView(ref: { current: Element | null }): boolean {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => setInView(entries.some((entry) => entry.isIntersecting)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return inView;
}

/* ── 大图浮层 ───────────────────────────────────────────────── */

function AssetViewer({ assets, index, projectId, imageSrc, onIndex, onClose, onOpenFile }: {
  assets: readonly TurnAsset[];
  index: number;
  projectId: string;
  imageSrc: (path: string) => string;
  onIndex: (index: number) => void;
  onClose: () => void;
  onOpenFile?: ((name: string) => void) | undefined;
}): ReactElement {
  const asset = assets[index]!;
  const src = imageSrc(asset.path);
  const [natural, setNatural] = useState<Natural | null>(null);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const frames = useSpriteFrames(projectId, asset.path, natural);
  const frame = useFrameClock(frames, playing);

  useEffect(() => {
    setNatural(null);
  }, [asset.path]);

  const items = useMemo<LightboxImageItem[]>(() => assets.map((entry, entryIndex) => {
    const entrySrc = imageSrc(entry.path);
    const active = entryIndex === index;
    return {
      key: entry.path,
      src: entrySrc,
      title: baseName(entry.path),
      alt: entry.path,
      projectId,
      projectPath: entry.path,
      downloadUrl: entrySrc,
      downloadName: baseName(entry.path),
      ...(active && frames && natural ? {
        sprite: {
          frameCount: frames.length,
          playing,
          onTogglePlay: () => setPlaying((value) => !value),
          stage: <SpriteFrame src={src} natural={natural} frame={frames[frame]!} className={styles.spriteStage} />,
        },
      } : {}),
    };
  }), [assets, imageSrc, index, projectId, frames, natural, playing, src, frame]);

  return (
    <ImageLightbox
      items={items}
      index={index}
      onIndex={onIndex}
      onClose={onClose}
      testId="chat-asset-viewer"
      onOpenFile={onOpenFile}
      onNaturalSize={setNatural}
      defaultSpriteView="sprite"
      onSendToChat={({ item, prompt }) => sendImageItemToChat({ item, prompt, projectId })}
    />
  );
}
