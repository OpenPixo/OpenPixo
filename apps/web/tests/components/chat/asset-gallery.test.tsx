// @vitest-environment jsdom
/**
 * 消息里那排本轮生成的图片(`chat/AssetGallery`),以及它在 `AssistantMessage` 里的位置:
 * 不收进执行记录、重开会话一样出现、和产物卡不重复。
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PersistedAgentEvent, ProjectAsset } from '@openpixo/contracts';
import { AssistantMessage } from '../../../src/components/AssistantMessage';
import { AssetGallery, galleryFrames } from '../../../src/components/chat/AssetGallery';
import { STAGE_ATTACHMENT_EVENT, type StageAttachmentEventDetail } from '../../../src/runtime/chat/project-file-reference';
import type { ChatMessage, ProjectFile } from '../../../src/types';

beforeAll(() => {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      removeItem: (key: string) => store.delete(key),
      setItem: (key: string, value: string) => store.set(key, value),
    },
  });
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const src = (path: string) => `/raw/${path}`;

describe('AssetGallery', () => {
  it('renders one tile per image and opens the viewer on click', () => {
    const onOpenFile = vi.fn();
    render(
      <AssetGallery
        assets={[{ path: 'assets/hero.png', source: 'media', kind: 'image' }, { path: 'assets/coin.png', source: 'media', kind: 'image' }]}
        projectId="p1"
        imageSrc={src}
        onOpenFile={onOpenFile}
      />,
    );
    const gallery = screen.getByTestId('chat-asset-gallery');
    expect(within(gallery).getAllByRole('button')).toHaveLength(2);
    expect(screen.getByTestId('chat-asset-assets/hero.png').querySelector('img')?.getAttribute('src')).toBe('/raw/assets/hero.png');

    fireEvent.click(screen.getByTestId('chat-asset-assets/coin.png'));
    const viewer = screen.getByRole('dialog');
    expect(within(viewer).getByText('coin.png')).toBeTruthy();
    expect(within(viewer).getByText(/2 of 2/)).toBeTruthy();

    fireEvent.click(within(viewer).getByRole('button', { name: 'Previous image' }));
    expect(within(viewer).getByText('hero.png')).toBeTruthy();

    fireEvent.click(within(viewer).getByRole('button', { name: 'Open in files' }));
    expect(onOpenFile).toHaveBeenCalledWith('assets/hero.png');
  });

  // 堕天, 2026-12-29: the first 24 of 100 pictures filled the chat for a quarter of an hour. What the agent
  // said stood above them, and nothing new was ever seen.
  it('shows the newest row while the turn runs and the whole set once it is done', () => {
    const assets = Array.from({ length: 30 }, (_, n) => ({ path: `art/p${n + 1}.png`, source: 'media' as const, kind: 'image' as const }));
    const gallery = (count: number, live: boolean) => <AssetGallery assets={assets.slice(0, count)} projectId="p1" imageSrc={src} live={live} />;
    const shown = () => within(screen.getByTestId('chat-asset-gallery')).getAllByRole('button').map(tile => tile.getAttribute('title'));
    const { rerender } = render(gallery(29, true));
    expect(shown()).toEqual(['p26.png', 'p27.png', 'p28.png', 'p29.png']);
    expect(screen.getByText('25 more in Changes and Files')).toBeTruthy();
    // The open picture stays the one that was clicked while new ones arrive, and all can be paged through.
    fireEvent.click(screen.getByTestId('chat-asset-art/p26.png'));
    rerender(gallery(30, true));
    expect(within(screen.getByRole('dialog')).getByText('p26.png')).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByText(/26 of 30/)).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close viewer' }));
    rerender(gallery(30, false));
    expect(shown()).toHaveLength(24);
  });

  // 堕天, 2026-12-29: the user approved 180 pictures and the chat said 1841, over 24 frames of one archer.
  it('counts a cut animation as one and shows something of every folder', () => {
    const image = (path: string) => ({ path, source: 'checkpoint' as const, kind: 'image' as const });
    const frames = ['archer', 'hakon'].flatMap(actor => Array.from({ length: 12 }, (_, move) =>
      Array.from({ length: 16 }, (_, frame) => image(`art/${actor}/move${String.fromCharCode(97 + move)}-1-${frame + 1}.png`))).flat());
    render(<AssetGallery assets={[...frames, image('art/ui/panel.png'), image('art/ui/button.png')]} projectId="p1" imageSrc={src} />);
    const tiles = within(screen.getByTestId('chat-asset-gallery')).getAllByRole('button');
    expect(tiles.slice(0, 4).map(tile => tile.dataset.contextPath)).toEqual(['art/archer/movea-1-1.png', 'art/hakon/movea-1-1.png', 'art/ui/panel.png', 'art/archer/moveb-1-1.png']);
    expect(tiles[0]!.textContent).toBe('16 pictures');
    expect(tiles[2]!.textContent).toBe('');
    expect(screen.getByText('Assets from this turn · 26')).toBeTruthy();
    expect(screen.getByText('2 more in Changes and Files')).toBeTruthy();
    // The viewer still pages through every frame.
    fireEvent.click(tiles[0]!);
    expect(within(screen.getByRole('dialog')).getByText(/1 of 386/)).toBeTruthy();
  });

  it('exposes full inspection tools and send-to-chat inside the AssetGallery lightbox', () => {
    const received: StageAttachmentEventDetail[] = [];
    const listener = (event: Event) => {
      event.preventDefault();
      received.push((event as CustomEvent<StageAttachmentEventDetail>).detail);
    };
    window.addEventListener(STAGE_ATTACHMENT_EVENT, listener);
    try {
      render(
        <AssetGallery
          assets={[{ path: 'assets/hero.png', source: 'media', kind: 'image' }]}
          projectId="p1"
          imageSrc={src}
        />,
      );
      fireEvent.click(screen.getByTestId('chat-asset-assets/hero.png'));
      const viewer = screen.getByTestId('chat-asset-viewer');
      expect(within(viewer).getByTestId('image-viewer-measure')).toBeTruthy();
      expect(within(viewer).getByTestId('image-viewer-channels')).toBeTruthy();
      expect(within(viewer).getByTestId('image-viewer-flip-h')).toBeTruthy();
      expect(within(viewer).getByTestId('image-viewer-rotate-cw')).toBeTruthy();

      fireEvent.change(within(viewer).getByTestId('image-lightbox-send-input'), {
        target: { value: 'Make the armor gold' },
      });
      fireEvent.submit(within(viewer).getByTestId('image-lightbox-send-form'));
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        prompt: 'Make the armor gold',
        revealChat: true,
        attachments: [{ path: 'assets/hero.png', name: 'hero.png', kind: 'image' }],
      });
    } finally {
      window.removeEventListener(STAGE_ATTACHMENT_EVENT, listener);
    }
  });

  it('renders nothing for an empty turn', () => {
    const { container } = render(<AssetGallery assets={[]} projectId="p1" imageSrc={src} />);
    expect(container.firstChild).toBeNull();
  });
});

describe('galleryFrames', () => {
  const asset = (width: number, height: number, semantics: ProjectAsset['semantics'] = []) => ({ width, height, semantics });

  it('plays declared frames (Aseprite / TexturePacker JSON) with their durations', () => {
    const frames = [0, 1, 2].map((i) => ({ x: i * 16, y: 0, width: 16, height: 16, durationMs: 90 }));
    expect(galleryFrames(asset(48, 16, [{ type: 'sprite-sheet', source: 'a.json', frames }]))).toEqual(frames);
  });

  it('plays a strip of three or more square cells without metadata', () => {
    expect(galleryFrames(asset(96, 32))?.length).toBe(3);
  });

  it('does not guess a two-cell banner is a sprite', () => {
    expect(galleryFrames(asset(64, 32))).toBeNull();
  });

  it('a plain square image is a picture, not a sprite', () => {
    expect(galleryFrames(asset(96, 96))).toBeNull();
  });
});

describe('AssistantMessage shows the images a turn generated', () => {
  const generate = 'pixo media generate --surface image --prompt a && pixo media generate --surface image --prompt b';
  const events: PersistedAgentEvent[] = [
    { kind: 'tool_use', id: 'g1', name: 'Bash', input: { command: generate } },
    {
      kind: 'tool_result',
      toolUseId: 'g1',
      isError: false,
      content: [
        JSON.stringify({ status: 'done', file: { name: 'assets/hero.png' } }),
        JSON.stringify({ status: 'done', file: { name: 'assets/grass.png' } }),
      ].join('\n'),
    },
    { kind: 'text', text: '生成好了。' },
  ];

  function produced(name: string): ProjectFile {
    return { name, path: name, type: 'file', size: 10, mtime: 1, kind: 'image', mime: 'image/png' } as ProjectFile;
  }

  function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: 'a1',
      role: 'assistant',
      content: '生成好了。',
      runStatus: 'succeeded',
      startedAt: 1,
      endedAt: 9,
      events,
      ...overrides,
    } as ChatMessage;
  }

  it('outside the (collapsed) execution record, restored from persisted events', () => {
    render(<AssistantMessage message={message()} streaming={false} projectId="p1" />);
    const gallery = screen.getByTestId('chat-asset-gallery');
    expect(within(gallery).getByTestId('chat-asset-assets/hero.png')).toBeTruthy();
    expect(within(gallery).getByTestId('chat-asset-assets/grass.png')).toBeTruthy();
  });

  it('reads the turn snapshot when the daemon captured one', () => {
    const snapshot = '/api/projects/p1/chat-artifact-snapshots/s1/content';
    const artifactRefs = [{ label: 'assets/hero.png', snapshotState: 'ready', displayPolicy: 'immutable_snapshot', snapshotUrl: snapshot }];
    render(<AssistantMessage message={message({ artifactRefs } as Partial<ChatMessage>)} streaming={false} projectId="p1" />);
    expect(screen.getByTestId('chat-asset-assets/hero.png').querySelector('img')?.getAttribute('src')).toBe(snapshot);
  });

  it('takes the shown images out of the artifact cards, and leaves the rest there', () => {
    render(
      <AssistantMessage
        message={message({ producedFiles: [produced('assets/hero.png'), produced('assets/other.png')] })}
        streaming={false}
        projectId="p1"
      />,
    );
    expect(screen.queryByTestId('artifact-card-assets/hero.png')).toBeNull();
    expect(screen.getByTestId('artifact-card-assets/other.png')).toBeTruthy();
  });

  it('opens inline markdown images in the full lightbox and sends AI edits to chat', () => {
    const received: StageAttachmentEventDetail[] = [];
    const listener = (event: Event) => {
      event.preventDefault();
      received.push((event as CustomEvent<StageAttachmentEventDetail>).detail);
    };
    window.addEventListener(STAGE_ATTACHMENT_EVENT, listener);
    try {
      render(
        <AssistantMessage
          message={message({
            events: [],
            content: 'Pick a style:\n\n![Style A](concept/style-1.png)\n![Style B](concept/style-2.png)',
          })}
          streaming={false}
          projectId="p1"
          projectFileNames={new Set(['concept/style-1.png', 'concept/style-2.png'])}
        />,
      );
      const triggers = screen.getAllByTestId('md-image-trigger');
      expect(triggers).toHaveLength(2);
      fireEvent.click(triggers[0]!);
      const viewer = screen.getByTestId('chat-inline-image-viewer');
      expect(within(viewer).getByText('Style A')).toBeTruthy();
      expect(within(viewer).getByTestId('image-viewer-measure')).toBeTruthy();
      expect(within(viewer).getByTestId('image-viewer-channels')).toBeTruthy();

      fireEvent.click(within(viewer).getByRole('button', { name: 'Next image' }));
      expect(within(viewer).getByText('Style B')).toBeTruthy();

      fireEvent.change(within(viewer).getByTestId('image-lightbox-send-input'), {
        target: { value: 'Add warmer lighting' },
      });
      fireEvent.submit(within(viewer).getByTestId('image-lightbox-send-form'));
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        prompt: 'Add warmer lighting',
        revealChat: true,
        attachments: [{ path: 'concept/style-2.png', name: 'style-2.png', kind: 'image' }],
      });
    } finally {
      window.removeEventListener(STAGE_ATTACHMENT_EVENT, listener);
    }
  });
});
