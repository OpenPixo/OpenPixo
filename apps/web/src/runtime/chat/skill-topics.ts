import type { SkillSubSkill, SkillSummary, SkillTopicRef } from '@openpixo/contracts';

/**
 * A skill going out with one message, with the topics picked inside it. They live on the skill, so
 * whatever puts the skill back (a queued message, an unsent draft, a send handed back) or takes it
 * off does the same to them.
 */
export type StagedSkill = SkillSummary & { topics?: SkillSubSkill[] };

export function toggleTopic(staged: StagedSkill, topic: SkillSubSkill): StagedSkill {
  const topics = staged.topics ?? [];
  const rest = topics.filter(({ file }) => file !== topic.file);
  return { ...staged, topics: rest.length < topics.length ? rest : [...topics, topic] };
}

export function topicRefs(staged: readonly StagedSkill[]): SkillTopicRef[] {
  return staged.flatMap(({ id, topics = [] }) => topics.map(({ file }) => ({ skillId: id, file })));
}

/** Puts saved picks back on their skills. A topic the skill no longer has is gone. */
export function withTopics(skills: readonly SkillSummary[], refs: readonly SkillTopicRef[] = []): StagedSkill[] {
  return skills.map((skill) => {
    const topics = (skill.subSkills ?? []).filter(({ file }) => refs.some((ref) => ref.skillId === skill.id && ref.file === file));
    return topics.length > 0 ? { ...skill, topics } : skill;
  });
}
