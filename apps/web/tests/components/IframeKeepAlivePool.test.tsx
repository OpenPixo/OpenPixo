// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IframeKeepAliveProvider, PooledIframe } from '../../src/components/IframeKeepAlivePool';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('pooled preview isolation', () => {
  it('sets restrictions and handlers before both attachment and navigation', () => {
    const observations: string[] = [];
    const observe = (frame: HTMLIFrameElement, event: string) => {
      observations.push([event, frame.getAttribute('sandbox'), frame.getAttribute('allow'), typeof frame.onload].join('|'));
    };
    const append = Node.prototype.appendChild;
    vi.spyOn(Node.prototype, 'appendChild').mockImplementation(function (this: Node, child) {
      if (child instanceof HTMLIFrameElement) observe(child, 'append');
      return append.call(this, child) as typeof child;
    });
    const set = Element.prototype.setAttribute;
    vi.spyOn(Element.prototype, 'setAttribute').mockImplementation(function (this: Element, name, value) {
      if (this instanceof HTMLIFrameElement && (name === 'src' || name === 'srcdoc')) observe(this, name);
      set.call(this, name, value);
    });
    render(<PooledIframe cacheKey="a" src="about:blank" srcDoc="<b>Fixture</b>"
      sandbox="allow-scripts" allow="gamepad" onLoad={() => {}} />);
    expect(observations).toEqual([
      'src|allow-scripts|gamepad|function',
      'srcdoc|allow-scripts|gamepad|function',
      'append|allow-scripts|gamepad|function',
    ]);
  });

  it('replaces active and parked frames when the policy changes', () => {
    const view = (policy?: string) => <IframeKeepAliveProvider>
      {policy && <PooledIframe cacheKey="a" src="about:blank" sandbox={policy} data-testid="frame" />}
    </IframeKeepAliveProvider>;
    const { rerender, getByTestId } = render(view('allow-scripts'));
    const first = getByTestId('frame');
    rerender(view('allow-scripts allow-same-origin'));
    const powered = getByTestId('frame');
    expect(powered).not.toBe(first);
    expect(first.isConnected).toBe(false);
    rerender(view());
    rerender(view('allow-scripts'));
    expect(getByTestId('frame')).not.toBe(powered);
    expect(powered.isConnected).toBe(false);
  });
});
