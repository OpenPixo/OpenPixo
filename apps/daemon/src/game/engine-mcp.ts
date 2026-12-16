import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { EngineProfile, McpServerConfig } from '@openpixo/contracts';
import { resolveOnPath } from '../runtimes/executables.js';
import { isUnityEditorExecutable } from './unity-locate.js';

/** The MCP server name agents see for Unity's own server, e.g. `mcp__unity__…` in Claude Code. */
export const UNITY_MCP_SERVER_ID = 'unity';

/** The Unity project folder: the one holding `ProjectSettings/`, which may be a subfolder of the game. */
export function unityProjectDir(projectDir: string, profile: Pick<EngineProfile, 'evidence'>): string {
  const marker = profile.evidence.find(file => file === 'ProjectSettings/ProjectVersion.txt' || file.endsWith('/ProjectSettings/ProjectVersion.txt'));
  const relative = marker ? path.posix.dirname(path.posix.dirname(marker)) : '.';
  return path.resolve(projectDir, ...relative.split('/'));
}

/** `unity mcp` drives the Editor through the Pipeline package; without it the server has no tools. */
function hasPipelinePackage(unityDir: string): boolean {
  try {
    const manifest: unknown = JSON.parse(readFileSync(path.join(unityDir, 'Packages', 'manifest.json'), 'utf8').replace(/^﻿/u, ''));
    const dependencies = (manifest as { dependencies?: unknown }).dependencies;
    return Boolean(dependencies && typeof dependencies === 'object' && Object.hasOwn(dependencies, 'com.unity.pipeline'));
  } catch { return false; }
}

/** A server the user already set up that runs Unity's own `unity mcp`, e.g. from the `unity-cli-mcp` preset. */
function runsUnityCliMcp(server: McpServerConfig): boolean {
  const command = path.basename(server.command ?? '').replace(/\.exe$/iu, '').toLowerCase();
  return server.transport === 'stdio' && command === 'unity' && server.args?.[0] === 'mcp';
}

/**
 * MCP servers a run gets because of its engine. A Unity project gets Unity's
 * own server (`unity mcp`, from the Unity CLI) for the project's folder when
 * the Unity CLI is installed and the project has `com.unity.pipeline`. The
 * user's own servers win: nothing is added when one already runs `unity mcp`
 * or uses the same name. Its tools work while the Editor has the project open.
 */
export function engineMcpServers(input: {
  profile: Pick<EngineProfile, 'engine' | 'evidence'> | null | undefined;
  projectDir: string | null | undefined;
  configured: readonly McpServerConfig[];
  lookup?: (bin: string) => string | null;
}): McpServerConfig[] {
  const { profile, projectDir } = input;
  if (profile?.engine !== 'unity' || !projectDir) return [];
  if (input.configured.some(server => server.enabled && (server.id === UNITY_MCP_SERVER_ID || runsUnityCliMcp(server)))) return [];
  // The Editor is also named `unity`; only the Unity CLI has `mcp`.
  const cli = (input.lookup ?? resolveOnPath)('unity');
  if (!cli || isUnityEditorExecutable(cli)) return [];
  const unityDir = unityProjectDir(projectDir, profile);
  if (!hasPipelinePackage(unityDir)) return [];
  return [{
    id: UNITY_MCP_SERVER_ID, label: 'Unity (official, Unity CLI)', transport: 'stdio', enabled: true,
    command: cli, args: ['mcp', '--project-path', unityDir],
    // stdout carries the protocol; keep the CLI from printing a banner or asking questions.
    env: { UNITY_NO_BANNER: '1', UNITY_NON_INTERACTIVE: '1' },
  }];
}
