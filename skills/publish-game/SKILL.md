---
name: publish-game
en_name: Publish a web game
zh_name: 发布网页游戏
description: "Put a web game on a public link anyone can play with pixo publish, update it, read refusals and report the link. Only when the creator asks. Not for Godot, Unity or Unreal builds, Steam or itch.io."
en_description: "Put a web game on a public link anyone can play with pixo publish, update it, read refusals and report the link. Only when the creator asks. Not for Godot, Unity or Unreal builds, Steam or itch.io."
zh_description: "在创作者要求时用 pixo publish 把网页游戏放到任何人都能玩的公开链接上，更新链接、解读拒绝原因并汇报链接；不用于 Godot、Unity、Unreal 构建，也不用于 Steam 或 itch.io。"
triggers:
  - publish my game
  - publish the game
  - share my game
  - public link
  - pixo publish
  - 发布游戏
  - 分享游戏
  - 公开链接
license: Apache-2.0
pixo:
  mode: utility
  engines:
    - phaser
    - threejs
    - web-generic
  category: game-development
  example_prompt: Verify our web build passes sandbox checks and publish it to a public link with pixo publish.
  example_prompt_i18n:
    zh-CN: 检查网页游戏构建是否符合沙箱要求，并用 pixo publish 发布公开试玩链接。
---

# Publish a web game

`pixo publish` puts a web game (Phaser, Three.js, or another Vite or static build) on a public link. Anyone with the link can play. There is no gallery, no listing and no sign-in for players.

**Publish only when the creator asks in this conversation.** Finishing a feature, a passing check or a request to "share" a screenshot is not a request to publish. Publishing puts their work in front of strangers, and it can use their daily publish limit.

## Quick path

1. Check that the web build succeeds with `pixo game verify --steps build --json`.
2. Run `pixo publish --json`. It builds the game, uploads the output and waits. Publishing again updates the same link and keeps its URL.
3. Report the link from `game.url`, plus the title if you set one. Tell the creator that anyone with the link can play it.

Add `--project <id>` when `PIXO_PROJECT_ID` is absent, `--title <text>` (up to 80 characters) to name the game, and `--no-build` to upload the existing build output as it is. Never pass `--accept-terms` or `--pay-extra-game` yourself: they are the creator's agreement and the creator's credits.

To send a single offline file instead of a link, `pixo game export --out releases/game.html --json` bundles a single-page web build into one standalone HTML file.

Other commands:

| Command | Use |
| --- | --- |
| `pixo publish status --json` | The link, version, state and plays this month |
| `pixo publish remove --json` | Take this project's link down (only when the creator asks; a later publish gets a new URL). Creators can also manage all live games in the **游戏管理** page or with `pixo publish list` / `remove --share <id>` in their own terminal |

## The first publish on an account

The account must accept the sharing rules once. **That agreement belongs to the creator, and an agent token cannot give it.** When you see `SHARE_TERMS_REQUIRED`, do not look for a way around it. Give the creator the `termsUrl` from `pixo publish status --json` when it is not empty, and ask them to tick the box in the Share dialog or run `pixo publish --accept-terms` in their own terminal. Then publish when they say it is done.

## Reading errors

With `--json`, a failed publish prints `error.code`, `error.message` and, when files are refused, `refusedFiles`. The exit code is 1.

| Code | What it means | What to do |
| --- | --- | --- |
| `ACCOUNT_SIGNED_OUT` | No OpenPixo account in this app | Ask the creator to sign in; `pixo account login` is theirs to run |
| `ACCOUNT_NOT_CONFIGURED` | This build has no OpenPixo cloud | Say so. Do not retry |
| `PUBLISH_PAUSED` | Public links are not open yet | Say so. Do not retry |
| `SHARE_TERMS_REQUIRED` | The sharing rules are not accepted | See above |
| `PUBLISH_REFUSED` | Files broke the upload rules | Fix each path in `refusedFiles`, rebuild and publish again |
| `PUBLISH_QUOTA` | Over the games or daily publish limit | Report the message. Do not retry today, and never remove a game to make room unless asked |
| `PUBLISH_PLAN_REQUIRED` | Publishing a link needs a subscription | Tell the creator; `pixo credits catalog` lists the plans. Do not retry |
| `PUBLISH_EXTRA_GAME_REQUIRED` | All of the plan's games are live; one more costs a one-time credit charge | Tell the creator the price in the message. Only they can confirm it, in the Share dialog or with `pixo publish --pay-extra-game` in their own terminal |
| `INSUFFICIENT_CREDITS` | Not enough credits for that charge | Report it; buying credits is the creator's choice |
| `PUBLISH_BUILD_FAILED` | The project's build failed | Fix the errors in the message |
| `PUBLISH_NO_OUTPUT` | No build folder with a root `index.html` | Check the build config's output folder; `dist` and `build` are found automatically |
| `PUBLISH_UPLOAD_FAILED`, `PUBLISH_UPLOAD_REJECTED`, `PUBLISH_FILES_CHANGED`, `CLOUD_UNAVAILABLE` | The upload or the cloud failed. The link still shows the previous version | Publish again once, then report it |

A refusal saying only web games can be published means the project is Godot, Unity, Unreal or unknown. Do not try to publish a native export, or a Godot Web export, this way: it cannot get an OpenPixo link. When the creator wants a Godot Web build for another host, see the `web-export-and-itch` skill.

## What gets refused

- A build with no root `index.html`, or any file type outside the allowed game formats (web scripts/styles/maps, images, audio, video, fonts, JSON/binary data, 3D `.glb`/`.gltf` models, and Pixo Motion `.pxmo` characters). Keep stray `.md` notes and shell scripts out of `public/` and `dist/`.
- **Strict same-origin CSP & iframe sandbox (`superpixo.com`):**
  1. **No external CDNs or Google Fonts** (`https://fonts.googleapis.com`, `unpkg`, `jsdelivr` fail under same-origin CSP—bundle `.woff2`/`.ttf` fonts locally under `public/fonts/`!).
  2. **No `<input type="password">`** or login forms; players never sign in.
  3. **Guard `localStorage`** reads and writes with `try/catch`.
  4. **Keep Vite's default `base: '/'`**—each published game runs at the root of its own subdomain.
  5. **Wrap `pixo online` / `pixo rooms` calls in `try/catch`** (`OnlineError` / `RoomError`).
- Over the plan caps (100–500 MB total, 50 MB per file, 2,000 files, 10–50 live games, 30 publishes/day) or symlinks pointing outside the build folder.

## Live rooms and online features

For friends playing together on the link, use the `multiplayer-networking` skill, which adds `pixo rooms`. For leaderboards, saves, async battles and racing ghosts, the same skill adds `pixo online`. Publishing a game adds neither, and a game that already has them needs no change to publish: the same code uses the hosted backend on the link. Online features are included in the creator's plan. `pixo online status --json` shows this month's use after publishing.

## Done when

- [ ] The creator asked for this publish.
- [ ] `pixo publish` exited 0 and you reported `game.url`.
- [ ] Report anything you could not check. A successful upload does not prove the game plays on the link; say so unless you or the creator opened it.
