---
name: enemy-ai-state-machines
en_name: Enemy AI state machines
zh_name: 敌人 AI 状态机
description: "Make enemies that are good to fight in Godot 4, Unity 6, Phaser 3 or Three.js: how they approach, share the space, attack, take a hit and die. Use before writing the first fight as well as when debugging one. Covers patrol, chase, attack and flee transitions, attack timing, hit areas and crowds. Not a general application state-machine or mandatory AI architecture replacement."
en_description: "Make enemies that are good to fight in Godot 4, Unity 6, Phaser 3 or Three.js: how they approach, share the space, attack, take a hit and die. Use before writing the first fight as well as when debugging one. Covers patrol, chase, attack and flee transitions, attack timing, hit areas and crowds. Not a general application state-machine or mandatory AI architecture replacement."
zh_description: "在 Godot 4、Unity 6、Phaser 3 或 Three.js 中做出打起来舒服的敌人：怎样靠近、分开站位、攻击、受击和死亡。第一次写战斗之前和调试时都适用，涵盖巡逻、追击、攻击、逃跑转换、攻击时序、命中范围和成群的敌人；不用于通用应用状态机，也不强制替换既有 AI 架构。"
triggers:
  - enemy AI state machine
  - patrol and chase
  - enemy attack windup
  - enemy behavior
  - steering behaviors
  - hitbox and hurtbox
  - enemies overlap
  - enemy crowd
  - 敌人 AI
  - 敌人状态机
  - 巡逻追击
  - 受击判定框
  - 敌人重叠
  - 敌人受击反应
  - attack telegraph
  - boss intro
  - 攻击预警
  - Boss 登场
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
  example_prompt: Give melee enemies a patrol-chase-windup-strike-recovery state machine with clear attack telegraphs and player i-frames.
  example_prompt_i18n:
    zh-CN: 为近战敌人实现巡逻、追击、前摇预警、单次命中与收招硬直状态机，并带玩家无敌帧。
---

# Enemy AI state machines

Keep the user's behavior rules and the project's engine and version, combat and AI architecture. An existing behavior tree or component system can own these transitions; a small fix does not require replacing it with an FSM.

## Quick path

1. Inspect perception, movement, damage authority, pause and target lifetime for the affected enemy.
2. For a new enemy, decide what it asks the player to do differently from the others, then choose states that create that. Patrol, chase and attack is one shape. An ambusher, a turret, a shield bearer, a healer, a thief or a swarm needs other states. Note each transition's condition, entry and exit effects and interruption rule.
3. Give each enemy its own state, timers and one transition owner. Choose one authority for the strike instant.
4. Add temporary state and timer logging where it resolves uncertainty; test one enemy, then two and a restart.
5. Read [several enemies around one player](#several-enemies-around-one-player) before the fight has more than one, then watch the fullest fight move: a `burst` in `pixo game playtest`, as `game-feel-review` describes when it is listed.
6. Run `pixo game verify --steps check --json` for Godot, `--steps check,build` for Unity or `--steps build` for Phaser. Inspect the logs. In Phaser or Godot 4, run `pixo game playtest --script - --json` and check the logged transitions. List the Unity cases to try in the Editor.

Add `--project <id>` to verify outside a run with `PIXO_PROJECT_ID`.

## Focused design jobs

When the task is one of these, also read the file named here before building. It adds the method for that job; the game's style reference and the confirmed plan still decide how enemies and effects look.

| Job | Read |
| --- | --- |
| How an attack warns the player: wind-up, tells, danger zones | [references/enemy-telegraphs.md](references/enemy-telegraphs.md) |
| Boss entrance, name card, phases and defeat | [references/boss-intros.md](references/boss-intros.md) |

## Transition decisions

One melee enemy, as an example of how to write the table. Its distances and times show the shape, and yours come from this enemy's role, the player's speed and playtests.

| From → to | Example condition | Entry and exit decision |
| --- | --- | --- |
| Patrol → chase | Eligible target within 140 px and visible | Remember target; use the existing movement route |
| Chase → patrol or search | Target lost or beyond 220 px | Wider exit radius avoids boundary chatter |
| Chase → attack | Target within 32 px | Stop locomotion; reset windup and strike-consumed flag |
| Attack → chase | Recovery finished at 0.55 s | One strike attempt after 0.20 s, with eligibility and range checked at strike time |
| Living → flee | Low health with nearby threat | Decide whether this cancels an unfinished strike |
| Any → dead or disabled | Combat owner reports death | Cancel remaining attack work and movement |

Use the game's units and measured reach. Distance-only perception sees through walls; add the existing sight query when occlusion matters. Direct chase fits a safe corridor; gaps, stairs and floors need routes or navigation links.

## Godot 4.3: attack timing without duplicate strikes

Focused methods on an existing enemy. Call `tick_attack` once per physics tick only while ATTACK is active. The combat owner connects the signal and validates line of sight, invulnerability and damage; this fragment does not implement the rest of the enemy.

```gdscript
signal strike_requested(target: Node2D)
enum State { PATROL, CHASE, ATTACK, FLEE }
@export var target: Node2D
@export var strike_at: float = 0.20
@export var strike_reach: float = 44.0
@export var attack_length: float = 0.55
var state: State = State.PATROL
var elapsed: float = 0.0
var struck: bool = false

func transition(next: State) -> void:
	if next == state:
		return
	state = next
	elapsed = 0.0
	struck = false

func tick_attack(delta: float) -> void:
	elapsed += delta
	velocity.x = 0.0 # On the existing CharacterBody2D.
	if not is_instance_valid(target):
		transition(State.PATROL)
		return
	if elapsed >= strike_at and not struck:
		struck = true
		if global_position.distance_to(target.global_position) <= strike_reach:
			strike_requested.emit(target)
	if elapsed >= attack_length:
		transition(State.CHASE)
```

A strike reach slightly larger than the range that starts the attack permits small motion during windup. Choose whether leaving range causes a miss or cancels the attack; preserve that choice in the test.

- For platform movement, `RayCast2D.target_position` is local. Reposition wall and ledge probes toward requested travel and call `force_raycast_update()` before consuming a changed query.
- Terrain-only masks avoid hitting the enemy's shape or other actors' shapes. Check floor ahead before moving; airborne status alone is not proof of safe ground.
- Apply `CharacterBody2D.velocity` once, then `move_and_slide()` once. A top-down controller normally uses `MOTION_MODE_FLOATING` with no gravity.
- API references: [RayCast2D 4.3](https://docs.godotengine.org/en/4.3/classes/class_raycast2d.html), [CharacterBody2D 4.3](https://docs.godotengine.org/en/4.3/classes/class_characterbody2d.html).

## Hit and hurt volumes

Use shaped volumes instead of the distance check above when attack reach depends on facing, animation or weapon shape.

| Volume | Owner and layer | Rule |
| --- | --- | --- |
| Hitbox | Attacker's `Area2D` on a hitbox layer, masking only hurtboxes | Active only during the strike window; toggle with `set_deferred("monitoring", …)` from physics callbacks |
| Hurtbox | Target's `Area2D` on a hurtbox layer | Separate from the movement `CollisionShape2D`, so damage reach can change without altering passable gaps |
| Per-swing record | Attacker clears a set of hit targets when the window opens | A target already in the set is skipped, so a long window hits it once |

The combat owner still decides damage and invulnerability; the volume only reports contact. In Phaser, an attack `Zone` with an Arcade body and `physics.add.overlap(zone, hurtboxGroup, …)` plays the same role; enable the body only during the window.

## Several enemies around one player

One enemy tested alone can be right in every state, and ten of them still make a fight nobody can read. Decide these before the second enemy goes in, and judge them in motion with as many as the stage can bring:

- **Room.** Bodies keep the distance their pictures need, not the width of a collision point: measure how wide the drawn body stands. Attackers take places around the player and come from different sides. The rest wait further out, circle or shoot, and move in when a place is free. How many may strike at once is a decision about difficulty, so tune it in play.
- **The player stays visible.** Sort bodies by where their feet are. When the player's character can still be covered, let it show through or give it an outline or a light of its own.
- **Solid is solid.** Player, enemies and shots use the same obstacles, each with the footprint its picture has on the ground. When the scenery is one painted picture, mark those footprints on it. Enemies need a way around them, or they push against a tree for ever.
- **The hit area is the picture.** Take reach and angle from the drawn effect at the size it is shown, or scale the effect to the rule. Strike in the frame where the weapon passes. A sweep that crosses five enemies and hurts one tells the player the game is broken.
- **A hit is answered.** Flash, a flinch pose, a short push along the blow. Decide which attacks interrupt a wind-up and which enemies stand firm, and show that they do. Do not push anyone into a wall or out of the place.
- **Shots are read at a glance**: in proportion to who fires them, visible against the ground, slow enough to answer.

One way to hand out the places in a view from above, as an example:

```gdscript
# Where attacker number `index` stands: as many around the target as fit side by side within reach, the others in rings behind them.
# Hand out the numbers by each enemy's own angle to the target, or they cross each other's way.
func place_around(target: Vector2, index: int, body_width: float, reach: float, view_squash: float = 1.0) -> Vector2:
	var ring := 0
	var before := 0
	var radius := reach
	var places := maxi(1, int(TAU * radius / body_width))
	while index - before >= places:
		before += places
		ring += 1
		radius = reach + ring * body_width
		places = maxi(1, int(TAU * radius / body_width))
	var offset := Vector2.from_angle(TAU * float(index - before) / float(places)) * radius
	return target + offset * Vector2(1.0, view_squash) # Below 1 where the view tilts the ground.
```

## Steering for top-down and flying enemies

Seek, arrive and separation keep a crowd from stacking on one pixel and from overshooting the target. Steering is local: with `NavigationAgent2D`, steer toward `get_next_path_position()`, and do not add separation if the agent's own avoidance is enabled.

```gdscript
@export var max_speed: float = 120.0
@export var max_force: float = 400.0
@export var arrive_radius: float = 48.0
@export var separation_radius: float = 24.0

# neighbors excludes self; feed it from an Area2D or the scene's spatial query.
func steer_toward(goal: Vector2, neighbors: Array[Node2D], delta: float) -> void:
	var offset := goal - global_position
	var distance := offset.length()
	var desired := Vector2.ZERO
	if distance > 0.001:
		desired = offset / distance * max_speed * minf(1.0, distance / arrive_radius)
	for other in neighbors:
		var away := global_position - other.global_position
		var gap := away.length()
		if gap > 0.001 and gap < separation_radius:
			desired += away / gap * max_speed * (1.0 - gap / separation_radius)
	velocity += (desired - velocity).limit_length(max_force * delta)
	velocity = velocity.limit_length(max_speed)
	move_and_slide()
```

Platform enemies steer only on X; gravity and ledge probes stay as above. For large crowds, see the performance-profiling skill before scanning every enemy for neighbors.

## Phaser 3 & Web adapter

Spawn enemies far enough from the player's start that they can react, and give the player brief invulnerability after a hit (`invulnUntil`), because overlapping enemies otherwise drain full health in a few frames. This is the melee example above. Numbers come in through `EnemyTuning`, and the warning is a callback so each enemy can have its own:

```ts
type EnemyState = 'patrol' | 'chase' | 'windup' | 'recover';
interface EnemyTuning { patrolSpeed: number; chaseSpeed: number; sight: number; giveUp: number; reach: number; strikeReach: number; windup: number; recover: number }
interface EnemyAgent {
  sprite: Phaser.Physics.Arcade.Sprite;
  tuning: EnemyTuning;                     // Per enemy type, from the game's data file.
  showTell: () => void;                    // Pose, sound, marker: see enemy-telegraphs.md.
  clearTell: () => void;
  state: EnemyState;
  timer: number;
  struck: boolean;
  patrolDir: 1 | -1;
}

function tickEnemy(e: EnemyAgent, player: Phaser.Physics.Arcade.Sprite, dt: number, onStrike: () => void): void {
  if (!e.sprite.active) return;
  const t = e.tuning;
  const dist = Phaser.Math.Distance.Between(e.sprite.x, e.sprite.y, player.x, player.y);
  e.timer += dt;
  if (e.state === 'patrol') {
    e.sprite.setVelocityX(e.patrolDir * t.patrolSpeed);
    if (e.sprite.body?.blocked.left || e.sprite.body?.blocked.right) e.patrolDir = (e.patrolDir * -1) as 1 | -1;
    if (dist < t.sight) { e.state = 'chase'; e.timer = 0; }
  } else if (e.state === 'chase') {
    e.sprite.setVelocityX(Math.sign(player.x - e.sprite.x) * t.chaseSpeed);
    if (dist > t.giveUp) { e.state = 'patrol'; e.timer = 0; }
    else if (dist <= t.reach) { e.state = 'windup'; e.timer = 0; e.struck = false; e.sprite.setVelocityX(0); e.showTell(); }
  } else if (e.state === 'windup') {
    e.sprite.setVelocityX(0);
    if (e.timer >= t.windup && !e.struck) {
      e.struck = true;
      e.clearTell();
      if (dist <= t.strikeReach && player.active) onStrike();
      e.state = 'recover'; e.timer = 0;
    }
  } else if (e.state === 'recover' && e.timer >= t.recover) {
    e.state = 'chase'; e.timer = 0;
  }
}
```

When interrupting an enemy (stun, phase change, death), call `e.clearTell()`, zero velocity and cancel any owned timers so a dead or stunned enemy never lands a queued strike. In Three.js, run the same state timer with distances in meters.

## Unity 6 adapter

Focused members on an existing 2D enemy. Call `TickAttack` once from `FixedUpdate` while `Current` is `Attack`, so pause and hit-stop hold the windup. Distances are world units.

```csharp
using System;
using UnityEngine;

public sealed class EnemyAttack : MonoBehaviour
{
    public enum State { Patrol, Chase, Attack, Flee }
    public event Action<Transform> StrikeRequested;
    [SerializeField] private Rigidbody2D body;
    [SerializeField] private Transform target;
    [SerializeField] private float strikeAt = 0.20f, strikeReach = 1.4f, attackLength = 0.55f;
    private float elapsed;
    private bool struck;
    public State Current { get; private set; } = State.Patrol;

    public void Transition(State next)
    {
        if (next == Current) return;
        Current = next;
        elapsed = 0f;
        struck = false;
    }

    public void TickAttack()
    {
        elapsed += Time.fixedDeltaTime;
        body.linearVelocityX = 0f; // On 3D Rigidbody, use: body.linearVelocity = new Vector3(0f, body.linearVelocity.y, 0f);
        if (target == null) { Transition(State.Patrol); return; }
        if (elapsed >= strikeAt && !struck)
        {
            struck = true;
            if (Vector2.Distance(body.position, target.position) <= strikeReach) StrikeRequested?.Invoke(target);
        }
        if (elapsed >= attackLength) Transition(State.Chase);
    }
}
```

| Concern | Unity 6 anchor |
| --- | --- |
| Destroyed target | `target == null` catches a destroyed object through Unity's overloaded `==`; `target?.position` skips that check and throws `MissingReferenceException` |
| Sight | `Physics2D.Linecast(eye, targetPosition, occluderMask)`. With Queries Start In Colliders on, a query starting inside the enemy hits the enemy, so keep it off the mask |
| Ledge and wall probes | `Physics2D.Raycast(feetAhead, Vector2.down, distance, terrainMask)` each tick, before committing movement |
| Hit and hurt volumes | Child trigger colliders on hitbox and hurtbox layers, paired in the collision matrix. `OnTriggerEnter2D` needs a Rigidbody2D on one side, and also reaches scripts on the Rigidbody's object, so filter in the handler. Enable the hitbox collider only during the window, with a per-swing `HashSet` of targets already hit |
| Neighbors | `Physics2D.OverlapCircle(position, radius, filter, results)` with a preallocated array, refreshed at a set cadence |
| Navigation | `NavMeshAgent` with a `NavMeshSurface` (`com.unity.ai.navigation`) is 3D-oriented. In 2D, reuse the installed pathfinder or a grid search; do not assume a baked 2D NavMesh |
| Animation authority | Pick the timer or one Animation Event for the strike. With Animator Culling Mode set to cull, an off-screen enemy's events stop firing, so a strike driven by events never lands |
| Shared data | ScriptableObjects hold ranges and timings. Timers and targets stay on the instance, or every enemy shares one cooldown |
| Restart and pooling | Reset state, timers and triggers in `OnEnable`. Disabling an object stops its coroutines, so a delayed strike there is cancelled, but nothing restores what it was due to undo |
| Steering | Same vector math with `Vector2.ClampMagnitude`; assign the result to `linearVelocity` in `FixedUpdate`. `NavMeshAgent` already has avoidance |

## Pitfalls: wrong → right

| Wrong | Right, and why |
| --- | --- |
| Deal damage on every overlap tick | Route through the one consumed strike event |
| Test each enemy alone and count wins | Watch the fullest fight move: enemies on one spot, a lost hero and blows without an answer show only there |
| Reuse the movement collider as the hurtbox | Keep a separate hurtbox; resizing one changes both damage and passable gaps |
| Timer strike plus animation-event strike | Pick one authority; two sources duplicate hits |
| Advance elapsed in both shared and state ticks | Advance once in simulation time; pause and hit-stop should preserve readable windup |
| Shared mutable resource stores cooldowns | Keep runtime state per enemy so two enemies act independently |
| Patrol across a ledge then reverse on falling | Probe a safe landing before committing movement |
| Recreate pathfinder or debug label every frame | Reuse them; refresh perception at an intentional cadence for crowds |

## Done when

- [ ] Observed both detection thresholds without chatter; debug output identifies enemy and transition.
- [ ] One strike attempt per attack; interruption, target destruction and respawn produce no delayed or stale hit.
- [ ] Relevant wall, ledge, flee, death, pause and restart cases work with two independent enemies.
- [ ] Where added: a long hitbox window hits each target once, and steering enemies arrive without overshoot or stacking.
- [ ] Seen in frames close together, with as many enemies as the stage can bring: the player's character is always found, bodies keep their room, everything drawn under a blow is hit and reacts, and nothing walks through what looks solid.
- [ ] Report observed transitions separately from build or screenshot success. Run `pixo game verify --steps check --json` for Godot, `--steps check,build` for Unity or `--steps build` for Phaser.
