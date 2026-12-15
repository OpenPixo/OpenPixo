import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('Phaser starter rendering', () => {
  it('[P2] keeps the survivors HUD smooth while preserving pixel textures', async () => {
    const src = new URL('../../game-templates/phaser3-survivors/files/src/', import.meta.url);
    const main = await readFile(new URL('main.ts', src), 'utf8');
    const art = await readFile(new URL('art.ts', src), 'utf8');
    expect(main).not.toMatch(/pixelArt:\s*true|antialias:\s*false/);
    expect(art).toContain('setFilter(Phaser.Textures.FilterMode.NEAREST)');
    expect(main).toContain("createCanvas('interface', 1280, 720)");
  });
});
