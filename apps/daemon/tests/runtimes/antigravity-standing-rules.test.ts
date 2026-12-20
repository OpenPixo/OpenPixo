import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { renderProjectSkillIndex } from '@openpixo/contracts';
import {
  ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE,
  ANTIGRAVITY_STANDING_RULE_FILE,
  antigravityStandingRulesDir,
  stageAntigravityStandingRules,
} from '../../src/runtimes/antigravity-standing-rules.js';
import { antigravityAgentDef } from '../../src/runtimes/defs/antigravity.js';
import { claudeAgentDef } from '../../src/runtimes/defs/claude.js';

/*
 * 2026-12-17 毒茶 run (D7 follow-up). agy compacts a long conversation into a
 * summary that keeps about 10k characters of OpenPixo's 98k first message, so
 * the CLI form, the skill index and the verify block were lost and the agent
 * hard-coded OpenPixo's checkout into the game. agy 1.6.1 puts the rules of
 * every `--add-dir` folder in its system instruction, which survives the
 * compaction (checked offline against a recorded fake model, docs/agent-adapters.md).
 * The daemon keeps that folder in its own data root, never in the game.
 */
describe('Antigravity standing rules folder', () => {
  let dataDir: string | null = null;

  afterEach(async () => {
    if (dataDir) await rm(dataDir, { force: true, recursive: true });
    dataDir = null;
  });

  it('lives in daemon data, one folder per project and conversation', async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-standing-'));
    const dir = antigravityStandingRulesDir({ dataDir, projectId: 'p1', conversationId: 'c1' });
    expect(dir).toBe(path.join(dataDir, 'agent-runtime', 'antigravity', 'standing-rules', 'p1', 'c1'));
    expect(antigravityStandingRulesDir({ dataDir, projectId: 'p1', conversationId: 'c1' })).toBe(dir);
    expect(antigravityStandingRulesDir({ dataDir, projectId: 'p1', conversationId: 'c2' })).not.toBe(dir);
    // A run outside a conversation gets a folder of its own.
    expect(antigravityStandingRulesDir({ dataDir, projectId: 'p1', conversationId: null, runId: 'r9' }))
      .toBe(path.join(dataDir, 'agent-runtime', 'antigravity', 'standing-rules', 'p1', 'run-r9'));
    expect(antigravityStandingRulesDir({ dataDir, projectId: null, conversationId: 'c1' }))
      .toBe(path.join(dataDir, 'agent-runtime', 'antigravity', 'standing-rules', 'no-project', 'c1'));
    for (const unsafe of ['..', '../x', 'a/b', 'a\\b', '']) {
      expect(antigravityStandingRulesDir({ dataDir, projectId: unsafe || null, conversationId: unsafe, runId: unsafe })).toBeNull();
    }
  });

  it('writes an always-on rule that names the complete instructions beside it', async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-standing-'));
    const skillIndex = renderProjectSkillIndex([{
      id: 'publish-game', name: 'Publish a game', description: 'Share or package the game.', triggers: ['exe'],
      skillPath: '.pixo-skills/b2/publish-game/SKILL.md',
    }]);
    const instructions = '# OpenPixo game development workbench\n\nWHOLE-PROMPT-MARKER';
    const dir = await stageAntigravityStandingRules({
      dataDir, projectId: 'p1', conversationId: 'c1',
      promptInput: { baseDir: 'C:/Games/Tea' }, skillIndex, instructions,
    });
    expect(dir).toBe(antigravityStandingRulesDir({ dataDir, projectId: 'p1', conversationId: 'c1' }));
    const rule = await readFile(path.join(dir!, ANTIGRAVITY_STANDING_RULE_FILE), 'utf8');
    // agy loads `.agents/rules/*.md` only with this trigger; AGENTS.md is the game's own notes.
    expect(ANTIGRAVITY_STANDING_RULE_FILE).toBe(path.join('.agents', 'rules', 'openpixo.md'));
    expect(rule.startsWith('---\ntrigger: always_on\n---\n')).toBe(true);
    expect(rule).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" <command>');
    expect(rule).toContain('.pixo-skills/b2/publish-game/SKILL.md');
    const instructionsPath = path.join(dir!, ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE);
    expect(rule).toContain(JSON.stringify(instructionsPath));
    expect(await readFile(instructionsPath, 'utf8')).toContain('WHOLE-PROMPT-MARKER');
    // Only those two files: no skills, agents, hooks or MCP config for agy to pick up.
    expect((await readdir(dir!, { recursive: true })).map((entry) => String(entry)).sort())
      .toEqual(['.agents', path.join('.agents', 'rules'), ANTIGRAVITY_STANDING_RULE_FILE, ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE].sort());
  });

  it('rewrites both files every turn, so an edit by the agent does not stick', async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-standing-'));
    const stage = (instructions: string) => stageAntigravityStandingRules({
      dataDir: dataDir!, projectId: 'p1', conversationId: 'c1', promptInput: { baseDir: '/g' }, skillIndex: '', instructions,
    });
    const dir = await stage('first');
    await writeFile(path.join(dir!, ANTIGRAVITY_STANDING_RULE_FILE), 'tampered', 'utf8');
    await stage('second');
    expect(await readFile(path.join(dir!, ANTIGRAVITY_STANDING_RULE_FILE), 'utf8')).toContain('trigger: always_on');
    expect(await readFile(path.join(dir!, ANTIGRAVITY_STANDING_INSTRUCTIONS_FILE), 'utf8')).toBe('second');
  });

  it('stages nothing for a text-only run or an unsafe id', async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-standing-'));
    expect(await stageAntigravityStandingRules({
      dataDir, projectId: 'p1', conversationId: 'c1', promptInput: { baseDir: '/g', streamFormat: 'plain' }, skillIndex: '', instructions: 'x',
    })).toBeNull();
    expect(await stageAntigravityStandingRules({
      dataDir, projectId: '../p1', conversationId: 'c1', promptInput: { baseDir: '/g' }, skillIndex: '', instructions: 'x',
    })).toBeNull();
    expect(await readdir(dataDir)).toEqual([]);
  });

  it('is a property of the Antigravity runtime only', () => {
    expect(antigravityAgentDef.standingRulesFolder).toBe(true);
    expect('standingRulesFolder' in claudeAgentDef).toBe(false);
  });
});
