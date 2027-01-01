import type { SkillSubSkill, SkillSummary } from '@openpixo/contracts';
import type { Locale } from '../i18n';
import { localizeSkillDescription, localizeSkillName } from '../i18n/content';

/** The topics of a skill the search names, in either language whatever the interface shows. `query` is lowercase. */
export function matchingTopics(skill: SkillSummary, query: string): SkillSubSkill[] {
  if (!query) return [];
  return (skill.subSkills ?? []).filter(({ id, displayName }) => [id, ...Object.values(displayName)].join('\n').toLowerCase().includes(query));
}

export function skillMatchesSearch(skill: SkillSummary, query: string, locale: Locale): boolean {
  if (!query) return true;
  const own = [skill.name, localizeSkillName(locale, skill), skill.description, localizeSkillDescription(locale, skill), (skill.triggers ?? []).join(' '), skill.category ?? ''];
  return own.join('\n').toLowerCase().includes(query) || matchingTopics(skill, query).length > 0;
}
