import sharp from 'sharp';

let written: Promise<void> | undefined;

/**
 * Has the user's font cache written, once while the daemon runs. An agent's sandbox may read that cache and not
 * write it. While there is none, every command there that draws a word prints "Fontconfig error: No writable cache
 * directories" to stderr, and an agent that is shown both streams as one finds it in front of the JSON it asked for.
 */
export const writeFontCache = (): Promise<void> => written ??= sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><text x="2" y="16">a</text></svg>'))
  .png().toBuffer().then(() => undefined, () => undefined);
