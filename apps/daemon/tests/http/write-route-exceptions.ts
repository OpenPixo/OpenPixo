/**
 * Write routes that neither table covers, each with the reason. The kind is a claim that
 * `write-route-coverage.test.ts` checks against the running server:
 *
 * - `user`: the handler refuses every agent token itself, working or not.
 * - `token`: the handler checks the token itself, so a dead one and one from another game fail.
 * - `open`: anyone who reaches the local API may call it. Nothing checks this, so the reason
 *   has to say what an agent could do with the route and why that is fine.
 *
 * Prefer a table or `projectCallerRoute` for a new route. See apps/daemon/AGENTS.md.
 */
export interface WriteRouteException {
  kind: 'user' | 'token' | 'open';
  reason: string;
  /** A body that gets past the handler's own parsing, when that runs before the token check. */
  body?: (projectId: string) => unknown;
}

const user = (reason: string, body?: WriteRouteException['body']): WriteRouteException => ({ kind: 'user', reason, ...(body ? { body } : {}) });
const token = (reason: string, body?: WriteRouteException['body']): WriteRouteException => ({ kind: 'token', reason, ...(body ? { body } : {}) });
const open = (reason: string): WriteRouteException => ({ kind: 'open', reason });

const CREDITS = 'requireUserApproval: changes what the user pays';
const CHARACTER = 'requireUserApproval in `allowed()`: characters belong to the account, and only the user orders or deletes one';
const CHARACTER_FREE = '`allowed()` takes a working token of any game for a free change to the account\'s own characters, and waits for its plan';
const MOTION = 'requireUserApproval in `allowed()`: moving characters belong to the account, and only the user pays for or deletes one';

const EXPORT = 'Reads the game and writes nothing into it';

/** Write routes on one game that an agent may call before the user approves the plan. Everything else waits. */
export const ALLOWED_WHILE_PLANNING: Readonly<Record<string, string>> = {
  'PUT /api/projects/:id/art-style': 'Choosing the style is a step of the plan',
  'PUT /api/projects/:id/style-reference': 'Picking a sample picture is a step of the plan',
  'POST /api/projects/:id/media/generate': 'Concept images belong to the plan; conceptImageGuard refuses everything else',
  'POST /api/projects/:id/media/overview': EXPORT,
  'POST /api/projects/:id/archive/batch': EXPORT,
  'POST /api/projects/:id/export': EXPORT,
  'POST /api/projects/:id/export/html': EXPORT,
  'POST /api/projects/:id/export/image': EXPORT,
  'POST /api/projects/:id/export/pdf-image': EXPORT,
  'POST /api/projects/:id/game/effects/draw': 'Draws an effect it is sent in a browser without a network, and keeps nothing',
  'POST /api/projects/:id/game/hud/preview': 'Draws a made-up fight with settings that are there already, and writes nothing',
};

export const WRITE_ROUTE_EXCEPTIONS: Readonly<Record<string, WriteRouteException>> = {
  // Account and purchases
  'POST /api/openpixo/credits/plan-change': user(CREDITS),
  'POST /api/openpixo/credits/plan-change/cancel': user(CREDITS),
  'POST /api/openpixo/credits/plan-change/payment': user(CREDITS),
  'POST /api/openpixo/credits/redeem': user('requireUserApproval: spends a code on the user\'s account'),
  'POST /api/store/purchase': user('requireUserApproval: buys a pack'),
  'POST /api/cloud-skills/sync': user('Refuses agent tokens: replaces the skills every later run reads'),

  // The user's decisions about one game
  'POST /api/projects/:id/game-plan/approve': user('requireUserApproval: only the user approves a plan'),
  'POST /api/projects/:id/game-plan/changes/:changeId': user('requireUserApproval: only the user says yes to a change of the plan'),
  'POST /api/projects/:id/game-plan/stages/:stageId': user('requireUserApproval: only the user marks a stage finished'),
  'POST /api/projects/:id/game-plan/file': user('requireUserApproval: only the user accepts an edit made outside a turn'),
  'POST /api/projects/:id/game-plan/next-stage-conversation': user('Refuses agent tokens: only opens a conversation for the next build stage, the plan stays as it is'),
  'POST /api/projects/:id/art-budget': user('requireUserApproval: sets what agents may spend'),
  'POST /api/projects/:id/art-budget/approve': user('requireUserApproval: allows one spend'),
  'POST /api/projects/:id/media/openpixo-quote': user('A token gets GENERATION_CONFIRMATION_REQUIRED; for the user, requireUserApproval'),
  'POST /api/projects/:id/next-steps/dismiss': user('Refuses agent tokens: hides the user\'s own checklist'),

  // Characters on the account
  'POST /api/characters/briefs': user(CHARACTER),
  'POST /api/characters/orders': user(CHARACTER),
  'PATCH /api/characters/:id': token(CHARACTER_FREE),
  'DELETE /api/characters/:id': user(CHARACTER),
  'PUT /api/characters/:id/motions/:motion': token(CHARACTER_FREE),
  'DELETE /api/characters/:id/motions/:motion': token(CHARACTER_FREE),
  'POST /api/characters/:id/pack': token(CHARACTER_FREE),
  'POST /api/characters/:id/tune': token(CHARACTER_FREE),
  'PATCH /api/characters/gear/:piece': token(CHARACTER_FREE),
  'DELETE /api/characters/gear/:piece': user(CHARACTER),
  'DELETE /api/characters/gear/motions/:motion': user(CHARACTER),
  'DELETE /api/characters/suggestions/:suggestion': token(CHARACTER_FREE),
  'POST /api/motion/portraits': user(MOTION),
  'POST /api/motion/living-cg': user(MOTION),
  'POST /api/motion/jobs': user(MOTION),
  'PATCH /api/motion/characters/:id': user(MOTION),
  'DELETE /api/motion/characters/:id': user(MOTION),
  'DELETE /api/motion/suggestions/:suggestion': user(MOTION),
  'POST /api/sound-library/add': token('authorizeProjectCaller with the game named in the body', projectId => ({ projectId, ids: ['ui-soft-tap'] })),
  'POST /api/font-library/add': token('authorizeProjectCaller with the game named in the body', projectId => ({ projectId, fonts: ['ma-shan-zheng'] })),
  'POST /api/motion/suggestions': token('The game is named in the body; the handler checks the token against it', projectId => ({ projectId })),

  // Tools whose authority is the token itself: the game and run come from it, never from the request
  'POST /api/tools/media/generate': token('authorizeToolRequest; the plan gate and the art budget come after it'),
  'POST /api/tools/media/hyperframes/scaffold': token('authorizeToolRequest: writes only into the token\'s own game'),
  'POST /api/tools/look': token('authorizeToolRequest: describes a picture of the token\'s own game'),
  'POST /api/tools/cloud': token('authorizeToolRequest: a read-only cloud lookup for the run'),
  'POST /api/tools/deliverable-syntax/check': token('authorizeToolRequest: checks files the run wrote'),
  'POST /api/tools/approvals/request': token('authorizeToolRequest: asks the user for the run\'s own permission'),
  'POST /api/media/tasks/:id/wait': token('Reads one media task; a token must own it'),
  'POST /api/projects/:id/media/generate': token('resolveLegacyMediaRouteGrant: the older path to the same generation'),
  'POST /api/projects/:id/archive/batch': token('authorizeExportRead: zips files for download and writes nothing', () => ({ files: ['x'] })),
  'POST /api/projects/:id/export': token('authorizeExportRead: renders a file for download', () => ({ fileName: 'x.html', format: 'html' })),
  'POST /api/projects/:id/export/html': token('authorizeExportRead: renders a file for download', () => ({ fileName: 'x.html' })),
  'POST /api/projects/:id/export/image': token('authorizeExportRead: renders a file for download', () => ({ fileName: 'x.html' })),
  'POST /api/projects/:id/export/pdf-image': token('authorizeExportRead: renders a file for download', () => ({ fileName: 'x.html' })),

  // Generation that may belong to a game or to none
  'POST /api/generate/quote': token('A game in the body is checked against the token; with none, tokens are refused', projectId => ({ projectId, recipeId: 'x' })),
  'POST /api/generate/runs': token('A game in the body is checked against the token; with none, tokens are refused', projectId => ({ projectId, recipeId: 'x' })),
  'POST /api/generate/runs/:runId/cancel': token('The run names the game: `runTarget` refuses a dead token, then asks the shared check about that game'),
  'POST /api/generate/references': user('`noGame`: pictures with no game are the user\'s'),

  // Open to anyone on this machine
  'POST /api/openpixo/agent/v1/chat/completions': open('The hosted model relay. It takes the run\'s own key, not a tool token, and answers nobody without one'),
  'POST /api/rooms/local/rooms': open('Test rooms for a game page on this machine: kept in memory, holds no project file'),
  'POST /api/rooms/local/rooms/:code/send': open('Test rooms for a game page on this machine: kept in memory, holds no project file'),
  'POST /api/online/local/:projectId/v1': open('Test scores and saves that the running game page writes, as it will online. It cannot reach project files'),
  'POST /api/analytics/events': open('Usage counts, recorded only with the user\'s consent'),
  'POST /api/analytics/mcp/context': open('Usage counts, recorded only with the user\'s consent'),
  'POST /api/analytics/mcp/event': open('Usage counts, recorded only with the user\'s consent'),
  'POST /api/observability/event': open('Usage counts, recorded only with the user\'s consent'),
  'POST /api/diagnostics/chat-scroll-forensics': open('Holds one capture in memory for the next diagnostics export the user asks for'),
  'POST /api/openpixo/cloud-media/quote': open('Prices a request and changes nothing; `pixo media quote` sends a token along'),
  'POST /api/research/search': open('Searches the web and returns the results; agents are told to use `pixo research`'),
  'POST /api/xai/search': open('Searches the web and returns the results'),
  'POST /api/social-share': open('Builds a share text from the request and stores nothing'),
  'POST /api/artifacts/lint': open('Checks text from the request and stores nothing'),
  'POST /api/dir-exists': open('Says whether a folder exists; an agent can see that from its shell'),
  'POST /api/projects/game-from-template/check': open('Says whether a new game could go into a folder and creates nothing'),
  'POST /api/projects/:id/preview/:scope/renew': open('Keeps an open preview alive. It needs the preview\'s secret scope and gives no new access'),
};
