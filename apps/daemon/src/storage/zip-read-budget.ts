import type JSZip from 'jszip';

/** Count output as the inflater produces it. Directory metadata is only a hint. */
export class ZipReadBudget {
  constructor(private remaining: number, private readonly tooLarge: () => Error) {
    if (!Number.isSafeInteger(remaining) || remaining < 0) throw new Error('invalid extraction limit');
  }

  read(entry: JSZip.JSZipObject, maxBytes = this.remaining): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const stream = entry.nodeStream('nodebuffer');
      const chunks: Buffer[] = [];
      let bytes = 0;
      let stopped = false;
      stream.on('error', reject);
      stream.on('data', (chunk: Buffer) => {
        if (stopped) return;
        bytes += chunk.length;
        this.remaining -= chunk.length;
        if (bytes > maxBytes || this.remaining < 0) {
          stopped = true;
          stream.pause();
          chunks.length = 0;
          reject(this.tooLarge());
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => {
        if (!stopped) resolve(Buffer.concat(chunks, bytes));
      });
    });
  }
}
