---
name: character-controller-3d
en_name: 3D character controller and camera
zh_name: 3D 角色控制器与镜头
description: "Build or tune 3D first-person or third-person movement, jump grace, slopes, camera collision or lock-on in Godot 4, Unity or Three.js. Not a 2D controller or animation-only workflow."
en_description: "Build or tune 3D first-person or third-person movement, jump grace, slopes, camera collision or lock-on in Godot 4, Unity or Three.js. Not a 2D controller or animation-only workflow."
zh_description: "在 Godot 4、Unity 或 Three.js 中实现或调节 3D 第一或第三人称移动、跳跃宽限、坡面、镜头碰撞或锁定；不用于 2D 控制器或纯动画任务。"
triggers:
  - third-person controller
  - first-person controller
  - 3D character movement
  - camera collision
  - lock-on camera
  - 3D 角色控制器
  - 第三人称镜头
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - godot
    - unity
    - threejs
  category: game-development
  example_prompt: Build a third-person 3D character controller with camera-relative WASD movement, coyote time, and slope-safe collision.
  example_prompt_i18n:
    zh-CN: 实现第三人称 3D 角色控制器，支持相对镜头的 WASD 移动、土狼时间与坡面防滑碰撞。
---

# 3D character controller and camera

The project's engine and version, input backend, physics architecture and the user's choices for view and motion win over these defaults. For a narrow fix, test the affected obstacle; build a full movement course only for a new controller or broad retuning.

## Quick path

1. Inspect the owners of movement and camera behavior, collision shape, scale, actions and physics tick.
2. Reproduce the requested behavior on a flat surface, ledge, ramp or wall that exposes it.
3. Change the existing owner. Keep movement in physics; keep view and presentation in their existing update paths.
4. Discover exposed values with `pixo game tuning list --json` if tuning is relevant; use returned IDs with `pixo game tuning set <id> <value> --json`.
5. Verify Godot with `pixo game verify --steps check --json`, Unity with `--steps check,build` or web with `--steps build`, then play the affected cases. On Godot 4 or web use `pixo game playtest --script - --json` or `--preset wasd` if the controls match. List the Unity cases to try in the Editor.

Add `--project <id>` to these commands when `PIXO_PROJECT_ID` is absent. OpenPixo tuning edits supported Godot sources and tuning JSON sources; it is not a live Unity inspector.

## Choose the movement and view rules

| Case | Starting point | Important boundary |
| --- | --- | --- |
| First person | Body yaw plus pitch-only eye anchor | Clamp pitch; handle pointer-lock exit and focus loss |
| Third person | Camera-yaw-relative movement, separate visual facing | Preserve stick magnitude; cap combined input rather than normalizing all input |
| Godot 4 | `CharacterBody3D` and capsule | Set `velocity` in units per second, call `move_and_slide()` without delta |
| Unity 6 | Existing `CharacterController` or Rigidbody controller | `CharacterController.Move` takes displacement and applies no gravity |
| Three.js | Existing physics backend, or the capsule-and-Octree method below | Scene transforms alone do not resolve solid collisions |

Mouse motion is already a delta; gamepad angular velocity needs delta time. Reuse action edges once per physics tick. Keep root motion and code displacement under one owner to avoid double movement.

## Godot 4.3: jump buffer and coyote time

A focused controller example for Y-up meters. Assign `yaw` to a unit-scale pivot rotating only about Y (falling back to `global_basis` if unassigned); pitch belongs to its child. On `godot4-3d`, `move_left`, `move_right`, `move_up` (forward) and `move_down` (back) are predefined in `project.godot`; add `jump` to `project.godot` `[input]` before reading it:

```gdscript
extends CharacterBody3D
@export var yaw: Node3D
@export var visual: Node3D
@export var speed: float = 5.0
@export var acceleration: float = 28.0
@export var gravity: float = 20.0
@export var jump_speed: float = 7.0
@export var coyote_seconds: float = 0.10
@export var buffer_seconds: float = 0.12
var coyote_left: float = 0.0
var buffer_left: float = 0.0

func _physics_process(delta: float) -> void:
	var grounded: bool = is_on_floor() # Previous move_and_slide result.
	coyote_left = coyote_seconds if grounded else maxf(0.0, coyote_left - delta)
	buffer_left = maxf(0.0, buffer_left - delta)
	if InputMap.has_action(&"jump") and Input.is_action_just_pressed(&"jump"):
		buffer_left = buffer_seconds
	var axes: Vector2 = Input.get_vector(&"move_left", &"move_right", &"move_up", &"move_down")
	var basis_y: Basis = yaw.global_basis if yaw != null else global_basis
	var direction: Vector3 = (basis_y * Vector3(axes.x, 0.0, axes.y)).limit_length()
	var rate: float = acceleration if grounded else 10.0
	velocity.x = move_toward(velocity.x, direction.x * speed, rate * delta)
	velocity.z = move_toward(velocity.z, direction.z * speed, rate * delta)
	if visual != null and direction.length_squared() > 0.001:
		var target_yaw := atan2(-direction.x, -direction.z)
		visual.rotation.y += wrapf(target_yaw - visual.rotation.y, -PI, PI) * minf(1.0, 14.0 * delta)
	if buffer_left > 0.0 and coyote_left > 0.0:
		velocity.y = jump_speed
		buffer_left = 0.0
		coyote_left = 0.0
	else:
		velocity.y = 0.0 if grounded else velocity.y - gravity * delta
	move_and_slide()
```

A pre-landing buffered press fires on the next physics tick. Reset both timers on teleport, respawn or disabling movement. Variable jump height should shorten upward velocity on release, rather than replenish grace while rising.

- Set `up_direction`, `floor_max_angle` (radians), `floor_stop_on_slope` and scale-appropriate `floor_snap_length`. Snap attaches descending slopes; test just below and above the slope limit.
- Stairs require an existing rule for step-up sweeps and clearance or designed ramps; `safe_margin` alone is not a stair climber.
- For platforms, select `platform_floor_layers` and `platform_on_leave` deliberately.
- [Godot 4.3 CharacterBody3D](https://docs.godotengine.org/en/4.3/classes/class_characterbody3d.html) and [Unity 6 Move](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/CharacterController.Move.html) define these differing movement units. Use the project's version if different.

## Unity 6: CharacterController jump buffer and coyote time

The same rules on a `CharacterController`, for Y-up meters. `yaw` rotates only about Y, and pitch belongs to its child. `Gameplay/Move` is a Vector2 and `Gameplay/Jump` a Button, on PlayerInput's default map.

```csharp
using UnityEngine;
using UnityEngine.InputSystem;

[RequireComponent(typeof(CharacterController), typeof(PlayerInput))]
public sealed class CharacterMotor : MonoBehaviour
{
    [SerializeField] private Transform yaw;
    [SerializeField] private float speed = 5f;
    [SerializeField] private float acceleration = 28f;
    [SerializeField] private float gravity = 20f;
    [SerializeField] private float jumpSpeed = 7f;
    [SerializeField] private float coyoteSeconds = 0.10f;
    [SerializeField] private float bufferSeconds = 0.12f;
    private CharacterController controller;
    private InputAction move, jump;
    private Vector3 velocity;
    private float coyoteLeft, bufferLeft;

    private void Start()
    {
        controller = GetComponent<CharacterController>();
        var actions = GetComponent<PlayerInput>().actions;
        move = actions.FindAction("Gameplay/Move", true);
        jump = actions.FindAction("Gameplay/Jump", true);
    }

    private void Update()
    {
        var dt = Time.deltaTime;
        var grounded = controller.isGrounded; // Result of the previous Move.
        coyoteLeft = grounded ? coyoteSeconds : Mathf.Max(0f, coyoteLeft - dt);
        bufferLeft = Mathf.Max(0f, bufferLeft - dt);
        if (jump.WasPressedThisFrame()) bufferLeft = bufferSeconds;
        var axes = Vector2.ClampMagnitude(move.ReadValue<Vector2>(), 1f);
        var desired = (yaw.right * axes.x + yaw.forward * axes.y) * speed;
        var rate = (grounded ? acceleration : 10f) * dt;
        velocity.x = Mathf.MoveTowards(velocity.x, desired.x, rate);
        velocity.z = Mathf.MoveTowards(velocity.z, desired.z, rate);
        if (bufferLeft > 0f && coyoteLeft > 0f)
        {
            velocity.y = jumpSpeed;
            bufferLeft = coyoteLeft = 0f;
        }
        else velocity.y = grounded ? -2f : velocity.y - gravity * dt;
        controller.Move(velocity * dt); // Displacement, so delta belongs here.
    }

    public void Teleport(Vector3 position)
    {
        controller.enabled = false; // An enabled controller overwrites the assigned position.
        transform.position = position;
        controller.enabled = true;
        velocity = Vector3.zero;
        coyoteLeft = bufferLeft = 0f;
    }
}
```

- The constant `-2` keeps `isGrounded` stable. With no downward movement, the flag flickers false on flat ground.
- Inspector limits: Slope Limit, Step Offset (which handles small stairs) and Skin Width, plus Min Move Distance near 0 so slow analog input still moves. Test just below and above the slope limit.
- It does not ride moving platforms or push Rigidbodies by itself. Add platform motion to the displacement, and push from `OnControllerColliderHit`.
- A Rigidbody controller instead moves in `FixedUpdate`, with Interpolate on and input read in `Update` (see unity-csharp). Use one or the other on an actor.
- Camera follow belongs in `LateUpdate` or a Cinemachine camera, or it jitters against movement.

## Three.js: capsule against an Octree

Three.js has no character physics. Keep a project's existing physics backend (Rapier, cannon-es and others have their own character controllers); without one, the `Octree` and `Capsule` addons that ship with `three` collide a capsule with static level meshes. Y-up meters, called from a fixed-step loop (the accumulator in player-controller-2d) with `dt` in seconds:

```ts
import * as THREE from 'three';
import { Octree } from 'three/addons/math/Octree.js';
import { Capsule } from 'three/addons/math/Capsule.js';

const world = new Octree();
world.fromGraphNode(level); // static collision meshes only; rebuild after they change
const body = new Capsule(new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(0, 1.45, 0), 0.35);
const velocity = new THREE.Vector3();
const stepDelta = new THREE.Vector3();
const pushVec = new THREE.Vector3();
let grounded = false, coyoteLeft = 0, bufferLeft = 0;

// wish: yaw-only direction, length at most 1. jumpPressed: a press edge since the last step.
function step(dt: number, wish: THREE.Vector3, jumpPressed: boolean): void {
  coyoteLeft = grounded ? 0.10 : Math.max(0, coyoteLeft - dt);
  bufferLeft = jumpPressed ? 0.12 : Math.max(0, bufferLeft - dt);
  const rate = (grounded ? 28 : 10) * dt;
  velocity.x += THREE.MathUtils.clamp(wish.x * 5 - velocity.x, -rate, rate);
  velocity.z += THREE.MathUtils.clamp(wish.z * 5 - velocity.z, -rate, rate);
  if (bufferLeft > 0 && coyoteLeft > 0) { velocity.y = 7; grounded = false; bufferLeft = coyoteLeft = 0; }
  else if (!grounded) velocity.y = Math.max(velocity.y - 20 * dt, -35);
  else velocity.y = -0.5; // gentle floor probe without sliding down walkable slopes
  body.translate(stepDelta.copy(velocity).multiplyScalar(dt));
  grounded = false;
  for (let i = 0; i < 3; i++) {
    const hit = world.capsuleIntersect(body);
    if (!hit) break;
    body.translate(pushVec.copy(hit.normal).multiplyScalar(hit.depth));
    if (hit.normal.y > 0.7) {
      grounded = true;
      if (velocity.y < 0) velocity.y = 0;
    } else {
      velocity.addScaledVector(hit.normal, -hit.normal.dot(velocity));
    }
  }
}
```

- What stops the character and the camera is the surface the player sees. Put the visible mesh of a cliff, rock or wall into `level` as it is (a few thousand triangles are fine for the `Octree`), or build a lighter collider from the same outline function, never inside the visible one. A plain cylinder behind a bulging cliff lets the character sink into the rock up to its hat while the wall fills the window.
- Reuse module-level `stepDelta` / `pushVec` scratch vectors instead of allocating `new THREE.Vector3()` per frame, and iterate `capsuleIntersect` up to 3 times so touching a wall while standing on a floor still resolves both normals and keeps `grounded = true`.
- Rotate visual 3D characters using shortest-angle wrap (`let diff = Math.atan2(wish.x, wish.z) - mesh.rotation.y; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); mesh.rotation.y += diff * Math.min(1, 14 * dt)`), and place a `GridHelper`/patterned ground plus a dark circular blob shadow (`y = groundY + 0.02`) beneath the player so jumps and depth read clearly.
- Pair `PointerLockControls` mouse look with `ArrowLeft` / `ArrowRight` keyboard yaw (`yaw += (Number(left) - Number(right)) * 2.2 * dt`) so laptop trackpads and automated `pixo game playtest` scripts can turn the camera without pointer lock.
- Third person: cast a `THREE.Ray` from the head pivot to the desired boom position through the same `Octree` (`const hit = world.rayIntersect(ray)`, then `hit && hit.distance < boom`) and pull the camera forward of the hit. The camera then stops at the same surface as the character. `Raycaster.intersectObject` over the level tests every triangle of each mesh the ray comes near: in one island game such rays took 1 to 2 ms of every frame on a fast PC, which a weak laptop does not have.

## Camera collision or lock-on, when requested

- Godot: `YawPivot/PitchPivot/SpringArm3D/Camera3D`, with camera directly under the arm. Set the arm's collision mask, margin and shape. Exclude the player's RID with `add_excluded_object(player.get_rid())`. See [SpringArm3D 4.3](https://docs.godotengine.org/en/4.3/classes/class_springarm3d.html).
- Shorten inward promptly to avoid walls; smooth outward recovery without exceeding the collision-safe boom length. Test corners, thin geometry and near-plane clipping.
- Unity: inspect the installed camera package before using collision extensions; Cinemachine major versions differ. Cinemachine 3 and later (`Unity.Cinemachine`) offers `CinemachineThirdPersonFollow` with its obstacle settings or a `CinemachineDeoccluder` on a `CinemachineCamera`; 2.x uses `CinemachineCollider` on a virtual camera. Keep the player's layers out of the camera's collision mask.
- Lock-on: filter living targets by range, view cone and line of sight. Then score distance in screen or world coordinates. Retain with hysteresis; support cycling, unlock and invalid-target removal.
- Preserve camera collision and the chosen rules for strafing and facing while locked. Aiming must not change collision or attack range. Keep manual override and motion intensity controls where applicable.

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Normalize every analog vector | Cap length at one; normalization loses slow stick movement |
| Use pitched camera forward directly | Use yaw-only axes; looking up must not lift movement |
| Multiply Godot velocity by delta before sliding | Integrate acceleration and gravity with delta; slide integrates velocity |
| Multiply mouse relative motion by delta | Scale the motion directly; otherwise sensitivity changes with FPS |
| A simple box or cylinder as the collider of an uneven cliff or rock | The visible mesh, or a collider made from its outline; the camera's ray tests the same surface |
| Test with only a stationary screenshot | Exercise jump timing, slope contact and camera walls interactively |

## Done when

- [ ] Relevant checks pass: diagonal and analog speed, jump edges, ceiling, slope boundary, platform departure, respawn, pause and focus loss.
- [ ] Held against each kind of wall, cliff and large rock for three seconds, from the front, the side and in a corner, the whole character stays outside it and in sight, and the wall does not fill the window. Look at the pictures.
- [ ] Camera and lock-on checks cover only requested features; targets can disappear safely.
- [ ] Compare different render rates at the same physics tick; record changed tunables and observations.
- [ ] Verification logs are clean or limitations are explicit. Godot 4 and web playtests can replay keys and pointer actions. List any untested controls, including gamepads.
