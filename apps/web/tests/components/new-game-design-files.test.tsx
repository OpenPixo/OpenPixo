// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdeaField } from '../../src/components/new-game/IdeaField';
import { uploadReferences } from '../../src/components/new-game/game-setup-api';
import { addPicked, pickedFile } from '../../src/components/new-game/design-picks';
import { homeSubmitOpensSetup } from '../../src/components/new-game/setup-routing';
import { draftToSetup, emptyDraft, type WizardReference } from '../../src/components/new-game/wizard-state';
import { I18nProvider, tForLanguageTag } from '../../src/i18n';

const t = tForLanguageTag('en')!;
const PNG = 'image/png';

/** A file as a folder picker gives it, with its path from the chosen folder. */
function inFolder(path: string, type = ''): File {
  const file = new File([path], path.slice(path.lastIndexOf('/') + 1), { type });
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}
const mahjong = () => [
  inFolder('mahjong/img/2.png', PNG), inFolder('mahjong/img/1.png', PNG), inFolder('mahjong/game.html', 'text/html'), inFolder('mahjong/.DS_Store'),
];

let latest: WizardReference[] = [];
function Field({ text = '' }: { text?: string }) {
  const [idea, setIdea] = useState(text);
  const [references, setReferences] = useState<WizardReference[]>([]);
  latest = references;
  return <I18nProvider initial="en"><IdeaField value={idea} onChange={setIdea} references={references} onReferences={setReferences} /></I18nProvider>;
}
const picker = (which: 'new-game-files' | 'new-game-folder') => screen.getByTestId(which);
const choose = (which: 'new-game-files' | 'new-game-folder', files: File[]) => fireEvent.change(picker(which), { target: { files } });

beforeEach(() => {
  latest = [];
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn((file: File) => `blob:${file.name}`), revokeObjectURL: vi.fn() });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('adding a design to a new game', () => {
  it('takes a document next to pictures, and shows it by name', () => {
    render(<Field />);
    choose('new-game-files', [new File(['# Plan'], 'design.md'), new File(['png'], 'cover.png', { type: PNG })]);
    expect(screen.getByText('design.md')).toBeTruthy();
    expect(screen.getByAltText('cover.png')).toBeTruthy();
    expect(screen.queryByTestId('new-game-references-skipped')).toBeNull();
    fireEvent.click(within(screen.getByText('design.md').closest('[data-testid="new-game-added"]') as HTMLElement).getByRole('button'));
    expect(latest.map(item => item.file.name)).toEqual(['cover.png']);
  });

  it('takes more than six pictures', () => {
    render(<Field />);
    choose('new-game-files', Array.from({ length: 17 }, (_, i) => new File(['png'], `screen-${i}.png`, { type: PNG })));
    expect(screen.getAllByAltText(/^screen-/u)).toHaveLength(17);
    expect(screen.queryByTestId('new-game-references-skipped')).toBeNull();
  });

  it('takes a whole folder as one thing, and removes it as one', () => {
    render(<Field />);
    choose('new-game-folder', mahjong());
    const chip = screen.getByTestId('new-game-added');
    expect(chip.textContent).toContain('mahjong');
    expect(chip.textContent).toContain(t('game.launcher.folderFiles', { documents: '1', pictures: '2' }));
    expect(latest.map(item => item.path)).toEqual(['mahjong/game.html', 'mahjong/img/1.png', 'mahjong/img/2.png']);
    // The same folder again adds nothing twice.
    choose('new-game-folder', mahjong());
    expect(latest).toHaveLength(3);
    fireEvent.click(within(chip).getByRole('button'));
    expect(latest).toEqual([]);
  });

  it('names what it could not take and says what to do about a Word file', () => {
    render(<Field />);
    choose('new-game-files', [new File(['x'], 'design.docx'), new File(['x'], 'tool.exe'), new File([], 'shop.png', { type: PNG })]);
    const notice = screen.getByTestId('new-game-references-skipped').textContent!;
    expect(notice).toContain(t('game.references.convert', { names: 'design.docx' }));
    expect(notice).toContain(t('game.references.unsupported', { names: 'tool.exe' }));
    // Nobody finds out later that a picture was never there: an agent can only say so in a plan people skim.
    expect(notice).toContain(t('game.references.empty', { names: 'shop.png' }));
    expect(latest).toEqual([]);
  });

  it('counts what else was in a folder instead of naming each file of it', () => {
    render(<Field />);
    choose('new-game-folder', [...mahjong(), inFolder('mahjong/finish.py'), inFolder('mahjong/data/levels.json'), inFolder('mahjong/old.docx')]);
    const lines = [...screen.getByTestId('new-game-references-skipped').querySelectorAll('span')].map(line => line.textContent);
    expect(lines).toContain(t('game.references.folderOthers', { name: 'mahjong', count: '2' }));
    expect(lines).toContain(t('game.references.convert', { names: 'mahjong/old.docx' }));
    expect(lines.join()).not.toContain('finish.py');
  });

  it('says so when a folder has nothing in it to use', () => {
    render(<Field />);
    choose('new-game-folder', [inFolder('empty/.DS_Store')]);
    expect(screen.getByTestId('new-game-references-skipped').textContent).toContain(t('game.references.emptyFolder', { name: 'empty' }));
  });

  it('takes a dropped folder with its structure', async () => {
    render(<Field />);
    const entry = (name: string, children?: unknown[]) => children
      ? { isFile: false, isDirectory: true, name, createReader: () => { let batches = [children, []]; return { readEntries: (ok: (e: unknown[]) => void) => { ok(batches[0]!); batches = batches.slice(1); } }; } }
      : { isFile: true, isDirectory: false, name, file: (ok: (f: File) => void) => ok(new File([name], name, { type: name.endsWith('.png') ? PNG : '' })) };
    const folder = entry('mahjong', [entry('game.html'), entry('img', [entry('1.png')])]);
    const dataTransfer = { types: ['Files'], files: [], items: [{ kind: 'file', webkitGetAsEntry: () => folder }] };
    const zone = screen.getByTestId('new-game-idea').closest('[data-testid="new-game-idea-section"]')!;
    const over = createEvent.dragOver(zone, { dataTransfer });
    fireEvent(zone, over);
    expect(over.defaultPrevented).toBe(true);
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() => expect(latest.map(item => item.path)).toEqual(['mahjong/game.html', 'mahjong/img/1.png']));
  });
});

describe('a path outside the game typed into the idea', () => {
  const notice = () => screen.queryByTestId('new-game-outside-path');

  it('says right there to add the file, and is quiet once it was added', () => {
    render(<Field text={'照着 C:\\Games\\mahjong\\game.html 做'} />);
    expect(notice()!.textContent).toContain(t('game.launcher.outsidePath'));
    const open = vi.spyOn(picker('new-game-files') as HTMLInputElement, 'click').mockImplementation(() => {});
    fireEvent.click(within(notice()!).getByRole('button', { name: t('game.launcher.addFiles') }));
    expect(open).toHaveBeenCalledOnce();
    choose('new-game-files', [new File(['<h1>'], 'game.html', { type: 'text/html' })]);
    expect(notice()).toBeNull();
  });

  it('offers the folder picker for a folder', () => {
    render(<Field text="Make it like D:/design/mahjong please" />);
    const open = vi.spyOn(picker('new-game-folder') as HTMLInputElement, 'click').mockImplementation(() => {});
    fireEvent.click(within(notice()!).getByRole('button', { name: t('game.launcher.addFolder') }));
    expect(open).toHaveBeenCalledOnce();
    choose('new-game-folder', mahjong());
    expect(notice()).toBeNull();
  });

  it('says nothing about an ordinary idea', () => {
    render(<Field text="A game like https://example.com/home/play, win/lose" />);
    expect(notice()).toBeNull();
  });
});

describe('where the files go', () => {
  it('keeps a folder whole under references/, numbers single pictures as before, and tells documents apart', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const name = String((init?.body as FormData).get('name'));
      posts.push(name);
      if (name === 'references/design.md') return new Response(JSON.stringify({ error: { code: 'FILE_EXISTS' } }), { status: 409 });
      if (name === 'references/mahjong/img/2.png') return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ file: { name } }), { status: 200 });
    }));
    const { references } = addPicked([], [new File(['# Plan'], 'design.md'), new File(['png'], 'cover.png', { type: PNG }), ...mahjong()].map(pickedFile));
    const result = await uploadReferences('p', references, ['art/references/01-old.png', 'references/old/a.png']);
    expect(result.documents).toEqual(['references/design-2.md', 'references/mahjong/game.html']);
    expect(result.paths).toEqual(['art/references/02-cover.png', 'references/mahjong/img/1.png']);
    expect(result.failed.map(item => item.path)).toEqual(['mahjong/img/2.png']);
    expect(draftToSetup(emptyDraft(), result.paths, result.documents)).toMatchObject({
      documents: result.documents, art: { references: result.paths },
    });
  });

  it('never sends two files of one name to the same place', async () => {
    const posts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const name = String((init?.body as FormData).get('name'));
      posts.push(name);
      return new Response(JSON.stringify({ file: { name } }), { status: 200 });
    }));
    const { references } = addPicked([], [new File(['a'], 'design.md'), new File(['b'], 'Design.md')].map(pickedFile));
    await uploadReferences('p', references);
    expect(posts).toEqual(['references/design.md', 'references/Design-2.md']);
  });

  it('lets a design attached on Home open the new-game window', () => {
    const attachments = [new File(['# Plan'], 'design.md'), ...Array.from({ length: 12 }, () => new File(['x'], 'a.png', { type: PNG }))];
    expect(homeSubmitOpensSetup({ projectKind: 'other', attachments })).toBe(true);
  });
});
