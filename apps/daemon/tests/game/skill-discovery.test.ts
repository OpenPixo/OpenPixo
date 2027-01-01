/**
 * What an agent is offered for the requests in `fixtures/skill-discovery-cases.json`: the expected skill has
 * its line, the line names the job, and the topic behind it is linked and can be opened. This shows what was
 * available. Which guide a model then picks, and whether its work is right (`alternatives`, `forbidden`,
 * `checks`), only an approved run can tell. The expected answers stay out of everything an agent can open.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composeOpenPixoGamePrompt } from '@openpixo/contracts';
import { skillCwdAliasSegment, SKILLS_CWD_ALIAS, stageActiveSkill } from '../../src/cwd-aliases.js';
import { PLANNING_DEFAULT_SKILL_IDS, selectDefaultProjectSkills } from '../../src/game/default-skills.js';
import { planSkillPaths } from '../../src/runtimes/read-only-turn.js';
import { pickedSkillTopics, renderSkillTopicsTurnNote } from '../../src/services/skill-topics.js';
import { composeProjectSkillContext, findSkillById, listSkills, PROJECT_SKILL_PLAIN_BYTES, type SkillInfo } from '../../src/skills.js';
import cases from '../fixtures/skill-discovery-cases.json' with { type: 'json' };

const SKILLS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../skills');
const HUD = 'game-ui-hud';
type Case = (typeof cases)[number];

let cwd: string;
let catalog: SkillInfo[];
/** Every skill of the catalogue, copied the way a turn copies its own. */
let staged: Map<string, string>;

beforeAll(async () => {
  cwd = mkdtempSync(path.join(tmpdir(), 'pixo-discovery-'));
  catalog = await listSkills(['', SKILLS_ROOT]);
  staged = new Map();
  for (const { dir } of catalog) {
    const segment = skillCwdAliasSegment(dir);
    expect((await stageActiveSkill(cwd, segment, dir)).staged, dir).toBe(true);
    staged.set(dir, `${SKILLS_CWD_ALIAS}/${segment}`);
  }
}, 60_000);
afterAll(() => rmSync(cwd, { recursive: true, force: true }));

const defaultsFor = ({ engine, mode, disabledSkills }: Pick<Case, 'engine' | 'mode' | 'disabledSkills'>) =>
  selectDefaultProjectSkills({ catalog, engine, planning: mode === 'plan', disabledSkills });
const only = (skills: readonly SkillInfo[]) => new Map(skills.map(({ dir }) => [dir, staged.get(dir)!]));
function indexFor(given: Pick<Case, 'engine' | 'mode' | 'disabledSkills'>, lean = true): string {
  const defaultSkills = defaultsFor(given), planTool = given.mode === 'plan';
  return composeProjectSkillContext({
    skills: [], defaultSkills, lean, planTool, streamFormat: 'claude-stream-json',
    stagedSkillDirs: planTool ? planSkillPaths(defaultSkills.map(({ dir }) => dir)) : only(defaultSkills),
  }).stablePrompt;
}
const lineOf = (index: string, id: string) => index.split('\n').find((line) => line.startsWith(`- ${id}: `) || line.startsWith(`- "${id}" |`));
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true })
  .filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
const known = (guide: string) => {
  const [id, topic] = guide.split('/');
  const skill = findSkillById(catalog, id);
  return Boolean(skill && (!topic || skill.subSkills?.some((sub) => sub.id === topic)));
};

describe('the case table', () => {
  it('has 24 cases in two languages, half of them indirect, and some where the near guide is the wrong one', () => {
    const count = (match: (entry: Case) => boolean) => cases.filter(match).length;
    expect(new Set(cases.map(({ id }) => id)).size).toBe(24);
    for (const locale of ['en', 'zh-CN']) for (const style of ['direct', 'indirect']) expect(count((entry) => entry.locale === locale && entry.style === style)).toBe(6);
    for (const { request, locale } of cases) expect(/\p{Script=Han}/u.test(request), request).toBe(locale === 'zh-CN');
    expect(count(({ negative }) => negative)).toBeGreaterThanOrEqual(5);
    expect(count(({ mode }) => mode === 'plan')).toBeGreaterThan(0);
    expect(count(({ project }) => Boolean(project?.includes('HUD')))).toBeGreaterThanOrEqual(2);
  });

  it.each(cases)('$id names guides that exist and can be judged afterwards', ({ expect: wanted, alternatives, avoidReading, forbidden, checks, negative }) => {
    for (const guide of [...alternatives, ...avoidReading]) expect(known(guide), guide).toBe(true);
    expect(forbidden.length && checks.length).toBeTruthy();
    expect(negative).toBe(!wanted.topic);
    expect([...alternatives, ...avoidReading]).not.toContain(`${wanted.skill}/${wanted.topic}`);
  });
});

describe('what each case is offered', () => {
  it.each(cases.filter(({ expect: wanted }) => wanted.skill))('$id: $request', (given) => {
    const { skill: id, topic, line } = given.expect;
    const index = indexFor(given);
    const offered = lineOf(index, id!);
    expect(offered, 'no line in the index').toBeTruthy();
    expect(offered!.toLowerCase()).toContain(line!.toLowerCase());

    const skill = findSkillById(catalog, id)!;
    const folder = staged.get(skill.dir)!;
    expect(offered).toContain(`\`${folder}/SKILL.md\``);
    const workflow = readFileSync(path.join(cwd, folder, 'SKILL.md'), 'utf8');
    if (!topic) return;
    const { file, displayName } = skill.subSkills!.find((sub) => sub.id === topic)!;
    expect(workflow).toContain(`](${file})`);
    expect(readFileSync(path.join(cwd, folder, file), 'utf8').length).toBeGreaterThan(500);
    expect(displayName.en && displayName['zh-CN']).toBeTruthy();
    // The topic is found through its skill. It has no line of its own, in either form of the index.
    for (const lean of [true, false]) expect(indexFor(given, lean)).not.toContain(file);
  });

  it('offers nothing the user switched off', () => {
    const off = cases.filter(({ disabledSkills }) => disabledSkills.length > 0);
    expect(off).not.toHaveLength(0);
    for (const given of off) for (const lean of [true, false]) {
      for (const id of given.disabledSkills) expect(lineOf(indexFor(given, lean), id), given.id).toBeUndefined();
      for (const id of given.alternatives) expect(lineOf(indexFor(given, lean), id), id).toBeTruthy();
    }
  });
});

describe('the expected answers stay out of reach', () => {
  it('in every staged file and in the prompt', () => {
    const answers = cases.flatMap(({ id, checks, forbidden }) => [`"${id}"`, ...checks, ...forbidden]);
    const reachable = files(path.join(cwd, SKILLS_CWD_ALIAS));
    expect(reachable.length).toBeGreaterThan(catalog.length);
    const texts = [
      ...reachable.map((file) => [file, readFileSync(file, 'utf8')] as const),
      ...['approved', 'planning'].flatMap((status) => [true, false].map((lean) =>
        [`prompt ${status}`, composeOpenPixoGamePrompt({ gamePlan: { status: status as 'approved' }, lean })] as const)),
    ];
    for (const [file, text] of texts) {
      expect(text.includes('skill-discovery-cases'), file).toBe(false);
      for (const answer of answers) expect(text.includes(answer), `${file}: ${answer}`).toBe(false);
    }
  });
});

describe('the rules around the index', () => {
  const build = { engine: 'phaser', mode: 'build', disabledSkills: [] };

  it('lists every engine’s skills while the engine is unknown, and only the fitting ones after', () => {
    const unknown = indexFor({ ...build, engine: 'unknown' });
    for (const id of ['phaser-game-dev', 'godot-gdscript', 'unity-csharp']) expect(lineOf(unknown, id), id).toBeTruthy();
    expect(lineOf(indexFor(build), 'godot-gdscript')).toBeUndefined();
  });

  it('keeps Plan mode to the planning skills', () => {
    const plan = defaultsFor({ engine: 'unknown', mode: 'plan', disabledSkills: [] });
    expect(new Set(plan.map(({ id }) => id))).toEqual(PLANNING_DEFAULT_SKILL_IDS);
  });

  it('drops the line of a skill that could not be copied, and keeps one the user added by its own folder', () => {
    const hud = findSkillById(catalog, HUD)!, defaultSkills = defaultsFor(build);
    const some = only(defaultSkills.filter(({ id }) => id !== HUD));
    const index = (skills: SkillInfo[]) => composeProjectSkillContext({ skills, defaultSkills: defaultSkills.filter((skill) => !skills.includes(skill)), lean: true, streamFormat: 'claude-stream-json', stagedSkillDirs: some }).stablePrompt;
    expect(lineOf(index([]), HUD)).toBeUndefined();
    expect(lineOf(index([]), 'phaser-game-dev')).toBeTruthy();
    expect(lineOf(index([hud]), HUD)).toContain(hud.dir.replaceAll('\\', '/'));
  });

  it('leaves a skill picked for the message out of the index, whose text does not depend on the picked topic', () => {
    const hud = findSkillById(catalog, HUD)!, defaultSkills = defaultsFor(build);
    const { stablePrompt } = composeProjectSkillContext({
      skills: [], defaultSkills, lean: true, streamFormat: 'claude-stream-json', stagedSkillDirs: staged, selectedSkillDirs: [hud.dir], selectedSkillIds: [HUD],
    });
    expect(lineOf(stablePrompt, HUD)).toBeUndefined();
    expect(stablePrompt).not.toContain('references/');
    for (const { file } of hud.subSkills!) {
      const note = renderSkillTopicsTurnNote(pickedSkillTopics([{ skillId: HUD, file }], [hud]), { stagedSkillDirs: staged, readable: true, planTool: false });
      expect(readFileSync(path.join(cwd, /`([^`]+)`/u.exec(note)![1]!), 'utf8')).toBe(readFileSync(path.join(hud.dir, file), 'utf8'));
    }
  });

  it('offers a hosted-only skill where the run has one, and the local skill over a hosted one of the same id', () => {
    const hosted = (id: string): SkillInfo => ({ ...findSkillById(catalog, HUD)!, id, dir: `/hosted/${id}`, engines: ['phaser'] });
    const cloud = [hosted('hosted-example'), hosted(HUD)];
    const select = (input: Partial<Parameters<typeof selectDefaultProjectSkills>[0]>) =>
      selectDefaultProjectSkills({ catalog, engine: 'phaser', ...input }).filter(({ dir }) => dir.startsWith('/hosted/')).map(({ id }) => id);
    expect(select({})).toEqual([]);
    expect(select({ cloud })).toEqual(['hosted-example']);
    expect(select({ cloud, engine: 'godot' })).toEqual([]);
    expect(select({ cloud, disabledSkills: ['hosted-example'] })).toEqual([]);
  });

  it('gives a text-only provider the workflows the user added, never the defaults, and promises no side file', () => {
    const hud = findSkillById(catalog, HUD)!;
    const plain = (skills: SkillInfo[]) => composeProjectSkillContext({ skills, defaultSkills: defaultsFor(build), lean: true, streamFormat: 'plain', stagedSkillDirs: new Map() });
    expect(plain([])).toEqual({ stablePrompt: '', loadedSkillIds: [] });
    const { stablePrompt, loadedSkillIds } = plain([hud]);
    expect(loadedSkillIds).toEqual([HUD]);
    expect(stablePrompt).toContain('companion references are unavailable');
    expect(Buffer.byteLength(stablePrompt)).toBeLessThanOrEqual(PROJECT_SKILL_PLAIN_BYTES);
    for (const { file } of hud.subSkills!) expect(stablePrompt).not.toContain(readFileSync(path.join(hud.dir, file), 'utf8').slice(-200));
    const note = renderSkillTopicsTurnNote(pickedSkillTopics([{ skillId: HUD, file: hud.subSkills![0]!.file }], [hud]), { stagedSkillDirs: new Map(), readable: false, planTool: false });
    expect(note).not.toContain('references/');
  });
});
