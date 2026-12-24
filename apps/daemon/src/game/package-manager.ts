import type { GamePackageManager } from '@openpixo/contracts';
export const GAME_PACKAGE_LOCKS = [
  ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['package-lock.json', 'npm'],
] as const;

const GAME_PACKAGE_MANAGERS: readonly string[] = ['npm', 'pnpm', 'yarn', 'bun'] satisfies GamePackageManager[];

export function isGamePackageManager(tool: string): tool is GamePackageManager {
  return GAME_PACKAGE_MANAGERS.includes(tool);
}

/**
 * What installs a game's packages and runs its scripts when the manager it asks for is not
 * installed: npm, which comes with OpenPixo. Null for npm itself and for any other tool.
 */
export function standInPackageManager(tool: string): GamePackageManager | null {
  return isGamePackageManager(tool) && tool !== 'npm' ? 'npm' : null;
}

/** Run/build/install honor the manifest first, then the same lockfile precedence. */
export function gamePackageManager(declared: unknown, hasFile: (name: string) => boolean): GamePackageManager {
  const match = typeof declared === 'string' ? /^(npm|pnpm|yarn|bun)@[^\s]+$/.exec(declared) : null;
  return match ? match[1] as GamePackageManager : GAME_PACKAGE_LOCKS.find(([file]) => hasFile(file))?.[1] ?? 'npm';
}
