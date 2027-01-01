---
name: web-export-and-itch
en_name: Web export and itch.io packaging
zh_name: Web 导出与 itch.io 打包
description: Build or debug a Godot 4 or Vite/static web game (Phaser 3, Three.js) HTML5 export and package a tested local itch.io-ready ZIP when the user asks for one; not for native export or automatic publishing. For a public OpenPixo link use publish-game; for one offline HTML file use pixo game export.
en_description: Build or debug portable Godot 4 or Vite/static web game (Phaser 3, Three.js) Web output and a requested local HTML5 ZIP; not a native-export or automatic publishing workflow. For a public OpenPixo link use publish-game; for one offline HTML file use pixo game export.
zh_description: 构建或修复 Godot 4 或 Vite/静态网页游戏（Phaser 3、Three.js）的便携 Web 导出，并在用户要求时打包经过验证的本地 itch.io HTML5 ZIP；不用于原生导出或自动发布。要 OpenPixo 公开链接用 publish-game，要单个离线 HTML 文件用 pixo game export。
triggers:
  - export game to web
  - itch.io package
  - HTML5 game ZIP
  - 游戏 Web 导出
  - itch.io 打包
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - phaser
    - threejs
    - web-generic
  category: game-development
  example_prompt: Package our Phaser game with relative asset URLs into a clean itch.io HTML5 ZIP with index.html at the archive root.
  example_prompt_i18n:
    zh-CN: 将 Phaser 游戏使用相对资源路径构建，并打包为根目录含 index.html 的 itch.io HTML5 ZIP。
---

# Web export and itch.io packaging

Prepare and test a local HTML5 build or ZIP from an existing Godot 4 or web game (Phaser 3, Three.js or another Vite or static build; the Phaser section applies to any Vite build).
A playable link to share is OpenPixo's own feature: `pixo publish` (the publish-game skill) for web games. To send one file that plays offline, `pixo game export --json` writes the web game as a single HTML file. Use this skill when the user wants a ZIP for itch.io or another host, or a Godot Web build.
Project conventions, installed versions, architecture, export settings and explicit user choices take precedence.
Apply only the requested branch: a broken asset URL does not require new release documentation or a full export redesign.
Reuse existing authorization for an upload or page change; a local packaging request alone does not authorize publication.

## Quick path

1. Inspect the actual engine and version, build scripts and presets, target browsers, and controls in embedded and fullscreen modes.
2. Choose the export path below; preserve the current package manager, toolchain and source assets.
3. Build into a fresh project-owned directory; confirm the detected build actually targets Web.
4. Serve the built output over HTTP and reproduce the requested behavior under a nested URL prefix.
5. If a ZIP is requested, archive export contents with root `index.html`, then test an extracted copy.
6. Run `pixo game verify --steps check,build,run --screenshot --json`; inspect logs and skipped steps. Distinguish harness smoke coverage from the exported-ZIP test.

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.

## Choose an export path

| Project or requirement | Choose | Verify before claiming ready |
| --- | --- | --- |
| Godot 4 GDScript Web | Exact-version templates + Web preset + Compatibility renderer | Browser renderer and shader support; complete export with HTML, JS, WASM and PCK files |
| Godot single-thread | Prefer when supported and adequate | Installed minor's Web export options and audio behavior |
| Godot threads | Only when the project needs them and host supports them | Actual cross-origin isolation and SharedArrayBuffer headers |
| Godot C# or native extension | Check the installed release's Web export support | Required code and runtime compile for that target |
| Phaser 3 + Vite | Existing build script with portable base and asset paths | Built output under subpath, not just the dev server |
| Existing ZIP, one hosting bug | Fix or rebuild only the affected input, path or configuration | Same extracted artifact and host conditions |

A native build or a dev-server preview is not evidence of a working Web export.

## Godot 4 anchors

Read `project.godot` and `export_presets.cfg`. Keep existing native presets and select the intended Web preset.
Matching export templates must be installed; missing templates are a blocker, not permission to substitute another engine version.
Godot 4 Web rendering uses Compatibility; inspect renderer-dependent effects before switching an existing project.
Single-thread support and options depend on minor version; threaded exports require host support for isolation.

For a configured preset named Web, with `$godotEditor` set to the configured executable:

```powershell
New-Item -ItemType Directory -Force -Path .\build\web | Out-Null
& $godotEditor --headless --path . --export-release "Web" "build/web/index.html"
```

Keep all generated side files together. Renaming only HTML, WASM or PCK files can break loader references.
Inspect the actual `pixo game verify` build command and output: detection may choose another preset or a debug export.

- **Non-resource files & CJK fonts in Godot Web exports:**
  - If the project uses Pixo Motion `.pxmo` characters, include `include_filter="*.pxmo"` on the Web preset in `export_presets.cfg`. On `godot4-story`, keep `addons/story_files` enabled so `.story` and `.pxmo` files enter the `.pck`.
  - Browser WASM builds have **no access to OS system CJK fonts**: bundle a `.ttf`/`.otf` CJK font inside the project (`ui/theme.tres`) so Chinese/Japanese text never renders as tofu boxes (`□□□`).
  - Prefer single-threaded Web export (`variant/thread_support=false` in Godot 4.3 `export_presets.cfg`) unless the host explicitly configures Cross-Origin Isolation (`COOP`/`COEP`) headers.
- **Download size:** a Godot export takes every picture in the project, a web build everything under `public/`. Act on what `pixo game verify` says about uncut sheets and working folders. In Godot keep `checks/`, `concept/` and `references/` out with `exclude_filter` or an empty `.gdignore`.
- Start music through an explicit player gesture and the current audio owner; test a fresh browser session.
- Use the game's `user://` storage adapter (IndexedDB in browser) and clear held inputs on blur/pause.
- Verify current options in [Godot 4.3 Web export docs](https://docs.godotengine.org/en/4.3/tutorials/export/exporting_for_web.html).

## Phaser 3, Three.js and Vite

Read the existing Vite config and build script. Always keep `--configLoader native` on Vite commands (`npx vite build --configLoader native --base=./`) so Windows sandboxes never fail with esbuild parent-directory traversal (`Cannot read directory "../../../../../.."`). Write any custom Vite config as `vite.config.mjs`.
For a single self-contained offline HTML file instead of a multi-file ZIP, run `pixo game export --out releases/game.html --json`.
For a ZIP of a web game, `pixo game export --zip --out releases/game.zip --json` builds it with relative paths and packs its PNG pictures into fewer bytes: the same pixels as lossless WebP, still named `.png`, which browsers read. The project keeps its PNG files. Inspect and test that ZIP as below.
Keep bundler-imported asset URLs as returned; files under `public/` omit `public/` in their served URL (`assets/...`, never leading `/assets/...` on subpath hosts like itch.io—including `GLTFLoader.load('assets/hero.glb')` in Three.js!).

```ts
// preload(), for public/assets/coin.png:
const assetUrl = (file: string): string =>
  new URL('./assets/' + file, document.baseURI).href;
this.load.image('coin', assetUrl('coin.png'));
```

Reuse the project's relative URL scheme; root-absolute `/assets/...` ignores a host's nested prefix.
Confirm file name case from the built output; Windows may hide case errors that hosting exposes.
Use the project's preview or static server for `dist`, not the dev server, and test a nested prefix where possible.
For iframe sizing, `Phaser.Scale.FIT` and `Phaser.Scale.CENTER_BOTH` preserve logical coordinates; resize-aware games may instead need their current RESIZE path.
Test supported keyboard, pointer, touch and gamepad input, first-gesture audio, reconnection and focus behavior.
Reference: [Vite public assets and base](https://vite.dev/guide/assets.html); use the installed Vite version's options.

## ZIP construction and inspection, when requested

Archive the export directory's contents, with `index.html` at archive root.
For a fresh Phaser `dist`, choose an unused artifact filename:

```powershell
New-Item -ItemType Directory -Force -Path .\releases | Out-Null
Compress-Archive -Path .\dist\* -DestinationPath .\releases\web-build.zip
Add-Type -AssemblyName System.IO.Compression.FileSystem
$webZip = [IO.Compression.ZipFile]::OpenRead((Resolve-Path .\releases\web-build.zip).Path)
try { $webZip.Entries.FullName } finally { $webZip.Dispose() }
```

For Godot, archive `build/web/*` instead. Confirm no enclosing `dist/` or `web/` folder.
Include every referenced runtime file and required credits and licenses; exclude credentials, development saves, caches and unintended source.
PowerShell Compress-Archive can omit hidden files; check the runtime inventory if the project needs them.
Extract into a fresh test directory and serve that copy over HTTP. A `file://` load does not exercise normal hosted behavior.
Record the actual artifact, version and tested browsers; an asset-path-only request can finish without creating a ZIP.

## Browser acceptance and host handoff

| Case | Required observation when applicable |
| --- | --- |
| Fresh load | No game-resource 404s, missing imports or console exceptions |
| Start and audio | Gesture unlock works in a fresh browser; mute remains effective |
| Iframe and fullscreen | Canvas and text fit; focus, controls and exit remain usable |
| Pause, restart and focus return | No held-key movement, duplicate music or callbacks |
| Save and reload | Progress and settings follow the intended origin and storage behavior; failures recover |
| Threads and compression | Real host headers, isolation and file serving match export requirements |
| Packaged delivery | Extracted ZIP reproduces the tested built-output behavior |

For itch.io, use the current [HTML5 game upload guide](https://itch.io/docs/creators/html5).
Provide the local ZIP and describe the intended HTML and browser mode, viewport, fullscreen behavior and controls.
Verify current page and host settings when performing an authorized upload; local tests cannot establish remote headers or published-page behavior.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Verify only the dev server | Serve built or extracted output; dev routing can hide omissions |
| Wrap the build directory in the ZIP | Root index.html with its sibling runtime files |
| Fix one preload URL while Vite base is absolute | Inspect both bundled and public resource references under the real prefix |
| Enable threads assuming every iframe supports isolation | Test current host headers and browser behavior |
| Use one screenshot for audio or save acceptance | Perform gesture and listening checks, plus reload round trips |
| Treat skipped Godot build as a successful Web export | Name the missing preset or templates and actual output target |

## Done when

- [ ] Requested build or path fix works in the built output at the target URL prefix and viewport.
- [ ] If requested, ZIP root, index and runtime inventory are inspected. An extracted copy is tested over HTTP.
- [ ] Applicable input, audio, focus, save cases and host requirements have evidence.
- [ ] Use `pixo game playtest` for harness interaction where useful (`pixo game run` is user-only); separately report the exported-artifact test and untested remote behavior.
- [ ] Inspect `pixo game verify --steps check,build,run --screenshot --json`; report skipped checks and whether it ran dev or export output.
