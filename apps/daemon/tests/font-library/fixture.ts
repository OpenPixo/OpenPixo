import { createHash } from 'node:crypto';
import type { FontLibraryCloudCatalog, FontLibraryCloudFont } from '@openpixo/contracts';

/**
 * A font file with only what the daemon reads: the header and a `cmap` table that maps `characters`.
 * Characters beyond U+FFFF go into a format 12 table, as in real fonts.
 */
export function fontBytes(characters: string): Uint8Array {
  const codes = [...new Set(characters)].map(character => character.codePointAt(0)!).sort((a, b) => a - b);
  const wide = codes.some(code => code > 0xffff);
  const subtable = wide ? format12(codes) : format4(codes);
  const bytes = Buffer.alloc(28 + 12 + subtable.length);
  bytes.writeUInt32BE(0x00010000, 0);
  bytes.writeUInt16BE(1, 4);
  bytes.write('cmap', 12, 'latin1');
  bytes.writeUInt32BE(28, 20);
  bytes.writeUInt32BE(12 + subtable.length, 24);
  bytes.writeUInt16BE(1, 30);
  bytes.writeUInt16BE(3, 32);
  bytes.writeUInt16BE(wide ? 10 : 1, 34);
  bytes.writeUInt32BE(12, 36);
  subtable.copy(bytes, 40);
  return new Uint8Array(bytes);
}

function format4(codes: readonly number[]): Buffer {
  // One segment per character and the closing 0xFFFF segment, which maps to glyph 0.
  const segments = [...codes, 0xffff];
  const count = segments.length;
  const table = Buffer.alloc(16 + count * 8);
  table.writeUInt16BE(4, 0);
  table.writeUInt16BE(table.length, 2);
  table.writeUInt16BE(count * 2, 6);
  segments.forEach((code, index) => {
    table.writeUInt16BE(code, 14 + index * 2);
    table.writeUInt16BE(code, 16 + count * 2 + index * 2);
    table.writeUInt16BE((index === count - 1 ? 1 : index + 1 - code) & 0xffff, 16 + count * 4 + index * 2);
  });
  return table;
}

function format12(codes: readonly number[]): Buffer {
  const table = Buffer.alloc(16 + codes.length * 12);
  table.writeUInt16BE(12, 0);
  table.writeUInt32BE(table.length, 4);
  table.writeUInt32BE(codes.length, 12);
  codes.forEach((code, index) => {
    table.writeUInt32BE(code, 16 + index * 12);
    table.writeUInt32BE(code, 20 + index * 12);
    table.writeUInt32BE(index + 1, 24 + index * 12);
  });
  return table;
}

const BASE = 'https://openpixo.example/';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const BRUSH = fontBytes('堕天骨城ABC123');
export const PIXEL = fontBytes('天ABC𠮷');
export const ARCADE = fontBytes('ABCDEGMOVRabc123!');
export const LICENSE = new TextEncoder().encode('Copyright 2018 The Ma Shan Zheng Project Authors\n\nSIL OPEN FONT LICENSE Version 1.1\n');

function font(id: string, bytes: Uint8Array, rest: Pick<FontLibraryCloudFont, 'title' | 'title_i18n' | 'style' | 'language' | 'weight' | 'body'> & Partial<FontLibraryCloudFont>): FontLibraryCloudFont {
  return { id, file: `assets/fonts/${id}.ttf`, licenseFile: `assets/fonts/${id}-LICENSE.txt`, license: 'OFL-1.1', family: rest.title,
    bytes: bytes.byteLength, sha256: sha256(bytes), licenseSha256: sha256(LICENSE), ...rest };
}

/** A small cloud answer in the shape `font-library` sends. */
export function cloudCatalog(): FontLibraryCloudCatalog {
  return {
    version: 'v1',
    baseUrl: BASE,
    fonts: [
      font('ma-shan-zheng', BRUSH, { title: 'Ma Shan Zheng', title_i18n: { 'zh-CN': '马善政毛笔楷书' }, style: 'brush', language: 'zh', weight: 400, body: false }),
      font('fusion-pixel-12px', PIXEL, { title: 'Fusion Pixel 12px', title_i18n: { 'zh-CN': '缝合像素字体' }, style: 'pixel', language: 'zh', weight: 400, body: true, pixelSize: 12 }),
      font('press-start-2p', ARCADE, { title: 'Press Start 2P', title_i18n: { 'zh-CN': '街机像素字' }, style: 'pixel', language: 'en', weight: 400, body: false, pixelSize: 8 }),
      font('creepster', ARCADE, { title: 'Creepster', title_i18n: { 'zh-CN': '恐怖片字体' }, style: 'horror', language: 'en', weight: 400, body: false }),
    ],
    styles: [{ key: 'brush', en: 'Brush', zh: '毛笔' }, { key: 'pixel', en: 'Pixel', zh: '像素' }, { key: 'horror', en: 'Horror', zh: '恐怖' }],
  };
}

const FILES = new Map<string, Uint8Array>([
  ...['press-start-2p', 'creepster'].flatMap(id => [[`${BASE}assets/fonts/${id}.ttf`, ARCADE], [`${BASE}assets/fonts/${id}-LICENSE.txt`, LICENSE]] as [string, Uint8Array][]),
  [`${BASE}assets/fonts/ma-shan-zheng.ttf`, BRUSH], [`${BASE}assets/fonts/ma-shan-zheng-LICENSE.txt`, LICENSE],
  [`${BASE}assets/fonts/fusion-pixel-12px.ttf`, PIXEL], [`${BASE}assets/fonts/fusion-pixel-12px-LICENSE.txt`, LICENSE],
]);

/** The website, which serves the files. */
export async function website(url: string): Promise<Response> {
  const bytes = FILES.get(url);
  return bytes ? new Response(new Uint8Array(bytes)) : new Response('not found', { status: 404 });
}
