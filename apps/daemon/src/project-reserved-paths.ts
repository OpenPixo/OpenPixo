/**
 * Folder names OpenPixo keeps for itself inside a project, at any depth. No
 * project file may live under one, and checkpoints leave them out.
 */
export const RESERVED_PROJECT_FILE_SEGMENTS: ReadonlySet<string> = new Set(['.file-versions', '.live-artifacts']);

/**
 * A path segment as a case-insensitive file system sees it. NTFS (and macOS by
 * default) ignores case and Windows drops trailing dots and spaces, so
 * `.File-Versions.` opens `.file-versions`. Compared this way on every platform:
 * refusing such a name on Linux costs nothing.
 */
function comparableSegment(segment: string): string {
  return segment.replace(/[. ]+$/u, '').toLowerCase();
}

const RESERVED_COMPARABLE = new Set([...RESERVED_PROJECT_FILE_SEGMENTS].map(comparableSegment));

/** True when `segment` names `reserved` in any spelling the file system treats as the same. */
export function isSameProjectSegment(segment: string, reserved: string): boolean {
  return comparableSegment(segment) === comparableSegment(reserved);
}

export function isReservedProjectFileSegment(segment: string): boolean {
  return RESERVED_COMPARABLE.has(comparableSegment(segment));
}

export function isReservedProjectFilePath(raw: unknown): boolean {
  const normalized = String(raw ?? '').replace(/\\/g, '/');
  return normalized.split('/').filter(Boolean).some(isReservedProjectFileSegment);
}
