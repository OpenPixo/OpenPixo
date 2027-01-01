import { describe, expect, it } from 'vitest';
import { pickedSkillTopics, renderSkillTopicsTurnNote, skillFlagSelection, skillTopicId } from '../../src/services/skill-topics.js';
import type { SkillInfo } from '../../src/skills.js';

const skill = (id: string, topics: string[]) => ({
  id, dir: `C:\\skills\\${id}`,
  subSkills: topics.map((topic) => ({ id: topic, file: `references/${topic}.md`, displayName: { en: `Name of\n${topic}` } })),
}) as unknown as SkillInfo;
const hud = skill('hud', ['bars', 'numbers']);
const bars = { skillId: 'hud', file: 'references/bars.md' };

describe('a topic picked for one message', () => {
  it('holds only when the catalogue lists that file for a skill of this message', () => {
    expect(pickedSkillTopics([bars, bars], [hud]).map(skillTopicId)).toEqual(['hud/bars']);
    for (const ref of [
      null, 7, 'hud/bars', {}, { skillId: 'hud' }, { skillId: 'other', file: bars.file }, { skillId: 'hud', file: 'bars' },
      { skillId: 'hud', file: 'references/../references/bars.md' }, { skillId: 'hud', file: 'C:\\secret.txt' }, { skillId: ['hud'], file: bars.file },
    ]) expect(pickedSkillTopics([ref], [hud]), JSON.stringify(ref)).toEqual([]);
    for (const requested of [undefined, null, bars, 'references/bars.md']) expect(pickedSkillTopics(requested, [hud])).toEqual([]);
    expect(pickedSkillTopics([bars], [])).toEqual([]);
  });

  it('is one line with the file this turn can open', () => {
    const topics = pickedSkillTopics([bars, { skillId: 'hud', file: 'references/numbers.md' }], [hud]);
    const note = (options: Partial<Parameters<typeof renderSkillTopicsTurnNote>[1]>) =>
      renderSkillTopicsTurnNote(topics, { stagedSkillDirs: new Map(), readable: true, planTool: false, ...options });
    const staged = note({ stagedSkillDirs: new Map([[hud.dir, '.pixo-skills/hud-0123456789']]) }).split('\n');
    expect(staged).toHaveLength(2);
    expect(staged[0]).toContain('"Name of bars" of the hud skill');
    expect(staged[0]).toContain('`.pixo-skills/hud-0123456789/references/bars.md`');
    // A refused copy falls back to the installed file, as the index does.
    expect(note({})).toContain('`C:/skills/hud/references/bars.md`');
    expect(note({ planTool: true })).toContain('`pixo_plan`');
    expect(renderSkillTopicsTurnNote([], { stagedSkillDirs: new Map(), readable: true, planTool: false })).toBe('');
  });

  it('promises no file where the agent cannot open one', () => {
    const line = renderSkillTopicsTurnNote(pickedSkillTopics([bars], [hud]), { stagedSkillDirs: new Map(), readable: false, planTool: false });
    expect(line).toContain('"Name of bars"');
    expect(line).not.toMatch(/references|skills\/hud|Read /u);
  });

  it('comes from --skill as <skill>/<topic>, beside plain skills', () => {
    expect(skillFlagSelection(['hud/bars', 'juice', 'hud/numbers'])).toEqual({
      skillIds: ['hud', 'juice'],
      skillTopics: [bars, { skillId: 'hud', file: 'references/numbers.md' }],
    });
    expect(skillFlagSelection(['hud'])).toEqual({ skillIds: ['hud'], skillTopics: [] });
    expect(pickedSkillTopics(skillFlagSelection(['hud/bars/more', 'hud/../hud/bars']).skillTopics, [hud])).toEqual([]);
  });
});
