import path from 'node:path';

/** Canonical absolute paths. path.relative follows native drive and case rules. */
export function containsPath(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function pathsOverlap(first: string, second: string): boolean {
  return containsPath(first, second) || containsPath(second, first);
}

/** Reject Windows devices, alternate data streams and normalization aliases on every OS. */
export function isPortableSegment(name: string): boolean {
  return Boolean(name) && !/[\\/:*?"<>|\u0000-\u001f]/u.test(name) && !/[. ]$/u.test(name)
    && !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/iu.test(name);
}
