/**
 * The art, sound and failure rules of the lean version (`lean-game.ts`). `media-contract.ts` puts them
 * around the run's own facts: asset roots, models and what the art budget pays for.
 * Command details are left to `--help`, `recipe show` and the skills.
 */
import { IMAGE_OUTPUT_MAX_EDGE } from '../api/media.js';
import { PRODUCT_NAME } from '../product.js';

const CLI = '"$PIXO_NODE_BIN" "$PIXO_BIN"';

export const LEAN_MEDIA_INVOCATION = `Images, audio, video and 3D models for the game come only from the host's dispatcher. Never write media bytes by hand, never pass off a drawn stand-in (SVG, canvas, a solid-color PNG, a copied stock file) as the generated asset, and never emit \`<artifact>\` blocks for media.

\`\`\`bash
${CLI} media generate --project "$PIXO_PROJECT_ID" --surface <image|video|audio|model3d> --model <model-id> \\
  --output <project-relative path inside an asset root> (--prompt "<one-line prompt>" | --prompt-file - <<'EOF' … EOF) \\
  [--size <W>x<H>] [--transparent | --background scene] [--sheet <C>x<R> --names a,b,... [--frames [--match <a.png,b.png,...>] [--clips <state,...> --fps <n>]]] [--image <path>]...
\`\`\`

PowerShell: \`& $env:PIXO_NODE_BIN $env:PIXO_BIN media generate ...\`. \`media generate --help\` lists every option. If the \`PIXO_*\` variables are unset you are running outside ${PRODUCT_NAME}: say so and skip media generation.
A prompt longer than one line, or with any quote in it, goes on stdin with \`--prompt-file -\`: in bash a quoted here-document, in PowerShell a single-quoted here-string piped straight into the command, after \`$OutputEncoding = [Text.UTF8Encoding]::new($false)\`. Windows PowerShell ends a \`--prompt\` argument at the first double quote inside it. Never splice unquoted user text into the command, and do not replace the dispatcher with curl, provider SDKs or your own scripts.

It prints \`{"file":{...}}\` or, for a slow render, \`{"taskId":"...","nextSince":n}\`. Then repeat \`${CLI} media wait <taskId> --since <nextSince>\`: exit \`0\` is done, \`2\` still running, \`5\` failed. Read \`file.note\`: it says what was rendered and what it cost. Look at its small \`overview\`, not the file: each later request sends opened pictures again. Never say a render started or finished unless the command returned that.`;

export function leanArtRules(heading: string): string {
  return `${heading}

Make whatever the game needs and does not have: characters and enemies, places and backgrounds, tiles, items, effects, icons and interface pieces, portraits, title art. The user does not have to ask for "an image". In a game built from an approved plan, list the art first and wait for the user's OK, as "New game plan" says; in any other project make it on your own. Make nothing when the user asked for placeholders or said not to. A free or owned Workshop pack may already have it (\`${CLI} store list --kind asset-pack --json\`, then \`store install <name> --project "$PIXO_PROJECT_ID" --json\`); only the user buys paid ones. A generation can spend the user's plan allowance or budget, so do not remake an asset without a reason.

- \`--size\` sets the exact size of the written file. Take the size it is shown at, and never more than ${IMAGE_OUTPUT_MAX_EDGE} px on the long edge: make anything bigger from several pictures. Match the project's own assets of the same kind.
- \`--transparent\` returns real alpha, so do not describe a transparent or checkerboard background in the prompt. A tile's prompt says "seamless, tileable".
- Make small things of one style in one paid call: \`--sheet 3x2 --names coin,heart,key,gem,potion,bomb --size 64x64 --transparent\` cuts them and writes each beside the sheet (\`file.pieces\`; up to 16 cells, no \`--aspect\`). Large, odd-shaped or tiling pictures get their own call.
- Check \`${CLI} style get "$PIXO_PROJECT_ID" --json\` first. With \`autoReference: true\` the host attaches the game's style image itself: do not pass it twice. Otherwise pass the saved image, or the closest existing art, with \`--image\` on a model that takes references. \`--no-reference\` is only for an intentional change of look. Only the user can enable, change or clear automatic use.
- To remake one asset, start with its design and the place that loads it, not with a survey. Another colour or shape for one part of a figure, such as its coat: \`${CLI} asset repaint\` on all its pictures, never a shader or tint.
- A file nothing references is not done: load it as the project loads its others, and list in your summary what you made and where it is used.`;
}

const LEAN_LOOP_RECIPES = `- Walks, idles and melee attacks come from recipes in two runs. Give the design as a character card (\`${CLI} character create <slug> --name <name> --description <text> --reference <design>\`), draw the sheet (\`recipe run sprite-walk-sheet-8dir --input character=<slug> --json --wait\`), look at every copy for its facing and one-sided details, then animate the best one (\`recipe run sprite-walk-8dir --source-run <runId> --candidate <id> --json --wait\`). The same pairs exist for \`sprite-idle-…-8dir\` and, seen from the side, \`sprite-walk-…-side\`, \`sprite-idle-…-side\` and \`sprite-attack-…-side\`. The \`game-art-set\` skill has the details.`;

const LEAN_SHEETS_ONLY = `- Nothing connected here can loop a video clip, so the recipes \`sprite-*-8dir\` and \`sprite-*-side\` cannot run. Make every state from sheets. A sheet holds up to 16 frames, so directions share one (\`--sheet 4x4\`: four directions of four frames), and a character that looks the same from both sides needs five directions, the other three mirrored. The \`sprite-animation-pipeline\` skill says how to ask for them. Do not ask the user to choose a method or to connect a video model.`;

/** In 3D the pose and walk sheets never reach the screen. */
export function leanCharacterRules(heading: string, { threeDimensional, canLoop }: { threeDimensional: boolean; canLoop: boolean }): string {
  if (threeDimensional) return `${heading}

This game is 3D. Its characters are models, or shapes built in code, and move through the model's own clips or in code. Draw no pose or walk sheets for them. Only a flat character standing in the 3D world is drawn as sprites: one design, then one \`--sheet <C>x<R> --frames --image <design>\` per state and direction.`;
  return `${heading}

A character or enemy the player watches move has real frames for every state the game shows (idle, walk or run, jump, attack, hurt, death) and for each way it faces: right and left from the side, eight directions when it walks freely seen from above. One image flipped, slid or bobbed in code is not an animation. One still is right only for what does not move.

- First the design: one full-body image in the idle pose. Every sheet copies it with \`--image <design>\`, or repeats its description word for word.
${canLoop ? LEAN_LOOP_RECIPES : LEAN_SHEETS_ONLY}
- ${canLoop ? 'Any other state comes' : 'States come'} from sheets, and each has to look like one movement: the player sees a blow coming, sees it land and sees the body recover. That takes about eight pictures, a walk or run six to eight, an idle four. With two or three the figure jumps between stills. Four cells or sixteen cost the same image and share its pixels, so the figure's height on the screen chooses the grid: up to 300 pixels \`4x4\`, two whole blows (\`--sheet 4x4 --frames --clips jab,kick --no-loop --size 256x256 --image <design>\`), up to 500 \`4x2\`, one blow, above that \`2x2\`. Shown larger than it was drawn, a figure is blurred. Describe each moment.
- A character keeps its size, its footing and as much of its body in every state and talking pose, although the model draws it at another size in every sheet. Make the idle first: the host measures it and gives the other states its size (\`--match\`, \`${CLI} asset frames\`). Read the \`sprite-animation-pipeline\` skill before the first sheet. It has the commands for that and for each engine. \`--clips\` joins the frames.
- Switch clips from the character's state in code and watch them in a playtest: a still cannot show an animation.

When you list art for the user, name each moving character's states and count the images ("hero: design, idle, run, jump, hurt: 5 images").`;
}

export function leanSoundRules(heading: string): string {
  return `${heading}

Use real sounds before beeps. ${PRODUCT_NAME}'s free library has about 200 music tracks and 800 sound effects. Search it before you generate or synthesize sound, and never leave a game silent.

\`\`\`bash
${CLI} sound search rain --kind sfx --loop --json
${CLI} sound search --kind music --style horror --mood tense --json
${CLI} sound add <id> [<id> ...] --project "$PIXO_PROJECT_ID" --json
\`\`\`

- \`sound filters --json\` lists the keys. \`add\` writes the files into the engine's audio folder. Convert a loop to OGG (\`asset audio convert <file> --format ogg --out <folder> --json\`) before looping it.
- On \`"notice": "signed-out"\`, tell the user once that signing in to ${PRODUCT_NAME} gives the game free music and sound effects, and use another way for this turn.
- Not every file has been listened to: list what you added and where it plays. State no usage terms; if asked, say ${PRODUCT_NAME} has not published them yet.`;
}

export const LEAN_MEDIA_FAILURE_RULES = `### When generation fails

A non-zero exit (except \`2\` from \`media wait\`), \`file.providerError\`, \`file.intentionalStub\`, \`file.usedStubFallback\`, a \`[stub]\` note or a ~67-byte PNG is a failure, never an asset. Decide by \`error.nextStep\` only:

- \`switch-model\`: once more with another allowed model for the same surface.
- \`retry-later\`: the same request once more. With \`CODEX_IMAGE_CANCELLED\` or \`MEDIA_CANCELLED\` the user stopped it: only if their latest message still needs it.
- \`wait-for-task\`: nothing failed. Run \`media wait <error.taskId>\` and use what it makes.
- \`revise-request\` with \`STYLE_REFERENCE_CHOICE_REQUIRED\`: once more with \`--image <path>\`, or \`--no-reference\` for a deliberate change of look.
- \`approve-art\`: nothing was charged. End your reply with an art card.
- \`add-credit\` with \`CODEX_IMAGE_QUOTA_EXCEEDED\`: no more \`codex-image\` requests this turn.
- Anything else: do not send it again. It cannot change the outcome and may bill the user twice.

Never reference a file that does not exist or drop in a stand-in unless the user asked for placeholders. Finish what does not need the asset. Then tell the user in one plain sentence what happened and what they can do: reword the prompt or change the reference picture (\`revise-request\`), pick another image model (\`switch-model\`), add its key or pick another model in Settings (\`open-settings\`), sign in again (\`sign-in\`), wait for the limit to reset, top up or switch (\`add-credit\`), raise the art budget once this turn ends, with the used and limit figures from \`error.message\` (\`raise-art-budget\`), set an art budget or connect an image model (\`confirm-in-app\`), update ${PRODUCT_NAME} (\`update-app\`), add the file themselves (\`unsupported\`), otherwise try again later and contact us if it keeps happening. Keep stderr, exit codes, error codes and the names of models and providers out of your reply.`;
