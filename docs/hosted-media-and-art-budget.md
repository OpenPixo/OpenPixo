# Hosted media and the art budget

Read this before changing hosted (credits) generation, provider naming, recipe or
media spending, the art budget, spending modes or art cards. Studio and recipe-run
design is in [`specs/current/asset-generator.md`](../specs/current/asset-generator.md);
the prompt side of the budget is in [prompt-composition.md](prompt-composition.md#art-budget).
Daemon paths below are under `apps/daemon/src/`.

## Hosted media provider names

- The hosted (credits) generation path is provider-neutral. Without a user's own provider key, nothing names the upstream media provider: UI, CLI, prompts, task state, errors and result URLs.
- That covers the daemon catalogue, because every CLI and agent reads it: the provider is `media-gateway` with neutral model ids and labels. Old model and provider ids resolve in the daemon only (`RENAMED_GATEWAY_MODELS`, `RENAMED_MEDIA_PROVIDERS` in `media/models.ts`).
- A provider is named only where a user sets their own key for it: its entry in Settings and onboarding, and that route's output once the key exists. Entry copy presents it as one choice among many and never implies OpenPixo uses it.
- Hosted files move straight between the app and the provider; the cloud only hands out links. `media/openpixo-hosted.ts` is the only place that holds such a link; it must not reach the UI, the CLI, task state, a project file or a log.
- In the media adapter (`media/index.ts`) the missing-key error stays neutral. Regression tests scan the served catalogue, both locales and the rendered media contract.

### Personal credentials

Enter a media key in Settings or explicitly configure its provider environment variable.
Media generation does not read another application's sign-in cache. A chat request never
saves its key for later media generation. Existing media settings stay in place.
Your own tool can incur charges or draw on a separate provider plan.

## The ledger and who sets a budget

- A user with credits and no own image tool gets art from the agent through the project's art budget and per-batch art cards — kept strictly separate from game plan approval (`GamePlanBar` approves the plan only, never modifies credits). The ledger is two SQLite tables in `game/art-budget.ts`, never project metadata, because metadata is read-modify-written in many places.
- The user's image model choice (`agentImageModel`, Settings or the composer chip) outranks "own tools first" for images. After picking credits, the budget line is offered even beside a connected own tool (`creditsChosen`), and image recipes try the hosted service first. The choice never pays by itself: an agent still needs the budget and its approval, the user still confirms each price, and a project without a budget keeps using Automatic.
- Only the user sets a budget or approves spending: the independent art budget line above the composer (`apps/web/src/components/chat/ArtBudgetLine.tsx`, shown during both planning and build), a one-click budget raise on an `<art-request>` card (`ArtRequestCard.tsx`), or `pixo game plan budget`. `routes/art-budget.ts` takes the change for the user's only through `requireUserApproval` (see [Who is the user](#who-is-the-user)) and waits while the project has an active run.
- A budget the user approves during planning (via an art card or the art budget line) pays for planning's style samples; audio and 3D still wait for plan approval.

## Reuse a style image for game art

In **Generate**, select a game and open **Set style reference**.
Choose a project image or use **Choose file…**
to import one. Review **Automatically reuse this image for game art** before saving.
With it checked, OpenPixo sends the picture to the generator for supported image
requests and image recipes in this game, including requests from agents. Leave it
unchecked to keep the picture as a guide. Existing references and samples picked
during planning stay advisory until you enable reuse. Duplicating the game or
switching its project folder leaves the reference in manual mode.

The same controls are available from the CLI. Use a project-relative path to a
PNG, JPEG or WebP file up to 16 MiB.

| Action | Command |
| --- | --- |
| Use this image automatically | `pixo style reference <projectId> concept/style-2.png --auto` |
| Check the saved image and setting | `pixo style get <projectId> --json` |
| Keep the image as a guide only | `pixo style reference <projectId> concept/style-2.png --manual` |
| Clear the reference | `pixo style reference <projectId> none` |

The CLI defaults to advisory when you set a path without either flag.
Only the user can enable reuse or replace, disable or clear an automatic reference.
When you enable reuse, OpenPixo records a fingerprint of the image. If you replace
the file, review and save the new image before using it. If the image is missing,
choose another one or skip the reference for that request.
When active, `style get` returns the path in `referenceImage` and `autoReference: true`.
Keep supplying any subject image, such as a character design. The host adds the
style image separately. A hosted image with a reference can cost more than a
text-only image. The usual quotes, budget and approvals still apply.

To skip the automatic image once, add `--no-reference` to `pixo media generate`
or `pixo recipe run`. For `pixo media quote` and `pixo recipe quote`, include the
flag on both the quote and the run. Explicit images and the project's setting stay in place. Local
tools, cutout, audio, 3D and video never receive an automatic style image.

## Confirming the exact request

Use the same project, image options, references and output on `pixo media quote`
and `pixo media generate`. A sheet requires the same output name for its pieces.
The daemon holds a quote for the project, final request and ordered image bytes.
A retry uses the original request ID and output. After a restart check the
existing job before requesting a new quote.

For an own-tool recipe, pass the returned `selectionId` with
`pixo recipe run … --selection <selectionId>`. This keeps the selected model,
reference bytes and output fixed. Automatic style reuse requires that review
for a user's own-tool run. The provider may charge for use of your key.
Local image processing uses no OpenPixo credits.

A batch quote shows the whole price. The daemon checks the available balance
again before starting a confirmed batch. The cloud settles each candidate
individually. If another purchase races the batch, inspect candidate results
and retry only missing files.

## Pricing and settlement

- The daemon prices every agent request itself (`game/art-budget-spend.ts`): an agent supplies no quote, price or request id. The check and the reservation are synchronous in `ArtBudgetLedger.reserve`; do not put an await between them.
- A charge counts as used until the cloud proves it kept nothing. `OpenPixoHostedMedia.follow` reports that proof through `HostedSettlement`; do not release on a timeout, a crash or an unknown failure.
- The one exception is a reservation with no job record, which never reached the cloud: `OpenPixoHostedMedia.generate` writes the record through to the disk, under the charge's request id, before its first submit. `ArtBudgetLedger.releaseIfNeverSubmitted` gives such a reservation back in process, and `releaseUnsentAtBoot` gives back what a quit or crash left, at boot before anything can reserve.
- A retry of an open request reuses its request id and quote, so the cloud answers with the job it already has. The ledger counts every request in the process holding such a shared charge, so one that fails before sending never frees it while another may still send it.
- A request whose run ended while it was being priced takes no charge and claims no approval (`ArtBudgetLedger.runMaySpend`, asked inside the reservation).
- A cancel stops a hosted request only before its job is recorded (`OpenPixoHostedMedia.generate` checks the signal right before). After that the job is paid, so a recipe run follows it to its file and ends ready with it, and a restart follows an open job back into its recipe run (`RecipeExecutor` with `hosted`) instead of calling the run failed.

## Hosted services

- Hosted audio (`openpixo-sfx`, `openpixo-voice`, `openpixo-music`) and hosted 3D spend the same budget under the same rules.
- Hosted 3D has three quality tiers (`OPENPIXO_MODEL3D_SERVICES` in `packages/contracts/src/api/openpixo-cloud-media.ts`): `openpixo-model3d-draft`, `openpixo-model3d` (medium, the default) and `openpixo-model3d-high`. Check for a 3D service with `isOpenPixoModel3dService`, never by comparing against the medium id.
- Hosted video is one service, the looping clip `openpixo-walk-video` that the walk and idle recipes share (`isOpenPixoVideoService`): one picture becomes the clip's first and last frame, and the cloud fixes its length and size. The catalogue lists it only to apps that ask for `generation-services?v=5`.
- Hosted background removal is one service, `openpixo-remove-bg` (`isOpenPixoRemoveBgService`, catalogue `?v=6`): one picture in, its cutout out, a fixed prompt (`OPENPIXO_REMOVE_BG_PROMPT`) and nothing else sent or priced. It runs only through the `act-cutout` recipe, never `pixo media generate` or the agent's image models. Its PNG arrives signed with the vendor's name (C2PA), so `openpixo-hosted.ts` drops the maker chunks (`media/png-metadata.ts`) before saving, pixels unchanged.
- A local tool (`isLocalRecipe`: an action recipe with no prompt and no models, `act-*`) runs on this computer and is never paid.

## Recipe spending: the two authorities

Image, audio, 3D and looping-video recipes (not code) reach a hosted model only after every own tool, except image recipes when the user picked credits as the image model (`selectRecipeModel`). They pay on one of the two authorities media uses:

- **Run with an agent's token:** from the budget, one candidate by default, every candidate priced and reserved by the daemon before the run starts (`recipes/routes.ts`).
- **Run by the user:** at a price they confirmed with `POST /api/generate/quote` (or the per-game `POST /api/projects/:id/recipe-runs/quote`; `pixo recipe quote`, then `run --quote`), which the daemon holds per run and per game (or no game) and refuses for a different request, another game or an agent's token. Pricing and running at that price are the user's own actions (see [Who is the user](#who-is-the-user)).

Both price through `planHostedRequest` (`game/art-budget-spend.ts`). `configuredRecipeProviders` still leaves `openpixo` out.

- The 生成 page's `/api/generate/*` serves the same runs with the game in the body. A user's run may have no game (`projectId: null`, references uploaded to `RUNTIME_DATA_DIR/generate`), and an agent's token reaches only its own game.
- An action recipe (`acts`) may take a staged result as its `source` with `sourceCandidate` (`pixo recipe run … --source-run <runId> --candidate <id>`): the daemon reads the authorized staged bytes and assigns a content-based name before pricing. A staged action creates no hidden file in the game. With no game it uses a 生成 upload.

## Spending modes and art cards

- Each project has a spending mode, `ask` (default) or `auto` (`ArtSpendingMode`), set on the art budget line or `pixo game plan budget --mode`. In `auto` the budget alone limits spending. Switching modes clears outstanding approvals. Switching back to `ask` requires a new build card. Already reserved charges retain their request IDs.
- In `ask` the agent spends only what the user approved on an art card: the agent ends its reply with `<art-request credits="N">` (`packages/contracts/src/api/art-request.ts`), the chat draws Approve (or Sign in when nobody is signed in, and Top up when the balance is below the card's total, because the budget cannot be raised past the balance), and the click calls `POST /api/projects/:id/art-budget/approve` (`pixo game plan approve-art`), which is the user's alone (see [Who is the user](#who-is-the-user)) and waits while the project has a run.
- One approval pays one run at a time, the first that spends from it; `ArtBudgetLedger.reserve` checks and claims it in the same transaction as the budget.
- When that run fails, the daemon shuts down under it, or it finishes after one of its paid requests did not deliver (refused by the cloud while pricing, released, or still open), what it left carries over to the next run, which finishes the list without a new card (`approvalCarriesOver`, decided at the run's end). A clean finish or the user's stop keeps it with the run.
- Every run that held an approval counts against it, so it never pays more than approved, and a new approval replaces it rather than adding to it.
- Planning images use the budget without further cards. A card shown while planning can raise the limit. It never grants build permission or changes the mode, and `approve-art` waits until planning ends. The first build batch in `ask` mode needs its own approval. Old planning approvals expire on upgrade, with all charges and genuine build retries preserved.

## Who is the user

Money and account actions are the user's alone: approving a plan, saying yes to a change of the approved plan or taking one back, finishing or reopening a stage, accepting or undoing an outside edit of [the plan file](game-planning.md#the-plan-file), setting the art budget or the spending mode, approving art, pricing and confirming hosted media (`POST /api/projects/:id/media/openpixo-quote`, `POST /api/projects/:id/media/generate` with `quoteId`), pricing and running recipes at a confirmed price (`/recipe-runs/quote`, `/recipe-runs` with `quoteId`, `/api/generate/quote`, `/api/generate/runs`), character briefs and orders and their renames and deletes, motion portraits, Living CG, motion orders and their renames and deletes, changes of the subscription plan, redeeming a code and store purchases. One guard decides for all of them, `requireUserApproval` (`apps/daemon/src/http/user-approval.ts`); a route adds only its own reasons to wait:

- An agent's `pixott_` token is never the user, valid or not.
- What the user agreed to pay goes with the request as `expectedCredits`: the price that was on the button, or that `pixo` said or was given with `--price`. The cloud charges that price or refuses and charges nothing (`STORE_PRICE_CHANGED`, `MOTION_PRICE_CHANGED`, and `PUBLISH_EXTRA_GAME_REQUIRED` for a public game beyond the plan), and the screen shows the new price and asks again; nothing is ever retried at a new price by itself. An order it already has, or an item the account owns, still answers. An agent never names a price. A request without the field, from an older app, pays the price at that moment.
- The request comes from this machine's own page or CLI.
- In the desktop app the click is signed. The web UI asks the host (`signHostUserApproval`, IPC `pixo:user-approval:sign`, main frame only) for a signature over one action and one project (or none), and sends it as `X-Pixo-User-Approval`. The main process signs it with a key derived for approvals. Folder picker tokens use a separate key. Desktop registration and web origin updates require an authenticated connection established by the launcher (`apps/desktop/src/main/user-approval.ts`, `apps/daemon/src/desktop-auth.ts`); the text both sign, the action list and the header come from `packages/contracts/src/api/user-approval.ts`. A signature is valid for that action and project only, for a minute, once. A signed request is the user whatever runs in other projects; a signature that does not fit is refused with `403 USER_APPROVAL_INVALID`.
- A browser or CLI request without a signature must receive a separate confirmation from the operating system while all projects are idle. Decline any request you didn't initiate. A busy daemon returns `409 RUN_ACTIVE`. A refusal, timeout, unavailable dialog or conflicting confirmation fails closed with `403 USER_APPROVAL_INVALID`, and `error.details.reason` says which: `denied`, `timeout`, `busy` or `unavailable`. Windows grants a background daemon no foreground rights, so its own message box can open behind other windows. Instead, Windows itself shows the dialog (`WTSSendMessage` to the user's session): it stays above other windows and closes itself after about a minute. Without that API the daemon falls back to its own box with `MB_TOPMOST | MB_SETFOREGROUND`. Linux browser and CLI users need Zenity and an interactive session. In the browser the web UI says to answer the system dialog while such a request waits. When it was not confirmed, the UI shows the daemon's reason with a retry, and it sends a `busy` request again by itself until the open dialog closes (`apps/web/src/providers/user-confirmation.ts`). The prompt names the request with the same action words the system dialog uses. A retry is a new request that the daemon asks about again. A route that awaits before it writes checks again (`UserApproval.stillHolds`). A missing or malfunctioning desktop signature cannot approve an action by itself.
- A new game made in the browser asks once. The create request declares what follows it (`followUps`): reference image and design document uploads, the setup save, a Workshop pack install, moving character installs and the first chat message. The system dialog lists them, and says that the first message starts the agent and that the OpenPixo agent spends credits. A Yes returns `followUpPasses`, one pass per follow-up (`apps/daemon/src/http/follow-up-passes.ts`, contracts `api/follow-up-passes.ts`). The browser transport sends each pass as `X-Pixo-Follow-Up-Pass` with the one request it covers. A pass covers one action on that game, plus the pack name or character id where there is one. It works once and expires three minutes after the game was made. It is refused, unspent, while any run is active, and the first message ends the game's other passes. An agent token is refused with or without one. A refused pass (`403 FOLLOW_UP_PASS_INVALID`) makes the page send the request again without it, so the system dialog asks. Nothing that spends on art, purchases or the account, nor any settings change, can be declared. Installing a pack never buys one.
- The same checks cover sensitive host actions such as settings and MCP changes, terminal access, project file mutations, starting games, publishing and launching agents. The shared [route policy](../packages/contracts/src/api/user-approval.ts) pairs with the [daemon boundary](../apps/daemon/src/http/host-action-boundary.ts). Routine project reads remain available. A valid run token can still use its explicit project tools, subject to project access and Plan restrictions.
- Answering an agent's permission prompt (`POST /api/runs/:id/approvals/:requestId`) takes the desktop app's signature once the desktop app has connected, because the prompt waits while that agent runs and its shell could send the answer itself. Without a desktop app, the browser and `pixo run approve` can still answer.
- The terminal returns a separate capability in the `X-Pixo-Terminal-Session` response header on creation or approved reattachment. Only that session accepts it for input, resize, close or output streaming. Reattaching rotates the capability. Keep it in memory and out of URLs and project tabs.


Plan approval, decisions about the approved plan, the art budget, the spending mode and art approval also wait while the same project has a run, for their own reasons: the plan recorded is the agent message the user just read, a decision never moves the plan under a run that builds from it, and a limit or an approval never moves under a run that spends it (`apps/daemon/tests/http/user-approval.test.ts`, `apps/daemon/tests/game/art-budget.test.ts`, `apps/daemon/tests/game/art-budget-recipes.test.ts`).
