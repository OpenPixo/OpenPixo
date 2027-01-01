import path from 'node:path';
import { PRODUCT_CLI_NAME, type GameHudNeed, type GameHudPart } from '@openpixo/contracts';

/** What each part needs from the game. Copied files connect none of it. */
export const HUD_NEEDS: Record<GameHudPart, GameHudNeed[]> = {
  'damage-numbers': ['accepted-hit-event', 'target-place', 'game-clock', 'restart'], 'health-bar': ['health-event', 'game-clock', 'restart'], hearts: ['health-event', 'game-clock', 'restart'],
};
const WHAT: Record<GameHudPart, string> = { 'damage-numbers': 'the numbers', 'health-bar': 'the bar', hearts: 'the hearts' };

export interface HudPlace { part: GameHudPart; godot: boolean; /** Of the settings and the code, from the project. */ style: string; code: string }

/** What is left to do in the game, for an agent or a programmer. */
export function hudSteps({ part, godot, style, code }: HudPlace, { used, kept, faults }: { used: boolean; kept: { style: boolean; code: boolean }; faults: string[] }): string[] {
  const what = WHAT[part], state = godot ? 'openpixo_state()' : 'openpixoState()';
  return [
    ...(kept.style ? [`${style} was edited in this game, so it keeps its own values. ${faults.length ? `It needs a repair first: ${faults.join(' ')}` : 'Ask for the settings of the preset only when the creator wants to give those up.'}`] : []),
    ...(kept.code ? [`${code} was edited in this game, so it stays as it is and gets no updates.`] : []),
    used ? `The game's code already mentions ${what}. Read how it is connected before changing anything, and keep one of each.` : `Create ${what} once with the settings, as in the example. The files alone show nothing.`,
    ...(part === 'damage-numbers'
      ? ['Tell it every hit once, in the place where the game has decided what the hit cost, with the health before and after. Leave the combat rules alone.', 'Say where the target stands now, and give null when it is gone.']
      : ['Set the health and its maximum in the place where the game changes them, also for healing and a new maximum. Leave the combat rules alone.']),
    `Call reset() when a round starts again ${godot ? 'without a new scene' : 'in the same scene'}${part === 'damage-numbers' ? '' : ', and set the health of the new round after it'}.`,
    `Put report() into ${state}, film a hit with ${PRODUCT_CLI_NAME} game playtest --fast --json, and read the result with ${PRODUCT_CLI_NAME} game hud check.`,
  ];
}

const load = (part: GameHudPart) => `this.load.json('${part}', 'hud/${part}.json');`;
/** How a part is connected in Phaser. The names of the game's own things stand for what is there. */
const PHASER: Record<GameHudPart, (from: string) => string> = {
  'damage-numbers': from => `import { phaserLabels } from '${from}';

// preload()
${load('damage-numbers')}

// create()
this.numbers = phaserLabels(this, this.cache.json.get('damage-numbers'), {
  at: target => { const body = this.bodies.get(target); return body ? { x: body.x, y: body.y - body.displayHeight / 2 } : null; },
});

// Where the game has accepted a hit and changed the health:
this.numbers.push({ id: hit.id, target: enemy.id, kind: hit.critical ? 'critical' : 'normal', hpBefore, hpAfter: enemy.hp });

// When a round starts again in this scene:
this.numbers.reset();

// In window.openpixoState():
numbers: scene.numbers.report(),
`,
  'health-bar': from => `import { phaserHealthBar } from '${from}';

// preload()
${load('health-bar')}

// create()
this.bossBar = phaserHealthBar(this, this.cache.json.get('health-bar'), { x: 640, y: 40, width: 400, height: 18, fixed: true }); // the middle of the bar, in the window
this.bossBar.set(boss.hp, boss.maxHp);

// Where the game changes the health or its maximum:
this.bossBar.set(boss.hp, boss.maxHp);

// When a round starts again in this scene:
this.bossBar.reset();
this.bossBar.set(boss.hp, boss.maxHp); // full at once, without a trail

// In window.openpixoState():
bossBar: scene.bossBar.report(),
`,
  hearts: from => `import { phaserHearts } from '${from}';

// preload()
${load('hearts')}

// create()
this.hearts = phaserHearts(this, this.cache.json.get('hearts'), { x: 40, y: 40, size: 32 }); // the middle of the first heart, in the window
this.hearts.set(hero.hp, hero.maxHp);

// Where the game changes the health or its maximum:
this.hearts.set(hero.hp, hero.maxHp);

// When a round starts again in this scene:
this.hearts.reset();
this.hearts.set(hero.hp, hero.maxHp);

// In window.openpixoState():
hearts: scene.hearts.report(),
`,
};

const GODOT = `# In the scene of the fight
var numbers := PixoLabels.new()

func _ready() -> void:
\tworld.add_child(numbers) # beside the figures
\t# null takes damage-numbers.json beside the script.
\tnumbers.setup(null, func(target): return figures[target].position + Vector2(0, -60) if figures.has(target) else null)

# Where the game has accepted a hit and changed the health:
numbers.push({ "id": hit_id, "target": enemy.name, "kind": "critical" if critical else "normal", "hp_before": before, "hp_after": enemy.hp })

# When a round starts again without a new scene:
numbers.reset()

# In openpixo_state():
"numbers": numbers.report(),
`;

export function hudExample({ part, godot, code }: HudPlace): string {
  if (godot) return GODOT;
  const file = path.posix.basename(code);
  // A bundler finds the TypeScript file without its ending. A browser needs the whole name.
  return PHASER[part](`./${file.endsWith('.ts') ? file.slice(0, -3) : file}`);
}
