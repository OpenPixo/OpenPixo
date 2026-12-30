import sharp from 'sharp';

/**
 * The image library keeps the last files it read open, and on Windows a `.webp` among them can then be neither
 * replaced nor deleted, by an agent or by the user, for as long as the daemon runs: `pixo game map --ground` failed
 * three times in a row on its own picture (escape-run, 2026-12-30). Decoded pictures stay cached, files do not.
 */
export function keepReadFilesFree(): void { sharp.cache({ files: 0 }); }
