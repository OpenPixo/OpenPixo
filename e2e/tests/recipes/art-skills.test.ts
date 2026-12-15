import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { PluginManifestSchema } from '@openpixo/contracts';
import { expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const skill = (id: string) => readFileSync(path.join(root, 'skills', id, 'SKILL.md'), 'utf8');
const folder = path.join(root, 'plugins/_official/recipes');
function recipe(id: string) {
  const raw = readFileSync(path.join(folder, id, 'pixo.json'), 'utf8');
  return PluginManifestSchema.parse(JSON.parse(raw)).pixo!.recipe!;
}

it('[P1] every sprite action in the art guide names a bundled recipe and its source sheet', () => {
  const ids = new Set(skill('game-art-set').match(/\bsprite-[a-z-]+(?:8dir|side)\b/g));
  expect(ids.size).toBeGreaterThan(0);
  const bundled = new Set(readdirSync(folder));
  expect([...ids].filter(id => !bundled.has(id))).toEqual([]);
  for (const id of ids) {
    for (const source of recipe(id).acts?.recipes ?? []) {
      expect(ids, id).toContain(source.replace(/^openpixo\//, ''));
    }
  }
});

it.each(['game-art-set', 'game-assets-batch'])('[P1] %s passes the cutout picture through its declared input', id => {
  const input = recipe('act-cutout').inputs.find(field => field.type === 'image-ref' && field.required);
  expect(input).toBeDefined();
  const examples = skill(id).split(/\r?\n/).filter(line => line.includes('pixo recipe run act-cutout'));
  expect(examples.length).toBeGreaterThan(0);
  for (const line of examples) {
    expect(line.match(/--input ["']?([\w-]+)=/)?.[1]).toBe(input!.name);
    expect(line).not.toMatch(/\d+[- ]credits?\b/i);
  }
});

it.each(['game-art-set', 'godot-gdscript'])('[P1] %s uses the plain image recipe’s reference field for the style anchor', id => {
  const fields = recipe('image').inputs.filter(input => input.type === 'image-ref').map(input => input.name);
  const examples = [...skill(id).matchAll(/\b([\w-]+)=<anchor>/g)];
  expect(examples.length).toBeGreaterThan(0);
  for (const [, field] of examples) expect(fields).toContain(field);
});

it.each(['game-art-set', 'game-key-image'])('[P1] %s checks the user’s setting before attaching the project image', id => {
  const guide = skill(id);
  expect(guide).toContain('pixo style get "$PIXO_PROJECT_ID" --json');
  expect(guide).toContain('referenceImage');
  expect(guide).toContain('autoReference');
  expect(guide).toContain('--no-reference');
  expect(guide).not.toMatch(/pixo style reference [^\n`]*--(?:auto|manual)/);
});
