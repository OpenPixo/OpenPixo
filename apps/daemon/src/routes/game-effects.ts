import type { Express } from 'express';
import { gameEffectFaults, type GameEffectDrawRequest, type GameEffectDrawResponse, type GameEffectKitResponse } from '@openpixo/contracts';
import { drawEffect } from '../game/effects/draw.js';
import { askPlayer, effectScript, gameEffectKit } from '../game/effects/kit.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { projectCallerRoute } from '../http/project-caller.js';
import { resolveProjectDir } from '../projects.js';
import type { RegisterGameMapRoutesDeps } from './game-map.js';

/** Reading only: `pixo game effect` writes its files inside the caller's own process, like `pixo game map`. */
export function registerGameEffectRoutes(app: Express, ctx: RegisterGameMapRoutesDeps): void {
  app.get('/api/projects/:id/game/effects/kit', ctx.http.requireLocalDaemonRequest, projectCallerRoute(ctx, { operation: 'game:verify', write: false }, async (_req, res, { project }) => {
    const dir = resolveProjectDir(ctx.paths.PROJECTS_DIR, project.id, project.metadata);
    res.setHeader('Cache-Control', 'no-store');
    res.json(await gameEffectKit(dir, ctx.sdkDir, detectEngineProfile(dir, { resolveOnPath: () => null })) satisfies GameEffectKitResponse);
  }));

  /** Drawn here and not in the command, because an agent's sandbox may not start a browser. */
  app.post('/api/projects/:id/game/effects/draw', ctx.http.requireLocalDaemonRequest, projectCallerRoute(ctx, { operation: 'game:verify', write: false }, async (req, res) => {
    const script = await effectScript(ctx.sdkDir), request = drawRequest(req.body), names = await askPlayer(script), faults = request ? [request.effect, ...(request.then ? [request.then] : [])].flatMap(effect => gameEffectFaults(effect, names, true)) : ['It names an effect, a place, a size and a speed'];
    if (faults.length) { ctx.http.sendApiError(res, 400, 'BAD_REQUEST', `The effect cannot be drawn. ${faults.join('. ')}`); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json(await drawEffect(script, request!) satisfies GameEffectDrawResponse);
  }));
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isSpot = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(isNumber);
/** Only what the drawing uses, or null. */
function drawRequest(body: unknown): GameEffectDrawRequest | null {
  const { effect, then, at, from, speed, size, aim, to, dials = {}, over, art = {} } = (body ?? {}) as GameEffectDrawRequest;
  if (!isSpot(at) || [from, to].some(spot => spot !== undefined && !isSpot(spot)) || !dials || typeof dials !== 'object' || !Object.entries(dials).every(([dial, span]) => isSpot(span) && Object.hasOwn(effect?.dials ?? {}, dial)) || ![speed, size, aim].every(isNumber) || !(speed > 0) || !(size > 0)) return null;
  if (over !== undefined && !(typeof over?.image === 'string' && over.width > 0 && over.height > 0)) return null;
  if (!art || typeof art !== 'object' || !Object.values(art).every(one => typeof one === 'string')) return null;
  return { effect, at, speed, size, aim, art, dials, ...(to ? { to } : {}), ...(from ? { from } : {}), ...(then ? { then } : {}), ...(over ? { over: { image: over.image, width: over.width, height: over.height } } : {}) };
}
