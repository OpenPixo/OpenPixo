import { useEffect } from 'react';
import { getOpenPixoHost } from '@openpixo/host';

let darkPages = 0;

/**
 * The dark studio pages (生成, 角色, 动态角色) run under the window's own
 * minimise / maximise / close buttons, which Windows draws in the light app's
 * dark ink. While one of these pages is open, ask the desktop host for light
 * glyphs; the last one to close hands them back. Browsers and older hosts have
 * no such call, so nothing happens there.
 */
export function useDarkWindowControls(): void {
  useEffect(() => {
    const appearance = getOpenPixoHost()?.appearance;
    if (!appearance?.setWindowControlsGround) return;
    darkPages += 1;
    if (darkPages === 1) appearance.setWindowControlsGround('dark');
    return () => {
      darkPages -= 1;
      if (darkPages === 0) appearance.setWindowControlsGround?.('light');
    };
  }, []);
}
