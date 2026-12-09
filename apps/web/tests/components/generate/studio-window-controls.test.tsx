// @vitest-environment jsdom
// The dark studio pages (生成, 角色; 动态角色 and 工具 went light on 2026-12-10) sat under the Windows
// minimise / maximise / close buttons: the glyphs were drawn in the light app's
// dark ink, almost invisible on the dark ground, and the header's right-hand
// controls (the balance) ran underneath them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const setWindowControlsGround = vi.hoisted(() => vi.fn());
const host = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@openpixo/host', () => ({ getOpenPixoHost: () => host.current }));

import { useDarkWindowControls } from '../../../src/components/generate/useDarkWindowControls';

// Vitest runs from apps/web; jsdom gives import.meta.url an http scheme.
const components = join(process.cwd(), 'src', 'components');
const source = (path: string) => readFileSync(join(components, path), 'utf8');

afterEach(() => {
  cleanup();
  setWindowControlsGround.mockReset();
  host.current = null;
});

describe('studio pages and the Windows caption buttons', () => {
  it('asks the host for light glyphs while a dark page is open, and gives them back after the last one', () => {
    host.current = { appearance: { setTheme: vi.fn(), setWindowControlsGround } };
    const first = renderHook(() => useDarkWindowControls());
    const second = renderHook(() => useDarkWindowControls());
    expect(setWindowControlsGround.mock.calls).toEqual([['dark']]);
    first.unmount();
    expect(setWindowControlsGround.mock.calls).toEqual([['dark']]);
    second.unmount();
    expect(setWindowControlsGround.mock.calls).toEqual([['dark'], ['light']]);
  });

  it('does nothing in a browser or on a host without the call', () => {
    renderHook(() => useDarkWindowControls()).unmount();
    host.current = { appearance: { setTheme: vi.fn() } };
    renderHook(() => useDarkWindowControls()).unmount();
    expect(setWindowControlsGround).not.toHaveBeenCalled();
  });

  it('calls the hook on every dark studio page, and not on the light ones', () => {
    for (const page of ['generate/GeneratePage.tsx', 'characters/CharactersPage.tsx']) {
      expect(source(page), page).toMatch(/\n\s*useDarkWindowControls\(\);/);
    }
    for (const page of ['motion/MotionPage.tsx', 'tools/ToolsPage.tsx']) {
      expect(source(page), page).not.toMatch(/useDarkWindowControls/);
    }
  });

  it('keeps each studio header clear of the caption buttons', () => {
    const generate = source('generate/GeneratePage.module.css');
    expect(generate).toMatch(/padding-right: calc\(clamp\(16px, 2\.4vw, 32px\) \+ var\(--pixo-window-controls-inset, 0px\)\);/);
    expect(generate).toMatch(/@media \(max-width: 760px\) \{ \.header \{[^}]*var\(--pixo-window-controls-inset, 0px\)/);
    for (const sheet of ['characters/Characters.module.css', 'motion/Motion.module.css']) {
      expect(source(sheet), sheet).toMatch(/\.header, \.detailHeader \{[^}]*padding-right: var\(--pixo-window-controls-inset, 0px\);/);
    }
  });
});
