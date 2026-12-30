import { describe, expect, it } from 'vitest';
import { composeOpenPixoGamePrompt } from '../src/prompts/openpixo-game.js';

const rule = (prompt: string) => prompt.split('\n').find(line => line.startsWith('- When the user has a design document')) ?? '';

// 2026-12-27, 阎王牌 run: planning saw the first 16 KB of a 124 KB design and asked for the rest by hand.
describe('a design document the user brings', () => {
  it('is read to its end before planning, part by part where the planning tool reads it', () => {
    const planning = rule(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' } }));
    expect(planning).toMatch(/read all of it before your first planning reply/u);
    expect(planning).toMatch(/`read` returns a long file in parts.*ask for every part/u);
    // r1 bench, 2026-12-30: two complete pages and "build it in one stage" took three rounds of "confirm" before the plan.
    expect(planning).toMatch(/Ask only about a gap or contradiction that changes the game, all of them in one form\. When there is none, your first reply is the plan/u);
    expect(planning).toMatch(/name the document by its path/u);
    const ownTools = rule(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' }, planTool: false }));
    expect(ownTools).toMatch(/to its last line/u);
    expect(ownTools).not.toContain('`read`');
  });

  it('keeps the agent honest about what it could not read', () => {
    expect(rule(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' } })))
      .toMatch(/could not read something to its end, say so first, plainly, .*never fill the gap with a guess/u);
  });

  it('promises no reading to a text-only provider, and is gone once the game is built', () => {
    expect(rule(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' }, streamFormat: 'plain' }))).toBe('');
    expect(rule(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved', approvedPlan: 'Stage 1: x' } }))).toBe('');
  });
});
