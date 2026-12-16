# Game-engine MCP presets

Reviewed 2026-10-26 for Phase 1 §3.4; Unity's official server added 2026-12-17. Godot, Blender and `unity-mcp` are community integrations; `unity-cli-mcp` is Unity's own. All four presets use **stdio** and launch an **already installed executable**. Selecting or saving a preset does not install software or launch its server. Dependency checks below are manual checks, also included in each preset's description.

| Preset / repository | License | Last activity observed | Transport and Windows notes | Why chosen |
| --- | --- | --- | --- | --- |
| `godot-mcp` — [Coding-Solo/godot-mcp](https://github.com/Coding-Solo/godot-mcp) | [MIT](https://github.com/Coding-Solo/godot-mcp/blob/main/LICENSE) | [History snapshot](https://github.com/Coding-Solo/godot-mcp/commits/main/): 2026-04-16 security fix merged. This is the latest commit visible in the fetched history, not a claim of daily maintenance. | Node stdio; [source](https://github.com/Coding-Solo/godot-mcp/blob/main/src/index.ts) includes Windows executable discovery. Set `GODOT_PATH` to the actual `.exe`; no Godot add-on required. | Established implementation with scene editing, project inspection and engine launch tools; small local setup. |
| `unity-cli-mcp` — [Unity CLI](https://docs.unity.com/en-us/unity-cli/replace-mcp-server-unity-cli) | Unity's terms; the CLI is free and needs no Unity AI subscription | Unity CLI 1.0.0-beta.13 checked 2026-12-17. Unity [deprecated](https://docs.unity.com/en-us/unity-cli/replace-mcp-server-unity-cli) the in-Editor MCP server of `com.unity.ai.assistant` in favour of `unity mcp`. The Pipeline package it relies on is marked experimental. | `unity mcp` is the stdio server (`unity mcp --help`). It drives a running Unity 6.0+ Editor through `com.unity.pipeline`. The Windows binary is `unity.exe`, installed by Unity Hub or `winget install Unity.CLI`. | Unity's supported route for agents, without Python or an Editor add-on beyond the Pipeline package. |
| `unity-mcp` — [CoplayDev/unity-mcp](https://github.com/CoplayDev/unity-mcp) | [MIT](https://github.com/CoplayDev/unity-mcp/blob/main/LICENSE) | [Stable history snapshot](https://github.com/CoplayDev/unity-mcp/commits/main/): v10.2.0 merged 2026-09-01; [beta history](https://github.com/CoplayDev/unity-mcp/commits/beta/) shows subsequent maintenance. | Python stdio with `--transport stdio`; local TCP bridge to the Unity package. [Installation docs](https://github.com/CoplayDev/unity-mcp/blob/main/website/docs/getting-started/install.md) explicitly cover Windows. Unity 2021.3 LTS+ and the companion editor package are required. | Widely used editor integration with documented Windows setup and a maintained stdio path alongside HTTP. |
| `blender-mcp` — [ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender) | [MIT](https://github.com/ahujasid/mcp-for-blender/blob/main/LICENSE) | [PyPI](https://pypi.org/project/mcp-for-blender/): release dated 2026-10-24. | Python stdio; local socket to the Blender add-on. [README](https://github.com/ahujasid/mcp-for-blender/blob/main/README.md) documents Windows, Blender 3.0+, Python 3.10+, and manual add-on installation. New installs use `mcp-for-blender`; the old repository/package name was `blender-mcp`. | Established modeling/material/scene integration with current releases and explicit Windows guidance. |

## Manual setup and dependency checks

- **Godot:** install Godot and the server yourself (`npm install -g @coding-solo/godot-mcp`, as named in the upstream README). Check `node --version`, `where.exe godot-mcp`, and invoke your Godot executable with `--version`. The preset runs `godot-mcp`, wrapped as `cmd /d /c godot-mcp` on Windows for npm's `.cmd` shim. For a source build, set Command to `node` and Args to the absolute `build/index.js` path.
- **Unity (official):** install the Unity CLI (Unity Hub installs it, or `winget install Unity.CLI`) and a Unity 6.0+ Editor. Check `unity --version`. The project needs `com.unity.pipeline`: create it with `unity projects create <Name> --no-cloud --with-pipeline`, or run `unity pipeline install` in an existing project folder after `unity auth login`. Open the project in the Editor. The preset runs `unity mcp`. The CLI's `unity` command is not the Editor; OpenPixo's own checks find the Editor in Unity Hub's folders.
- **Unity (CoplayDev):** install Python 3.10+, uv, and Unity; manually run `uv tool install mcpforunityserver`. Check `uv --version` and `where.exe mcp-for-unity`. Add `https://github.com/CoplayDev/unity-mcp.git?path=/MCPForUnity#main` in Unity Package Manager. In **Window → MCP for Unity**, select stdio and start the bridge. The preset runs `mcp-for-unity --transport stdio`.
- **Blender:** install Blender 3.0+, Python 3.10+ and uv; manually run `uv tool install mcp-for-blender`. Check `uv --version` and `where.exe mcp-for-blender`. Download the repository's `addon.py`, install/enable it in Blender's add-on preferences, and start its socket server. The preset runs `mcp-for-blender` without the upstream `setup` or `update` installer commands.

### Unity projects connect automatically

A run in a Unity project gets Unity's own server without the preset ([engine-mcp.ts](../../apps/daemon/src/game/engine-mcp.ts), owner decision 2026-12-17). The daemon adds a run-scoped stdio server named `unity` running `<Unity CLI> mcp --project-path <Unity project folder>` when all of these hold:

- the project's engine is Unity, at the root or in a subfolder;
- the `unity` on PATH is the Unity CLI, not the Editor;
- the project's `Packages/manifest.json` lists `com.unity.pipeline`;
- the user has no enabled server named `unity` and none already running `unity mcp`.

Planning turns, which are read-only, and sandboxed runs get nothing. Claude Code, Codex and the OpenCode runtimes receive it through their extension injectors; Antigravity has none. With no Editor open the server starts and lists no tools, and it advertises `tools.listChanged` for when an Editor connects.

On Windows, restart OpenPixo after changing PATH, or enter the executable's full path in the MCP form. Executable discovery does not prove an editor bridge is running; check the editor's connection panel too. Compatibility was checked against upstream documentation/source; no editor session, installer or model/provider call was run for this change. For `unity-cli-mcp`, `unity mcp --help` and `unity projects create --help` were read from Unity CLI 1.0.0-beta.13 on Windows. No Editor session was connected, because the machine had no Unity license.

UI: **Settings → External MCP → Add server → Game engines & 3D**. HTTP: existing `GET` / `PUT /api/mcp/servers`. CLI uses those same endpoints:

```text
pixo mcp templates --category game-engine --json
pixo mcp add --template godot-mcp --env GODOT_PATH=C:/Tools/Godot/Godot.exe --json
```

Media output regression evidence is in `apps/daemon/tests/media/output-paths.test.ts`: six cases failed before the fix and passed after it, covering both project roots, traversal/absolute paths, Windows junctions, and provider extension handling. `tests/mcp-config.test.ts` validates the four presets with the existing server-config sanitizer.
