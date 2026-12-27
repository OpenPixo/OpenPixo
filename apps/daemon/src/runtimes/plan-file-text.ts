import { load } from 'cheerio';

/**
 * What a planning turn reads of one file: its text, cut into numbered parts that each fit one tool
 * answer. A developer's 124 KB design page used to end after its first 16 KB with no way to go on,
 * and they had to paste the rest by hand (阎王牌 run, 2026-12-27).
 */
export interface PartSize { bytes: number; lines: number }

/**
 * One answer with its closing note stays inside the least any agent keeps of a tool answer: 16 KB or
 * 400 lines for the bundled OpenCode (`OPENCODE_TOOL_OUTPUT_LIMITS`), which drops the end of a longer one.
 */
export const FILE_PART: PartSize = { bytes: 16_000, lines: 390 };

const PAGE = /\.(?:x?html?)$/iu;
const EMBEDDED = /\bdata:([\w.+-]+\/[\w.+-]+)[^,\s"'<>()]{0,100};base64,[A-Za-z0-9+/=]{100,}/gu;

/** Whole characters, and whole lines where one ends in the second half of a part. */
function cut(text: string, size: PartSize): string[] {
  const bytes = Buffer.from(text, 'utf8');
  const parts: string[] = [];
  for (let start = 0; start < bytes.length;) {
    let end = Math.min(start + size.bytes, bytes.length);
    for (let at = start, lines = 0; lines < size.lines; lines += 1) {
      at = bytes.indexOf(10, at) + 1;
      if (at === 0 || at >= end) break;
      if (lines === size.lines - 1) end = at;
    }
    if (end < bytes.length) {
      const line = bytes.lastIndexOf(10, end - 1) + 1;
      if (line > start + size.bytes / 2) end = line;
      else while ((bytes[end]! & 0xc0) === 0x80) end -= 1;
    }
    parts.push(bytes.toString('utf8', start, end));
    start = end;
  }
  return parts.length ? parts : [''];
}

/**
 * The asked part with a note on what it is, or null when the file has no such part.
 *
 * A file that fits one answer comes as it was written. A longer page comes as its text, because
 * styles, scripts and pictures written into the file can take nearly all of it, and tables lose
 * nothing without their tags. Any other long file only loses such pictures.
 * `asWritten` gives every byte instead, for a game that lives in its page.
 */
export function filePart(name: string, written: string, part: number, asWritten: boolean, size: PartSize = FILE_PART): { text: string } | { parts: number } {
  let parts = cut(written, size);
  let left = '';
  if (parts.length > 1 && !asWritten) {
    const page = PAGE.test(name);
    const text = page ? pageText(written) : written.replace(EMBEDDED, 'data:$1 (left out)');
    if (text !== written) {
      parts = cut(text, size);
      left = `${page ? 'Shown as text: styles, scripts and' : 'Any'} embedded files are left out. source true returns the file as written.`;
    }
  }
  const text = parts[part - 1];
  if (text === undefined) return { parts: parts.length };
  const where = parts.length === 1 ? ''
    : part === parts.length ? `This is part ${part} of ${parts.length}, the end of the file.`
      : `Cut here: the file is longer than one read returns. This is part ${part} of ${parts.length}. For more, use action read, the same path and part ${part + 1}.`;
  const note = [where, left].filter(Boolean).join(' ');
  return { text: note ? `${text}\n\n[${note}]` : text };
}

type Node = ReturnType<ReturnType<typeof load>['root']>[0]['children'][number];

const LEFT_OUT = new Set(['style', 'script', 'noscript']);
const OWN_LINE = new Set(['address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer',
  'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'legend', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'title', 'tr', 'ul']);

/** A page's words, with what its tags say: headings, list items, table rows, links and which picture is where. */
function pageText(html: string): string {
  return load(html).root()[0]!.children.map(node => nodeText(node, false)).join('')
    .replace(/[ \t\r]+\n/gu, '\n').replace(/\n{2,}/gu, '\n').replace(/\n (?=\S)/gu, '\n').trim();
}

function nodeText(node: Node, preformatted: boolean): string {
  if (node.type === 'text') return preformatted ? node.data : node.data.replace(/\s+/gu, ' ');
  if (!('children' in node)) return '';
  const tag = 'name' in node ? node.name : '', attributes = 'attribs' in node ? node.attribs : {};
  if (LEFT_OUT.has(tag)) return '';
  if (tag === 'br') return '\n';
  if (tag === 'img') {
    const { src = '', alt = '' } = attributes;
    if (/^\s*data:/iu.test(src)) return `[embedded picture${alt ? `: ${alt}` : ''}]`;
    return src || alt ? `[picture: ${[src, alt].filter(Boolean).join(', ')}]` : '';
  }
  const inside = node.children.map(child => nodeText(child, preformatted || tag === 'pre')).join('');
  if (tag === 'a') {
    const href = attributes.href ?? '';
    return !href || href === inside.trim() || /^(?:#|javascript:|data:)/iu.test(href) ? inside : `${inside} (${href})`;
  }
  // One row to a line. A cell of a page laid out with tables can hold a whole chapter, which keeps its lines.
  if (tag === 'td' || tag === 'th') {
    const cell = inside.trim(), first = !node.prev || !previousCell(node);
    return `${first ? '' : ' | '}${cell.length > 500 ? cell : cell.replace(/\s*\n\s*/gu, ' / ')}`;
  }
  if (tag === 'li') {
    return `\n${listMark(node)}${inside.trim().replace(/\n+(?=\s*(?:-|\d+\.) )/gu, '\n  ')}\n`;
  }
  const heading = /^h([1-6])$/u.exec(tag);
  if (heading) return `\n${'#'.repeat(Number(heading[1]))} ${inside.trim()}\n`;
  return OWN_LINE.has(tag) ? `\n${inside}\n` : inside;
}

function previousCell(node: Node): boolean {
  for (let before = node.prev; before; before = before.prev) if ('name' in before) return true;
  return false;
}

/** "- ", or the item's number in a numbered list. */
function listMark(node: Node): string {
  if (!node.parent || !('name' in node.parent) || node.parent.name !== 'ol') return '- ';
  let number = 1;
  for (let before = node.prev; before; before = before.prev) if ('name' in before && before.name === 'li') number += 1;
  return `${number}. `;
}
