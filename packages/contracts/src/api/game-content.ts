/** Local, editable game data. No generated code, network calls or executable formulas. */
export const GAME_CONTENT_PATH = 'src/openpixo-content.json';
export const GAME_CONTENT_KINDS = [
  'items', 'enemies', 'skills', 'loot', 'cards', 'encounters', 'waves', 'towers', 'crops', 'production',
] as const;
export type GameContentKind = typeof GAME_CONTENT_KINDS[number];
export interface GameContentColumn {
  key: string;
  type: 'number' | 'string' | 'boolean';
  min?: number;
  max?: number;
  integer?: boolean;
  options?: string[];
}
export type GameContentRow = Record<string, string | number | boolean>;
export interface GameContentTable { kind: GameContentKind; columns: GameContentColumn[]; rows: GameContentRow[] }
export interface GameContentDocument { version: 1; tables: GameContentTable[] }
export interface GameContentIssue { message: string; kind?: GameContentKind; row?: number; column?: string }
export interface GameContentSimulation {
  kind: GameContentKind; seed: number; trials: number; metric: string; mean: number; min: number; max: number;
}
/** POST /api/projects/:id/game/content. Only replace writes and requires the hash from GET (null for a new file). */
export interface GameContentRequest {
  action: 'replace' | 'validate' | 'generate' | 'simulate';
  document: GameContentDocument;
  fileHash?: string | null;
  kind?: GameContentKind;
  count?: number;
  seed?: number;
  trials?: number;
}
export interface GameContentResponse {
  document: GameContentDocument;
  fileHash: string | null;
  issues: GameContentIssue[];
  simulation?: GameContentSimulation;
  checkpointId?: string;
}
export const GAME_CONTENT_LIMITS = { rows: 1000, columns: 32, text: 256, generate: 500, trials: 10_000, issues: 100 } as const;

const number = (key: string, min = 1, max = 10_000, integer = true): GameContentColumn => ({ key, type: 'number', min, max, integer });
const text = (key: string): GameContentColumn => ({ key, type: 'string' });
const defaults: Record<GameContentKind, GameContentColumn[]> = {
  items: [number('power'), number('price')],
  enemies: [number('enemyHp'), number('enemyAttack'), number('xpReward')],
  skills: [number('abilityPower'), number('burnDamage'), number('burnDuration')],
  loot: [text('itemId'), number('chance', 0, 1, false), number('quantity')],
  cards: [number('points', 0), number('coins', 0), number('cost')],
  encounters: [number('goal'), number('reward')],
  waves: [number('enemyHp'), number('enemiesPerWave', 1, 100), number('bounty')],
  towers: [number('towerCost'), number('upgradeCost'), number('damage'), number('range', 1, 10)],
  crops: [{ ...text('season'), options: ['All', 'Spring', 'Summer', 'Autumn', 'Winter'] },
    number('days', 1, 365), number('seedCost', 0), number('yield'), number('price')],
  production: [number('capacity'), number('supplyCost'), number('unitCost'), number('price'), number('demand'), number('dailyRent')],
};

export function createGameContent(): GameContentDocument {
  return { version: 1, tables: GAME_CONTENT_KINDS.map(kind => ({
    kind, rows: [], columns: [text('id'), text('name'), ...defaults[kind].map(col => col.options
      ? { ...col, options: [...col.options] } : { ...col })],
  })) };
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null &&
  !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const only = (v: Record<string, unknown>, fields: string[]) => Object.keys(v).every(key => fields.includes(key));
const kindOf = (v: unknown): v is GameContentKind => GAME_CONTENT_KINDS.includes(v as GameContentKind);
const integer = (v: unknown, min: number, max: number) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const validKey = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(v)
  && v !== 'prototype' && !Object.hasOwn(Object.prototype, v);
const scalar = (v: unknown) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e9)
  || (typeof v === 'string' && v.length <= GAME_CONTENT_LIMITS.text);

function isColumn(v: unknown): v is GameContentColumn {
  if (!record(v) || !validKey(v.key)) return false;
  if (v.type === 'number') return only(v, ['key', 'type', 'min', 'max', 'integer'])
    && (v.min === undefined || typeof v.min === 'number' && scalar(v.min))
    && (v.max === undefined || typeof v.max === 'number' && scalar(v.max))
    && (v.integer === undefined || typeof v.integer === 'boolean');
  if (v.type === 'string') return only(v, ['key', 'type', 'options']) && (v.options === undefined ||
    Array.isArray(v.options) && v.options.length > 0 && v.options.length <= 64
    && v.options.every(s => typeof s === 'string' && s.trim() && scalar(s)));
  return v.type === 'boolean' && only(v, ['key', 'type']);
}

/** Shape checks keep malformed files out of the editor. Editable cell errors are reported below. */
export function isGameContentDocument(v: unknown): v is GameContentDocument {
  return record(v) && only(v, ['version', 'tables']) && v.version === 1 && Array.isArray(v.tables)
    && v.tables.length <= GAME_CONTENT_KINDS.length && v.tables.every(t =>
      record(t) && only(t, ['kind', 'columns', 'rows']) && kindOf(t.kind)
      && Array.isArray(t.columns) && t.columns.length <= GAME_CONTENT_LIMITS.columns && t.columns.every(isColumn)
      && Array.isArray(t.rows) && t.rows.length <= GAME_CONTENT_LIMITS.rows && t.rows.every(row =>
        record(row) && Object.keys(row).length <= GAME_CONTENT_LIMITS.columns
        && Object.keys(row).every(key => validKey(key) && scalar(row[key]))));
}

export function isGameContentRequest(v: unknown): v is GameContentRequest {
  if (!record(v) || !only(v, ['action', 'document', 'fileHash', 'kind', 'count', 'seed', 'trials'])
    || !isGameContentDocument(v.document)) return false;
  if (v.fileHash !== undefined && v.fileHash !== null && (typeof v.fileHash !== 'string' || !/^[a-f0-9]{64}$/.test(v.fileHash))) return false;
  if (v.kind !== undefined && !kindOf(v.kind) || v.seed !== undefined && !integer(v.seed, 0, 0xffffffff)
    || v.count !== undefined && !integer(v.count, 1, GAME_CONTENT_LIMITS.generate)
    || v.trials !== undefined && !integer(v.trials, 1, GAME_CONTENT_LIMITS.trials)) return false;
  if (v.action === 'replace') return v.fileHash !== undefined;
  return v.action === 'validate' || ((v.action === 'generate' || v.action === 'simulate') && kindOf(v.kind));
}

function fits(value: unknown, col: GameContentColumn): boolean {
  if (typeof value !== col.type) return false;
  if (typeof value === 'string') return !!value.trim() && (!col.options || col.options.includes(value));
  return typeof value !== 'number' || ((!col.integer || Number.isSafeInteger(value))
    && value >= (col.min ?? -Infinity) && value <= (col.max ?? Infinity));
}

/** A game can omit unused tables, add typed columns and tighten the built-in bounds. Rows are zero-based. */
export function validateGameContent(doc: unknown): GameContentIssue[] {
  if (!isGameContentDocument(doc)) return [{ message: 'Invalid game content structure or size.' }];
  const issues: GameContentIssue[] = [];
  const seen = new Set<GameContentKind>();
  const items = new Set(doc.tables.find(t => t.kind === 'items')?.rows.map(row => row.id));
  for (const { kind, columns, rows } of doc.tables) {
    if (seen.has(kind)) return [{ kind, message: 'Duplicate table.' }];
    seen.add(kind);
    const fields = new Map(columns.map(col => [col.key, col]));
    if (fields.size !== columns.length) return [{ kind, message: 'Duplicate column.' }];
    for (const base of [text('id'), text('name'), ...defaults[kind]]) {
      const col = fields.get(base.key);
      if (!col || base.type !== col.type || base.integer && !col.integer
        || (col.min ?? -Infinity) < (base.min ?? -Infinity) || (col.max ?? Infinity) > (base.max ?? Infinity)
        || (base.options && !col.options?.every(option => base.options!.includes(option)))) {
        return [{ kind, column: base.key, message: 'Missing or incompatible built-in column.' }];
      }
    }
    const ids = new Set<string>();
    for (const col of columns) {
      const min = col.min ?? -1e9, max = col.max ?? 1e9;
      if (min > max || col.integer && Math.ceil(min) > Math.floor(max)) {
        return [{ kind, column: col.key, message: 'Empty number range.' }];
      }
    }
    for (const [row, values] of rows.entries()) {
      for (const column of Object.keys(values)) {
        if (!fields.has(column)) return [{ kind, row, column, message: 'Unknown column.' }];
      }
      for (const col of columns) {
        const column = col.key, value = values[column];
        let message: string | undefined;
        if (!Object.hasOwn(values, column) || !fits(value, col)) message = 'Value does not match the column type, options or range.';
        else if (column === 'id') {
          if (!validKey(value)) message = 'Use a unique identifier starting with a letter.';
          else if (ids.has(value)) message = 'Duplicate identifier.';
          else ids.add(value);
        } else if (kind === 'loot' && column === 'itemId' && !items.has(value!)) message = 'Unknown item ID.';
        if (message) issues.push({ kind, row, column, message });
        if (issues.length === GAME_CONTENT_LIMITS.issues) return issues;
      }
    }
  }
  return issues;
}

// Parameter centres for deterministic, editable starter rows. Keep the generated scales
// close to the playable kits, even when a column permits much larger custom values.
const baseValues: Record<string, number> = {
  power: 4, price: 6, enemyHp: 11, enemyAttack: 4, xpReward: 5,
  abilityPower: 6, burnDamage: 2, burnDuration: 2, chance: 0.5, quantity: 2,
  points: 3, coins: 1, cost: 2, goal: 4, reward: 4, enemiesPerWave: 3, bounty: 2,
  towerCost: 5, upgradeCost: 4, damage: 2, range: 3, days: 2, seedCost: 1, yield: 2,
  capacity: 2, supplyCost: 2, unitCost: 1, demand: 3, dailyRent: 3,
};

function generator(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function fillRows(table: GameContentTable, count: number, random: () => number, items: GameContentRow[]): GameContentRow[] {
  const rows = table.rows.slice();
  const used = new Set(rows.map(row => row.id));
  let index = rows.length;
  for (let n = 0; n < count; n++) {
    let id: string;
    do { id = `${table.kind}-${++index}`; } while (used.has(id));
    used.add(id);
    const row: GameContentRow = {};
    for (const col of table.columns) {
      if (col.key === 'id') row.id = id;
      else if (table.kind === 'loot' && col.key === 'itemId') row.itemId = items[Math.floor(random() * items.length)]!.id!;
      else if (col.type === 'boolean') row[col.key] = random() < 0.5;
      else if (col.options) row[col.key] = col.options[Math.floor(random() * col.options.length)]!;
      else if (col.type === 'string') row[col.key] = `${col.key === 'name' ? table.kind : col.key} ${index}`;
      else {
        const centre = table.kind === 'waves' && col.key === 'enemyHp' ? 3 : baseValues[col.key] ?? 5;
        const sample = centre * (0.6 + 0.8 * random());
        const min = col.min ?? -1e9, max = col.max ?? 1e9;
        row[col.key] = col.integer
          ? Math.max(Math.ceil(min), Math.min(Math.floor(max), Math.round(sample)))
          : Math.max(min, Math.min(max, Math.round(sample * 100) / 100));
      }
    }
    rows.push(row);
  }
  return rows;
}

const metrics: Record<GameContentKind, string> = {
  items: 'power per coin', enemies: 'turns to defeat at 4 damage', skills: 'damage including burn',
  loot: 'units per drop roll', cards: 'points per coin', encounters: 'reward per goal point',
  waves: 'tower hits per wave', towers: 'damage per coin', crops: 'profit per growing day',
  production: 'daily operating profit',
};

/** Sample rows uniformly. Use simple, explicit comparison models rather than running project code. */
function simulate(doc: GameContentDocument, table: GameContentTable, seed: number, trials: number): GameContentSimulation {
  const random = generator(seed);
  const pick = (rows: GameContentRow[]) => rows[Math.floor(random() * rows.length)]!;
  const towers = doc.tables.find(t => t.kind === 'towers')?.rows;
  const sample = () => {
    const row = pick(table.rows);
    const value = (key: string) => Number(row[key]);
    switch (table.kind) {
      case 'items': return value('power') / value('price');
      case 'enemies': return Math.ceil(value('enemyHp') / 4);
      case 'skills': return value('abilityPower') + value('burnDamage') * value('burnDuration');
      case 'loot': return random() < value('chance') ? value('quantity') : 0;
      case 'cards': return value('points') / value('cost');
      case 'encounters': return value('reward') / value('goal');
      case 'waves': {
        const damage = towers?.length ? Number(pick(towers).damage) : 2;
        return Math.ceil(value('enemyHp') / damage) * value('enemiesPerWave');
      }
      case 'towers': return value('damage') / value('towerCost');
      case 'crops': return (value('yield') * value('price') - value('seedCost')) / value('days');
      case 'production': {
        const demand = Math.round(value('demand') * (0.5 + random()));
        const sold = Math.min(value('capacity'), demand);
        return sold * value('price') - value('capacity') * (value('supplyCost') + value('unitCost')) - value('dailyRent');
      }
    }
  };
  let min = Infinity, max = -Infinity, total = 0;
  for (let i = 0; i < trials; i++) {
    const result = sample();
    total += result;
    min = Math.min(result, min);
    max = Math.max(result, max);
  }
  const round = (v: number) => Math.round(v * 10000) / 10000;
  return { kind: table.kind, seed, trials, metric: metrics[table.kind], min: round(min), max: round(max), mean: round(total / trials) };
}

/** Returns a proposed document. Even replace is only persisted after the daemon checks the file and creates a checkpoint. */
export function previewGameContent(request: GameContentRequest): GameContentResponse {
  const { action, document, kind, seed = 1, trials = 1000, count = 10 } = request;
  const result: GameContentResponse = { document, fileHash: request.fileHash ?? null, issues: validateGameContent(document) };
  if (result.issues.length) return result;
  if (!isGameContentRequest(request)) return { ...result, issues: [{ message: 'Invalid content action or parameters.' }] };
  if (action === 'validate' || action === 'replace') return result;
  const table = document.tables.find(t => t.kind === kind);
  if (!table) return { ...result, issues: [{ message: 'Choose an existing table.' }] };
  if (action === 'simulate') {
    if (!table.rows.length) return { ...result, issues: [{ kind: table.kind, message: 'Add rows before simulating.' }] };
    return { ...result, simulation: simulate(document, table, seed, trials) };
  }
  if (table.rows.length + count > GAME_CONTENT_LIMITS.rows) {
    return { ...result, issues: [{ kind: table.kind, message: 'This batch would exceed the table row limit.' }] };
  }
  const items = document.tables.find(t => t.kind === 'items')?.rows ?? [];
  if (table.kind === 'loot' && !items.length) {
    return { ...result, issues: [{ kind: 'loot', message: 'Add items before generating loot references.' }] };
  }
  const rows = fillRows(table, count, generator(seed), items);
  const next = { ...document, tables: document.tables.map(t => t === table ? { ...t, rows } : t) };
  return { ...result, document: next, issues: validateGameContent(next) };
}
