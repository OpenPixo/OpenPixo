import { describe, expect, it } from 'vitest';
import {
  DESIGN_FILE_MAX_BYTES,
  GAME_SETUP_LIMITS,
  admitDesignFiles,
  designFileKind,
  designFileTarget,
  followUpPassTargets,
  outsidePathsIn,
  parseGameProjectSetup,
  parseNewGameFollowUps,
  renderGameSetupBlock,
  type DesignFile,
} from '../src/index';

const file = (path: string, size = 10, type = ''): DesignFile => ({ path, size, type });
const admit = (files: DesignFile[], room = { document: 10, picture: 40 }) => {
  const { accepted, refused } = admitDesignFiles(files, item => item, room);
  return { accepted: accepted.map(item => `${item.kind} ${item.file.path}`), refused };
};

describe('files handed over with a new game', () => {
  it('takes written designs and pictures, and nothing else', () => {
    for (const name of ['design.md', 'DESIGN.MD', 'notes.markdown', '设计.txt', 'game.html', 'old.htm']) expect(designFileKind(name)).toBe('document');
    for (const name of ['a.png', 'b.JPG', 'c.webp', 'd.svg']) expect(designFileKind(name)).toBe('picture');
    expect(designFileKind('photo', 'image/heic')).toBe('picture');
    for (const name of ['style.css', 'run.exe', 'design.docx', 'design.pdf', 'md']) expect(designFileKind(name)).toBeNull();
  });

  it('keeps a folder in its own order, whatever order the browser lists it in, and leaves out what no design is made of', () => {
    const { accepted, refused } = admit([
      file('mahjong/img/10.png'), file('mahjong/img/2.png'), file('mahjong/.git/config.txt'), file('mahjong/node_modules/x/readme.md'),
      file('mahjong/Thumbs.db'), file('mahjong/.DS_Store'), file('mahjong/game.html'), file('mahjong/style.css'),
    ]);
    expect(accepted).toEqual(['document mahjong/game.html', 'picture mahjong/img/2.png', 'picture mahjong/img/10.png']);
    expect(refused).toEqual([{ name: 'mahjong/style.css', reason: 'unsupported' }]);
  });

  // 阎王牌's design came in a working folder: drafts, prompts, logs and an older copy of the design further down.
  it('takes what lies at the top of a folder before what lies deeper', () => {
    const { accepted, refused } = admit([
      file('mahjong/a_old/v1/game.html'), file('mahjong/a_old/v1/1.png'), file('mahjong/a_raw/1.png'), file('mahjong/game.html'), file('mahjong/rules.md'), file('mahjong/cover.png'),
    ], { document: 2, picture: 2 });
    expect(accepted).toEqual(['picture mahjong/cover.png', 'document mahjong/game.html', 'document mahjong/rules.md', 'picture mahjong/a_raw/1.png']);
    expect(refused.map(item => item.name)).toEqual(['mahjong/a_old/v1/1.png', 'mahjong/a_old/v1/game.html']);
  });

  it('says why a file was left out, and counts documents and pictures apart', () => {
    const { accepted, refused } = admit([
      file('a.md'), file('b.md'), file('1.png'), file('2.png'), file('big.png', DESIGN_FILE_MAX_BYTES.picture + 1),
      file('big.html', DESIGN_FILE_MAX_BYTES.document + 1), file('word.docx'), file('tool.exe'), file('half.png', 0),
    ], { document: 1, picture: 1 });
    expect(accepted).toEqual(['document a.md', 'picture 1.png']);
    expect(refused).toEqual([
      { name: 'b.md', reason: 'document-limit' }, { name: '2.png', reason: 'picture-limit' },
      { name: 'big.png', reason: 'too-large' }, { name: 'big.html', reason: 'too-large' },
      { name: 'word.docx', reason: 'convert' }, { name: 'tool.exe', reason: 'unsupported' }, { name: 'half.png', reason: 'empty' },
    ]);
  });

  it('puts them under references/ with a folder kept whole, so its links still lead to its pictures', () => {
    expect(designFileTarget('design.md')).toBe('references/design.md');
    expect(designFileTarget('design.md', 2)).toBe('references/design-2.md');
    expect(designFileTarget('mahjong/img/牌面.png')).toBe('references/mahjong/img/牌面.png');
    expect(designFileTarget('mahjong\\img\\a.png')).toBe('references/mahjong/img/a.png');
  });

  it('never leads out of the game, and always fits the setup', () => {
    for (const path of ['../../x.md', '/etc/x.md', 'C:/Users/x.md', 'a/../../x.md', 'con.md', 'a:b?.md', `${'长'.repeat(300)}.md`, `${'folder/'.repeat(80)}x.md`]) {
      const target = designFileTarget(path);
      expect(target, path).toMatch(/^references\/.*\.md$/u);
      expect(target.split('/'), path).not.toContain('..');
      expect(target, path).not.toMatch(/[<>:"|?*\\]|\/\//u);
      expect(parseGameProjectSetup({ documents: [target] }).ok, path).toBe(true);
    }
    expect(designFileTarget('con.md')).not.toBe('references/con.md');
  });

  it('notices a path on this computer inside an idea', () => {
    expect(outsidePathsIn('照着 C:\\Games\\mahjong\\game.html 做')).toEqual(['C:\\Games\\mahjong\\game.html']);
    expect(outsidePathsIn('参考D:/设计/雀魂，再加一个商店')).toEqual(['D:/设计/雀魂']);
    expect(outsidePathsIn('Build "C:\\My Games\\a design.md" please')).toEqual(['C:\\My Games\\a design.md']);
    expect(outsidePathsIn('see /Users/me/design.md, and ~/notes.txt.')).toEqual(['/Users/me/design.md', '~/notes.txt']);
    expect(outsidePathsIn('\\\\server\\share\\design.md or file:///C:/x/design.md')).toEqual(['\\\\server\\share\\design.md', 'file:///C:/x/design.md']);
  });

  it('leaves ordinary words and web addresses alone', () => {
    for (const text of ['A game at https://example.com/home/page and http://a.b/Users/x', 'win/lose, 3:/4, and/or', 'Kill:Death ratio', '横版/竖版', '']) {
      expect(outsidePathsIn(text), text).toEqual([]);
    }
  });
});

describe('a design in the game setup', () => {
  it('stores documents by project path, and more pictures than six', () => {
    expect(GAME_SETUP_LIMITS.references).toBeGreaterThanOrEqual(40);
    const pictures = Array.from({ length: 40 }, (_, i) => `references/mahjong/${i}.png`);
    expect(parseGameProjectSetup({ documents: ['references/design.md'], art: { references: pictures } })).toMatchObject({ ok: true, setup: { documents: ['references/design.md'] } });
    expect(parseGameProjectSetup({ documents: ['C:/x/design.md'] }).ok).toBe(false);
    expect(parseGameProjectSetup({ documents: ['../design.md'] }).ok).toBe(false);
  });

  it('names the document to the planner and to the builder, with the approved plan above it', () => {
    const setup = { documents: ['references/mahjong/game.html'] };
    for (const planning of [true, false]) {
      const block = renderGameSetupBlock(setup, true, planning);
      expect(block).toContain('references/mahjong/game.html');
    }
    expect(renderGameSetupBlock(setup, true, false)).toMatch(/plan.*wins/iu);
    // A folder brings notes and drafts too, and only one of them is the design.
    expect(renderGameSetupBlock(setup, true, true)).toContain('Read it to the end');
    expect(renderGameSetupBlock({ documents: ['references/a.md', 'references/b.md'] }, true, true)).toContain('Read the main one to the end');
  });

  it('gives a folder of pictures as the folder, and a few pictures by name', () => {
    const many = renderGameSetupBlock({ art: { references: Array.from({ length: 17 }, (_, i) => `references/mahjong/img/${i}.png`) } });
    expect(many).toContain('references/mahjong/img/ (17 pictures)');
    expect(many).not.toContain('references/mahjong/img/3.png');
    const few = renderGameSetupBlock({ art: { references: ['art/references/01-a.png', 'art/references/02-b.png'] } });
    expect(few).toContain('art/references/01-a.png, art/references/02-b.png');
  });

  it('lets a new game declare its documents, one pass each', () => {
    expect(parseNewGameFollowUps({ documents: 2, references: 40, setup: true })).toEqual({ ok: true, followUps: { documents: 2, references: 40, setup: true } });
    expect(parseNewGameFollowUps({ documents: GAME_SETUP_LIMITS.documents + 1 }).ok).toBe(false);
    expect(parseNewGameFollowUps({ references: GAME_SETUP_LIMITS.references + 1 }).ok).toBe(false);
    expect(followUpPassTargets('p', { documents: 2, references: 1 }).filter(target => target.action === 'project-write')).toHaveLength(3);
  });
});
