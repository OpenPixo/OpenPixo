---
name: playtest-bug-triage
en_name: Playtest bug triage
zh_name: 试玩问题定位与修复
description: Reproduce and fix a specific Godot 4, Unity 6 or browser-game (Phaser 3, Three.js, canvas) playtest defect using logs, state and input replay; not for feature design or general performance tuning.
en_description: Reproduce and fix a specific Godot 4, Unity 6 or browser-game (Phaser 3, Three.js, canvas) playtest defect using logs, state and input replay; not for feature design or general performance tuning.
zh_description: 利用日志、状态与输入回放定位并修复 Godot 4、Unity 6 或网页游戏（Phaser 3、Three.js、canvas）的具体试玩缺陷；不用于功能设计或一般性能调优。
triggers:
  - playtest bug
  - reproduce game bug
  - game regression
  - 试玩问题
  - 游戏问题复现
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - unity
    - phaser
    - threejs
    - web-generic
  category: game-development
  example_prompt: Reproduce why jumping after restarting fires twice, fix the scene listener leak, and verify with a scripted playtest.
  example_prompt_i18n:
    zh-CN: 复现重开后按跳跃触发两次的问题，修复场景事件监听泄漏，并用脚本化试玩验证。
---

# Playtest bug triage

Reproduce a specific broken behavior, isolate its cause and verify a focused fix in Godot 4, Unity 6 or a browser game. The Phaser 3 anchors below show the browser method; the replay commands work the same for Three.js and plain canvas games.
Project conventions, installed versions, architecture and explicit user choices take precedence.
Use existing evidence and tests; a small bug does not require a new report, fixture scene or controller rewrite.
If reproduction remains uncertain, report attempts and add bounded diagnostics instead of claiming a fix.

## Quick path

1. Identify the failing action, starting state, expected result and observed result. Use existing evidence when it captures the failure. Read the relevant source and reproduce the smallest failing case if the evidence is insufficient.
2. Isolate one boundary involving state, physics, coordinates or lifecycle and patch its owner cleanly.
3. Run `pixo game verify --steps check,build,run --screenshot --json` (or `--steps check` on Godot/Unity).
4. On web or Godot 4, replay the failing input and a nearby boundary with `pixo game playtest --script - --duration 5 --json` on stdin. Adjust duration to the case. For a fault after coming back, the step `{"reload":true}` opens a web game again as the same player. Compare the resulting state and visible feedback with the expected result. Inspect one relevant frame if needed, directly or with `pixo look` (text-only runs on OpenPixo credits only).

Commands assume `PIXO_PROJECT_ID`; otherwise add `--project <id>`.
Keep credentials and personal data out of copied diagnostics.
On Unity, `verify` runs `check` and `build` only; `playtest` returns unsupported (`pixo game run` is user-only), so reproduce with the test below or ask the user to run in the Editor or a player build.

## Choose priority and evidence

| Observation | Priority and next evidence |
| --- | --- |
| Save loss or destructive corruption | Preserve original bytes; inspect where saves are loaded and written before more destructive reproduction |
| Crash, blocked progress or inability to unpause | Capture first relevant error, stack and preceding transition |
| Duplicate action after restart | Count callbacks and inspect persistent listeners |
| Missing sprite or incorrect sprite position | Check network and resource loading, visibility, and the coordinate spaces of the camera, body and UI |
| Stutter with correct behavior | Gather a performance trace; use performance-profiling if measurement is the main task |
| Unclear report | Investigate available evidence; identify the smallest missing fact that prevents reproduction |

A still image establishes visible state, not the cause. A passed build does not exercise player input.

## Browser replay with current OpenPixo commands

```sh
pixo game playtest --list-presets --json
pixo game playtest --preset runJump --json
pixo game playtest --preset monkey --seed 42 --json
pixo game playtest --script - --duration 4 --json
```

- Start where the game actually opens. If a title screen accepts Enter, a possible script prefix is `{"wait": 400}, {"key": "Enter", "press": true}, {"wait": 400}`. Use the real button coordinates for a touch-first menu. Confirm you reached the intended scene before testing the action.
- Choose presets by bindings: `runJump` uses `ArrowRight` and `Space`, `wasd` uses `WASD`. `--seed` applies only to `random` or `monkey` (`0..4294967295`).
- For web, use the same `--viewport <WIDTHxHEIGHT>` for screenshot and replay (default `1280x720`, portrait example `540x960`). Script points are in that viewport. For a centered `Phaser.Scale.FIT` canvas of logical size `(gw, gh)` in viewport `(W, H)`, compute `s = Math.min(W / gw, H / gh)` and map logical `(lx, ly)` to `[Math.round((W - gw * s) / 2 + lx * s), Math.round((H - gh * s) / 2 + ly * s)]`. For other layouts use the actual canvas bounds and transform.
- Godot 4 uses the project's window size and requires a renderer. Measure performance in a separate interactive run.

Example stdin script for hover, hold, release and drag. Replace points to match the defect.

```json
[
  {"wait": 250},
  {"move": [640, 360]},
  {"mouseDown": [640, 360]},
  {"wait": 200},
  {"move": [760, 360]},
  {"mouseUp": [760, 360]},
  {"drag": {"from": [500, 500], "to": [640, 320], "durationMs": 300}},
  {"capture": "after-drag"}
]
```

`mouseDown` and `mouseUp` alternate; `click` and `drag` require the button released.
Check `pageErrors`, console and step logs. Where live state is exposed, use named captures and state assertions to verify the actual change. For a cross-screen defect, compare the same value at its source and on the affected screens after the action.

## Engine diagnosis anchors

| Engine | Boundary | Concrete check |
| --- | --- | --- |
| Godot 4 | Physics or freed objects | `_physics_process`, last `move_and_slide()` contacts, deferred `queue_free()` |
| Godot 4 | Pause trap | Pause-menu input owner may need `Node.PROCESS_MODE_ALWAYS`; gameplay remains pausable |
| Godot 4 | Resource and scene ownership | Remote tree, visible collision shapes, signal connections and imported resources |
| Phaser 3 | Scene restart | Same Scene instance survives; reset per-round state in `init()` or setup |
| Phaser 3 | Persistent listeners | Remove the exact callback and context on `Phaser.Scenes.Events.SHUTDOWN` |
| Phaser 3 | Blank or missing asset | First console exception and failed request before changing preload URLs |
| Unity 6 | Editor passes, player fails | `Player.log` under `%USERPROFILE%\AppData\LocalLow\<Company>\<Product>`, with the last run in `Player-prev.log`; IL2CPP stripping; execution order |
| Unity 6 | Only fails in the Editor, or only on the second Play | With domain reload off in Enter Play Mode Settings, statics and static event subscribers keep the last session's values |
| Unity 6 | Frozen after a menu or level change | `Time.timeScale` is static and survives scene loads; `FixedUpdate` stops at 0 |
| Unity 6 | Null after destroy | `MissingReferenceException` means a destroyed object; `Destroy` takes effect at end of frame, and `?.` skips Unity's destroyed check |
| Unity 6 | Reference lost after a move or merge | Missing Script or empty fields: a lost or regenerated `.meta` changed the GUID |

Log transitions and abnormal values rather than every frame, since logging can change timing.
A Godot trace can include `Engine.get_physics_frames()`, `global_position`, `velocity`, `is_on_floor()` and `get_tree().paused`.
A Unity trace can include `Time.frameCount`, `Time.fixedTime`, `body.position`, `body.linearVelocity` and `Time.timeScale`. Read the first error in `Editor.log` (`%LOCALAPPDATA%\Unity\Editor`) or `Player.log`, since later ones often follow from it.
In Phaser, compare sprite world position to body position and camera transforms instead of assuming screen coordinates.

For a repeatable Unity input case, write a PlayMode test on `InputTestFixture`. The test assembly references `Unity.InputSystem.TestFramework`, and `Packages/manifest.json` needs `"testables": ["com.unity.inputsystem"]`. Run it with the commands in unity-csharp.

```csharp
using System.Collections;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.TestTools;

public sealed class JumpRepro : InputTestFixture
{
    [UnityTest]
    public IEnumerator BufferedPressJumpsOnce()
    {
        var keyboard = InputSystem.AddDevice<Keyboard>();
        // Load the failing scene and state here, then find the actor under test.
        Press(keyboard.spaceKey);
        yield return new WaitForFixedUpdate();
        Release(keyboard.spaceKey);
        yield return new WaitForSeconds(0.5f);
        Assert.Fail("Replace with the assertion for the reported defect.");
    }
}
```

## Worked state rule: one pickup, one reward

First demonstrate duplicate delivery; this is an example, not a claim about the starter project.
A Godot Area2D can receive another callback before deferred deletion, so consume synchronously:

```gdscript
var taken: bool = false

func _on_body_entered(body: Node2D) -> void:
    if taken or not body.is_in_group(&"player"):
        return
    taken = true
    set_deferred(&"monitoring", false)
    collected.emit(value) # Existing signal/score owner.
    queue_free()
```

Phaser Arcade equivalent, after narrowing the overlap object to the actual pickup type:

```ts
if (!coin.active) return;
coin.disableBody(true, true); // Consume before awarding.
score += 1;
```

Unity Physics 2D equivalent. Two colliders on the player can both fire Enter in one step, and `Destroy` waits for end of frame:

```csharp
private bool taken;

private void OnTriggerEnter2D(Collider2D other)
{
    if (taken || !other.CompareTag("Player")) return;
    taken = true;
    gameObject.SetActive(false); // Consume before awarding.
    Collected?.Invoke(value);    // Existing event and score owner.
}
```

Regression: duplicate delivery awards once; another coin still works; restart restores the intended state.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Change physics rate to hide a race | Repair the violated state rule; rate changes alter gameplay |
| Broad `removeAllListeners()` on a shared emitter | Detach only the owned callback and context |
| Use a random preset as the exact reported case | Record and replay the failing input and game state explicitly |
| Claim fixed when the case never reproduced | State uncertainty and the diagnostic evidence |
| Treat a missing tool or export preset as a gameplay failure or pass | Report the unavailable check separately |

## Done when

- [ ] A pre-fix failing observation and post-fix outcome cover the same case.
- [ ] A normal route and relevant boundary pass; original saves and useful evidence remain intact.
- [ ] The replay, Unity test or interactive check covers the affected state and player-visible result.
- [ ] Report cause, changed owner, evidence and remaining uncertainty; remove noisy temporary diagnostics.
- [ ] Do not leave background servers running (`pixo game verify` and `pixo game playtest` clean up their own sessions; `pixo game run` / `stop` are user-only).
- [ ] Inspect the applicable verify logs from the quick path and identify skipped or unavailable steps.
