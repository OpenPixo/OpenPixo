import type { SkillSubSkill, SkillTopicRef } from '@openpixo/contracts';
import { findSkillById, type SkillInfo } from '../skills.js';

/** A topic the user picked for one message, with the file the catalogue knows for it. */
export interface PickedSkillTopic {
  skill: SkillInfo;
  topic: SkillSubSkill;
}

/**
 * The picks that hold: the skill is one of `skills` (those whose full text is in this prompt) and the
 * file is one of its own topics. Everything else is left out, because a pick that went stale must not
 * stop the message. Only what the catalogue lists goes on from here, never text from the request.
 */
export function pickedSkillTopics(requested: unknown, skills: readonly SkillInfo[]): PickedSkillTopic[] {
  const picked = new Map<SkillSubSkill, PickedSkillTopic>();
  for (const ref of Array.isArray(requested) ? requested as (Partial<SkillTopicRef> | null)[] : []) {
    const skill = findSkillById(skills, ref?.skillId);
    const topic = skill?.subSkills?.find(({ file }) => file === ref?.file);
    if (skill && topic) picked.set(topic, { skill, topic });
  }
  return [...picked.values()];
}

/** `<skill>/<topic>`, as the chat names a topic and as `--skill` takes it. */
export const skillTopicId = ({ skill, topic }: PickedSkillTopic): string => `${skill.id}/${topic.id}`;

/**
 * One line a topic, for this turn's notes. It never goes into the stable prompt, which would then
 * differ from one message to the next. `readable` is false where the agent cannot open a skill's side
 * files: a text-only provider, and a read-only turn without the planning tool.
 */
export function renderSkillTopicsTurnNote(topics: readonly PickedSkillTopic[], { stagedSkillDirs, readable, planTool }: {
  stagedSkillDirs: ReadonlyMap<string, string>; readable: boolean; planTool: boolean;
}): string {
  return topics.map(({ skill, topic }) => {
    const name = JSON.stringify((topic.displayName.en ?? topic.id).replace(/\s+/gu, ' '));
    const file = `${stagedSkillDirs.get(skill.dir) ?? skill.dir}/${topic.file}`.replaceAll('\\', '/');
    return `The user picked the topic ${name} of the ${skill.id} skill for this message. ${readable
      ? `Read \`${file}\`${planTool ? ' with the `pixo_plan` tool’s `read` action' : ''} before you work on it.`
      : 'You cannot open its file here. Work from the skill’s text in this prompt and say what is missing.'}`;
  }).join('\n');
}

/** `--skill game-ui-hud/health-bars,game-feel-juice`: the skills, and the topics picked inside them. */
export function skillFlagSelection(ids: readonly string[]): { skillIds: string[]; skillTopics: SkillTopicRef[] } {
  const parts = ids.map((id) => ({ skillId: id.split('/', 1)[0]!, topic: id.split('/').slice(1).join('/') }));
  return {
    skillIds: [...new Set(parts.map(({ skillId }) => skillId))],
    skillTopics: parts.filter(({ topic }) => topic).map(({ skillId, topic }) => ({ skillId, file: `references/${topic}.md` })),
  };
}
