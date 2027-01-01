// @vitest-environment jsdom
/** A topic picked in a skill's details: what the message carries, and that it stays with its skill. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatComposer } from '../../../src/components/ChatComposer';
import { withTopics } from '../../../src/runtime/chat/skill-topics';
import { composerText, flushMounts, pressEnter, typeInComposer } from '../../helpers/lexical-composer';

const KEY = 'pixo:chat-composer:draft:project-1:conv-1';
const SKILL = {
  id: 'game-ui-hud', name: 'game-ui-hud', description: 'Builds the HUD.', triggers: [], mode: 'deck' as const, previewType: 'html',
  defaultFor: [], upstream: null, hasBody: true, examplePrompt: '', aggregatesExamples: false,
  subSkills: [
    { id: 'health-bars', file: 'references/health-bars.md', displayName: { en: 'Health bars' } },
    { id: 'damage-numbers', file: 'references/damage-numbers.md', displayName: { en: 'Damage numbers' } },
  ],
};
const ref = (topic: string) => ({ skillId: SKILL.id, file: `references/${topic}.md` });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(
    url === `/api/skills/${SKILL.id}` ? { ...SKILL, body: '# HUD' } : url === '/api/plugins' ? { plugins: [] } : url === '/api/mcp/servers' ? { servers: [], templates: [] } : {},
  )));
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  cleanup();
});

async function composer(props: Partial<ComponentProps<typeof ChatComposer>> = {}) {
  const onSend = vi.fn();
  render(<ChatComposer projectId="project-1" projectFiles={[]} streaming={false} draftStorageKey={KEY} onEnsureProject={async () => 'project-1'}
    onSend={onSend} onStop={vi.fn()} skills={[SKILL]} {...props} />);
  await flushMounts();
  return onSend;
}
const chip = (name: string) => within(screen.getByTestId('staged-contexts')).getByRole('button', { name });
async function pick(from: HTMLElement, ...names: string[]) {
  fireEvent.click(from);
  for (const name of names) fireEvent.click(await screen.findByRole('button', { name }));
  fireEvent.click(within(screen.getByTestId('skill-details-modal')).getAllByRole('button', { name: 'Close' })[0]!);
}
async function pickSkill() {
  typeInComposer('@game-ui');
  fireEvent.click(await screen.findByRole('option', { name: /game-ui-hud/u }));
  await waitFor(() => expect(chip('game-ui-hud')).toBeTruthy());
}
const sentContext = async (onSend: ReturnType<typeof vi.fn>) => {
  pressEnter({ meta: true });
  await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  const meta = onSend.mock.calls[0]!.find((arg) => arg && typeof arg === 'object' && 'context' in arg);
  return meta as { skillIds?: string[]; context: Record<string, unknown> };
};

describe('topics picked for one message', () => {
  it('go out with their skill, and only once', async () => {
    const onSend = await composer();
    await pickSkill();
    await pick(chip('game-ui-hud'), 'Health bars', 'Damage numbers');
    expect(chip('game-ui-hud › Damage numbers')).toBeTruthy();
    await pick(chip('game-ui-hud › Health bars'), 'Health bars');
    expect(within(screen.getByTestId('staged-contexts')).queryByRole('button', { name: 'game-ui-hud › Health bars' })).toBeNull();
    expect(await sentContext(onSend)).toMatchObject({ skillIds: [SKILL.id], context: { skillIds: [SKILL.id], skillTopics: [ref('damage-numbers')] } });
    await waitFor(() => expect(screen.queryByTestId('staged-contexts')).toBeNull());
  });

  it('pick the skill too when it is the one the project sends with every message', async () => {
    const onSend = await composer({ currentSkillId: SKILL.id });
    await pick(within(screen.getByTestId('project-skill-chip')).getByRole('button', { name: 'game-ui-hud' }), 'Health bars');
    await waitFor(() => expect(chip('game-ui-hud › Health bars')).toBeTruthy());
    expect(composerText()).toContain('@game-ui-hud');
    expect(await sentContext(onSend)).toMatchObject({ skillIds: [SKILL.id], context: { skillTopics: [ref('health-bars')] } });
  });

  it('come back after a reload, and leave with the skill', async () => {
    await composer();
    await pickSkill();
    await pick(chip('game-ui-hud'), 'Health bars');
    await waitFor(() => expect(window.localStorage.getItem(`${KEY}:extras`)).toContain('references/health-bars.md'));
    cleanup();
    await composer();
    await waitFor(() => expect(chip('game-ui-hud › Health bars')).toBeTruthy());
    fireEvent.click(chip('Remove Health bars'));
    await waitFor(() => expect(window.localStorage.getItem(`${KEY}:extras`)).not.toContain('skillTopics'));
    await pick(chip('game-ui-hud'), 'Health bars');
    fireEvent.click(chip('Remove game-ui-hud'));
    await waitFor(() => expect(screen.queryByTestId('staged-contexts')).toBeNull());
    expect(window.localStorage.getItem(`${KEY}:extras`)).toBeNull();
  });

  it('are dropped when the skill no longer has them', () => {
    expect(withTopics([SKILL], [ref('health-bars'), ref('gone'), { ...ref('damage-numbers'), skillId: 'other' }])[0]!.topics).toEqual([SKILL.subSkills[0]]);
    expect(withTopics([SKILL])[0]).toBe(SKILL);
  });
});
