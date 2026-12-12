/** A project owns the storage and supplies a pure validator for each saved module. */
type Modules = Record<string, unknown>;
type Validators = Record<string, (value: unknown) => boolean>;
type Restored<V extends Validators> = {
  [K in keyof V]: V[K] extends (value: unknown) => value is infer State ? State : unknown;
};

function record(value: unknown): value is Modules {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validVersion(version: unknown): version is number {
  return typeof version === 'number' && Number.isSafeInteger(version) && version >= 1;
}

// JSON.stringify silently drops undefined values and changes Infinity into null.
// Reject lossy state up front, including custom serializers and sparse arrays.
function checkData(value: unknown, path = new Set<object>()): void {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)) return;
  if ((!record(value) && !Array.isArray(value)) || path.has(value)) throw new RangeError('Invalid save data');
  path.add(value);
  const keys = Reflect.ownKeys(value);
  if (Array.isArray(value) && keys.length !== value.length + 1) throw new RangeError('Invalid save array');
  for (const [index, key] of keys.entries()) {
    if (Array.isArray(value) && key === 'length') continue;
    const property = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== 'string' || key === '__proto__' || !property.enumerable || !('value' in property)
      || (Array.isArray(value) && key !== String(index))) throw new RangeError('Invalid save field');
    checkData(property.value, path);
  }
  path.delete(value);
}

function checkModules(modules: unknown): asserts modules is Modules {
  if (!record(modules) || Object.keys(modules).some(id => !id.trim() || id !== id.trim()
    || id === 'constructor' || id === 'prototype')) throw new RangeError('Invalid save modules');
  checkData(modules);
}

export function saveModules(modules: Modules, version = 1): string {
  if (!validVersion(version)) throw new RangeError('Invalid save version');
  checkModules(modules);
  return JSON.stringify({ version, modules });
}

/** Migrate older data directly to the requested version. Only replace live state after this returns. */
export function loadModules<V extends Validators>(
  json: string,
  validators: V,
  version = 1,
  migrate?: (modules: Modules, fromVersion: number) => Modules,
): Restored<V> {
  let save: unknown;
  try { save = JSON.parse(json); } catch { throw new RangeError('Invalid save JSON'); }
  if (!record(save) || !validVersion(version) || !validVersion(save.version) || save.version > version) {
    throw new RangeError('Unsupported save version');
  }
  let modules = save.modules;
  checkModules(modules);
  if (save.version < version) {
    if (!migrate) throw new RangeError('Missing save migration');
    modules = migrate(modules, save.version);
    checkModules(modules);
  }
  const ids = Object.keys(validators);
  if (Object.keys(modules).length !== ids.length) throw new RangeError('Unexpected save modules');
  for (const id of ids) {
    if (!Object.hasOwn(modules, id) || validators[id]!(modules[id]) !== true) {
      throw new RangeError('Invalid saved module ' + id);
    }
  }
  return modules as Restored<V>;
}
