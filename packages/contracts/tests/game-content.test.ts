import { expect, it } from 'vitest';
import {
  createGameContent, GAME_CONTENT_KINDS, isGameContentDocument, isGameContentRequest,
  previewGameContent, validateGameContent, type GameContentDocument, type GameContentKind,
} from '../src/api/game-content.js';

function generate(kind: GameContentKind, document = createGameContent(), count = 5, seed = 27) {
  return previewGameContent({ action: 'generate', document, kind, count, seed });
}

it('supports empty tables, subsets, additional typed fields and independent defaults', () => {
  const doc = createGameContent();
  expect(doc.tables.map(t => t.kind)).toEqual(GAME_CONTENT_KINDS);
  expect(validateGameContent(doc)).toEqual([]);
  const crop = doc.tables.find(t => t.kind === 'crops')!;
  crop.columns.find(c => c.key === 'season')!.options!.splice(1);
  crop.columns.push({ key: 'watered', type: 'boolean' }, { key: 'rank', type: 'number', min: 3, max: 3 });
  const result = generate('crops', { version: 1, tables: [crop] });
  expect(result.issues).toEqual([]);
  expect(result.document.tables[0]!.rows[0]).toMatchObject({ season: 'All', watered: expect.any(Boolean), rank: 3 });
  expect(createGameContent().tables.find(t => t.kind === 'crops')!.columns[2]!.options).toHaveLength(5);
  expect(crop.rows).toEqual([]);
});

it.each(GAME_CONTENT_KINDS)('generates and simulates %s reproducibly without modifying the input', kind => {
  const initial = kind === 'loot' ? generate('items').document : createGameContent();
  const before = JSON.stringify(initial);
  const generated = generate(kind, initial);
  expect(generated.issues).toEqual([]);
  expect(generated).toEqual(generate(kind, initial));
  expect(generated).not.toEqual(generate(kind, initial, 5, 81));
  const { document } = generated;
  expect(document.tables.find(t => t.kind === kind)!.rows).toHaveLength(5);
  const simulate = () => previewGameContent({ action: 'simulate', document, kind, trials: 200, seed: 0 });
  const { simulation } = simulate();
  expect(simulation).toEqual(simulate().simulation);
  expect(simulation).toMatchObject({ kind, seed: 0, trials: 200 });
  expect(simulation!.mean).toBeGreaterThanOrEqual(simulation!.min);
  expect(simulation!.mean).toBeLessThanOrEqual(simulation!.max);
  expect(JSON.stringify(initial)).toEqual(before);
});

it('prevents dangling loot references, even after item deletion', () => {
  expect(generate('loot').issues[0]?.kind).toBe('loot');
  const { document } = generate('loot', generate('items').document);
  document.tables.find(t => t.kind === 'items')!.rows = [];
  expect(validateGameContent(document)[0]).toMatchObject({ kind: 'loot', row: 0, column: 'itemId' });
});

it('locates invalid cells and stops simulation before consuming malformed data', () => {
  const { document } = generate('cards');
  const { rows } = document.tables.find(t => t.kind === 'cards')!;
  rows[0]!.cost = 0;
  rows[1]!.coins = 2.5;
  rows[2]!.id = rows[1]!.id!;
  rows[3]!.points = 'bad';
  delete rows[4]!.name;
  const result = previewGameContent({ action: 'simulate', document, kind: 'cards' });
  expect(result.simulation).toBeUndefined();
  expect(result.issues.map(i => [i.row, i.column])).toEqual([[0, 'cost'], [1, 'coins'], [2, 'id'], [3, 'points'], [4, 'name']]);
});

it('applies real tower damage and crop margins to balance estimates', () => {
  const { document } = generate('waves', generate('towers', createGameContent(), 1).document, 1);
  const tower = document.tables.find(t => t.kind === 'towers')!.rows[0]!;
  Object.assign(document.tables.find(t => t.kind === 'waves')!.rows[0]!, { enemyHp: 5, enemiesPerWave: 4 });
  const hits = () => previewGameContent({ action: 'simulate', document, kind: 'waves' }).simulation!.mean;
  tower.damage = 1;
  expect(hits()).toBe(20);
  tower.damage = 2;
  expect(hits()).toBe(12);
  const crop = generate('crops', document, 1).document;
  Object.assign(crop.tables.find(t => t.kind === 'crops')!.rows[0]!, { seedCost: 5, yield: 1, price: 2, days: 2 });
  expect(previewGameContent({ action: 'simulate', document: crop, kind: 'crops' }).simulation!.mean).toBe(-1.5);
});

it('preserves existing rows and avoids duplicate IDs in repeated batches', () => {
  const { document } = generate('items', createGameContent(), 500);
  const rows = document.tables[0]!.rows;
  rows[0]!.id = 'items-501';
  const next = generate('items', document, 500);
  expect(next.issues).toEqual([]);
  expect(next.document.tables[0]!.rows.slice(0, 500)).toEqual(rows);
  expect(generate('items', next.document, 1).issues).toHaveLength(1);
});

it('rejects unsafe structures, duplicate tables and forged schemas', () => {
  const doc = createGameContent();
  const table = doc.tables[0]!;
  for (const bad of [null, {}, { version: 2, tables: [] }, { version: 1, tables: [{ ...table, rows: [{ value: {} }] }] },
    { version: 1, tables: [{ ...table, columns: [{ key: '__proto__', type: 'string' }] }] }]) {
    expect(isGameContentDocument(bad)).toBe(false);
    expect(validateGameContent(bad).length).toBeGreaterThan(0);
  }
  expect(validateGameContent({ version: 1, tables: [table, table] })).toHaveLength(1);
  table.columns.find(c => c.key === 'price')!.min = 0;
  expect(validateGameContent(doc)[0]?.column).toBe('price');
});

it('requires an explicit revision for replacement and bounds local work', () => {
  const document = createGameContent();
  expect(isGameContentRequest({ action: 'replace', document, fileHash: null })).toBe(true);
  expect(isGameContentRequest({ action: 'replace', document, fileHash: 'a'.repeat(64) })).toBe(true);
  expect(isGameContentRequest({ action: 'validate', document })).toBe(true);
  for (const options of [{ action: 'replace' }, { action: 'replace', fileHash: 'bad' },
    { action: 'generate', kind: 'oops' }, { action: 'generate', kind: 'skills', count: 501 },
    { action: 'simulate', kind: 'cards', trials: 10001 }, { action: 'simulate', kind: 'waves', seed: -1 },
    { action: 'generate', kind: 'crops', count: 1.5 }, { action: 'generate', kind: 'items', path: '../' }]) {
    expect(isGameContentRequest({ ...options, document })).toBe(false);
  }
});
