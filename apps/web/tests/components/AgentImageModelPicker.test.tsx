// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AgentImageModelsResponse } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchAgentImageModels } from '../../src/components/agent-image-model/agent-image-model';
import { AgentImageModelChip, AgentImageModelSetting } from '../../src/components/agent-image-model/AgentImageModelPicker';
import { en } from '../../src/i18n/locales/en';

const LIST: AgentImageModelsResponse = {
  selected: null,
  automatic: 'codex-image',
  options: [
    { id: 'codex-image', label: 'codex-image', provider: 'codex-cli', providerLabel: 'Codex (ChatGPT sign-in)', hosted: false, available: true },
    { id: 'gpt-image-2', label: 'gpt-image-2', provider: 'openai', providerLabel: 'OpenAI', hosted: false, available: true },
    { id: 'openpixo-image', label: 'OpenPixo image', provider: 'openpixo', providerLabel: 'OpenPixo cloud (credits)', hosted: true, available: true },
  ],
};

function mockDaemon(list: AgentImageModelsResponse) {
  let current = list;
  const writes: unknown[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/app-config' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      writes.push(body);
      current = { ...current, selected: body.agentImageModel === 'auto' ? null : body.agentImageModel };
      return new Response(JSON.stringify({ config: body }), { status: 200 });
    }
    if (url === '/api/app-config') return new Response('{"config":{}}', { status: 200 });
    if (url === '/api/media/agent-image-models') return new Response(JSON.stringify(current), { status: 200 });
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { writes };
}

describe('the image model the AI uses', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('Settings lists automatic and the connected models, and saves a pick at once', async () => {
    const { writes } = mockDaemon(LIST);
    render(<AgentImageModelSetting />);
    const select = await screen.findByTestId('agent-image-model-select') as HTMLSelectElement;
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(screen.getByText('Image model the AI uses')).toBeTruthy();
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Automatic (now Codex (ChatGPT sign-in))', 'Codex (ChatGPT sign-in)', 'gpt-image-2 · OpenAI', 'OpenPixo credits (uses the art budget)',
    ]);
    expect(select.value).toBe('');
    fireEvent.change(select, { target: { value: 'gpt-image-2' } });
    await waitFor(() => expect(writes).toEqual([{ agentImageModel: 'gpt-image-2' }]));
    fireEvent.change(select, { target: { value: '' } });
    await waitFor(() => expect(writes).toEqual([{ agentImageModel: 'gpt-image-2' }, { agentImageModel: 'auto' }]));
  });

  it('says what a credits pick needs before it draws', async () => {
    mockDaemon({ ...LIST, selected: 'openpixo-image' });
    render(<><AgentImageModelSetting /><AgentImageModelChip /></>);
    expect(await screen.findByText(en['agentImageModel.hostedHint'])).toBeTruthy();
    expect((await screen.findByTestId('agent-image-model-chip-picker')).getAttribute('title')).toBe(en['agentImageModel.hostedHint']);
  });

  it('says why a saved pick cannot run now', async () => {
    mockDaemon({
      ...LIST,
      selected: 'grok-imagine-image',
      selectedUnavailable: 'not-connected',
      options: [...LIST.options, { id: 'grok-imagine-image', label: 'grok-imagine-image', provider: 'grok', providerLabel: 'xAI Grok Imagine', hosted: false, available: false }],
    });
    render(<AgentImageModelSetting />);
    expect(await screen.findByText(/isn't connected right now/)).toBeTruthy();
    expect((screen.getByTestId('agent-image-model-select') as HTMLSelectElement).value).toBe('grok-imagine-image');
  });

  it('the composer chip shows the current choice and writes the same pref from its own menu', async () => {
    const { writes } = mockDaemon({ ...LIST, selected: 'gpt-image-2' });
    render(<AgentImageModelChip />);
    const trigger = await screen.findByTestId('agent-image-model-chip-picker');
    expect(trigger.getAttribute('aria-label')).toBe('Image model the AI uses · gpt-image-2');
    // A styled menu, not the operating system's select list.
    expect(screen.getByTestId('agent-image-model-chip').querySelector('select')).toBeNull();
    fireEvent.click(trigger);
    const menu = screen.getByTestId('agent-image-model-chip-picker-menu');
    const rows = [...menu.querySelectorAll('[role="menuitemradio"]')];
    expect(rows.map((row) => row.textContent)).toEqual([
      'AutomaticNow Codex (ChatGPT sign-in)',
      'Codex (ChatGPT sign-in)',
      'gpt-image-2OpenAI',
      'OpenPixo credits (uses the art budget)',
    ]);
    expect(screen.getByTestId('agent-image-model-chip-picker-gpt-image-2').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByTestId('agent-image-model-chip-picker-codex-image'));
    await waitFor(() => expect(writes).toEqual([{ agentImageModel: 'codex-image' }]));
    await waitFor(() => expect(trigger.getAttribute('data-value')).toBe('codex-image'));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId('agent-image-model-chip-picker-auto'));
    await waitFor(() => expect(writes).toEqual([{ agentImageModel: 'codex-image' }, { agentImageModel: 'auto' }]));
  });

  it('the composer chip marks a saved pick that cannot run now', async () => {
    mockDaemon({
      ...LIST,
      selected: 'grok-imagine-image',
      selectedUnavailable: 'not-connected',
      options: [...LIST.options, { id: 'grok-imagine-image', label: 'grok-imagine-image', provider: 'grok', providerLabel: 'xAI Grok Imagine', hosted: false, available: false }],
    });
    render(<AgentImageModelChip />);
    const trigger = await screen.findByTestId('agent-image-model-chip-picker');
    expect(trigger.getAttribute('data-tone')).toBe('warning');
    fireEvent.click(trigger);
    expect(screen.getByTestId('agent-image-model-chip-picker-grok-imagine-image').textContent)
      .toBe('grok-imagine-imagexAI Grok Imagine · not available now');
  });

  it.each([
    {},
    { ...LIST, selectedUnavailable: 'unexpected' },
    { selected: null, automatic: null, options: [null] },
    { selected: {}, automatic: null, options: [] },
    { selected: null, automatic: null, options: [{ id: 'example', label: {} }] },
  ])('keeps a malformed model list out of Settings and chat (%#)', async (response) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(response)));
    await expect(fetchAgentImageModels()).resolves.toBeNull();
  });
});
