import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { link, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { handlePlanRequest } from '../../src/runtimes/plan-mcp-server.js';
import { OPENCODE_TOOL_OUTPUT_LIMITS } from '../../src/runtimes/opencode-permissions.js';

// 2026-12-27, 阎王牌 run: a developer brought a 124 KB design page. The planning tool returned its
// first 16 KB, refused every way the model tried to go on, and the developer had to paste 35,000
// characters by hand.

let root: string;
let project: string;
let skills: ReadonlyMap<string, string>;
const request = vi.fn(async () => Response.json({ ok: true }));
const call = (args: Record<string, unknown>) => handlePlanRequest({
  method: 'tools/call', id: 1, params: { name: 'plan', arguments: args },
}, { token: 'test-grant', project, projectId: 'current', base: 'http://127.0.0.1:1111', skills, request });
const read = async (file: string, more: Record<string, unknown> = {}) => {
  const answer = await call({ action: 'read', path: file, ...more }) as { result?: { content: Array<{ text: string }> }; error?: { message: string } };
  if (!answer.result) throw new Error(answer.error?.message);
  return answer.result.content[0]!.text;
};

/** Reads the way the answer itself says to, and gives back the file's text and how many calls it took. */
async function readToTheEnd(file: string, more: Record<string, unknown> = {}) {
  let text = '', answers = 0, part: number | undefined;
  do {
    const answer = await read(file, { ...more, ...(part ? { part } : {}) });
    answers += 1;
    // The strictest agent keeps this much of one answer, and drops the end of a longer one.
    expect(Buffer.byteLength(answer)).toBeLessThanOrEqual(OPENCODE_TOOL_OUTPUT_LIMITS.max_bytes);
    expect(answer.split('\n').length).toBeLessThanOrEqual(OPENCODE_TOOL_OUTPUT_LIMITS.max_lines);
    const [, body = answer, note = ''] = /^([\s\S]*)\n\n(\[[^\]]*\])$/u.exec(answer) ?? [];
    text += body;
    part = Number(/same path and part (\d+)/u.exec(note)?.[1]) || undefined;
    expect(answers).toBeLessThan(40);
  } while (part);
  return { text, answers };
}

const rule = (index: number) => `第${index}条规则：抬起五张牌，算出${index * 7}分，鬼差🀄收走一张。`;
const rules = (count: number) => Array.from({ length: count }, (_, index) => rule(index + 1));

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'plan-read-'));
  project = path.join(root, 'project');
  await mkdir(project);
  skills = new Map();
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('reading a long design document while planning', () => {
  it('goes on to the end of a file with no line breaks, without breaking a character', async () => {
    const written = rules(1600).join('');
    expect(Buffer.byteLength(written)).toBeGreaterThan(120_000);
    await writeFile(path.join(project, 'design.txt'), written);
    const { text, answers } = await readToTheEnd('design.txt');
    expect(text === written).toBe(true);
    expect(answers).toBeLessThanOrEqual(9);
  });

  it('goes on to the end of a file of many short lines, and cuts it between lines', async () => {
    const written = Array.from({ length: 1000 }, (_, index) => `- item ${index}`).join('\n');
    await writeFile(path.join(project, 'items.md'), written);
    expect(await read('items.md')).toMatch(/\n- item \d+\n\n\n\[/u);
    expect((await readToTheEnd('items.md')).text).toBe(written);
  });

  it('says which part this is, how many there are and how to ask for the next', async () => {
    await writeFile(path.join(project, 'design.md'), rules(600).join('\n'));
    const first = await read('design.md');
    const [, of] = /This is part 1 of (\d+)/u.exec(first)!;
    expect(first).toMatch(/longer than one read returns.*action read, the same path and part 2\b/u);
    expect(await read('design.md', { part: Number(of) })).toMatch(new RegExp(`${rule(600)}\\n\\n\\[This is part ${of} of ${of}, the end of the file\\.\\]$`, 'u'));
    // Some agents send every field as text.
    expect(await read('design.md', { part: '2' })).toBe(await read('design.md', { part: 2 }));
    await expect(read('design.md', { part: Number(of) + 1 })).rejects.toThrow(`That file has ${of} parts.`);
    for (const part of [0, -1, 1.5, 'next', true]) await expect(read('design.md', { part })).rejects.toThrow('part must be a whole number from 1.');
  });

  it('leaves a short file as it is, a small page too', async () => {
    const page = '<!DOCTYPE html><style>b{color:red}</style><b id="go">Go</b>';
    await writeFile(path.join(project, 'index.html'), page);
    expect(await read('index.html')).toBe(page);
    await writeFile(path.join(project, 'empty.md'), '');
    expect(await read('empty.md')).toBe('');
  });

  describe('a design page', () => {
    const picture = `data:image/png;base64,${'iVBORw0KGgo'.repeat(6000)}`;
    const page = `<!DOCTYPE html><html><head><title>夜市</title><style>${'td{padding:4px}'.repeat(3000)}</style></head><body><main class="wide">`
      + `<h1>夜市 &amp; 鬼差</h1><p>每关<b>四手</b>出牌，<a href="rules.html">规则</a>另写。</p>`
      + `<figure><img src="img/table.png" alt="牌桌"><figcaption>打到一半</figcaption></figure><img alt="标题画面" src="${picture}">`
      + `<table><tr><th>动作</th><th>结果</th></tr><tr><td>空格</td><td><p>出牌</p><p>按住加快</p></td></tr></table>`
      + `<details><summary>顺序</summary><ol><li>先做牌桌<ul><li>十三张牌</li></ul></li><li>再做鬼市</li></ol></details>`
      + `<pre>a\n  b</pre><script>${'open();'.repeat(3000)}</script>${rules(1100).map(text => `<p style="margin:0">${text}</p>`).join('')}</main></body></html>`;

    beforeEach(async () => { await writeFile(path.join(project, 'design.html'), page); });

    it('is read as its text, with headings, lists, tables and the pictures it names', async () => {
      const { text, answers } = await readToTheEnd('design.html');
      expect(text).toContain([
        '夜市', '# 夜市 & 鬼差', '每关四手出牌，规则 (rules.html)另写。', '[picture: img/table.png, 牌桌]', '打到一半', '[embedded picture: 标题画面]',
        '动作 | 结果', '空格 | 出牌 / 按住加快', '顺序', '1. 先做牌桌', '  - 十三张牌', '2. 再做鬼市', 'a', '  b', rule(1),
      ].join('\n'));
      expect(text.trimEnd().endsWith(rule(1100))).toBe(true);
      expect(text).not.toMatch(/padding|margin|open\(\)|iVBOR|<p/u);
      expect(answers).toBeLessThanOrEqual(8);
    });

    it('says what it left out, and returns the file as written when asked', async () => {
      expect(await read('design.html')).toMatch(/styles, scripts and embedded files are left out\. source true returns the file as written\.\]$/u);
      expect((await readToTheEnd('design.html', { source: true })).text === page).toBe(true);
      await expect(read('design.html', { source: 'maybe' })).rejects.toThrow('source must be true or false.');
    });
  });

  it('does not spend the reading of a note on the pictures embedded in it', async () => {
    await writeFile(path.join(project, 'design.md'), `# 夜市\n\n![牌桌][one]\n\n${rules(20).join('\n')}\n\n[one]: <data:image/png;base64,${'QUJD'.repeat(20_000)}>\n`);
    const text = await read('design.md');
    expect(text).toContain(rule(20));
    expect(text).toContain('[one]: <data:image/png (left out)>');
    expect(text).toMatch(/embedded files are left out/u);
  });

  it('goes on in a long skill file the same way', async () => {
    const dir = path.join(root, 'installed');
    await mkdir(dir);
    skills = new Map([['design-0123', dir]]);
    await writeFile(path.join(dir, 'SKILL.md'), `${'a'.repeat(60_000)}THE END`);
    expect(await read('.pixo-skills/design-0123/SKILL.md')).toMatch(/part 2\b/u);
    expect(await read('.pixo-skills/design-0123/SKILL.md', { part: 2 })).toContain('THE END');
  });

  it('keeps every limit of reading for a later part too, and changes nothing', async () => {
    await writeFile(path.join(root, 'outside.md'), 'marker '.repeat(10_000));
    await link(path.join(root, 'outside.md'), path.join(project, 'linked.md'));
    await writeFile(path.join(project, '.hidden.md'), 'marker '.repeat(10_000));
    await writeFile(path.join(project, 'sound.bin'), Buffer.concat([Buffer.from('marker '.repeat(10_000)), Buffer.from([0])]));
    for (const file of ['../outside.md', 'linked.md', '.hidden.md', 'sound.bin']) for (const part of [1, 2]) {
      const answer = await call({ action: 'read', path: file, part });
      expect(answer, file).toHaveProperty('error');
      expect(JSON.stringify(answer), file).not.toContain('marker');
    }
    expect(await call({ action: 'list', part: 2 })).toMatchObject({ error: { message: 'list takes: path.' } });
    expect(request).not.toHaveBeenCalled();
    expect(await readdir(project)).toHaveLength(3);
    expect(await readFile(path.join(root, 'outside.md'), 'utf8')).toBe('marker '.repeat(10_000));
  });

  it('tells the agent about parts before it starts to read', async () => {
    const { result } = await handlePlanRequest({ method: 'tools/list', id: 1 }, { token: 't', project, projectId: 'current', base: 'http://127.0.0.1:1111', skills, request }) as
      { result: { tools: Array<{ description: string; inputSchema: { properties: Record<string, unknown> } }> } };
    expect(result.tools[0]!.description).toMatch(/long file comes in parts/u);
    expect(result.tools[0]!.inputSchema.properties).toMatchObject({ part: { type: 'integer' }, source: { type: 'boolean' }, path: { type: 'string' } });
  });
});
