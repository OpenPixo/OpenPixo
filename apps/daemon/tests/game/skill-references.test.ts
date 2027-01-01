import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GAME_EFFECT_LAYER_KEYS, composeOpenPixoGamePrompt, parseGamePlaytestRequest, renderProjectSkillIndex, type GamePlaytestStep } from '@openpixo/contracts';
import { skillCwdAliasSegment, stageActiveSkill } from '../../src/cwd-aliases.js';
import { selectDefaultProjectSkills } from '../../src/game/default-skills.js';
import { composeProjectSkillContext, listSkills, type SkillInfo } from '../../src/skills.js';

const SKILLS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../skills');
const REFERENCE_LINK = /\]\((references\/[A-Za-z0-9._-]+\.md)\)/g;

function skillFolders(): string[] {
  return readdirSync(SKILLS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(SKILLS_ROOT, entry.name, 'SKILL.md')))
    .map((entry) => entry.name);
}

function linkedReferences(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(REFERENCE_LINK)].map((match) => match[1]!))];
}

/** The rows of a parent's "Focused design jobs" table: its sub-skills. */
function routedReferences(markdown: string): string[] {
  const section = markdown.split(/^## /m).find((part) => part.startsWith('Focused design jobs'));
  return section ? linkedReferences(section) : [];
}

function frontmatterField(markdown: string, field: string): string | undefined {
  const block = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  return block.match(new RegExp(`^${field}:\\s*(.+)$`, 'm'))?.[1]?.trim();
}

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('shipped skill references', () => {
  it('links only files that exist and leaves no reference unlinked', () => {
    for (const folder of skillFolders()) {
      const dir = path.join(SKILLS_ROOT, folder);
      const linked = linkedReferences(readFileSync(path.join(dir, 'SKILL.md'), 'utf8'));
      for (const file of linked) expect(existsSync(path.join(dir, file)), `${folder}: ${file}`).toBe(true);
      const referencesDir = path.join(dir, 'references');
      if (!existsSync(referencesDir)) continue;
      for (const file of readdirSync(referencesDir).filter((name) => name.endsWith('.md'))) {
        expect(linked, `${folder}/references/${file} is never linked from its SKILL.md`).toContain(`references/${file}`);
      }
    }
  });

  it('names combat HUD work in the short index even without the detailed triggers', async () => {
    const catalog = await listSkills(['', SKILLS_ROOT]);
    const defaults = selectDefaultProjectSkills({ catalog, engine: 'phaser' });
    const { stablePrompt } = composeProjectSkillContext({
      skills: [], defaultSkills: defaults, lean: true, streamFormat: 'claude-stream-json',
      stagedSkillDirs: new Map(defaults.map(skill => [skill.dir, `.pixo-skills/${skill.id}`])),
    });
    const line = stablePrompt.split('\n').find(entry => entry.startsWith('- game-ui-hud: ')) ?? '';
    expect(line).toMatch(/health bars/i);
    expect(line).toMatch(/damage numbers/i);
    expect(line).toMatch(/pause/i);
    expect(line).toMatch(/focus/i);
    expect(stablePrompt).not.toContain('references/health-bars.md');
  });

  it.each(['health-bars', 'damage-numbers'])('gives %s a runnable playtest script for the hit and its aftermath', (topic) => {
    const text = readFileSync(path.join(SKILLS_ROOT, 'game-ui-hud', 'references', `${topic}.md`), 'utf8');
    const example = text.match(/```json\r?\n([\s\S]*?)```/);
    expect(example).toBeTruthy();
    const script = JSON.parse(example![1]!) as GamePlaytestStep[];
    const request = parseGamePlaytestRequest({ script, durationMs: 6000 });
    const burst = request.script.findIndex(step => 'burst' in step);
    const action = request.script.findIndex(step => 'key' in step);
    expect(burst).toBeGreaterThanOrEqual(0);
    expect(action).toBeGreaterThan(burst);
    expect(request.script.slice(action + 1, -1).some(step => 'capture' in step)).toBe(true);
    expect(request.script.at(-1)).toHaveProperty('capture');
  });

  // An agent picks a skill from its index line. "Tune feedback on existing events" read as later
  // polish, so a new game built its jackpot without it.
  it('offers game-feel-juice for building big moments, and ships the files the prompt names', async () => {
    const skill = (await listSkills(['', SKILLS_ROOT])).find(({ id }) => id === 'game-feel-juice');
    expect(skill?.description).toMatch(/jackpot/i);
    expect(skill?.description).toMatch(/first building/i);
    expect(skill?.description).not.toMatch(/existing/i);
    expect(skill?.triggers).toEqual(expect.arrayContaining(['jackpot', 'rare drop', '大奖']));
    const rule = composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' } })
      .split('\n').find((line) => line.includes('`game-feel-juice`')) ?? '';
    const files = [...rule.matchAll(/`(references\/[^`]+\.md)`/g)].map((match) => match[1]!);
    expect(files).toEqual(['references/reward-moments.md']);
    for (const file of files) expect(existsSync(path.join(SKILLS_ROOT, 'game-feel-juice', file)), file).toBe(true);
  });

  it('sends an agent to game-effects before it makes an effect, with every key of a file explained there', async () => {
    const catalog = await listSkills(['', SKILLS_ROOT]), ids = (engine: string) => selectDefaultProjectSkills({ catalog, engine }).map(({ id }) => id);
    for (const engine of ['godot', 'phaser', 'threejs', 'web-generic']) expect(ids(engine), engine).toContain('game-effects');
    expect(ids('unity')).not.toContain('game-effects');
    for (const lean of [true, false]) {
      expect(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, lean })).toMatch(/ game effect`[^\n]+`game-effects` skill/u);
      expect(composeOpenPixoGamePrompt({ gamePlan: { status: 'planning' }, lean })).not.toContain('`game-effects`');
      expect(composeOpenPixoGamePrompt({ gamePlan: { status: 'approved' }, gameSetup: { perspective: 'third-person-3d' }, lean })).toContain('`game-effects`');
    }
    const guide = readFileSync(path.join(SKILLS_ROOT, 'game-effects', 'SKILL.md'), 'utf8');
    for (const key of GAME_EFFECT_LAYER_KEYS) expect(guide, key).toContain(`\`${key}\``);
  });

  it('offers the turn-based rules and feel review skills on every engine once a game is being built', async () => {
    const catalog = await listSkills(['', SKILLS_ROOT]);
    const added = ['game-feel-review', 'turn-based-rules'];
    for (const engine of ['unknown', 'godot', 'phaser', 'threejs', 'unity']) {
      const building = selectDefaultProjectSkills({ catalog, engine }).map(({ id }) => id);
      expect(building, engine).toEqual(expect.arrayContaining(added));
      const planning = selectDefaultProjectSkills({ catalog, engine, planning: true }).map(({ id }) => id);
      for (const id of added) expect(planning, engine).not.toContain(id);
    }
    const description = (id: string) => catalog.find((skill) => skill.id === id)?.description ?? '';
    for (const kind of [/card/i, /merge/i, /auto-battle/i, /puzzle/i]) expect(description('turn-based-rules')).toMatch(kind);
    expect(description('game-feel-review')).toMatch(/frames/i);
    expect(description('game-feel-review')).toMatch(/flat/i);
  });

  // The playtest refuses a script it cannot run, so an agent copying a broken example loses the review.
  it('gives the feel review a burst script the playtest accepts', () => {
    const text = readFileSync(path.join(SKILLS_ROOT, 'game-feel-review', 'SKILL.md'), 'utf8');
    const scripts = [...text.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((match) => JSON.parse(match[1]!) as GamePlaytestStep[]);
    const [, seconds, width, height] = text.match(/--duration (\d+)(?: --viewport (\d+)x(\d+))?/) ?? [];
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(script.filter((step) => 'burst' in step).length).toBeGreaterThan(0);
      expect(() => parseGamePlaytestRequest({ script, durationMs: Number(seconds) * 1000, ...(width ? { viewport: { width: Number(width), height: Number(height) } } : {}) })).not.toThrow();
    }
  });

  it('names every routed sub-skill in both UI languages', () => {
    const routed = skillFolders().flatMap((folder) => {
      const parent = readFileSync(path.join(SKILLS_ROOT, folder, 'SKILL.md'), 'utf8');
      return routedReferences(parent).map((file) => path.join(folder, file));
    });
    expect(routed.length).toBeGreaterThanOrEqual(8);
    for (const file of routed) {
      const text = readFileSync(path.join(SKILLS_ROOT, file), 'utf8');
      expect(frontmatterField(text, 'en_name'), file).toBeTruthy();
      expect(frontmatterField(text, 'zh_name'), file).toMatch(/\p{Script=Han}/u);
    }
  });

  it('resolves each routed sub-skill from the SKILL.md path the prompt index advertises', async () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'pixo-skill-refs-'));
    scratch.push(cwd);
    const catalog = await listSkills(['', SKILLS_ROOT]);
    const defaultSkills = selectDefaultProjectSkills({ catalog, engine: 'phaser' });
    const parents = defaultSkills.filter((skill) =>
      routedReferences(readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8')).length > 0);
    expect(parents.map((skill) => skill.id)).toEqual(expect.arrayContaining(['game-ui-hud', 'enemy-ai-state-machines']));

    // Mirrors server.ts: stage each default skill, then index it by its cwd-relative copy.
    const stagedSkillDirs = new Map<string, string>();
    for (const skill of parents) {
      const result = await stageActiveSkill(cwd, skillCwdAliasSegment(skill.dir), skill.dir);
      expect(result.staged, result.reason).toBe(true);
      stagedSkillDirs.set(skill.dir, path.relative(cwd, result.stagedPath!).replaceAll('\\', '/'));
    }
    const { stablePrompt } = composeProjectSkillContext({
      skills: [], defaultSkills: parents, stagedSkillDirs, streamFormat: 'claude-stream-json',
    });

    for (const skill of parents) {
      const line = stablePrompt.split('\n').find((entry) => entry.startsWith(`- ${JSON.stringify(skill.id)} |`));
      const advertised = line?.match(/SKILL\.md: "([^"]+)"$/)?.[1];
      expect(advertised, skill.id).toMatch(/^\.pixo-skills\//);
      const stagedSkill = path.join(cwd, advertised!);
      for (const file of routedReferences(readFileSync(stagedSkill, 'utf8'))) {
        expect(existsSync(path.join(path.dirname(stagedSkill), file)), `${skill.id}: ${file}`).toBe(true);
      }
    }
  });
});

describe('image checks in shipped skills', () => {
  it('ask for `pixo look` only where the run reads text only', () => {
    // `pixo look` refuses every runtime but the text-only OpenPixo-credits agent, so a skill that
    // sends every agent there makes Codex, Claude Code and OpenCode fail before looking themselves.
    const files = skillFolders().flatMap((folder) => {
      const dir = path.join(SKILLS_ROOT, folder);
      const refs = existsSync(path.join(dir, 'references')) ? readdirSync(path.join(dir, 'references')).filter((name) => name.endsWith('.md')).map((name) => path.join('references', name)) : [];
      return ['SKILL.md', ...refs].map((file) => path.join(folder, file));
    });
    const unconditional = files.flatMap((file) => readFileSync(path.join(SKILLS_ROOT, file), 'utf8').split(/\r?\n/)
      .map((line, index) => ({ line, at: `${file}:${index + 1}` }))
      .filter(({ line }) => [...line.matchAll(/`pixo look[^`]*`/g)].some((match) => !line.slice(match.index! + match[0].length).startsWith(' (text-only runs')))
      .map(({ at }) => at));
    expect(unconditional).toEqual([]);
  });
});

describe('sub-skill names', () => {
  it('serves each routed sub-skill of a shipped skill with its names', async () => {
    const catalog = await listSkills(['', SKILLS_ROOT]);
    const hud = catalog.find((skill) => skill.id === 'game-ui-hud');
    expect(hud?.subSkills).toContainEqual({
      id: 'health-bars', file: 'references/health-bars.md', displayName: { en: 'Health bars', 'zh-CN': '血条设计' },
    });
    for (const skill of catalog) {
      const routed = routedReferences(readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8'));
      expect((skill.subSkills ?? []).map((sub) => sub.file).sort(), skill.id).toEqual(expect.arrayContaining(routed));
    }
  });

  it('leaves out side files without names and skills without references', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pixo-sub-skills-'));
    scratch.push(root);
    writeFixtureSkill(root);
    writeFileSync(path.join(root, 'demo', 'references', 'notes.md'), '# Notes\n');
    mkdirSync(path.join(root, 'plain'));
    writeFileSync(path.join(root, 'plain', 'SKILL.md'), '---\nname: plain\ndescription: Plain.\n---\n\n# Plain\n');
    const catalog = await listSkills([root]);
    expect(catalog.find((skill) => skill.id === 'demo')?.subSkills).toEqual([
      { id: 'child', file: 'references/child.md', displayName: { en: 'Fixture child name', 'zh-CN': '夹具子技能名' } },
    ]);
    expect(catalog.find((skill) => skill.id === 'plain')).not.toHaveProperty('subSkills');
  });
});

describe('the composed prompt with sub-skill names', () => {
  it('is byte-for-byte the prompt without them', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'pixo-sub-skills-prompt-'));
    scratch.push(root);
    writeFixtureSkill(root);
    const [demo] = await listSkills([root]);
    expect(demo?.subSkills).toHaveLength(1);
    const staged = new Map([[demo!.dir, '.pixo-skills/demo-0123456789']]);
    const withoutNames = ({ subSkills: _subSkills, ...rest }: SkillInfo): SkillInfo => rest;

    const index = composeProjectSkillContext({ skills: [], defaultSkills: [demo!], stagedSkillDirs: staged, streamFormat: 'claude-stream-json' });
    expect(index.stablePrompt).toBe(renderProjectSkillIndex([{
      id: 'demo', name: 'Demo skill', description: 'Does a demo.', triggers: ['demo'],
      skillPath: '.pixo-skills/demo-0123456789/SKILL.md',
    }]));
    for (const streamFormat of ['claude-stream-json', 'plain']) {
      const enabled = (skill: SkillInfo) => composeProjectSkillContext({ skills: [skill], stagedSkillDirs: staged, streamFormat });
      expect(enabled(demo!), streamFormat).toEqual(enabled(withoutNames(demo!)));
      expect(enabled(demo!).stablePrompt, streamFormat).not.toMatch(/Fixture child name|夹具子技能名/);
    }
    expect(demo!.body).not.toMatch(/Fixture child name|夹具子技能名/);

    const catalog = await listSkills(['', SKILLS_ROOT]);
    const defaults = selectDefaultProjectSkills({ catalog, engine: 'phaser' });
    const real = (skills: SkillInfo[]) => composeProjectSkillContext({
      skills: [], defaultSkills: skills, stagedSkillDirs: new Map(skills.map((skill) => [skill.dir, `.pixo-skills/${skill.id}`])),
      streamFormat: 'claude-stream-json',
    }).stablePrompt;
    expect(defaults.some((skill) => skill.subSkills?.length)).toBe(true);
    expect(real(defaults)).toBe(real(defaults.map(withoutNames)));
  });
});

function writeFixtureSkill(root: string): void {
  const dir = path.join(root, 'demo');
  mkdirSync(path.join(dir, 'references'), { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), [
    '---', 'name: demo', 'en_name: Demo skill', 'description: Does a demo.', 'triggers:', '  - demo',
    'pixo:', '  mode: utility', '---', '', '# Demo', '',
    '## Focused design jobs', '', '| Job | Read |', '| --- | --- |', '| Child | [references/child.md](references/child.md) |', '',
  ].join('\n'));
  writeFileSync(path.join(dir, 'references', 'child.md'),
    '---\nen_name: Fixture child name\nzh_name: 夹具子技能名\n---\n\n# Child\n');
}

describe('packaging guidance in shipped skills', () => {
  // 2026-12-17 毒茶 run (D7): a Windows build used OpenPixo's own Electron by a path out of the game.
  it('makes the packager an exact dependency of the game and keeps the build inside the project', () => {
    const publish = readFileSync(path.join(SKILLS_ROOT, 'publish-game', 'SKILL.md'), 'utf8');
    expect(publish).toMatch(/^## A Windows desktop build$/m);
    expect(publish).toContain('pnpm add -D -E electron@');
    expect(publish).toContain('"onlyBuiltDependencies": ["electron"]');
    expect(publish).toMatch(/require\.resolve\('electron'\)|node_modules\/electron\/dist/);
    const frontmatter = publish.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    expect(frontmatter).toMatch(/^ {2}- Windows desktop build$/m);
    expect(frontmatter).toMatch(/^ {2}- .*桌面版/m);
    const steam = readFileSync(path.join(SKILLS_ROOT, 'steam-release', 'SKILL.md'), 'utf8');
    for (const [id, text] of [['publish-game', publish], ['steam-release', steam]] as const) {
      expect(text, id).toMatch(/exact version/);
      expect(text, id).toMatch(/outside the project folder/);
      expect(text, id).toMatch(/OpenPixo's own/);
    }
  });
});
