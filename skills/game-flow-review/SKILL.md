---
name: game-flow-review
description: "Design and check a player's path through a game, from intent and rules to screen content, visuals and observable outcomes. Use when planning player flows, deciding what belongs on a screen before art, repairing an incomplete game or changing rules across screens."
license: Apache-2.0
en_name: Player flow design and review
zh_name: 游戏完整度设计与检查
en_description: "Plan a player journey, specify screen content before artwork and check that actions and outcomes stay consistent across gameplay, menus and return visits."
zh_description: "规划新游戏的玩家路径、出图前确定页面内容、排查已有游戏的不完整感，或检查规则变动影响到的界面与实际游玩。"
triggers:
  - design the player flow
  - what belongs on this screen
  - my game feels incomplete
  - change a rule across screens
  - 规划玩家流程
  - 页面内容设计
  - 游戏感觉不完整
  - 检查跨页面状态
pixo:
  mode: utility
  category: game-development
  example_prompt: "Trace one player goal through the current game. Show where the next action or its effect is unclear and suggest the smallest fix."
  example_prompt_i18n:
    zh-CN: "从玩家进游戏开始，跟完一件他想做的事。找出操作或结果最不清楚的地方，给出最小改法。"
---

# Player flow design and review

Follow **one player goal** from the reason to act to an observable consequence. Use the user's language, approved scope, controls and art direction. Respect the current mode, stage and permissions. A request for feedback ends with findings. A request for images should lead with the images.

## Where to start

- **New game.** Work inside planning, without questions of its own. Put the first meaningful action and its visible result in the first minute. Ground style samples in that moment. Fold screen purposes and outcomes into the relevant plan stages. Keep planning read-only. The first build still starts with one playable screen.
- **Existing game.** Trace a real entry point through the current rules, controls and state owners. Separate what works from what only appears in artwork and what remains unknown. Keep working behavior. Identify the first place the player loses the thread and the smallest change that resolves it.
- **Local change.** Follow the changed rule or control to affected screens and outcomes only. A cosmetic adjustment calls for a legibility and interaction check on that surface. Skip unrelated work.

## Five connected decisions

Use the relevant decisions at the current stage. When a rule changes, revisit the affected information, presentation and checks. When a screen feels wrong, trace the problem back to the decision or data it depends on before redrawing it.

1. **Product.** What brought this player here? What would count as progress, a reason to retry or a satisfying ending? A short game can end after one round.
2. **System.** Establish who can act, under what conditions, at what cost, with what alternatives and reset or persistence rules. Give one concrete before and after state. Linear tutorials can simply advance. Add economies, progression or social systems only when the game calls for them.
3. **Screen content.** Before composing each affected view, resolve this line using the game's own terms.

   Entry state → player decision → needed information and its source → available action → state change → visible result and next step

   Check the applicable detour, such as cancel, failure, insufficient resources or repeated input. A close icon needs a way back. For a mandatory explanation use an appropriate affordance. Remove elements without a job. Menus, in-play controls and results may share a single scene.
4. **Visuals.** Give the decision, evidence and main action clear visual priority. Keep landmarks stable across revisits so changes stand out. Use plausible example values in concepts. For implementation, separate static art from live numbers, labels, enabled states and progress. Keep specialist layout and asset work consistent with the selected style.
5. **Execution and verification.** While designing, state the expected observable change. During authorized implementation, use the actual controls and compare the before and after state, including a relevant detour. For shared mutable data, try a second legal value with isolated test data and check each affected view and action. A screenshot shows appearance. Input and state checks show behavior. Player understanding and enjoyment need human feedback.

For example, if a repair can wait, closing keeps the material and offers a way back. Returning and confirming spends it once. The repaired object and balance must agree in the scene and inventory. If the rules promise a lasting repair, reload to check it. If postponing makes no sense, remove the false choice.

## Check what applies

- On mobile check touch reach, occlusion and resuming after a background switch. On PC check supported controls, focus, back behavior and window sizes.
- For solo play check what should survive a restart. For online multiplayer identify who can act, who sees the result and which system owns shared state. Check cancel, conflicting actions or reconnection from distinct players when applicable. Label local simulations accurately.
- For long games sample a middle moment. What changes in the player's decisions? Where can they see a previous consequence?

Use the current response, plan or relevant project notes. Avoid another interview or a mandatory document. For a review give evidence, impact, the smallest fix and a retest. For a build report what actually happened and what remains unverified. Leave scope changes as proposals.
