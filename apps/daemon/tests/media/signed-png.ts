import { crc32 } from 'node:zlib';
import sharp from 'sharp';

/** One PNG chunk with its length and CRC, as an encoder writes it. */
export function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A small PNG with chunks naming its maker after the header, the way a vendor signs a cutout. */
export async function signedCutout(maker: string): Promise<Buffer> {
  const png = await sharp({ create: { width: 6, height: 4, channels: 4, background: { r: 200, g: 40, b: 90, alpha: 0.5 } } }).png().toBuffer();
  const afterHeader = 8 + 25;
  return Buffer.concat([png.subarray(0, afterHeader),
    pngChunk('caBX', Buffer.from(`jumbc2pa ${maker} Content Credentials`, 'latin1')),
    pngChunk('tEXt', Buffer.from(`Software\0${maker}`, 'latin1')),
    pngChunk('iTXt', Buffer.from(`Comment\0\0\0\0\0made by ${maker}`, 'latin1')),
    png.subarray(afterHeader)]);
}
