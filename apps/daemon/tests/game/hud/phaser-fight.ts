import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import nodeModule from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const gameSdk = fileURLToPath(new URL('../../../../../game-sdk/', import.meta.url));
export const hudSdk = join(gameSdk, 'openpixo-hud');

/** A server as a game's own dev server: it prints its address, and hands out the files of this folder only. */
const SERVER = `import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
const KINDS = { html: 'text/html', js: 'text/javascript', json: 'application/json' };
const server = createServer(async (request, response) => {
  const name = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html';
  const file = name === 'phaser.js' ? 'node_modules/phaser/dist/phaser.esm.min.js' : /^(?:[\\w-]+\\/)?[\\w-]+\\.(?:html|js|json)$/.test(name) ? name : null;
  const body = file && await readFile(new URL(file, import.meta.url)).catch(() => null);
  response.writeHead(body ? 200 : 404, { 'content-type': KINDS[name.split('.').at(-1)] ?? 'text/plain' });
  response.end(body ?? '');
});
server.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + server.address().port + '/'));
`;
const MAIN = `import * as Phaser from './phaser.js';
import * as combat from './combat.js';
import * as labels from './pixo-labels.js';
import * as health from './pixo-health.js';
import { startFight } from './fight.js';
startFight(Phaser, { ...combat, ...labels, ...health }, new URLSearchParams(location.search));
`;

/** A Phaser game without a build step: the files that start it, and its own `main.js`. `phaser` is an installed Phaser 3 package. It is copied, never linked, so that deleting the game cannot reach it. */
export async function createPhaserPage(root: string, phaser: string, main: string): Promise<void> {
  const { version } = JSON.parse(await readFile(join(phaser, 'package.json'), 'utf8')) as { version: string };
  await mkdir(join(root, 'node_modules', 'phaser', 'dist'), { recursive: true });
  await Promise.all([
    cp(join(phaser, 'package.json'), join(root, 'node_modules', 'phaser', 'package.json')),
    cp(join(phaser, 'dist', 'phaser.esm.min.js'), join(root, 'node_modules', 'phaser', 'dist', 'phaser.esm.min.js')),
    writeFile(join(root, 'main.js'), main),
    writeFile(join(root, 'server.js'), SERVER),
    writeFile(join(root, 'package.json'), JSON.stringify({ name: 'hud-fight', private: true, type: 'module', scripts: { dev: 'node server.js' }, dependencies: { phaser: version } }, null, 2)),
    writeFile(join(root, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Fight</title><link rel="icon" href="data:,"><style>body{margin:0;background:#000;overflow:hidden}canvas{display:block}</style><script type="module" src="main.js"></script>\n'),
  ]);
}

/**
 * Puts the fight of `game-sdk/openpixo-hud/checks/fight.ts` into a folder as a game of its own, with the files of the SDK as a game gets
 * them.
 */
export async function createGameHudFight(root: string, phaser: string): Promise<string> {
  const strip = (nodeModule as unknown as { stripTypeScriptTypes(code: string): string }).stripTypeScriptTypes;
  const script = async (from: string, to: string) => writeFile(join(root, to), strip(await readFile(from, 'utf8')));
  const { version: presets, presets: all } = JSON.parse(await readFile(join(hudSdk, 'presets.json'), 'utf8')) as { version: number; presets: { id: string; style: object }[] };
  await createPhaserPage(root, phaser, MAIN);
  await mkdir(join(root, 'hud'));
  await Promise.all([
    script(join(hudSdk, 'web', 'pixo-labels.ts'), 'pixo-labels.js'),
    script(join(hudSdk, 'web', 'pixo-health.ts'), 'pixo-health.js'),
    script(join(gameSdk, 'openpixo-gameplay', 'combat.ts'), 'combat.js'),
    script(join(hudSdk, 'checks', 'fight.ts'), 'fight.js'),
    ...all.map(({ id, style }) => writeFile(join(root, 'hud', `${id}.json`), JSON.stringify({ preset: id, version: presets, ...style }, null, 2))),
  ]);
  return root;
}
