/**
 * What a growing skill catalogue costs, on generated catalogues of 100, 500 and 1,000 topics: as side files
 * under a fixed set of skills, and as skills of their own. Bytes are asserted exactly or against the shape of
 * the growth, times only against bounds far above a slow machine. `PIXO_SKILL_SCALE_REPORT=1` prints the
 * numbers and also copies the larger catalogues; `tests/runtime/skill-search.test.ts` in the web app does the
 * same for the search in Settings. "Cold" is the first time this process sees the files. The system may still
 * have them in memory.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { skillCwdAliasSegment, SKILLS_CWD_ALIAS, stageActiveSkill } from '../../src/cwd-aliases.js';
import { selectDefaultProjectSkills } from '../../src/game/default-skills.js';
import { composeProjectSkillContext, listSkills, type SkillInfo } from '../../src/skills.js';

const SKILLS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../skills');
const PARENTS = 30;
const REPORT = Boolean(process.env.PIXO_SKILL_SCALE_REPORT);
function report(title: string, rows: object[]) {
  if (!REPORT) return;
  console.log(title);
  console.table(rows);
}
const bytes = (text: string) => Buffer.byteLength(text.replaceAll('\r', ''));

const scratch: string[] = [];
const temp = () => scratch[scratch.push(mkdtempSync(path.join(tmpdir(), 'pixo-skill-scale-'))) - 1]!;
afterAll(() => { for (const dir of scratch) rmSync(dir, { recursive: true, force: true }); });

// About the size of the shipped files.
const text = (kilobytes: number) => 'One plain sentence about how this part of a game is built and checked. \n'.repeat(Math.round(kilobytes * 1024 / 72));
const name = (kind: string, n: number) => `${kind}-${String(n).padStart(4, '0')}`;
const topicRow = (topic: string) => `| Work on ${topic} | [references/${topic}.md](references/${topic}.md) |`;
function writeParent(root: string, id: string, topics: readonly string[] = []) {
  mkdirSync(path.join(root, id), { recursive: true });
  writeFileSync(path.join(root, id, 'SKILL.md'), [
    '---', `name: ${id}`, `description: "Build ${id} for a game, from the first version to a checked result. Fits every engine the project can use."`,
    'triggers:', `  - ${id} work`, `  - fix ${id}`, 'pixo:', '  mode: utility', '---', '', text(8), ...topics.map(topicRow), '',
  ].join('\n'));
}
function writeTopic(root: string, parent: string, topic: string) {
  mkdirSync(path.join(root, parent, 'references'), { recursive: true });
  writeFileSync(path.join(root, parent, 'references', `${topic}.md`), `---\nen_name: Topic ${topic}\nzh_name: 专题 ${topic}\n---\n\n${text(6)}`);
}
async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const result = await work();
  return [result, Math.round(performance.now() - start)];
}
function indexes(catalog: readonly SkillInfo[], engine = 'phaser') {
  const defaultSkills = selectDefaultProjectSkills({ catalog, engine });
  const stagedSkillDirs = new Map(defaultSkills.map(({ dir }) => [dir, `${SKILLS_CWD_ALIAS}/${skillCwdAliasSegment(dir)}`]));
  const compose = (lean: boolean) => composeProjectSkillContext({ skills: [], defaultSkills, lean, stagedSkillDirs, streamFormat: 'claude-stream-json' }).stablePrompt;
  return { count: defaultSkills.length, lean: compose(true), detailed: compose(false) };
}
async function stageAll(catalog: readonly SkillInfo[], cwd: string) {
  for (const { dir } of catalog) expect((await stageActiveSkill(cwd, skillCwdAliasSegment(dir), dir)).staged).toBe(true);
}

describe.each([100, 500, 1000])('%i topics', (count) => {
  const topics = Array.from({ length: count }, (_, n) => name('topic', n));
  const parentOf = (n: number) => name('skill', n % PARENTS);
  const writeParents = (root: string, routed: boolean) => {
    for (let p = 0; p < PARENTS; p += 1) writeParent(root, name('skill', p), routed ? topics.filter((_, n) => n % PARENTS === p) : []);
  };
  const writeTopics = (root: string) => topics.forEach((topic, n) => writeTopic(root, parentOf(n), topic));

  it('change no byte of the prompt as side files, and cost a line each as skills', async () => {
    const rows: object[] = [];
    async function measure(shape: string, at: string) {
      const [catalog, coldScan] = await timed(() => listSkills(['', at]));
      const [, warmScan] = await timed(() => listSkills(['', at]));
      const index = indexes(catalog);
      const parentRead = bytes(readFileSync(path.join(at, name('skill', 0), 'SKILL.md'), 'utf8'));
      const row = { shape, skills: catalog.length, leanBytes: bytes(index.lean), detailedBytes: bytes(index.detailed), parentRead, coldScan, warmScan };
      for (const ms of [coldScan, warmScan]) expect(ms).toBeLessThan(30_000);
      if (!REPORT && count > 100) return { index, parentRead };
      const cwd = temp();
      const [, coldStaging] = await timed(() => stageAll(catalog, cwd));
      const [, warmStaging] = await timed(() => stageAll(catalog, cwd));
      for (const ms of [coldStaging, warmStaging]) expect(ms).toBeLessThan(120_000);
      rows.push({ ...row, coldStaging, warmStaging });
      return { index, parentRead };
    }

    const root = temp();
    writeParents(root, false);
    const before = await measure('no topics', root);

    // Only child metadata is added: same ids, descriptions and folders.
    writeTopics(root);
    const withTopics = await listSkills(['', root]);
    expect(withTopics.flatMap(({ subSkills = [] }) => subSkills)).toHaveLength(count);
    expect(indexes(withTopics)).toEqual(before.index);
    // The same once each skill also links its topics.
    writeParents(root, true);
    expect(indexes(await listSkills(['', root]))).toEqual(before.index);

    // In a folder of its own, so that the first scan is a first scan.
    const nested = temp();
    writeParents(nested, true);
    writeTopics(nested);
    const routed = await measure('topics as side files', nested);
    // The row that leads to a topic costs bytes where the skill is read.
    const firstRows = topics.filter((_, n) => n % PARENTS === 0).map(topicRow).join('\n') + '\n';
    expect(routed.parentRead - before.parentRead).toBe(bytes(firstRows));

    const flat = temp();
    writeParents(flat, false);
    for (const topic of topics) writeParent(flat, topic);
    const grown = await measure('topics as skills', flat);
    expect(grown.index.count).toBe(PARENTS + count);
    for (const form of ['lean', 'detailed'] as const) {
      const perLine = (bytes(grown.index[form]) - bytes(before.index[form])) / count;
      expect(perLine, form).toBeGreaterThan(80);
      expect(perLine, form).toBeLessThan(600);
    }
    report(`${count} topics (bytes, milliseconds)`, rows);
  }, 600_000);
});

describe('the bundled catalogue', () => {
  it('keeps the index of a Phaser project small, and a topic cheaper than every topic', async () => {
    const [catalog, scan] = await timed(() => listSkills(['', SKILLS_ROOT]));
    const [, rescan] = await timed(() => listSkills(['', SKILLS_ROOT]));
    const { count, lean, detailed } = indexes(catalog);
    const read = (...files: string[]) => files.reduce((sum, file) => sum + bytes(readFileSync(path.join(SKILLS_ROOT, 'game-ui-hud', file), 'utf8')), 0);
    const hud = catalog.find(({ id }) => id === 'game-ui-hud')!;
    const withTopic = (topic: string) => read('SKILL.md', `references/${topic}.md`);
    report('Bundled catalogue, Phaser project, bundled defaults (bytes, milliseconds)', [{
      skills: count, leanBytes: bytes(lean), detailedBytes: bytes(detailed), parent: read('SKILL.md'),
      healthBars: withTopic('health-bars'), damageNumbers: withTopic('damage-numbers'), pause: withTopic('pause-and-focus'),
      allTopics: read('SKILL.md', ...hud.subSkills!.map(({ file }) => file)), scan, rescan,
    }]);
    expect(bytes(lean)).toBeLessThan(12_000);
    expect(bytes(lean)).toBeLessThan(bytes(detailed) / 2);
    for (const { file } of hud.subSkills!) expect(read('SKILL.md', file)).toBeLessThan(40_000);
  });
});
