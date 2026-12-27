// Repair ~/.codex/config.toml before launching a Codex CLI that refuses it.
//
// The file belongs to the user and is shared by every Codex on the machine, so
// it is edited only for a CLI version known to exit on what it contains:
//
// - Before 0.131.0, `service_tier` had to be "fast" or "flex". Anything else,
//   such as the "priority" the Codex app writes for Fast, stopped the CLI with
//   "unknown variant". Since 0.131.0 any value is accepted, and removing the
//   line would silently switch the user's Fast mode off.
// - Before 0.119.0, `[features]` held booleans only, and a `[features.*]` table
//   stopped the CLI with "invalid type: map, expected a boolean". Later versions
//   accept tables for a growing set of features.
//
// Both boundaries come from the config types in the tagged Codex sources. For a
// newer or unreadable version the file stays as it is, and Codex reports
// anything it cannot use itself.
//
// An old CLI parses config.toml before any -c override, so fixing the file on
// disk is the only way to keep it from exiting. The offending line or table is
// removed rather than replaced, which leaves the choice to Codex's default.
// Everything else is preserved verbatim.

import { randomBytes } from 'node:crypto';
import { rename, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expandHomePath } from './runtimes/paths.js';

/**
 * Resolve the path to the Codex CLI config file, respecting CODEX_HOME.
 *
 * Mirrors the resolution used by codex-pets.ts and the codex agentCliEnv
 * allowlist so all daemon code agrees on the config location.
 *
 * `~/` and `~\` prefixes in CODEX_HOME are expanded to the OS home directory,
 * matching the behaviour of `expandConfiguredEnv` in `runtimes/paths.ts` that
 * the Codex child process sees via `spawnEnvForAgent`. Without this expansion
 * a user-configured `CODEX_HOME=~/.codex-alt` would resolve to the literal
 * path `~/.codex-alt/config.toml` in the normalizer while the child process
 * expands it to `<homedir>/.codex-alt/config.toml`, causing the normalizer to
 * patch the wrong (non-existent) path and leave the real config untouched.
 */
export function resolveCodexConfigPath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const raw = env.CODEX_HOME?.trim();
  const home = raw ? expandHomePath(raw) : path.join(os.homedir(), '.codex');
  return path.join(home, 'config.toml');
}

/**
 * Strip a trailing TOML comment from a line, honoring quoted strings so a `#`
 * inside a quoted value (e.g. `env_key = "A#B"`) is preserved.
 */
function stripTomlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === '#' && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
}

/** Read a `key = "value"` (single- or double-quoted) string, or null. */
function matchQuotedValue(line: string, key: string): string | null {
  const match = new RegExp(`^${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(line);
  if (!match) return null;
  const value = (match[1] ?? match[2] ?? '').trim();
  return value.length > 0 ? value : null;
}

/**
 * Resolve the `env_key` of the currently-selected Codex provider from a
 * config.toml string, or null when there is no custom provider / env_key.
 *
 * Codex custom providers name the environment variable holding their API key
 * via `env_key`, e.g.:
 *
 *   model_provider = "azure"
 *   [model_providers.azure]
 *   env_key = "AZURE_OPENAI_API_KEY"
 *
 * Consumed by the auth probe (`runtimes/auth.ts`) so a working custom-provider
 * Codex install isn't reported as unauthenticated just because
 * `codex login status` (a ChatGPT/OpenAI-login check) exits non-zero.
 *
 * Deliberately a narrow line scanner rather than a full TOML parse — matching
 * this module's regex-scoped handling of config.toml (the daemon ships no TOML
 * parser); it reads only the two fields it needs.
 */
export function extractCodexProviderEnvKey(toml: string): string | null {
  const lines = String(toml || '').split(/\r?\n/);

  // The selected provider is a root-table key, which in TOML must appear before
  // the first `[table]` header.
  let provider: string | null = null;
  for (const raw of lines) {
    const line = stripTomlComment(raw).trim();
    if (line.startsWith('[')) break;
    const value = matchQuotedValue(line, 'model_provider');
    if (value) {
      provider = value;
      break;
    }
  }
  if (!provider) return null;

  // Walk the `[model_providers.<provider>]` table and return its `env_key`.
  const headerRe =
    /^\[\s*model_providers\.\s*(?:"([^"]*)"|'([^']*)'|([A-Za-z0-9_.-]+))\s*\]$/;
  let inSelectedTable = false;
  for (const raw of lines) {
    const line = stripTomlComment(raw).trim();
    if (line.startsWith('[')) {
      const match = headerRe.exec(line);
      const name = match ? (match[1] ?? match[2] ?? match[3]) : null;
      inSelectedTable = name === provider;
      continue;
    }
    if (!inSelectedTable) continue;
    const value = matchQuotedValue(line, 'env_key');
    if (value) return value;
  }
  return null;
}

/**
 * Read the selected Codex provider's `env_key` from the on-disk config.toml
 * (honoring CODEX_HOME). Returns null when the file is absent/unreadable or
 * declares no custom provider env_key.
 */
export async function readCodexProviderEnvKey(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  try {
    const toml = await readFile(resolveCodexConfigPath(env), 'utf8');
    return extractCodexProviderEnvKey(toml);
  } catch {
    return null;
  }
}

/** The only `service_tier` values a Codex CLI before 0.131.0 accepts. */
const OLD_SERVICE_TIERS = new Set(['fast', 'flex']);

/** First 0.x minor versions that accept what an older Codex CLI exits on. */
const ANY_SERVICE_TIER_SINCE_MINOR = 131;
const FEATURE_TABLES_SINCE_MINOR = 119;

/**
 * The minor version of a 0.x Codex CLI, or null for any other version text.
 * A prerelease counts as its release, so an uncertain one is left alone.
 */
function codexMinorVersion(cliVersion: string | null): number | null {
  const match = /(?:^|[^\d.])0\.(\d+)\.\d+/.exec(cliVersion ?? '');
  return match ? Number(match[1]) : null;
}

function splitLinesPreservingEndings(content: string): string[] {
  const lines = content.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? [];
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function tableHeaderName(line: string): string | null {
  const withoutLineEnding = line.replace(/\r\n$|\n$|\r$/, '');
  const trimmed = withoutLineEnding.trim();
  const arrayHeader = trimmed.match(/^\[\[([^\]\r\n]+)\]\][^\S\r\n]*(?:#.*)?$/);
  const arrayHeaderName = arrayHeader?.[1];
  if (arrayHeaderName) return arrayHeaderName.trim();
  const tableHeader = trimmed.match(/^\[([^\]\r\n]+)\][^\S\r\n]*(?:#.*)?$/);
  const tableName = tableHeader?.[1];
  if (tableName) return tableName.trim();
  return null;
}

function removeNestedFeaturesTables(content: string): string {
  let droppingNestedFeaturesTable = false;
  return splitLinesPreservingEndings(content)
    .filter((line) => {
      const headerName = tableHeaderName(line);
      if (headerName) droppingNestedFeaturesTable = headerName.startsWith('features.');
      return !droppingNestedFeaturesTable;
    })
    .join('');
}

/**
 * Remove from a config.toml string what the given Codex CLI version exits on:
 * a standalone `service_tier` line outside {@link OLD_SERVICE_TIERS}, and any
 * nested `[features.*]` table.
 *
 * Returns `null` when this version accepts the file, or when the version is
 * unknown. Otherwise returns the patched content.
 */
export function normalizeCodexConfigContent(
  content: string,
  cliVersion: string | null,
): string | null {
  const minor = codexMinorVersion(cliVersion);
  if (minor === null) return null;
  let patched = content;
  if (minor < ANY_SERVICE_TIER_SINCE_MINOR) patched = removeRefusedServiceTiers(patched);
  if (minor < FEATURE_TABLES_SINCE_MINOR) patched = removeNestedFeaturesTables(patched);
  return patched === content ? null : patched;
}

function removeRefusedServiceTiers(content: string): string {
  // Match ONLY a standalone service_tier key line *and its line terminator*,
  // anchored to the start of the line (multiline `m` flag) so an invalid line
  // can be removed cleanly (line + newline) instead of leaving a blank line,
  // and so `service_tier` text inside another key's value or a comment is
  // never touched.
  //
  // Pattern breakdown (horizontal-whitespace class `[^\S\r\n]` never crosses
  // a line boundary, unlike `\s`):
  //   ^([^\S\r\n]*)             — indentation (group 1, horizontal ws only)
  //   service_tier              — literal key name
  //   ([^\S\r\n]*=[^\S\r\n]*)   — = with optional surrounding ws (group 2)
  //   (["'])([^"'\r\n]*)\3      — quoted value (group 3 = quote, group 4 = value)
  //   ([^\S\r\n]*(?:#[^\r\n]*)?) — trailing ws + optional inline comment (group 5)
  //   (\r?\n|$)                 — the line terminator, or EOF (group 6)
  //
  // This deliberately avoids matching:
  //   - `some_key = "I need priority service_tier"`  (value of another key)
  //   - `# service_tier = "priority"`               (commented-out key)
  // Valid lines (`"fast"` / `"flex"`) are matched but returned unchanged.
  const pattern =
    /^([^\S\r\n]*)service_tier([^\S\r\n]*=[^\S\r\n]*)(["'])([^"'\r\n]*)\3([^\S\r\n]*(?:#[^\r\n]*)?)(\r?\n|$)/gm;

  return content.replace(
    pattern,
    (match: string, _indent, _eq, _quote, value: string) =>
      OLD_SERVICE_TIERS.has(value) ? match : '',
  );
}

/**
 * Injectable I/O layer for `normalizeCodexConfigFile`.
 * Production code uses the real `node:fs/promises` functions; tests inject
 * stubs to exercise failure paths without filesystem tricks.
 */
export interface CodexConfigIO {
  readFile: (path: string, encoding: BufferEncoding) => Promise<string>;
  writeFile: (path: string, data: string, encoding: BufferEncoding) => Promise<void>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  unlink: (path: string) => Promise<void>;
}

const defaultIO: CodexConfigIO = { readFile, writeFile, rename, unlink };

/**
 * Read `~/<codex-home>/config.toml` and remove what the Codex CLI about to run
 * would exit on. The file is written back only when a change was made.
 *
 * The write is performed atomically: the patched content is written to a
 * sibling temp file in the same directory (same filesystem, so the rename is
 * always atomic), then renamed over the original. This prevents partial writes
 * from corrupting the config if the process is interrupted mid-write.
 *
 * A missing or unreadable config.toml is silently ignored — Codex uses
 * built-in defaults in that case. Write/rename failures are logged with
 * `console.warn` so they appear in daemon logs without blocking the launch.
 *
 * @param env - Process environment, injectable for testing.
 * @param readCliVersion - The version text of the Codex CLI about to run, or
 *   null. Called only when some version would refuse the file.
 * @param io  - I/O layer, injectable for testing (defaults to node:fs/promises).
 */
export async function normalizeCodexConfigFile(
  env: NodeJS.ProcessEnv,
  readCliVersion: () => Promise<string | null>,
  io: CodexConfigIO = defaultIO,
): Promise<void> {
  const configPath = resolveCodexConfigPath(env);
  let patched: string | null;
  try {
    const before = await io.readFile(configPath, 'utf8');
    if (normalizeCodexConfigContent(before, 'codex-cli 0.0.0') === null) return;
    const cliVersion = await readCliVersion();
    // Reading the version starts a process. Read the file again so a change the
    // user made meanwhile is not overwritten.
    patched = normalizeCodexConfigContent(await io.readFile(configPath, 'utf8'), cliVersion);
  } catch {
    // File absent or unreadable — nothing to normalize.
    return;
  }
  if (patched === null) return;

  // Write to a sibling temp file, then atomically rename over the target.
  // Same directory → same filesystem → rename is atomic on POSIX and
  // effectively atomic on Windows (no partial-read window).
  const tmpPath =
    configPath + '.' + randomBytes(4).toString('hex') + '.tmp';
  try {
    await io.writeFile(tmpPath, patched, 'utf8');
    await io.rename(tmpPath, configPath);
  } catch (err) {
    // Log the failure so it surfaces in daemon logs, but do not block launch.
    // The Codex CLI will surface the original parse error which is actionable.
    console.warn('[codex-config-normalize] atomic write failed:', err);
    // Best-effort removal of the temp file; ignore secondary errors.
    await io.unlink(tmpPath).catch(() => {});
  }
}
