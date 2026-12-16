---
name: unity-csharp
en_name: Unity 6 C# development
zh_name: Unity 6 C# 开发
description: Start a Unity 6 project with the Unity CLI, then implement or debug its C# gameplay with the installed Input System, data and assembly conventions and real batch verification; not for other engines or art-only tasks.
en_description: Start a Unity 6 project with the Unity CLI, then implement or debug its C# gameplay with the installed Input System, data and assembly conventions and real batch verification; not for other engines or art-only tasks.
zh_description: 用 Unity CLI 新建 Unity 6 项目，再按已安装的 Input System、数据与程序集约定实现或修复 C# 玩法，并执行真实批处理验证；不用于其他引擎或纯美术任务。
triggers:
  - Unity 6
  - new Unity project
  - Unity CLI
  - Unity MCP
  - 新建 Unity 项目
  - Unity C# gameplay
  - Unity Input System
  - ScriptableObject
  - Unity assembly definitions
  - Unity batchmode
  - Unity 开发
  - Unity 批处理构建
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - unity
  category: game-development
  example_prompt: Add a Rigidbody top-down movement script using the Unity 6 Input System and verify C# compilation in batchmode.
  example_prompt_i18n:
    zh-CN: 使用 Unity 6 Input System 添加 Rigidbody 俯视角移动脚本，并在批处理模式下验证 C# 编译。
---

# Unity 6 C# development

Implement or debug Unity 6 gameplay against the installed 6000.x editor and Input System.
Project conventions, installed packages, architecture, render pipeline and explicit user choices take precedence.
Read `ProjectSettings/ProjectVersion.txt`, `Packages/manifest.json`, `Packages/packages-lock.json` and existing scenes, prefabs and assemblies.
A component fix does not require new assemblies, data assets, tests or build entrypoints.

## Quick path

1. Identify the owning component or prefab, editor and package versions (`ProjectSettings/ProjectVersion.txt`, `Packages/manifest.json`), and actual `.inputactions` map/action names (`Player/Move` in Unity's default starter vs `Gameplay/Move`).
2. Preserve serialized references and `.meta` GUIDs. Never hand-edit `.unity` or `.prefab` YAML to wire complex hierarchies; bootstrap runtime prototypes from C# (`[RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]`) or an `Assets/Editor` `EditorSceneManager` script.
3. Patch the smallest affected C# owner using Unity 6 APIs (`FindFirstObjectByType<T>()`, `linearVelocity`, `linearDamping`, URP `Universal Render Pipeline/Lit` `_BaseMap`/`_BaseColor`).
4. Run `"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check --json` (add `,build` only when an `Assets/Editor` builder already exists or a player build is requested). Note that an open interactive Unity Editor locks the project against `-batchmode`.
5. Run existing EditMode/PlayMode tests when present, and list concrete Editor play-mode steps for the user to try.

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.
`unity` in a detected command is a tool identifier for the Unity Editor, not a guessed executable path. OpenPixo uses the Editor set in engine settings, else the Unity Hub Editor for the version in `ProjectSettings/ProjectVersion.txt`. The `unity` command on PATH is usually the Unity CLI, a separate program.

## New project

When the approved engine is Unity and the folder has no Unity project yet:

1. `unity --version` must print a Unity CLI version (1.x). Without it, ask the user to install the Unity CLI (`winget install Unity.CLI`, or the latest Unity Hub) and a Unity 6 Editor.
2. From the game folder, run `unity projects create <Name> --path . --no-cloud --with-pipeline --template com.unity.template.universal-2d --non-interactive --json`. Use `com.unity.template.urp-blank` for 3D; `unity templates list --installed --json` lists what is installed. The CLI refuses a folder that already exists, so the project goes in a new `<Name>` subfolder, where OpenPixo detects it. `--with-pipeline` adds `com.unity.pipeline`, which the Unity MCP server needs; OpenPixo connects that server from the next message on.
3. Exit code 198 is a license failure. The user signs in to Unity Hub and activates a license; delete the half-made `<Name>` folder before trying again.
4. Run `"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --steps check --json`. The first import takes several minutes.
5. Keep the template's `Assets/Scenes/SampleScene.unity` as the first scene; it is already in the build list. Build the first screen from C#, as below, rather than editing scene YAML.
6. Add the `GameBuild.BuildWindows` entry from [OpenPixo verification and builds](#openpixo-verification-and-builds), so `--steps check,build` makes a Windows player.
7. Tell the user to open `<Name>` from Unity Hub's project list (the CLI registered it) and press Play, and say which keys do what.

Do not open or print the Editor logs the Unity CLI writes, and do not use `unity run`, `unity build` or `unity test`: the CLI hands the Unity account's access token to the Editor, which writes it into those logs. Check and build with `game verify`.

A first screen built from code, `Assets/Scripts/GameBootstrap.cs`. It reads the project-wide `Player/Move` action from the template's Input System actions:

```csharp
using UnityEngine;
using UnityEngine.InputSystem;

public sealed class GameBootstrap : MonoBehaviour
{
    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    private static void Boot()
    {
        if (FindFirstObjectByType<GameBootstrap>() == null) new GameObject("Game").AddComponent<GameBootstrap>();
    }

    [SerializeField] private float speed = 5f;
    private Transform player;
    private InputAction move;

    private void Start()
    {
        player = new GameObject("Player").transform;
        player.gameObject.AddComponent<SpriteRenderer>().sprite =
            Sprite.Create(Texture2D.whiteTexture, new Rect(0, 0, 4, 4), new Vector2(0.5f, 0.5f), 4);
        move = InputSystem.actions?.FindAction("Player/Move");
    }

    private void Update()
    {
        var input = move != null ? move.ReadValue<Vector2>() : Vector2.zero;
        player.position += (Vector3)(input * speed * Time.deltaTime);
    }
}
```

Replace the white square with the planned art and move the player logic into its own component once there is more than one thing on screen.

## With the Editor open

An Editor that has the project open locks it against `-batchmode`, so `game verify` fails. Ask the user to close the Editor before a check, or use the Editor itself:

- OpenPixo connects Unity's own MCP server, named `unity`, to every run in a Unity project that has `com.unity.pipeline` when the Unity CLI is installed. Its tools appear while the Editor has the project open. Use them to read compile errors and the console, inspect the scene hierarchy and run Editor commands. If it lists no tools, ask the user to open the project in Unity and continue in their next message. Other Unity MCP servers the user added in Settings → External MCP work the same way.
- `unity status --json` lists the Editors the Unity CLI can reach, and `unity recompile --json` recompiles an open Editor and reports compile errors. Both need `com.unity.pipeline`.

## Choose the owner

| Need | Use or check |
| --- | --- |
| Player input | Installed `com.unity.inputsystem`, existing `.inputactions`, PlayerInput and control scheme |
| Rigidbody movement | Collect input in configured input update path; consume in FixedUpdate |
| CharacterController movement | Project controller integrates displacement and gravity; do not add a competing Rigidbody |
| Save identities | Stable authored IDs and schema versions, not asset names or scene instance IDs |

## Input System in Unity 6

Inspect Active Input Handling and the package update mode before changing input timing.
With PlayerInput, read `playerInput.actions`; multiple players can have private copies.
PlayerInput owns enabling and disabling maps; standalone InputActions need a deliberate lifecycle owner.

Example `Assets/.../TopDownMotor.cs` assumes PlayerInput's default map enables a Vector2 `Gameplay/Move` action, dynamic input updates and an existing 3D Rigidbody:

```csharp
using UnityEngine;
using UnityEngine.InputSystem;

[RequireComponent(typeof(PlayerInput), typeof(Rigidbody))]
public sealed class TopDownMotor : MonoBehaviour
{
    [SerializeField] private float speed = 5f;
    private Rigidbody body;
    private InputAction move;
    private Vector2 desired;

    private void Start()
    {
        body = GetComponent<Rigidbody>();
        var actions = GetComponent<PlayerInput>().actions;
        move = actions.FindAction("Player/Move", false) ?? actions.FindAction("Gameplay/Move", true);
    }
    private void Update() =>
        desired = move.enabled ? move.ReadValue<Vector2>() : Vector2.zero;
    private void OnDisable()
    {
        desired = Vector2.zero;
        if (body != null) body.linearVelocity = new Vector3(0f, body.linearVelocity.y, 0f);
    }
    private void FixedUpdate()
    {
        var current = body.linearVelocity;
        body.linearVelocity = new Vector3(desired.x * speed, current.y, desired.y * speed);
    }
}
```

Adapt map names, action names and the motion model; this arcade motor preserves vertical velocity. Force-driven actors should keep their force controller.
Queue a jump edge for the physics tick, consume once, and clear pending and held commands on pause, device loss and teardown.
Persist rebinding overrides separately; keep handling for cancellation and conflicts, plus a usable reset and menu path.
References: [Unity 6 Rigidbody.linearVelocity](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/Rigidbody-linearVelocity.html), [Input System 1.11 PlayerInput](https://docs.unity3d.com/Packages/com.unity.inputsystem@1.11/manual/PlayerInput.html). Select the installed package docs.
## Data, lifecycle and asset identity

- Match MonoBehaviour file and class names and keep required serialized references valid.
- Subscribe in OnEnable and unsubscribe in OnDisable under the same owner.
- Reset static and session state when domain reload is disabled.
- Keep ScriptableObject definitions separate from mutable actor, session and save state; use owned instances only when needed.
- Follow existing `.asmdef` boundaries. UnityEditor belongs in Editor-only assemblies; an Editor folder under a custom runtime assembly is not sufficient by itself.
- Add assembly boundaries only for a real module; avoid cycles and one-assembly-per-component ceremony.
- Keep `.meta` files with assets and preserve GUIDs when moving them. Let Unity generate new metadata.
- Edit source under Assets, Packages and ProjectSettings. Generated files in Library and Temp, and IDE files, are not source fixes.
## OpenPixo verification and builds

The current Unity check is `unity -batchmode -quit -projectPath .`.
It checks editor import and compilation; it does not run Test Framework or launch a captured player.
Avoid concurrent batch and Editor access to a locked project.

Build discovery looks under `Assets/Editor` for one unambiguous public static parameterless
`Build`, `BuildWindows`, `BuildGame` or `BuildPlayer` directly calling `BuildPipeline.BuildPlayer`.
It requires one class and at most one namespace in that file. Discovery searches within four subdirectory levels and 100 C# files.
An existing CI helper outside that shape can still run explicitly; report harness build unavailable instead of inventing a method.

Only when a new Windows build entry is in scope, this `Assets/Editor/GameBuild.cs` follows the contract:

```csharp
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

public static class GameBuild
{
    public static void BuildWindows()
    {
        var scenes = EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
        if (scenes.Length == 0) throw new BuildFailedException("No enabled build scenes.");
        var output = Path.GetFullPath(Path.Combine(Application.dataPath, "../Builds/Windows/Game.exe"));
        Directory.CreateDirectory(Path.GetDirectoryName(output)!);
        var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
            scenes = scenes, locationPathName = output,
            target = BuildTarget.StandaloneWindows64, options = BuildOptions.None
        });
        if (report.summary.result != BuildResult.Succeeded)
            throw new BuildFailedException("Windows build failed: " + report.summary.result);
    }
}
```

Use the actual target, name, scenes and options. If Build Profiles own scenes and settings, adapt to the selected profile.
Keep one discoverable entry; a failed BuildReport must produce a failing batch result.
## Focused tests and player acceptance

Use the Editor set in OpenPixo's engine settings, or the Unity Hub Editor for the version in `ProjectSettings/ProjectVersion.txt` (by default `C:\Program Files\Unity\Hub\Editor\<version>\Editor\Unity.exe` on Windows), then run Test Framework from the game root (sequentially, omitting `-quit` so Test Framework finishes):

```powershell
New-Item -ItemType Directory -Force -Path .\TestResults | Out-Null
& "<configured-unity-editor-exe>" -batchmode -projectPath . -runTests -testPlatform EditMode -testResults TestResults/EditMode.xml -logFile TestResults/EditMode.log
& "<configured-unity-editor-exe>" -batchmode -projectPath . -runTests -testPlatform PlayMode -testResults TestResults/PlayMode.xml -logFile TestResults/PlayMode.log
```

Add `-testFilter` for the changed test class when appropriate and inspect the XML summary. Verify switches against the installed [Test Framework CLI](https://docs.unity3d.com/Packages/com.unity.test-framework@1.4/manual/reference-command-line.html).

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Legacy `FindObjectOfType`, `rb.velocity`, `rb.drag`, Built-in `"Standard"` shader | Unity 6 `FindFirstObjectByType<T>()`, `linearVelocity`, `linearDamping`, URP `"Universal Render Pipeline/Lit"` |
| Hand-write `.unity` or `.prefab` YAML references | Build via C# (`[RuntimeInitializeOnLoadMethod]` or `EditorSceneManager`) so GUIDs stay valid |
| Copy old `Input.GetAxis` into an Input System project | Read `PlayerInput.actions` using the project's actual map/action names |
| Multiply assigned velocity by delta | Velocity is units per second; delta belongs to acceleration and displacement |
| Store actor health or ammo in a shared `ScriptableObject` | Keep per-actor runtime state on the component or session instance |

## Done when

- [ ] Affected scripts, prefabs and scenes compile cleanly under `pixo game verify --steps check --json` with preserved `.meta` GUIDs.
- [ ] `OnEnable`/`OnDisable` event subscriptions and `linearVelocity` resets are symmetric.
- [ ] Focused EditMode/PlayMode XML results (when tests exist) pass, and manual Editor verification steps are listed clearly.
