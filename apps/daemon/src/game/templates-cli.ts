import { PRODUCT_CLI_NAME } from '@openpixo/contracts';
import { DESIGN_CLI_USAGE, describeNotAdded, designFollowUps, putDesignIntoGame, readDesign, type DesignOnDisk } from './design-cli.js';
import { GAME_SETUP_CLI_USAGE, gameSetupFromCliFlags } from './setup-cli.js';
import type {
  ApiErrorResponse,
  CheckGameTargetRequest,
  CheckGameTargetResponse,
  CreateGameFromTemplateRequest,
  GameTemplatesResponse,
  CreateGameFromTemplateResponse,
} from '@openpixo/contracts';

interface Flags {
  [setupFlag: string]: string | boolean | undefined;
  template?: string;
  dir?: string;
  name?: string;
  /** A design document, a picture or a folder with both, from anywhere on this computer. */
  design?: string;
  json?: boolean;
  'create-parent'?: boolean;
}

export type GameTemplateCliCommand = 'game-templates' | 'create-game' | 'check-game';

export async function runGameTemplateProjectCli(
  command: GameTemplateCliCommand,
  flags: Flags,
  deps: {
    base: string;
    requestHeaders: Record<string, string>;
  },
): Promise<void> {
  try {
    let input: CreateGameFromTemplateRequest | CheckGameTargetRequest | undefined;
    let endpoint = '/api/game-templates';
    let design: DesignOnDisk | undefined;
    const headers: Record<string, string> = { ...deps.requestHeaders };
    if (command === 'game-templates') {
      // A setup file can include private project notes and paths. Only the
      // matching criteria belong in the URL and any request logs.
      const setup = await gameSetupFromCliFlags(flags);
      const query = new URLSearchParams();
      if (setup?.genre) query.set('genre', setup.genre);
      if (setup?.perspective) query.set('perspective', setup.perspective);
      if (setup?.modules?.length) query.set('modules', setup.modules.join(','));
      for (const field of ['world', 'combat', 'progression'] as const) {
        const value = setup?.architecture?.[field];
        if (value) query.set(field, value);
      }
      if (query.size) endpoint += `?${query}`;
    } else if (command === 'create-game') {
      if (!flags.template || !flags.dir || !flags.name) {
        throw new Error(`Usage: ${PRODUCT_CLI_NAME} project create-game --template <id> --dir <absolute parent> --name <name> [--create-parent] [--design <file or folder>] [setup flags] [--json]

${DESIGN_CLI_USAGE}

${GAME_SETUP_CLI_USAGE}`);
      }
      const setup = await gameSetupFromCliFlags(flags);
      if (typeof flags.design === 'string') design = await readDesign(flags.design, setup);
      input = { templateId: flags.template, parentDir: flags.dir, name: flags.name,
        ...(flags['create-parent'] === true ? { createParent: true } : {}), ...(setup ? { setup } : {}),
        ...(design ? { followUps: designFollowUps(design) } : {}) };
      endpoint = '/api/projects/game-from-template';
    } else if (command === 'check-game') {
      if (!flags.dir || !flags.name) {
        throw new Error(`Usage: ${PRODUCT_CLI_NAME} project check-game --dir <absolute parent> --name <name> [--create-parent] [--json]`);
      }
      input = { parentDir: flags.dir, name: flags.name, ...(flags['create-parent'] === true ? { createParent: true } : {}) };
      endpoint = '/api/projects/game-from-template/check';
    }
    if (input) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(`${deps.base}${endpoint}`, {
      method: input ? 'POST' : 'GET', headers,
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    const body = await response.json();
    if (!response.ok) {
      const error = (body as ApiErrorResponse)?.error;
      const details = error?.details;
      const reasonCode = details && typeof details === 'object' && !Array.isArray(details) ? details.reasonCode : undefined;
      throw Object.assign(new Error(error?.message ?? `Game template request failed (${response.status})`), { code: error?.code, reasonCode });
    }
    if (design) {
      const made = body as CreateGameFromTemplateResponse;
      const { setup, ...added } = await putDesignIntoGame(design, made, deps);
      made.project.metadata = { ...made.project.metadata!, ...(setup ? { gameSetup: setup } : {}) };
      Object.assign(made, { design: added });
      if (added.notAdded.length) process.stderr.write(`${describeNotAdded(added.notAdded)}\n`);
      if (added.notAdded.some(file => file.reason === 'failed')) process.exitCode = 1;
    }
    if (flags.json) {
      process.stdout.write(`${JSON.stringify(body, null, 2)}\n`);
    } else if (command === 'game-templates') {
      const { templates, excluded } = body as GameTemplatesResponse;
      for (const template of templates) {
        const { perspectives, architecture } = template;
        const compatibility = [
          perspectives?.length && `perspective=${perspectives.join(',')}`,
          architecture?.world && `world=${architecture.world}`,
          architecture?.combat && `combat=${architecture.combat}`,
          architecture?.progression && `progression=${architecture.progression}`,
          template.includedModules?.length && `modules=${template.includedModules.join(',')}`,
        ].filter(Boolean).join(' ');
        console.log(`${template.id}\t${template.name}\t${template.description}${compatibility ? '\t' + compatibility : ''}`);
      }
      for (const { id, conflicts } of excluded ?? []) {
        const reasons = conflicts.map(({ field, requested, supported }) =>
          `${field}=${requested} (supports ${supported.join(', ')})`);
        console.log(`Excluded\t${id}\t${reasons.join(' · ')}`);
      }
      const { artPlan, playtestChecks } = body as GameTemplatesResponse;
      if (artPlan) {
        for (const item of artPlan.assets) console.log(`Asset\t${item}`);
        for (const item of artPlan.animations) console.log(`Motion\t${item}`);
        for (const item of artPlan.checks) console.log(`Art check\t${item}`);
      }
      for (const item of playtestChecks ?? []) console.log(`Playtest plan\t${item}`);
    } else if (command === 'check-game') {
      const result = body as CheckGameTargetResponse;
      const detail = result.nameProblem ?? result.message;
      console.log(`${result.status}${result.target ? `\t${result.target}` : ''}${detail ? `\t${detail}` : ''}`);
    } else {
      const result = body as CreateGameFromTemplateResponse;
      console.log(`[project] created ${result.project.id} (conversation ${result.conversationId})\n${result.project.metadata?.baseDir ?? ''}`);
      if (result.git?.status === 'skipped') console.log('Git was not found; the game was created without an initial commit.');
      if (result.git?.status === 'failed') console.log(`Initial git commit failed: ${result.git.message ?? result.git.reasonCode}`);
    }
    if (command === 'check-game' && (body as CheckGameTargetResponse).status !== 'available') process.exitCode = 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (flags.json) process.stdout.write(`${JSON.stringify({ error: { message, code: (error as { code?: string }).code, reasonCode: (error as { reasonCode?: string }).reasonCode } })}\n`);
    else process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
