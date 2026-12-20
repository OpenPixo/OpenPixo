import { expect, it } from 'vitest';
import { GAME_SOUND_LIBRARY_HEADING, renderArtBudgetTurnNote, renderGameMediaGenerationContract } from '../src/prompts/media-contract.js';

it('sends the agent to the free sound library before it synthesizes sound or spends credits on it', () => {
  // 毒茶 (2026-12-16) shipped with Web Audio synthesis only: nothing told the agent the site's library existed.
  const contract = renderGameMediaGenerationContract();
  expect(contract).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" sound search');
  expect(contract).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" sound add <id> --project "$PIXO_PROJECT_ID" --json');
  const start = contract.indexOf(GAME_SOUND_LIBRARY_HEADING);
  expect(start).toBeGreaterThan(-1);
  const rule = contract.slice(start, contract.indexOf('\n### ', start + 1));
  expect(rule).toContain('sound search');
  expect(rule).toMatch(/before you generate .*synthesize sound in code/isu);
  expect(rule).toMatch(/signed.out|sign in/iu);
  // Usage terms are the owner's call; the prompt must not promise any.
  expect(rule).not.toMatch(/royalty|commercial use|free to use in/iu);
});

it('lets a planner count on the library for sound without searching it', () => {
  const contract = renderGameMediaGenerationContract({ planning: true });
  expect(contract).toMatch(/sound library/iu);
  expect(contract).not.toContain('sound search');
});

it('keeps sign-in state out of the cached prompt', () => {
  // Whether the user is signed in changes between turns; the stable contract never states it.
  expect(renderGameMediaGenerationContract()).not.toMatch(/you are signed (in|out)/iu);
  expect(renderArtBudgetTurnNote).toBeTypeOf('function');
});
