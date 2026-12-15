import type { Express, Request, Response } from 'express';
import type * as BetterSqlite3 from 'better-sqlite3';
import path from 'node:path';
import { sendValidatedFile } from '../../http/send-file.js';
import { setDocumentRestrictions } from '../../http/project-document-headers.js';

function setPluginPreviewHeaders(res: Response) {
  setDocumentRestrictions(res);
  res.setHeader('Content-Security-Policy', "sandbox allow-scripts; default-src 'none'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'none'; frame-ancestors 'self'");
}


export interface RegisterPluginAssetRoutesDeps {
  db: PluginDbLike;


  pluginAssetCache: { get(url: string): Promise<{ buf: Buffer; contentType: string }> };
  AssetCacheError: new (...args: unknown[]) => Error & { status: number };
  assetCacheRewriteUrl: (url: string) => string;
  isCacheableExternalUrl: (url: string) => boolean;
  assembleExample: (templateHtml: string, slidesHtml: string, title: string) => string;
}

type PluginDbLike = BetterSqlite3.Database;

interface PluginExampleOutput {
  path?: string;
  title?: string;
}

interface PluginManifestLike {
  title?: string;
  pixo?: {
    preview?: { entry?: string };
    context?: { assets?: unknown[] };
    useCase?: { exampleOutputs?: PluginExampleOutput[] };
  };
  [key: string]: unknown;
}

interface InstalledPluginLike {
  fsPath: string;
  title?: string;
  manifest?: PluginManifestLike;
  [key: string]: unknown;
}

export function registerPluginAssetRoutes(app: Express, deps: RegisterPluginAssetRoutesDeps): void {
  const { db, pluginAssetCache, AssetCacheError, assetCacheRewriteUrl, isCacheableExternalUrl, assembleExample } = deps;
  const routeParam = (value: string | string[] | undefined): string => Array.isArray(value) ? value[0] ?? '' : value ?? '';
      const resolvePlugin = async (id: string): Promise<InstalledPluginLike | null> => {
    const { getInstalledPlugin } = await import('../../plugins/index.js');
    return getInstalledPlugin(db, id) as InstalledPluginLike | null;
  };

  /** Apply the same no-links policy to the selected document, its template and raw assets. */
  async function pluginFile(root: string, file: string) {
    const relative = path.relative(root, file);
    if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) return null;
    let current = root;
    const fsp = await import('node:fs/promises');
    if ((await fsp.lstat(current)).isSymbolicLink()) return null;
    for (const part of relative.split(path.sep)) {
      current = path.join(current, part);
      const info = await fsp.lstat(current);
      if (info.isSymbolicLink()) return null;
      if (current === file) return info.isFile() && info.nlink === 1 ? info : null;
    }
    return null;
  }

  async function servePluginSandboxedHtml(req: Request, res: Response, pickCandidates: (plugin: InstalledPluginLike) => Promise<string[]> | string[]) {
    try {

      const plugin = await resolvePlugin(routeParam(req.params.id));
      if (!plugin) return res.status(404).json({ error: 'plugin not found' });
      const candidates = (await pickCandidates(plugin)).filter((p): p is string => typeof p === 'string' && p.length > 0);
      const fsp = await import('node:fs/promises');
      const root = path.resolve(plugin.fsPath) + path.sep;
      let resolved: string | null = null;
      let resolvedRel: string | null = null;
      for (const rel of candidates) {
        if (rel.includes('..') || rel.startsWith('/') || rel.includes('\0')) continue;
        const full = path.resolve(plugin.fsPath, rel);
        if (!(full + path.sep).startsWith(root) && full !== path.resolve(plugin.fsPath)) continue;
        try {
          const st = await pluginFile(plugin.fsPath, full);
          if (!st) continue;
          if (st.size > 5 * 1024 * 1024) return res.status(413).json({ error: 'preview asset too large' });
          resolved = full;
          resolvedRel = rel;
          break;
        } catch {}
      }
      if (!resolved) return res.status(404).json({ error: 'preview not found' });
      let contentPath = resolved;
      let contentRel = resolvedRel;
      let buf = await fsp.readFile(resolved);
      if (resolvedRel && /\.html?$/i.test(resolvedRel)) {
        const shellTarget = iframeOnlyHtmlShellTarget(buf.toString('utf8'));
        if (shellTarget) {
          const targetFull = path.resolve(path.dirname(resolved), shellTarget);
          const rootDir = path.resolve(plugin.fsPath);
          const insideRoot = (targetFull + path.sep).startsWith(root) || targetFull === rootDir;
          if (insideRoot) {
            try {
              const st = await pluginFile(plugin.fsPath, targetFull);
              if (st && st.size <= 5 * 1024 * 1024) {
                buf = await fsp.readFile(targetFull);
                contentPath = targetFull;
                contentRel = path.relative(plugin.fsPath, targetFull).split(path.sep).join('/');
              }
            } catch {}
          }
        }
      }
      if (resolvedRel && /(^|\/)example-slides\.html$/i.test(resolvedRel)) {
        const templateRel = resolvedRel.replace(/(^|\/)example-slides\.html$/i, '$1template.html');
        const templateFull = path.resolve(plugin.fsPath, templateRel);
        const templateInside = (templateFull + path.sep).startsWith(root) || templateFull === path.resolve(plugin.fsPath);
        if (templateInside) {
          try {
            const st = await pluginFile(plugin.fsPath, templateFull);
            if (st && st.size <= 5 * 1024 * 1024) {
              const title = typeof plugin.title === 'string' ? plugin.title : typeof plugin.manifest?.title === 'string' ? plugin.manifest.title : routeParam(req.params.id);
              const tplHtml = await fsp.readFile(templateFull, 'utf8');
              const slidesHtml = buf.toString('utf8');
              buf = Buffer.from(assembleExample(tplHtml, slidesHtml, title), 'utf8');
              contentPath = templateFull;
              contentRel = templateRel;
            }
          } catch {}
        }
      }
      setPluginPreviewHeaders(res);
      const ext = path.extname(contentPath).toLowerCase();
      const ct = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'application/javascript; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : ext === '.json' ? 'application/json; charset=utf-8' : ext === '.md' || ext === '.markdown' ? 'text/markdown; charset=utf-8' : ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
      res.setHeader('Content-Type', ct);
      if (ext === '.html' && typeof contentRel === 'string') {
        buf = Buffer.from(
          rewritePluginAssetUrls(
            buf.toString('utf8'),
            routeParam(req.params.id),
            path.posix.dirname(contentRel.replace(/\\/g, '/')),
            '',
          ),
          'utf8',
        );
      }
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  }

  function iframeOnlyHtmlShellTarget(html: string): string | null {
    if (!html) return null;
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    if (!bodyMatch) return null;
    const body = (bodyMatch[1] ?? '').replace(/<!--[\s\S]*?-->/g, '').trim();
    const iframeMatch = /^<iframe\b[^>]*\bsrc\s*=\s*(['"])([^'"]+)\1[^>]*>\s*(?:<\/iframe>)?\s*$/i.exec(body);
    if (!iframeMatch) return null;
    const src = (iframeMatch[2] ?? '').trim();
    if (!src || src.startsWith('/') || src.startsWith('//') || src.includes('\0') || /^[a-z][a-z0-9+.-]*:/i.test(src)) return null;
    const pathOnly = src.split(/[?#]/)[0] ?? '';
    return /\.html?$/i.test(pathOnly) ? pathOnly : null;
  }

  function rewritePluginAssetUrls(
    html: string,
    pluginId: string,
    baseDir: string,
    workspaceQuery = '',
  ): string {
    if (!html) return html;
    const scopeAssetSuffix = (suffix: string): string => {
      if (!workspaceQuery) return suffix;
      const scope = workspaceQuery.slice(1);
      if (!suffix) return workspaceQuery;
      if (suffix.startsWith('#')) return `${workspaceQuery}${suffix}`;
      const hashAt = suffix.indexOf('#');
      return hashAt === -1
        ? `${suffix}&${scope}`
        : `${suffix.slice(0, hashAt)}&${scope}${suffix.slice(hashAt)}`;
    };
    const safeBase = baseDir === '.' ? '' : baseDir;
    // Maps a document-relative reference to the plugin asset route; null
    // leaves absolute, fragment, data:/blob: and escaping references alone.
    const pluginAssetUrl = (value: string): string | null => {
      if (!value || value.startsWith('#') || value.startsWith('/') || value.startsWith('//') || value.includes('\0') || /^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
      const splitAt = value.search(/[?#]/);
      const rel = splitAt === -1 ? value : value.slice(0, splitAt);
      const suffix = splitAt === -1 ? '' : value.slice(splitAt);
      const normalized = path.posix.normalize(path.posix.join(safeBase, rel));
      if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) return null;
      return `/api/plugins/${encodeURIComponent(pluginId)}/asset/${normalized}${scopeAssetSuffix(suffix)}`;
    };
    const withAttrs = html.replace(/(\s(?:src|href|poster)\s*=\s*)(['"])([^'"]+)(\2)/gi, (match, attr, quote, rawValue, closeQuote) => {
      const value = String(rawValue).trim();
      if (/^https?:\/\//i.test(value) && !/\bhref\b/i.test(String(attr)) && isCacheableExternalUrl(value)) {
        return `${attr}${quote}${assetCacheRewriteUrl(value)}${closeQuote}`;
      }
      const rewritten = pluginAssetUrl(value);
      return rewritten === null ? match : `${attr}${quote}${rewritten}${closeQuote}`;
    });
    // Inline stylesheets reference bundled fonts and images with url(); the
    // preview URL is not the plugin folder, so they need the same mapping.
    const withStyles = withAttrs.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_match, open, css, close) => {
      const rewrittenCss = String(css).replace(/url\(\s*(['"]?)([^'")\s]+)\1\s*\)/gi, (urlMatch, quote, rawValue) => {
        const rewritten = pluginAssetUrl(String(rawValue).trim());
        return rewritten === null ? urlMatch : `url(${quote}${rewritten}${quote})`;
      });
      return `${open}${rewrittenCss}${close}`;
    });
    const withQuoted = withStyles.replace(/(['"])(https?:\/\/[^'"]+)\1/g, (match, quote, rawValue) => {
      const value = String(rawValue).trim();
      return isCacheableExternalUrl(value) ? `${quote}${assetCacheRewriteUrl(value)}${quote}` : match;
    });
    return withQuoted.replace(/url\(\s*(https?:\/\/[^)'"\s]+)\s*\)/gi, (match, rawValue) => {
      const value = String(rawValue).trim();
      return isCacheableExternalUrl(value) ? `url(${assetCacheRewriteUrl(value)})` : match;
    });
  }

  function collectPluginPreviewCandidates(plugin: InstalledPluginLike): string[] {
    const candidates: string[] = [];
    const seen = new Set<string>();
    const push = (rel: unknown) => {
      if (typeof rel !== 'string') return;
      const trimmed = rel.replace(/^\.\//, '');
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      candidates.push(trimmed);
    };
    const manifest = plugin.manifest ?? {};
    const pixo = manifest.pixo ?? {};
    const preview = pixo.preview ?? {};
    push(preview.entry);
    const assets = Array.isArray(pixo.context?.assets) ? pixo.context.assets : [];
    for (const a of assets) if (typeof a === 'string' && /\.html?$/i.test(a)) push(a);
    const exampleOutputs = Array.isArray(pixo.useCase?.exampleOutputs) ? pixo.useCase.exampleOutputs : [];
    for (const ex of exampleOutputs) if (typeof ex?.path === 'string' && /\.html?$/i.test(ex.path)) push(ex.path);
    for (const rel of ['preview/index.html', 'index.html', 'examples/index.html', 'assets/index.html', 'assets/preview.html', 'assets/example.html', 'assets/example-slides.html', 'assets/template.html', 'public/index.html', 'dist/index.html']) push(rel);
    return candidates;
  }

  async function discoverPluginHtmlAssets(pluginFsPath: string): Promise<string[]> {
    const fsp = await import('node:fs/promises');
    const dirs = ['', 'assets', 'public', 'dist', 'examples', 'preview', 'templates'];
    const found: string[] = [];
    for (const dir of dirs) {
      const abs = path.resolve(pluginFsPath, dir);
      try {
        const entries = await fsp.readdir(abs, { withFileTypes: true });
        for (const ent of entries) if (ent.isFile() && /\.html?$/i.test(ent.name)) found.push(dir ? `${dir}/${ent.name}` : ent.name);
      } catch {}
    }
    return found;
  }

  app.get('/api/plugins/:id/preview', async (req, res) => {
    await servePluginSandboxedHtml(req, res, async (plugin) => {
      const curated = collectPluginPreviewCandidates(plugin);
      if (typeof plugin.fsPath !== 'string') return curated;
      const discovered = await discoverPluginHtmlAssets(plugin.fsPath);
      const seen = new Set(curated);
      for (const rel of discovered) if (!seen.has(rel)) curated.push(rel);
      return curated;
    });
  });
  app.get('/api/plugins/:id/example/:name', async (req, res) => {
    const name = String(req.params.name ?? '');
    if (!name || /[\\/\0]|\.\./.test(name)) return res.status(400).json({ error: 'invalid example name' });
    await servePluginSandboxedHtml(req, res, async (plugin) => {
      const examples = plugin.manifest?.pixo?.useCase?.exampleOutputs ?? [];
      const match = examples.find((e: PluginExampleOutput) => {
        if (typeof e?.path !== 'string') return false;
        const segments = e.path.split(/[\\/]/).filter(Boolean);
        const base = segments[segments.length - 1] ?? '';
        const baseStem = base.replace(/\.[^.]+$/, '');
        const parent = segments.length >= 2 ? segments[segments.length - 2] : null;
        const candidates = [base, baseStem, parent].filter(Boolean);
        if (typeof e.title === 'string') candidates.push(e.title);
        return candidates.includes(name);
      });
      if (typeof match?.path === 'string') return [match.path];
      return [`examples/${name}/index.html`, `examples/${name}.html`];
    });
  });
  app.get('/api/plugins/:id/asset/*splat', async (req, res) => {
    try {

      const plugin = await resolvePlugin(routeParam(req.params.id));
      if (!plugin) return res.status(404).json({ error: 'plugin not found' });
      const splatParam = req.params.splat;
      const relpath = Array.isArray(splatParam) ? splatParam.join('/') : String(splatParam ?? '');
      if (!relpath || relpath.includes('..') || relpath.startsWith('/') || relpath.includes('\0')) return res.status(400).json({ error: 'invalid asset path' });
      const fsp = await import('node:fs/promises');
      const resolved = path.resolve(plugin.fsPath, relpath);
      const root = path.resolve(plugin.fsPath);
      const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
      if (!(resolved + path.sep).startsWith(rootWithSep) && resolved !== root) return res.status(400).json({ error: 'asset escape rejected' });
      try {
        if (!await pluginFile(root, resolved)) return res.status(404).json({ error: 'asset not found' });
      } catch {
        return res.status(404).json({ error: 'asset not found' });
      }
      try {
        const rootReal = await fsp.realpath(plugin.fsPath);
        const resolvedReal = await fsp.realpath(resolved);
        const rootRealWithSep = rootReal.endsWith(path.sep) ? rootReal : `${rootReal}${path.sep}`;
        if (resolvedReal !== rootReal && !resolvedReal.startsWith(rootRealWithSep)) return res.status(400).json({ error: 'asset escape rejected' });
      } catch {
        return res.status(404).json({ error: 'asset not found' });
      }
      setPluginPreviewHeaders(res);
      const ext = path.extname(resolved).toLowerCase();
      // Media seeking requires byte ranges and the media MIME type. Path and
      // workspace checks above apply before Express serves any partial bytes.
      if (['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.mp4', '.webm'].includes(ext)) {
        return sendValidatedFile(res, resolved, root);
      }
      let buf;
      try { buf = await fsp.readFile(resolved); } catch { return res.status(404).json({ error: 'asset not found' }); }
      const fontTypes: Record<string, string> = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
      const ct = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.js' ? 'application/javascript; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : ext === '.json' ? 'application/json; charset=utf-8' : ext === '.md' || ext === '.markdown' ? 'text/markdown; charset=utf-8' : ext === '.svg' ? 'image/svg+xml' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : fontTypes[ext] ?? 'application/octet-stream';
      res.setHeader('Content-Type', ct);
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });
  app.get('/api/asset-cache', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : Array.isArray(req.query.url) && typeof req.query.url[0] === 'string' ? req.query.url[0] : '';
    if (!rawUrl) return res.status(400).json({ error: 'missing url query parameter' });
    try {
      const { buf, contentType } = await pluginAssetCache.get(rawUrl);
      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(buf);
    } catch (err) {
      const status = err instanceof AssetCacheError ? err.status : 502;
      return res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
