/** The search in Integrations → Skills: what it finds, and its time on a generated catalogue (`PIXO_SKILL_SCALE_REPORT=1` prints it). */
import type { SkillSummary } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';
import { matchingTopics, skillMatchesSearch } from '../../src/runtime/skill-search';

const topic = (id: string, en: string, zh: string) => ({ id, file: `references/${id}.md`, displayName: { en, 'zh-CN': zh } });
const skill = (id: string, subSkills: SkillSummary['subSkills'] = []) => ({
  id, name: id, description: `Build ${id} for a game, from the first version to a checked result.`, triggers: [`${id} work`], subSkills,
}) as unknown as SkillSummary;
const hud = skill('game-ui-hud', [topic('health-bars', 'Health bars', '血条设计'), topic('minimap', 'Minimap', '小地图')]);

describe('the skills search', () => {
  it('finds a topic by its name in either language, or its id', () => {
    for (const query of ['health bars', '血条', 'health-bars']) {
      expect(matchingTopics(hud, query).map(({ id }) => id), query).toEqual(['health-bars']);
      for (const locale of ['en', 'zh-CN'] as const) expect(skillMatchesSearch(hud, query, locale), query).toBe(true);
    }
  });

  it('names no topic when the skill itself matched, when nothing did, or when nothing is searched', () => {
    expect([matchingTopics(hud, 'checked result'), skillMatchesSearch(hud, 'checked result', 'en')]).toEqual([[], true]);
    expect([matchingTopics(hud, 'networking'), skillMatchesSearch(hud, 'networking', 'en')]).toEqual([[], false]);
    expect([matchingTopics(hud, ''), skillMatchesSearch(hud, '', 'en')]).toEqual([[], true]);
  });

  it.each([100, 500, 1000])('stays quick with %i topics, as side files or as skills', (count) => {
    const topics = Array.from({ length: count }, (_, n) => topic(`topic-${n}`, `Topic ${n}`, `专题 ${n}`));
    const catalogues = {
      'topics as side files': Array.from({ length: 30 }, (_, p) => skill(`skill-${p}`, topics.filter((_, n) => n % 30 === p))),
      'topics as skills': [...Array.from({ length: 30 }, (_, p) => skill(`skill-${p}`)), ...topics.map(({ id }) => skill(id))],
    };
    const rows = Object.entries(catalogues).map(([shape, skills]) => {
      const runs = Array.from({ length: 20 }, () => {
        const start = performance.now();
        expect(skills.filter((entry) => skillMatchesSearch(entry, `topic-${count - 1}`, 'zh-CN'))).toHaveLength(1);
        return performance.now() - start;
      }).sort((a, b) => a - b);
      expect(runs[10]).toBeLessThan(500);
      return { topics: count, shape, medianMs: Number(runs[10]!.toFixed(2)), slowestMs: Number(runs[19]!.toFixed(2)) };
    });
    if (process.env.PIXO_SKILL_SCALE_REPORT) console.table(rows);
  });
});
