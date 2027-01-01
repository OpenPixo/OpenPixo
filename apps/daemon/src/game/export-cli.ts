/**
 * `pixo game export`: the web game as one HTML file that plays offline, written to
 * disk. Same route as the export menu (`routes/game-export.ts`). Under an agent's
 * token it builds here first, so the build runs inside the agent's sandbox.
 */
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { GAME_EXPORT_FILES_HEADER, GAME_EXPORT_ROOT_PATHS_HEADER, GAME_EXPORT_SAVED_HEADER, PRODUCT_CLI_NAME, type GameExportRequest, type GameVerifyContext } from '@openpixo/contracts';
import { resolveDaemonUrl } from '../daemon-url.js';
import { suggestedExportFilename } from '../export-cli-request.js';
import { FILE_REVIEW_USAGE, readPublicSelection } from '../publish/file-selection-cli.js';
import { runProjectBuild } from '../publish/build.js';
import { isWebProject } from '../publish/web-project.js';
import { gameToolResolver } from './verify.js';

export const GAME_EXPORT_USAGE = `${PRODUCT_CLI_NAME} game export [--project <id>] [--out <file>] [--zip] [--no-build] [--json]
  Builds the web game and writes it as one HTML file that plays offline (double-click it, or send it).
  --zip writes the same public files as a ZIP for hosting.
  PNG pictures are packed smaller with the same pixels and keep their names. The project's own files stay as they are.
  ${FILE_REVIEW_USAGE}
  Default output: exports/<game title>.html under the current folder.`;

export async function runGameExportCli(args: string[]): Promise<void> {
  let json = args.includes('--json');
  try {
    if (args.includes('--help') || args.includes('-h')) { console.log(GAME_EXPORT_USAGE); return; }
    const { values, positionals } = parseArgs({ args: args.slice(1), allowPositionals: true, options: {
      zip: { type: 'boolean' }, 'review-files': { type: 'boolean' }, 'public-files': { type: 'string' },
      project: { type: 'string' }, out: { type: 'string' }, 'no-build': { type: 'boolean' }, json: { type: 'boolean' }, 'daemon-url': { type: 'string' },
    } });
    json = values.json === true;
    if (positionals.length) throw new Error(`Usage: ${GAME_EXPORT_USAGE}`);
    const projectId = values.project ?? process.env.PIXO_PROJECT_ID;
    if (!projectId) throw new Error(`Project id required: pass --project <id>.\n${GAME_EXPORT_USAGE}`);
    const base = (await resolveDaemonUrl({ flagUrl: values['daemon-url'] ?? null })).replace(/\/$/u, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: new URL(base).origin };
    if (process.env.PIXO_TOOL_TOKEN) headers.authorization = `Bearer ${process.env.PIXO_TOOL_TOKEN}`;
    const project = `${base}/api/projects/${encodeURIComponent(projectId)}`;
    if (values['review-files']) {
      const response = await fetch(`${project}/game/export?review=export`, { headers });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? 'Cannot review the game files.');
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    const request: GameExportRequest = {
      ...(values['no-build'] ? { skipBuild: true } : {}),
      ...(values.zip ? { format: 'zip' } : {}),
      ...(values['public-files'] !== undefined ? { publicFiles: await readPublicSelection(values['public-files'], true) } : {}),
    };

    if (process.env.PIXO_TOOL_TOKEN && !request.skipBuild) {
      // The daemon will not run project commands for an agent's token: build here, in its sandbox.
      const response = await fetch(`${project}/game/verify/context`, { headers });
      const context = await response.json() as GameVerifyContext & { error?: { message?: string } };
      if (!response.ok) throw new Error(context.error?.message ?? `Could not read the project (${response.status})`);
      if (isWebProject(context.profile, context.projectDir)) {
        if (!json) console.error('Building the game...');
        await runProjectBuild({ profile: context.profile, projectDir: context.projectDir, resolveTool: gameToolResolver({ ...context.toolPaths }), retry: 'export again', ...(values.zip ? { relativePaths: true } : {}) });
      }
      request.skipBuild = true;
    } else if (!json && !request.skipBuild) console.error('Building the game...');

    let response: Response;
    try { response = await fetch(`${project}/game/export`, { method: 'POST', headers, body: JSON.stringify(request) }); }
    catch { throw new Error('OpenPixo could not be reached. Open the app and try again.'); }
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null;
      throw Object.assign(new Error(body?.error?.message ?? `The export failed (${response.status})`), { code: body?.error?.code });
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const name = suggestedExportFilename(response.headers.get('content-disposition') ?? '', values.zip ? 'zip' : 'html');
    const out = values.out === undefined ? path.join(await realpath('.'), 'exports', name) : path.resolve(values.out);
    const dir = path.dirname(out);
    await mkdir(dir, { recursive: true });
    if (values.out === undefined && (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir)) {
      throw new Error('The default exports folder is a link. Choose a destination with --out.');
    }
    await writeFile(out, bytes, { flag: values.out === undefined ? 'wx' : 'w' });
    const files = Number(response.headers.get(GAME_EXPORT_FILES_HEADER) ?? 0), savedBytes = Number(response.headers.get(GAME_EXPORT_SAVED_HEADER) ?? 0);
    const mb = (size: number) => `${(size / (1024 * 1024)).toFixed(1)} MB`;
    const warning = response.headers.get(GAME_EXPORT_ROOT_PATHS_HEADER)
      ? 'The game asks for its files at the top of the site, so in a subfolder, as on itch.io, it stays blank or loses pictures and sounds. Use relative paths, then export again.' : undefined;
    if (warning && !json) console.error(`Warning: ${warning}`);
    if (json) process.stdout.write(`${JSON.stringify({ path: out, bytes: bytes.length, files, savedBytes, ...(warning ? { warning } : {}) }, null, 2)}\n`);
    else if (values.zip) console.log(`Exported: ${out} (${mb(bytes.length)}, ${files} files for hosting).`);
    else console.log(`Exported: ${out} (${mb(bytes.length)}, ${files} files inside). Double-click it to play; it needs no internet.`);
    if (!json && savedBytes >= 1024 * 1024) console.log(`Its pictures are ${mb(savedBytes)} smaller than in the project, with the same pixels.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) process.stdout.write(`${JSON.stringify({ error: { message, code: (error as { code?: string }).code } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
