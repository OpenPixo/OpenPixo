# First-login walkthrough

Read this before changing what a new user sees after sign-in, the walkthrough in the
finished sample, its hints, or how the sample plays before its packages are installed.

## Order: see a game work before paying

- A new user sees a game work before being asked to pay. After sign-in, first run asks one question (have you made a game before?), then opens the finished sample with a four-step walkthrough, or goes Home for an experienced user.
- Payment comes up in the walkthrough's AI step, on Home and in Settings; right after sign-in only for someone who already picked a plan in the prices window. Do not put a required plan step back in front of it.
- Wait for the saved guide and project list before choosing the first-run path. A failed project read offers Retry. An unknown list cannot establish that a user has no games.
- `OnboardingView` takes this road when `offerGuide` is set; a re-run of setup keeps the plans step.

## State

- The state is the app preference `firstRunGuide` (`packages/contracts/src/api/first-run-guide.ts`; `/api/app-config`, `pixo config`).
- Absent means this installation was never offered it, and it is the only thing that makes the walkthrough start by itself, so an existing user is never interrupted. Home's getting-started list and the help menu start or resume it.

## The four steps

- The steps are play, tune, ask, make. Each is done by doing it (`apps/web/src/components/first-run/ProjectGuide.tsx`, rules in `guide-state.ts`): the card says so and waits for Next.
- It sits in the page, under the game or above the composer; nothing floats over the game and nothing moves on by itself.
- The first two steps must work with no AI, no credits and no Git.
- At the AI step, describe the tool selected in the current conversation. A saved OpenPixo preference can survive sign-out and an empty balance. It does not count as a local CLI or a funded account. A subscription alone does not establish a spendable balance.
- If a known setup issue prevents sending, leave the prompt and attachments in the composer. A failed hosted turn offers Account or the user’s own tools without starting another request.
- Hints in the user's first own game show once each, and only to someone with a saved walkthrough state. There are two: what art costs, and sharing. Add one only where beginners get stuck and nothing on screen asks for the same step already; there is no quest list, score or achievement.

## The finished sample

- The sample is recognised by `metadata.templateId`, stamped by `POST /api/projects/game-from-template`. It opens running (`apps/web/src/state/game-start-request.ts`) and speaks English and Simplified Chinese.
- It plays before its packages are installed, with no pnpm and no network: the daemon serves the project's own source on loopback with the Phaser its template ships in `instant/` (`apps/daemon/src/game/instant-server.ts`, `game-templates/README.md`), installs behind it, and sends the next load of the page to the dev server at the same address.
- Tuning and code changes reach the game in both states. Do not swap the page on screen when the dev server is ready, and do not ship a built copy of the game: step 3 edits its source.
- When a game needs more packages before it can run, the Game view shows installation progress, an expandable command and log, and Cancel. Cancelling stops that installation and skips automatic startup. You can retry with Run or use `pixo game install-deps <projectId> --cancel --json` to stop a pending installation from the CLI.
- An install OpenPixo starts is noted in `node_modules` until it ends (`apps/daemon/src/game/install-state.ts`). `executeGameProcess` waits for one that is under way, in whichever process; one that was cut short counts as not installed and starts over.
