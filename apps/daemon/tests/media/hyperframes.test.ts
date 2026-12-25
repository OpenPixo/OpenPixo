import { execFile, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { link, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import { isProcessAlive } from '@openpixo/platform';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  generateMedia,
  hyperFramesCompositionMetrics,
  injectHyperFramesFrameBridge,
} from '../../src/media/index.js';

// The real programs, but the test sees which ones the renderer started.
const started = vi.hoisted(() => [] as ChildProcess[]);
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: (...args: Parameters<typeof actual.spawn>) => {
    const child = actual.spawn(...args);
    started.push(child);
    return child;
  } };
});

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as {
  JSDOM: new (
    html: string,
    options: { pretendToBeVisual: boolean; runScripts: 'dangerously' },
  ) => { window: any };
};

describe('hyperframes-html media renderer preflight', () => {
  let root: string;
  let projectRoot: string;
  let projectsRoot: string;
  const originalAllowStubs = process.env.PIXO_MEDIA_ALLOW_STUBS;
  const originalHyperFramesBin = process.env.PIXO_HYPERFRAMES_BIN;
  const originalBrowserPath = process.env.HYPERFRAMES_BROWSER_PATH;
  const originalNodeBin = process.env.PIXO_NODE_BIN;
  const originalPath = process.env.PATH;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'pixo-hyperframes-media-'));
    projectRoot = path.join(root, 'project-root');
    projectsRoot = path.join(projectRoot, '.pixo', 'projects');
    await mkdir(path.join(projectsRoot, 'project-1'), { recursive: true });
    process.env.PIXO_MEDIA_ALLOW_STUBS = '1';
    delete process.env.HYPERFRAMES_BROWSER_PATH;
  });

  afterEach(async () => {
    if (originalAllowStubs == null) {
      delete process.env.PIXO_MEDIA_ALLOW_STUBS;
    } else {
      process.env.PIXO_MEDIA_ALLOW_STUBS = originalAllowStubs;
    }
    if (originalHyperFramesBin == null) {
      delete process.env.PIXO_HYPERFRAMES_BIN;
    } else {
      process.env.PIXO_HYPERFRAMES_BIN = originalHyperFramesBin;
    }
    if (originalNodeBin == null) {
      delete process.env.PIXO_NODE_BIN;
    } else {
      process.env.PIXO_NODE_BIN = originalNodeBin;
    }
    if (originalBrowserPath == null) {
      delete process.env.HYPERFRAMES_BROWSER_PATH;
    } else {
      process.env.HYPERFRAMES_BROWSER_PATH = originalBrowserPath;
    }
    if (originalPath == null) {
      delete process.env.PATH;
    } else {
      process.env.PATH = originalPath;
    }
    await rm(root, { recursive: true, force: true });
  });

  it('rejects incomplete composition dirs instead of falling back to a stub', async () => {
    const compRel = '.hyperframes-cache/incomplete';
    const compDir = path.join(projectsRoot, 'project-1', compRel);
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'index.html'), '<!doctype html><div id="root"></div>', 'utf8');

    await expect(generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'video',
      model: 'hyperframes-html',
      output: 'test.mp4',
      compositionDir: compRel,
    })).rejects.toThrow(/compositionDir is missing hyperframes\.json/);
  });

  it('requires meta.json before spawning the local renderer', async () => {
    const compRel = '.hyperframes-cache/no-meta';
    const compDir = path.join(projectsRoot, 'project-1', compRel);
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'hyperframes.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'index.html'), '<!doctype html><div id="root"></div>', 'utf8');

    await expect(generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'video',
      model: 'hyperframes-html',
      output: 'test.mp4',
      compositionDir: compRel,
    })).rejects.toThrow(/compositionDir is missing meta\.json/);
  });

  it('renders through the daemon-owned HyperFrames CLI without npx on PATH', async () => {
    const compRel = '.hyperframes-cache/managed-runtime';
    const compDir = path.join(projectsRoot, 'project-1', compRel);
    const fakeCli = path.join(root, 'fake-hyperframes.mjs');
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'hyperframes.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'meta.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'index.html'), '<!doctype html><div id="root"></div>', 'utf8');
    await writeFile(
      fakeCli,
      [
        "import { writeFile } from 'node:fs/promises';",
        "const outputIndex = process.argv.indexOf('--output');",
        "if (process.argv[2] !== 'render' || outputIndex < 0) process.exit(64);",
        "await writeFile(process.argv[outputIndex + 1], 'managed-hyperframes-render');",
        "process.stderr.write('Capturing frame 1/1\\n');",
      ].join('\n'),
      'utf8',
    );
    process.env.PIXO_HYPERFRAMES_BIN = fakeCli;
    process.env.PIXO_NODE_BIN = process.execPath;
    process.env.HYPERFRAMES_BROWSER_PATH = '/explicit/headless-browser';
    process.env.PATH = path.join(root, 'empty-path');

    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'video',
      model: 'hyperframes-html',
      output: 'managed.mp4',
      compositionDir: compRel,
    });

    expect(result.name).toBe('managed.mp4');
    expect(result.providerNote).toContain('hyperframes/local-html');
    await expect(readFile(path.join(projectsRoot, 'project-1', 'managed.mp4'), 'utf8'))
      .resolves.toBe('managed-hyperframes-render');
  });

  it.each([false, true])('encodes a real desktop MP4 with audio=%s', async (withAudio) => {
    const compRel = '.hyperframes-cache/electron-runtime';
    const compDir = path.join(projectsRoot, 'project-1', compRel);
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'hyperframes.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'meta.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'index.html'), `<!doctype html>
<meta name="pixo-motion-output" content="video"><meta name="pixo-motion-audio" content="${withAudio ? 'required' : 'silent'}"><link rel="alternate" type="video/mp4" href="../../electron.mp4">
<main data-composition-id="main" data-duration="0.1" data-width="320" data-height="180" data-fps="30"></main>
${withAudio ? '<audio src="tone.wav" data-start="0" data-duration="0.1"></audio>' : ''}
<script src="gsap.min.js"></script><script>window.__timelines={main:gsap.timeline({paused:true}).to({}, {duration:.1}, 0)};</script>`, 'utf8');
    await writeFile(path.join(compDir, 'gsap.min.js'), await readFile(require.resolve('gsap/dist/gsap.min.js')));

    const sourceFrame = path.join(root, 'source-frame.png');
    if (withAudio) await execFileAsync(ffmpegInstaller.path, [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.1', path.join(compDir, 'tone.wav'),
    ]);
    await execFileAsync(ffmpegInstaller.path, [
      '-y', '-f', 'lavfi', '-i', 'color=c=#10253f:s=320x180', '-frames:v', '1', sourceFrame,
    ]);
    const png = await readFile(sourceFrame);
    let receivedHtml = '';
    const result = await generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'video',
      model: 'hyperframes-html',
      output: 'electron.mp4',
      compositionDir: compRel,
      desktopFrameRenderer: async (input) => {
        receivedHtml = input.html;
        await mkdir(input.outputDir, { recursive: true });
        for (let frame = 0; frame < 3; frame += 1) {
          await writeFile(
            path.join(input.outputDir, `frame-${String(frame).padStart(8, '0')}.png`),
            png,
          );
        }
        return {
          fps: 30,
          frameCount: 3,
          framePattern: path.join(input.outputDir, 'frame-%08d.png'),
          ok: true,
        };
      },
    });

    expect(result.providerNote).toContain('hyperframes/electron-html');
    expect(receivedHtml).toContain('window.__pixoFrameRenderer');
    expect(receivedHtml).not.toContain('<audio');
    const bytes = await readFile(path.join(projectsRoot, 'project-1', 'electron.mp4'));
    expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    const editable = await readFile(path.join(compDir, 'index.html'), 'utf8');
    expect(editable).toContain('data-pixo-motion-source-player');
    expect(editable).toContain('href="../../electron.mp4"');
    expect(editable).toContain('gsap.timeline');
    if (withAudio) {
      const decoded = await execFileAsync(ffmpegInstaller.path, [
        '-i', path.join(projectsRoot, 'project-1', 'electron.mp4'), '-map', '0:a', '-f', 's16le', '-ac', '1', '-',
      ], { encoding: 'buffer' });
      expect(decoded.stdout.length).toBeGreaterThan(4000);
      expect(decoded.stdout.some((value) => value !== 0)).toBe(true);
    }
  });

  it.each([
    'data-start="0"',
    'data-start="0" data-duration="auto"',
    'data-start="intro + 2" data-duration="3"',
    'data-start="0" data-duration="3" data-media-start="1"',
  ])('leaves legacy audio syntax %s to the original desktop renderer', async (attributes) => {
    const compRel = '.hyperframes-cache/legacy-audio';
    const compDir = path.join(projectsRoot, 'project-1', compRel);
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'hyperframes.json'), '{}');
    await writeFile(path.join(compDir, 'meta.json'), '{}');
    const source = `<!doctype html><main data-composition-id="main" data-duration="0.1" data-width="320" data-height="180"></main><audio src="legacy.mp3" ${attributes}></audio>`;
    await writeFile(path.join(compDir, 'index.html'), source);
    await writeFile(path.join(compDir, 'legacy.mp3'), 'legacy parser owns the audio');
    await expect(generateMedia({
      projectRoot, projectsRoot, projectId: 'project-1', surface: 'video', model: 'hyperframes-html', output: 'legacy.mp4', compositionDir: compRel,
      desktopFrameRenderer: async (input) => {
        expect(input.html).toContain(`<audio src="legacy.mp3" ${attributes}>`);
        expect(input.html).not.toContain('data-pixo-motion-source-player');
        // The unchanged Electron renderer owns its existing audio limitation;
        // this task must reach it rather than fail under motion's new parser.
        return { ok: false, error: 'the bundled Electron frame renderer does not yet support HyperFrames audio mixing' };
      },
    })).rejects.toThrow('does not yet support HyperFrames audio mixing');
    expect(await readFile(path.join(compDir, 'index.html'), 'utf8')).toBe(source);
  });

  it('requires the desktop renderer instead of auto-downloading Chrome', async () => {
    const compRel = '.hyperframes-cache/no-desktop';
    const compDir = path.join(projectsRoot, 'project-1', compRel);
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'hyperframes.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'meta.json'), '{}', 'utf8');
    await writeFile(path.join(compDir, 'index.html'), '<main data-composition-id="main" data-width="320" data-height="180"></main>', 'utf8');
    delete process.env.HYPERFRAMES_BROWSER_PATH;

    await expect(generateMedia({
      projectRoot,
      projectsRoot,
      projectId: 'project-1',
      surface: 'video',
      model: 'hyperframes-html',
      output: 'unavailable.mp4',
      compositionDir: compRel,
    })).rejects.toThrow(/desktop frame renderer is unavailable/i);
  });

  it('hands over a finished film while another program still holds its temporary folder', async () => {
    const compositionDir = '.hyperframes-cache/film';
    const compDir = path.join(projectsRoot, 'project-1', compositionDir);
    await mkdir(compDir, { recursive: true });
    await writeFile(path.join(compDir, 'hyperframes.json'), '{}');
    await writeFile(path.join(compDir, 'meta.json'), '{}');
    await writeFile(path.join(compDir, 'index.html'), '<main data-composition-id="main" data-duration="0.1" data-width="320" data-height="180" data-fps="30"></main>');
    const temp = path.join(root, 'temp');
    await mkdir(temp);
    for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, temp);
    const png = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#10253f' } }).png().toBuffer();
    let holder: ChildProcess | undefined;
    try {
      const film = await generateMedia({ projectRoot, projectsRoot, projectId: 'project-1', surface: 'video', model: 'hyperframes-html',
        output: 'film.mp4', compositionDir, desktopFrameRenderer: async (input) => {
          await mkdir(input.outputDir);
          for (let frame = 0; frame < 3; frame += 1) await writeFile(path.join(input.outputDir, `frame-${String(frame).padStart(8, '0')}.png`), png);
          // Windows removes no folder that a program works in, as a virus scanner or a backup does for a while.
          holder = execFile(process.execPath, ['-e', 'console.log("in"); setTimeout(() => {}, 60000)'], { cwd: input.outputDir, windowsHide: true });
          await new Promise(resolve => holder!.stdout!.once('data', resolve));
          return { fps: 30, frameCount: 3, framePattern: path.join(input.outputDir, 'frame-%08d.png'), ok: true };
        } });
      expect(film.name).toBe('film.mp4');
      expect(isProcessAlive(holder!.pid)).toBe(true);
    } finally {
      holder?.kill();
      vi.unstubAllEnvs();
    }
    await vi.waitFor(async () => expect(await readdir(temp)).toEqual([]), { timeout: 10_000 });
  }, 20_000);

  describe('when the user presses Stop', () => {
    const compositionDir = '.hyperframes-cache/film';
    const frameName = (frame: number) => `frame-${String(frame).padStart(8, '0')}.png`;
    let project: string;
    let temp: string;
    let stop: AbortController;

    beforeEach(async () => {
      project = path.join(projectsRoot, 'project-1');
      const compDir = path.join(project, compositionDir);
      await mkdir(compDir, { recursive: true });
      await writeFile(path.join(compDir, 'hyperframes.json'), '{}');
      await writeFile(path.join(compDir, 'meta.json'), '{}');
      await writeFile(path.join(compDir, 'index.html'), '<main data-composition-id="main" data-duration="9" data-width="320" data-height="180"></main>');
      temp = path.join(root, 'temp');
      await mkdir(temp);
      for (const name of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(name, temp);
      stop = new AbortController();
      started.length = 0;
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    const render = (options: Pick<Parameters<typeof generateMedia>[0], 'desktopFrameRenderer' | 'onProgress'>) => {
      const outcome = generateMedia({ projectRoot, projectsRoot, projectId: 'project-1', surface: 'video', model: 'hyperframes-html',
        output: 'film.mp4', compositionDir, signal: stop.signal, ...options })
        .then(file => `made ${file.name}`, error => error.code ?? String(error));
      return async () => {
        stop.abort();
        expect(await Promise.race([outcome, sleep(300).then(() => 'still working')])).toBe('MEDIA_CANCELLED');
      };
    };
    const expectNothingLeft = async () => {
      await vi.waitFor(async () => expect((await readdir(temp)).filter(name => name.startsWith('openpixo-hf-'))).toEqual([]), { timeout: 10_000 });
      expect(await readdir(project)).toEqual(['.hyperframes-cache']);
    };

    it('ends at once and makes the desktop app stop at its next frame', async () => {
      let frames = 0;
      let failure: unknown;
      const pressStop = render({ desktopFrameRenderer: async (input) => {
        await mkdir(input.outputDir);
        const write = (frame: number) => writeFile(path.join(input.outputDir, frameName(frame)), 'png');
        // So many that the next ones are written while the folder is being removed.
        for (; frames < 2_000; frames += 100) await Promise.all(Array.from({ length: 100 }, (_, index) => write(frames + index)));
        try {
          for (; frames < 4_000; frames += 1) {
            await write(frames);
            await sleep(5);
          }
        } catch (error) {
          failure = error;
          throw error;
        }
        return { fps: 30, frameCount: frames, framePattern: path.join(input.outputDir, 'frame-%08d.png'), ok: true };
      } });
      await vi.waitFor(() => expect(frames).toBeGreaterThan(2_020), { timeout: 15_000 });
      await pressStop();
      await vi.waitFor(() => expect(failure).toBeInstanceOf(Error), { timeout: 5_000 });
      await expectNothingLeft();
      expect(started).toEqual([]);
    }, 40_000);

    it('ends the encoder', async () => {
      const frame = path.join(root, 'noise.png');
      await sharp(randomBytes(3840 * 2160 * 3), { raw: { width: 3840, height: 2160, channels: 3 } }).png({ compressionLevel: 0 }).toFile(frame);
      let encoding = false;
      const pressStop = render({
        desktopFrameRenderer: async (input) => {
          await mkdir(input.outputDir);
          for (let index = 0; index < 90; index += 1) await link(frame, path.join(input.outputDir, frameName(index)));
          return { fps: 30, frameCount: 90, framePattern: path.join(input.outputDir, 'frame-%08d.png'), ok: true };
        },
        onProgress: (line) => { encoding ||= line.startsWith('Encoding'); },
      });
      await vi.waitFor(() => expect(encoding).toBe(true), { timeout: 5_000 });
      await sleep(300);
      expect(started.map(child => isProcessAlive(child.pid))).toEqual([true]);
      await pressStop();
      await vi.waitFor(() => expect(started.map(child => isProcessAlive(child.pid))).toEqual([false]), { timeout: 2_000 });
      await expectNothingLeft();
    }, 60_000);

    it('ends the headless command and the browser it started', async () => {
      const cli = path.join(root, 'slow-hyperframes.mjs');
      await writeFile(cli, `
        import { spawn } from 'node:child_process';
        import { writeFile } from 'node:fs/promises';
        const browser = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { detached: true, stdio: 'ignore', windowsHide: true });
        await writeFile(process.argv[process.argv.indexOf('--output') + 1], 'half a film');
        console.log(process.pid + ' ' + browser.pid);
        setTimeout(() => {}, 30000);
      `);
      vi.stubEnv('PIXO_HYPERFRAMES_BIN', cli);
      vi.stubEnv('PIXO_NODE_BIN', process.execPath);
      vi.stubEnv('HYPERFRAMES_BROWSER_PATH', '/explicit/headless-browser');
      let pids: number[] = [];
      const pressStop = render({ onProgress: (line) => { pids = line.split(' ').map(Number); } });
      await vi.waitFor(() => expect(pids).toHaveLength(2), { timeout: 10_000 });
      await pressStop();
      // Only Windows is asked for the whole tree; elsewhere the command alone is ended.
      const ended = process.platform === 'win32' ? pids : pids.slice(0, 1);
      await vi.waitFor(() => expect(ended.filter(isProcessAlive)).toEqual([]), { timeout: 15_000 });
      await expectNothingLeft();
    }, 60_000);
  });

  it('reads composition metrics and injects after the real body boundary', () => {
    expect(hyperFramesCompositionMetrics(
      '<main data-composition-id="main" data-width="1280" data-height="720" data-fps="60"></main>',
    )).toEqual({ fps: 60, height: 720, width: 1280 });

    const source = '<body><script>const fake = "</body>";</script><main></main></body>';
    const injected = injectHyperFramesFrameBridge(source, 'window.__hfRuntimeLoaded = true;');
    expect(injected.indexOf('window.__pixoFrameRenderer')).toBeGreaterThan(source.indexOf('</script>'));
    expect(injected).toContain('const fake = "</body>";');
    expect(injected).toContain('setTimeout(finish, 100)');
  });

  it.each([['video', false], ['interactive', true], ['', true]])('keeps procedural drawing callbacks only for declared motion video: %s', async (mode, expectedSuppression) => {
    const source = `<!doctype html><html><head><meta name="pixo-motion-output" content="${mode}"></head><body>
      <main data-composition-id="main" data-duration="20"></main><script>window.__timelines={main:{duration:()=>20,timeScale:()=>1}}; window.__renderReady=true; window.__player={getDuration:()=>20,renderSeek:(time,options)=>{window.capture={time,options,renderMode:window.__pixoMotionRender};}};</script>
      </body></html>`;
    const dom = new JSDOM(injectHyperFramesFrameBridge(source, ''), { pretendToBeVisual:true, runScripts:'dangerously' });
    try {
      await dom.window.__pixoFrameRenderer.seek(5);
      expect(dom.window.capture).toEqual({time:5,options:{suppressEvents:expectedSuppression},renderMode:true});
    } finally { dom.window.close(); }
  });

  it('honors the declared duration when the internal timeline runs longer', async () => {
    const ready = async (durationAttribute: string) => {
      const source = `<!doctype html><body>
<main data-composition-id="main" ${durationAttribute} data-fps="30"></main>
<script>
window.__renderReady = true;
window.__player = { getDuration: () => 22.4, renderSeek: () => {} };
</script>
</body>`;
      const dom = new JSDOM(injectHyperFramesFrameBridge(source, ''), {
        pretendToBeVisual: true,
        runScripts: 'dangerously',
      });
      try {
        return await dom.window.__pixoFrameRenderer.ready();
      } finally {
        dom.window.close();
      }
    };

    const declared = await ready('data-duration="15"');
    expect(declared).toEqual({ duration: 15, fps: 30 });
    expect(Math.ceil(declared.duration * declared.fps)).toBe(450);
    await expect(ready('data-duration="invalid"')).resolves.toEqual({ duration: 22.4, fps: 30 });
    await expect(ready('')).resolves.toEqual({ duration: 22.4, fps: 30 });
  });
});
