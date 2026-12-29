# Changelog

## OpenPixo 1.1.4

- **A plan you can change.** An approved plan is now a file in your game, `openpixo-plan.md`. The AI reads it before each turn and writes down how each stage came out. Ask for a change in the chat, or edit the file yourself. A new or dropped stage, or more pictures in a stage, waits for your yes. The plan shows each stage's screens as pictures.
- **Start from what you already have.** A new game takes design documents (md, txt or html), up to 40 pictures, or a whole folder. The AI reads your main document to its end. If you give a picture the game should look like, planning takes the look from it and makes no style samples.
- **Screens built from their picture.** In 2D Phaser games, the AI can cut a picture of a screen into parts and build the screen from them, so it starts out looking like the picture. Checks in web and Godot games compare a screen with its picture and name what is missing or out of shape.
- **Isometric places.** Towns, rooms and wild areas are laid out in map files with `pixo game map`. It checks that everything can be reached and draws the place before any art is made. It works in Godot and web games.
- **Free fonts for games.** The AI can add one of 50 free Chinese and English fonts to your game with its licence, without an approval box. You need to be signed in to OpenPixo.
- **Checks closer to real play.** The AI can play a whole round of a Godot game in seconds, as it already could with web games. Checks also point out what players would notice, such as a window cut off on a laptop or a download that is larger than it needs to be, and a button asks the AI to fix it.
- **You know when it is your turn.** OpenPixo tells you when a build waits for you or ends, in any game and on any page. Queued messages wait while the AI needs an answer, and after a turn that was stopped or failed.
- **Codex.** OpenPixo no longer turns off Fast mode in your own Codex settings, and Regular now means regular speed. A chat goes on when the Codex app has it open too. Finished pictures are kept when Codex stalls, and a used-up plan says so.
- **Shorter instructions.** Codex, Claude Code and Antigravity now work from a shorter set of rules, and can hand pictures and testing to a helper.
- **Fixes.** A game keeps its best scores and settings between runs. Stop also ends pictures made with your own API key, recipes and videos rendered on your computer. An AI that works silently is no longer stopped as stuck. Undo works in games that contain a file named `nul`. An exported web game also plays from a subfolder. A window that turned blank comes back by itself. Turns and undo points start faster.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **可以修改的计划。** 批准后的计划会成为游戏里的一个文件 `openpixo-plan.md`。AI 每次动手前先读它，做完一个阶段会写下结果。想改计划，可以在对话里说，也可以自己改文件。增加或去掉阶段、给某个阶段加图片，都要等你同意。计划里会直接显示每个阶段的画面图。
- **从已有的资料开始。** 新建游戏可以加入设计文档（md、txt、html）、最多 40 张图片，或者整个文件夹。AI 会把主要文档读完。如果你给了一张图，希望游戏就是这个样子，规划会直接按它定画风，不再另做样图。
- **照着图搭画面。** 做 2D Phaser 游戏时，AI 可以把一张画面图拆成部件，再用这些部件搭出画面，一开始就和图一样。网页和 Godot 游戏的检查会把画面和图对照，指出缺了什么、哪里变形。
- **等距视角的场景。** 城镇、房间和野外用 `pixo game map` 写成地图文件。它会检查每个地方都走得到，并在画素材之前先画出场景。Godot 和网页游戏都能用。
- **免费游戏字体。** AI 可以把 50 个免费中英文字体中的任何一个连同许可证加进游戏，不会弹出批准框。需要登录 OpenPixo 账号。
- **更接近真人游玩的检查。** AI 现在也能在几秒内玩完 Godot 游戏的一整局，和网页游戏一样。检查还会指出玩家会注意到的问题，比如窗口在笔记本上显示不全、下载体积过大，点一下按钮就能让 AI 去修。
- **轮到你时会告诉你。** 制作停下来等你，或者已经结束时，不管你在哪个游戏、哪个页面都会收到通知。AI 等你回答时，以及任务被停止或失败后，排队的消息会先等着。
- **Codex。** OpenPixo 不再关掉你自己 Codex 设置里的快速模式，选“常规”就是常规速度。Codex 应用同时开着同一个对话时，也能继续。Codex 卡住时会保留已经画好的图片，额度用完会直接说明。
- **更短的说明。** Codex、Claude Code 和 Antigravity 改用更短的一套规则，也可以把画图和测试交给助手去做。
- **修复。** 游戏的最高分和设置在两次运行之间会保留。按停止会同时结束用自己 API 密钥画的图片、配方和本机渲染的视频。安静工作的 AI 不再被当成卡住而停掉。游戏里有名为 `nul` 的文件时也能撤销。导出的网页游戏放在子文件夹里也能玩。变成空白的窗口会自己恢复。任务和撤销点启动更快。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.1.3

- **Plans that get finished.** While planning, the AI can read OpenPixo's design and art guides again, and it looks at your style samples before it shows them to you. On Auto with OpenPixo credits, a plan carries on with DeepSeek V4.1 Flash when the stronger model is unavailable, instead of stopping after you confirm the engine. Planning works again with a Claude Code installed through npm.
- **Games with a beginning and an end.** Plans now include the parts every finished game needs: a title screen, the controls on screen, pause, volume and an ending. In the last stage the AI plays the game from the title through a second round. It can play a whole round of a web game in seconds with `pixo game playtest --fast`.
- **No extra installs for web games.** OpenPixo no longer asks you to install pnpm for Phaser or Three.js games and uses its built-in npm. When a game can't start, the message names what is missing. Unity editors installed through Unity Hub are found again.
- **Pay once.** When the answer to a paid step gets lost, pressing the button again asks about the same order and does not charge you twice. Moving characters say which engines they play in before you pay. Redeeming a code no longer shows an error after the credits were added.
- **Settings that stay put.** Changing one setting no longer undoes another, and saved API keys are kept when settings can't be read. A notice tells you when a change is not saved yet.
- **The AI stays inside its own game.** An agent can't approve its own permission prompts, write into your chats, or change files in another game or before you approve the plan.
- **Fixes.** A run that stops early says so and offers to continue. Runs on your own API key pick up again after a lost connection or a reload. Editing an earlier message keeps files that another conversation changed. Codex pictures no longer leave large files in your Codex folder, and Codex shows its current models on a busy PC. Exporting and publishing name the files that stop them. The preview opens games whose start script does something before the server, and Cocos Creator 2 projects are recognised again.
- **Usage data.** The installed app now follows your answer about sharing usage data. It asks if you have not answered yet, and sends nothing unless you agree. You can change this in Settings.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **计划能顺利做完。** 规划时，AI 又能读到 OpenPixo 的设计和美术指南，画风样图也会自己先看过再给你看。使用 OpenPixo 积分和自动模式时，如果较强的模型暂时不可用，会改用 DeepSeek V4.1 Flash 把计划写完，不再停在确认引擎之后。用 npm 安装的 Claude Code 又可以做规划了。
- **游戏有头有尾。** 计划会写明每个完整游戏都需要的部分：标题画面、屏幕上的操作说明、暂停、音量和结局。最后一个阶段，AI 会从标题一直玩到第二局。用 `pixo game playtest --fast`，网页游戏的一整局几秒就能试玩完。
- **做网页游戏不用另装工具。** 做 Phaser 或 Three.js 游戏时，OpenPixo 不再让你安装 pnpm，会直接用自带的 npm。游戏打不开时，提示会写明缺了什么。通过 Unity Hub 安装的 Unity 编辑器又能找到了。
- **只付一次。** 付费操作没收到回应时，再按一次按钮问的是同一笔订单，不会重复扣款。动态角色会在付款前写明能用在哪些引擎里。兑换码到账后不再显示错误。
- **设置不会丢。** 改一项设置不会再撤销另一项，读不到设置时也会保留已保存的 API 密钥。有改动还没保存时，会有提示告诉你。
- **AI 只能动自己的游戏。** AI 不能批准自己的权限请求，不能往你的对话里写内容，也不能修改别的游戏，或在你批准计划之前改文件。
- **修复。** 提前停下的任务会说明原因，并可以继续。使用自己 API 密钥的任务，断线或刷新后可以接着显示。修改之前的消息时，会保留其他对话改过的文件。Codex 画图不再在 Codex 文件夹里留下大文件，电脑繁忙时也能显示 Codex 当前的模型。导出和发布被拦下时，会列出是哪些文件。启动脚本会先做别的事再开服务器的游戏，现在可以预览。Cocos Creator 2 项目又能识别了。
- **使用数据。** 安装版现在会按你的选择决定是否分享使用数据。还没回答过的话会问你，你不同意就什么都不发送。可以在设置里更改。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.1.2

- **New game on one page.** Your idea, game details, look, engine and scope now sit on a single page. Pick one look, or several to compare, and planning makes a sample of your own game in each. The 17 style pictures are redrawn as in-game screens of the same hero, so you compare the style and not the scene.
- **Plans that fit your game.** A plan can have 1 to 12 stages, whatever number you ask for, and can be up to 16,000 characters long. When a plan can't be approved yet, the plan bar says why.
- **Undo one run at a time.** When several conversations work on the same game at once, undoing a run takes back only that run's changes. OpenPixo warns you when another conversation is already working on the game, and names any file both of them changed before you confirm.
- **Screens closer to their target picture.** The AI breaks each target picture into layers before building it, instead of reusing one backdrop and one panel everywhere. New built-in skills cover turn-based rules and game feel, and each game can set its own strength, layout and look. The unused agent-browser and prototype-spike skills are gone; projects that installed them keep their copy.
- **Faster pages.** Home, Generate, Workshop and the new game page share what they have already loaded, so going back to a page shows it right away.
- **Fixes.** Codex can read your project while planning. A finished Codex picture is kept when Windows is still using its folder, and leftover coloured bars around some pictures are cut off. The game view replaces an old check result with the newer one. Antigravity games offer the next stage again when a stage ends. `pixo game verify` can wait for a game to get past its intro before the screenshot.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **一页新建游戏。** 点子、游戏细节、画风、引擎和规模都放在同一页。可以只选一种画风，也可以选几种来比较，规划时会用每种画风各做一张你自己游戏的样图。17 张画风图都重画成同一个主角的游戏画面，比的是画风，不是场景。
- **计划更合你的游戏。** 计划可以分 1 到 12 个阶段，按你要的数量来，最长 16,000 字符。计划还不能批准时，计划栏会说明原因。
- **只撤销一次任务。** 几个对话同时改同一个游戏时，撤销某次任务只会退回它自己的改动。另一个对话正在改这个游戏时，OpenPixo 会提醒你；两边都改过的文件，会在你确认前列出来。
- **画面更贴近目标图。** AI 会先把每张目标图拆成图层再动手做，不再到处套用同一张背景和同一个面板。新增回合制规则和游戏手感两个内置技能，每个游戏也可以有自己的力度、布局和外观。用不上的 agent-browser 和 prototype-spike 技能已移除，装过的项目会保留自己的那份。
- **页面更快。** 首页、「生成」、「工坊」和新建游戏页共用已经加载过的内容，回到看过的页面会立刻显示。
- **修复。** Codex 规划时可以读取你的项目。Windows 还占用文件夹时，Codex 画好的图片不会再丢，部分图片四周残留的彩色边条也会裁掉。游戏视图会用新的检查结果替换旧的。Antigravity 做完一个阶段后，会再次提供开始下一阶段的入口。`pixo game verify` 可以等游戏开场结束后再截图。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.1.1

- **Free music and sound effects.** Generate has a new Sound library tab. Search OpenPixo's free tracks and effects by kind of game, genre, mood or sound type, listen, and add them to a game. The AI can do the same with `pixo sound`. You need to be signed in to OpenPixo. Usage terms are not published yet, so check openpixo.com/terms before you release a game that uses them.
- **Unity projects.** The AI can create a new Unity project and checks it with the Unity Editor. When Unity's own MCP server is available, runs in that project connect to it.
- **Fewer confirmation boxes outside the desktop app.** Making a new game in a browser asks once for the game, its reference images, setup, Workshop pack, characters and first message. The box says that the first message starts the AI and spends credits, and it now appears above other windows.
- **Fixes.** OpenCode runs no longer fail with "Database is not empty and has no session table". Updates resume after an interrupted install. Portable Godot is found, and new games go in the folder you pick. The running preview refreshes after the AI edits files. Game builds stay inside the game folder. Antigravity keeps OpenPixo's instructions in long conversations. The new game dialog names reference images it left out. A folder picker no longer gets stuck behind a hidden window.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **免费音乐与音效。** 「生成」新增「音效库」。按游戏类型、曲风、情绪或声音类型搜索 OpenPixo 的免费音乐和音效，试听后加入游戏。AI 也能用 `pixo sound` 做同样的事。需要登录 OpenPixo 账号。使用条款尚未发布，发布用到这些文件的游戏前，请先查看 openpixo.com/terms。
- **Unity 项目。** AI 可以新建 Unity 项目，并用 Unity 编辑器检查项目。有 Unity 自带的 MCP 服务器时，这个项目里的任务会连上它。
- **在桌面应用外少弹确认框。** 在浏览器里新建游戏只确认一次，参考图、设置、工坊素材包、角色和第一条消息都包含在内。确认框会说明第一条消息会启动 AI 并消耗积分，并且显示在其他窗口上方。
- **修复。** OpenCode 任务不再因 "Database is not empty and has no session table" 失败。安装中断后可以继续更新。能找到免安装版 Godot，新游戏会建在你选的文件夹里。AI 改完文件后，正在运行的预览会刷新。游戏打包只用游戏文件夹里的文件。Antigravity 在长对话里保留 OpenPixo 的说明。新建游戏对话框会列出没加进去的参考图。文件夹选择框不会再卡在隐藏的窗口后面。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.1.0

- **Plan and build in stages.** Review the exact proposal and chosen concept before the build starts. Game checks distinguish a playable build from one that still needs visual review.
- **Choose what to share.** You can opt in to reuse a game's style reference. If a reference changes, select it again and check the new price. Approving a plan leaves your spending choices unchanged.
- **Recover your work.** If a chat is interrupted, you keep your unsent message. Installation progress includes a cancel action. Project saves preserve independent settings and checkpoints keep a bounded history.
- **Review game files before sharing.** For a static game, choose which files belong in the playable download or published game. Include assets loaded by scripts, such as level data. Keep a separate project backup for editing.
- **Windows and preview changes.** Project previews have stricter permissions. Some local actions now ask for confirmation outside the browser. The Windows installer is unsigned and Windows may show “Unknown publisher.”

- **分阶段规划与制作。** 开工前查看并确认具体方案和选中的概念图。游戏检查会区分已经可以运行的版本和仍需核对画面的版本。
- **自行决定分享哪些图片。** 可主动开启游戏画风参考图复用。图片发生变化后，需重新选择并核对新报价。批准方案不会改变美术消费设置。
- **继续之前的工作。** 对话中断时保留草稿。安装过程中可以查看进度或取消。保存项目时会保留其他设置，检查点只保留近期历史。
- **分享前核对文件。** 静态游戏可以选择打包和发布的文件。请包含脚本动态加载的关卡数据等资源，并另存项目备份以便继续编辑。
- **Windows 和预览。** 收紧了项目预览权限。部分本地操作需要在浏览器外确认。Windows 安装包未签名，系统可能显示“未知发布者”。

## OpenPixo 1.0.18

- **Tools (工具): start from a picture you already have.** A new Tools page sits beside Generate. Drop in a picture and pick what it becomes: 8-direction or side-view walk, idle and attack sheets, a turnaround, a 3D model, or a quick fix such as trimming, cutting out or turning it into pixel art. Each tool shows a finished example and its real price, and every paid step waits for your own click. Moving characters (动态角色) now live under Tools too, with makers that start from an upload. Also from the CLI: `pixo recipe list --tools`.
- **One image viewer everywhere.** Pictures in chat, Generate and your files open in the same near-full-screen viewer, with a ruler (M), colour-channel and transparency views (C), flip and rotate previews (H, V, R), and a bar to send the picture back to the AI with an edit request.
- **Game screens that look like a game.** While planning, the AI lists the screens each stage adds, and any screen your style reference doesn't show gets its own layout picture before it is built. Screenshots can be checked side by side against that picture with `pixo game verify --screenshot --compare <image>`, so inventory and shop screens stop coming out like web pages.
- **3D props in the Workshop.** Two anime toon-shaded 3D packs, **Anime Town Square** (24 models) and **Anime Near-Future Street** (13), are free for a limited time, and Workshop packs can now carry `.glb` models.
- **Fixes.** The pixel-art tool keeps small bright colours, so a red scarf no longer turns brown. A price you confirm buys only what it was shown for: picking another picture, result or setting asks for a new price. Games publish up to your plan's own size limit instead of a fixed 200 MB. A game message sent again after a lost answer arrives only once. Imported games with large ignored build files keep undo. Window buttons stay readable over the dark pages.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **工具：从你已有的图片开始。** 「生成」旁新增「工具」页。放进一张图片，选它要变成什么：8 方向或横版的行走、待机、攻击序列图，转面图，3D 模型，或裁边、抠图、转像素画之类的快速处理。每个工具都先展示成品示例和真实价格，每一步付费操作都要你亲自点。动态角色也搬进了「工具」，从上传图片开始做。命令行也能用：`pixo recipe list --tools`。
- **处处同一个看图器。** 对话、「生成」和文件里的图片都用同一个接近全屏的看图器：标尺（M）、颜色通道和透明度查看（C）、翻转与旋转预览（H、V、R），还能把图片连同修改要求发回给 AI。
- **游戏画面更像游戏。** 规划时 AI 会列出每个阶段新增的画面，风格参考图里没有的画面，先画一张布局图再动手做。截图可以和这张图并排对照检查（`pixo game verify --screenshot --compare <图片>`），背包、商店这类画面不再做成网页的样子。
- **工坊新增 3D 道具。** 两套 3渲2 动漫风 3D 道具包 **动漫小镇广场**（24 个模型）和 **近未来街道**（13 个）限时免费，工坊素材包现在也能带 `.glb` 模型。
- **修复。** 像素画工具会保留小块鲜艳的颜色，红围巾不会再变成棕色。确认的价格只买当时报价的那一次：换了图片、结果或设置都会重新报价。发布游戏的大小上限按你的套餐来，不再固定 200 MB。没收到回应而重发的游戏消息只会送达一次。文件夹里有大的已忽略构建文件的导入游戏，撤销功能不会再失效。深色页面上的窗口按钮看得清了。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.17

- **Full-body moving characters and Living CG.** Moving characters can now be made full-body (320 credits) as well as bust (250). **Living CG** brings a finished illustration to life without changing its pose — blinking, breathing, hair in the breeze and scene parallax — for 90 credits, plus 15 to remove a dialogue box or HUD first. Both also work from `pixo motion`.
- **A one-screen new-game launcher.** Starting a game now fits on one screen with simpler engine descriptions and a searchable starter-asset bar, and a Workshop pack can go straight into a new game.
- **Pick the screen size for game checks.** Screenshots and playtests of web games can use 1280×720, 1920×1080, 1600×900 or the phone sizes 540×960 and 390×844, from the game toolbar or `--viewport` on `pixo game verify` and `pixo game playtest`, so portrait and mobile games are checked at their real size.
- **Optional gameplay twists while planning.** The gameplay step can offer up to three optional twists on your own idea; only what you pick goes into the plan.
- **Smoother chat.** The mouse wheel scrolls the chat during a run instead of getting stuck in command output boxes, and the view no longer jumps when finished steps fold at the bottom. A command the AI stopped itself shows as "Stopped", not "Failed", and question forms written in another format now render.
- **Fixes.** Godot games run from the app on Windows show their window again; art credit approval no longer depends on approving the plan; balance checks use a quick rules simulation instead of long real-time replays; cancelling the new-game launcher keeps your idea selected so pasting it again replaces it; and retyping the default game folder no longer asks you to confirm it again.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **全身动态角色与动态 CG。** 动态角色现在除了半身（250 积分），还能做全身（320 积分）。**动态 CG** 让一张成品插画动起来，保持原姿势和构图——眨眼、呼吸、发丝飘动和场景视差——90 积分，先去掉对话框或界面再加 15 积分。命令行 `pixo motion` 也能用。
- **一屏新建游戏。** 新建游戏现在一屏完成，引擎介绍更好懂，起始素材收进可搜索的一栏，工坊素材包也能直接放进新游戏。
- **检查游戏时可选画面尺寸。** 网页游戏的截图和试玩可选 1280×720、1920×1080、1600×900 或手机尺寸 540×960、390×844（在游戏工具栏选，或给 `pixo game verify`、`pixo game playtest` 加 `--viewport`），竖屏和手机游戏按真实尺寸检查。
- **规划时可选玩法变化。** 玩法这一步会就你的点子给出最多三个可选的玩法变化，只有你选的才会写进计划。
- **对话更顺。** AI 运行时滚轮能正常滚动对话，不会卡在命令输出框里；底部已完成的步骤折叠时画面不再跳动。AI 自己停掉的命令显示「已停止」而不是「失败」，换了写法的问题表单也能正常显示。
- **修复。** 在 Windows 上从应用运行 Godot 游戏又能看到窗口了；美术积分的批准不再和计划批准绑在一起；平衡检查改用快速的规则模拟，不再长时间实时回放；取消新建游戏时保留并选中你的点子，再粘贴会直接替换；重新输入默认游戏文件夹不会再要求确认。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.16

- **Moving characters in Story templates and published web games.** Both **Story** starter templates (Phaser 3 and Godot 4) now play Pixo Motion (`.pxmo`) characters out of the box — with mood changes, lip-sync while dialogue types out, and adjustable typing speeds in Godot — and web games that include `.pxmo` characters or installed Workshop packs publish cleanly to `superpixo.com`.
- **Three.js 3D skill and upgraded starter templates.** A new built-in **Three.js Game Development** skill guides the AI on lighting, tone mapping, 3D model loading, delta-time movement and memory cleanup, alongside upgraded **Three.js**, **Phaser 3** and **Godot 4** starter templates with live parameter tuning (`tuning.json`) and scene setup defaults.
- **Sharper built-in skills and lighter planning.** All 33 built-in game skills have been refined so the AI discovers installed Workshop packs, chooses style references cleanly on the first retry, wires online leaderboards and cloud saves accurately, and loads only planning skills while planning a new game.
- **Workshop.** The **City Night** visual-novel UI kit now includes 176 pieces (adding a clean menu window and title divider), and `pixo store install` automatically uses the current game during AI runs.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **剧情模板原生支持动态角色，网页发布直接可用。** Phaser 3 与 Godot 4 两套「剧情」模板现已原生支持播放 Pixo Motion（`.pxmo`）动态角色——支持随台词切换表情、打字口型同步以及在 Godot 检查器里调节打字速度；包含 `.pxmo` 动态角色或已安装工坊素材包的网页游戏也能直接发布到 `superpixo.com`。
- **新增 Three.js 3D 游戏技能并升级起始模板。** 新增内置 **Three.js 游戏开发**技能，指导 AI 处理灯光、色调映射、3D 模型加载、帧率无关移动与显存释放；同时升级 **Three.js**、**Phaser 3** 与 **Godot 4** 起始模板，补齐实时调参（`tuning.json`）与默认场景配置。
- **全面打磨内置技能，规划阶段更轻快。** 全部 33 个内置游戏技能已更新：AI 能自动发现已安装的工坊素材包、顺畅处理风格参考图选择、准确接入在线排行榜与云存档，并在新游戏规划阶段只加载规划所需技能。
- **工坊。** **夜城心事**视觉小说界面包更新至 176 件（新增无边框菜单底板与标题分割线），且 AI 运行期间调用 `pixo store install` 会自动定位当前游戏。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.15

- **One-month plans with Alipay.** Starter, Pro and Max can now be bought with Alipay as a single-month pass — clearly marked as 1 month only, with no month-to-month auto-renewal — giving the month's plan credits plus that plan's game publishing and online limits.
- **Redeem codes.** Enter a promo or course code in **Account & credits** (or `pixo credits redeem`) to add credits to your balance.
- **Workshop: two visual-novel UI kits, premium packs only.** Two full visual-novel UI kits — **City Night** (174 pieces) and **Moonlit Court** (166 pieces) — join **Tiny Kingdoms** in the Workshop, free for a limited time. Smaller filler packs have been retired so the Workshop lists only the premium packs.
- **Moving characters.** You can now make a portrait from a picture alone without writing a description, characters release graphics memory cleanly when closed and pack automatically into Godot exports (`*.pxmo`), and a new moving character is now 250 credits (portraits remain 4 or 7 credits).
- **Plans open on top of your game.** Choosing a plan or setting up an AI during the walkthrough or from **Share** opens **Settings** over your game instead of leaving it.
- **Faster runs and cleaner recipes.** `pixo` commands start faster during AI runs, audio and spritesheet recipes save only finished game-ready files (with `.ogg` and `.flac` playback in the app), Phaser games list 2D and verified recipes first, and built-in game skills use `pixo game verify` and `playtest`.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **支付宝单月套餐通行证。** Starter、Pro、Max 现在支持用支付宝单次购买 1 个月（明确标注只管 1 个月、不自动按月续费），到账当月套餐积分并开通同档游戏发布与在线额度。
- **积分兑换码。** 在「账户与积分」（或命令行 `pixo credits redeem`）输入活动或课程兑换码即可到账积分。
- **工坊：上架两套乙女视觉小说界面包，只留精品包。** 两套完整视觉小说界面包——**夜城心事**（174 件）与 **月庭夜读**（166 件）加入工坊，限时免费，与 **Tiny Kingdoms** 一起在售；旧的普通小包已下架，工坊只保留精品素材包。
- **动态角色。** 现在只给一张图片、不写文字描述也能生成肖像；角色关闭时会干净释放显存，Godot 导出会自动打进 `*.pxmo` 文件；新做一个动态角色调整为 250 积分（肖像仍为 4 或 7 积分）。
- **选套餐不再离开当前游戏。** 在新手引导或「分享」里点选套餐、配置 AI 时，设置窗口会直接开在游戏上方，不会关掉正在看的游戏。
- **AI 运行更快、配方产物更干净。** AI 调用 `pixo` 命令启动更快；音频和序列帧配方只保留最终能直接进游戏的文件（应用内支持播放 `.ogg` 和 `.flac`）；Phaser 游戏优先排 2D 和已验证配方；内置技能统一改用 `pixo game verify` 和 `playtest`。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.14

- **Moving characters show in the app.** The installed app said "This character cannot be shown here" for every moving character; the viewer now plays them, with moods, talking, pose and the pictures you take of them. Characters you already made are unchanged and need nothing redone.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **动态角色能在应用里显示了。** 之前安装版对每个动态角色都显示「这里无法显示这个角色」；现在查看器能正常播放，表情、说话、姿势和截图都能用。已经做好的角色不受影响，不用重做。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.13

- **Fix up generated art in place.** Results in **Generate** now have free tools: remove a flat background, trim, cut colours, turn art into pixel art, or scale it up 2-4x, with no AI and no credits. **AI cutout** lifts a character off a busy background for 1 credit, with the price shown before you confirm.
- **Free asset packs.** The asset packs in the Workshop are free. Their covers and previews now show the real pieces in each pack, and **Add to game** puts a pack into the game you pick.
- **Tiny Kingdoms**, the first Premium pack, is in the Workshop.
- **Antigravity** joins Codex, Claude Code and OpenCode as an AI you can use with your own account.
- **Godot is found where Windows users keep it**: an unpacked download, Steam, Scoop or winget, even when it is not on PATH. Picking Godot's own program folder no longer imports it as a game.
- Buying a pack only buys it; you then choose which game to add it to, and when adding fails the page says why.
- A reply that ends with an art card waits for your answer instead of offering to continue without it.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **生成的图可以直接修。** 「生成」里的结果多了免费工具：去掉纯色背景、裁掉空白、减少颜色、转成像素画、放大 2–4 倍，不用 AI，也不花积分。「智能抠图」能把角色从复杂背景里抠出来，1 积分，确认前会显示价格。
- **素材包免费。** 工坊里的素材包现在免费。封面和预览换成了包里真实的素材，「添加到游戏」会把素材包放进你选的游戏。
- 工坊上架了第一个精品素材包 **Tiny Kingdoms**。
- **新增 Antigravity**，和 Codex、Claude Code、OpenCode 一样，可以用你自己的账号来用。
- **能找到 Windows 用户常放 Godot 的位置**：解压的下载包、Steam、Scoop、winget，没加到 PATH 也行。选到 Godot 自己的程序文件夹时，不会再被当成游戏导入。
- 买素材包只是买下，之后再选放进哪个游戏；添加失败时，页面会说明原因。
- AI 的回复以美术卡结尾时，会等你回答，不会再提示「继续剩下的任务」。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.12

- **Moving characters.** A new **Moving character** page: describe a character or give a picture, see its portrait first, and order a 2D character that turns its head, blinks, talks and changes mood. It comes as one Pixo Motion file with players for Godot, Phaser and web games, and the AI can put it into your game for you. A character costs 150 credits and a portrait 4 or 7, with the price shown before you confirm.
- **A first game that plays right away.** After you sign in, OpenPixo asks one question and opens a finished sample game with a four-step walkthrough: play it, tune it, ask the AI for a change, then make your own. The first two steps need no AI and no credits, and the sample starts before its packages are installed. Paying comes later, when you ask the AI for something.
- **Spending waits for you.** While the AI is working, anything that would spend credits outside its approved art budget asks you first in a window of the app.
- **Paid art is kept.** A recipe you cancel or that is interrupted by a restart after it was paid for now finishes and keeps its file instead of losing it.
- **Updates that keep working.** The Windows updater no longer gets stuck on files Explorer or an antivirus leaves behind, or on a stalled download.
- Tuning a setting works on a computer without Git.
- Games install, start, verify and playtest without pnpm, and the asset list follows a game to a new folder.
- An AI run's helper programs end with the run on Windows.
- Closing Settings goes back to where you opened it, and the Enter that picks a Chinese or Japanese input candidate no longer saves or renames things.
- A faster start on Windows.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **动态角色。** 新的「动态角色」页：写一句话描述角色或给一张图，先看肖像，再下单做一个会转头、眨眼、说话、换表情的 2D 角色。交付为一个 Pixo Motion 文件，附带 Godot、Phaser 和网页游戏用的播放器，AI 也能直接帮你放进游戏。一个角色 150 积分，一张肖像 4 或 7 积分，确认前会显示价格。
- **第一个游戏打开就能玩。** 登录后，OpenPixo 只问一个问题，然后打开一个做好的示例游戏，带四步引导：先玩，再调参数，再让 AI 改一处，最后做你自己的。前两步不需要 AI，也不花积分；示例游戏在安装依赖之前就能开始玩。付费放到你让 AI 做事的时候。
- **花积分先问你。** AI 干活时，任何超出已批准美术预算的花费，都会先在应用窗口里问你。
- **付过的素材不会丢。** 已经付费的配方，即使你取消或应用重启，也会做完并保留文件。
- **更新不再卡住。** Windows 更新不会再因为资源管理器或杀毒软件留下的文件、或下载停滞而卡住。
- 没有装 Git 的电脑也能调参数。
- 没有 pnpm 也能安装、启动、检查和试玩游戏；游戏换了文件夹，素材列表会跟着走。
- Windows 上，AI 运行时启动的辅助程序会随运行一起结束。
- 关闭设置会回到你打开它的页面；用中文或日文输入法选词时按的回车，不会再误保存或误改名。
- Windows 上启动更快。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.11

- **Steady chat while the AI works.** The chat no longer jumps when a finished step folds while you are reading further up, and you can drag the scrollbar while a reply is being written.
- **Tencent Hy4 Flash** joins the models you can use with credits. Like the others, it looks at screenshots and art through OpenPixo's image viewer.
- **Cloud skills and tools.** With OpenPixo's models, the AI can now use skills and small tools that OpenPixo keeps up to date in the cloud, without an app update. The first is the image viewer; skills will appear in **Settings → Skills** as they are added. Your own skills are unchanged and win when the names match. `pixo cloud-skills` and `pixo tool` do the same from the command line.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **AI 干活时对话不再乱跳。** 往上翻看时，完成的步骤折叠起来不会再让页面跳动；AI 正在回复时也可以拖动滚动条。
- **新增腾讯 Hy4 Flash**，可以用积分使用。和其他模型一样，它通过 OpenPixo 的看图工具查看截图和美术。
- **云端技能和工具。** 使用 OpenPixo 的模型时，AI 可以使用 OpenPixo 在云端维护的技能和小工具，不用更新应用。目前第一个是看图工具；以后新增的技能会出现在「设置 → 技能」里。你自己的技能不受影响，同名时优先用你的。命令行里对应 `pixo cloud-skills` 和 `pixo tool`。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.10

- **Style samples that look like real games.** While planning, the art step draws key screens with a lit play area, a quieter background and detail where it matters, and you can ask for as many rounds of samples as you need.
- **Side-scroller animation.** Walk, idle and attack animations for games seen from the side, made from one picture of your character. The AI now knows these animations can be made with credits instead of saying it can't.
- **Two story starters.** New Godot and Phaser visual novels that already play, ready to rewrite into your own story.
- **Steer a running Codex turn.** 「引导对话」 now puts your message into the turn Codex is working on, and it keeps going. Where the AI can't take a message mid-turn, the button says **Stop and send** and asks first.
- **Fewer interruptions with Codex.** Godot checks and playtests no longer ask for approval each time, and each new turn in a long Codex conversation starts about a minute sooner. OpenPixo's Codex conversations now also show in your own Codex app's thread list.
- **Busy model, calm message.** When the AI provider is overloaded, OpenPixo retries a few times by itself. If it still can't connect, it says your work is saved and offers **Continue**.
- **Art you approved is not asked for twice.** If a turn could not make all the art you approved, the rest carries over to the next turn.
- **Steadier credits art.** A reference picture whose upload failed once now heals on the next try, and a short cloud hiccup is retried before anything is charged.
- Pictures the AI puts in its reply show in the chat.
- Version history stays fast in large game folders, and builds, engine caches and very large files are left out of it.
- A signed-in Codex is no longer missed on a slow check, so you are not asked to pay for art Codex can draw.
- Chinese folder names from the folder picker stay intact, and a folder OpenPixo can't use says why.
- A calmer, more consistent look across the app.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **画风样图更像真正的游戏。** 规划时的画风步骤会画出主画面：游玩区域有光，背景退后，细节放在该有的地方；样图想重画几轮都可以。
- **横版动画。** 横版游戏可以用一张角色图做出行走、待机和攻击动画。AI 现在知道这些动画能用积分生成，不会再说做不了。
- **两个剧情游戏模板。** 新增 Godot 和 Phaser 视觉小说模板，打开就能玩，可以直接改成你自己的故事。
- **引导正在运行的 Codex。** 「引导对话」现在会把你的消息送进 Codex 正在做的这一轮，它会接着做。AI 不能中途接收消息时，按钮显示「停止并发送」，并先问你一次。
- **用 Codex 时打断更少。** Godot 检查和试玩不再每次都要你批准；长对话里每一轮新开始大约快一分钟。OpenPixo 的 Codex 对话现在也会出现在你自己的 Codex 应用的对话列表里。
- **模型繁忙时说清楚。** AI 服务商太忙时，OpenPixo 会自己重试几次；仍然连不上时，会告诉你已经做好的部分都保留着，并给出「继续」。
- **批准过的美术不会再问一次。** 如果这一轮没能做完你批准的美术，剩下的额度会留给下一轮。
- **积分生图更稳。** 参考图上传失败过一次后，下次会自动修好；云端短暂出错时，会在扣费前先自动重试。
- AI 在回复里放的图片会显示在对话中。
- 大型游戏文件夹里的版本记录保持流畅，打包输出、引擎缓存和超大文件不再记录进去。
- 已登录的 Codex 不会因为检查慢而被漏掉，不会再让你为 Codex 能免费画的图付费。
- 用文件夹选择器选的中文文件夹名不再出错；OpenPixo 用不了某个文件夹时会说明原因。
- 整个应用的界面更安静、更一致。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.9

- **A clearer first screen.** Two ways in, each saying what it costs: **OpenPixo credits** (recommended, nothing to install, sign in inside) or **your own AI accounts**, which now says plainly it is not free and needs a terminal. Unless Codex or Claude Code is already signed in on your computer, a short check asks for a paid AI account and a terminal before setup starts, with a way back to credits.
- **See prices before you sign in.** A pricing page shows every plan and credit pack: what size of game each plan is for, the price in dollars with an estimate in your own currency, the bonus credits a plan gives over packs, about how many images, sound effects and 3D models that buys, how many games you can share, and the AI models you can use. Choose one and sign in; the plan screen opens on it.
- Card, Apple Pay and Google Pay are shown for plans, and Alipay for credit packs. Paying with Alipay? The monthly plans point you to credit packs.
- Prices show a plain "$" instead of "US$".
- Codex image jobs run on the Codex model you picked.
- Installing a game's packages keeps package caches and stores out of the game folder, its version history and the file list.
- Images made by the AI's batch scripts count in the chat as they finish.
- A first-time user's new game uses only the app's language, and the first-run screens say plainly when Codex's model is not on your ChatGPT plan.
- OpenPixo is now licensed under the Functional Source License 1.1, which becomes Apache-2.0 two years after each release. Versions up to 1.0.8 stay Apache-2.0, and skills, plugins and templates stay Apache-2.0 because they go into your games.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- **首屏更清楚。** 两条路，各自写明花费：**OpenPixo 积分**（推荐，不用安装，直接登录）或**使用你自己的 AI 账号**，现在直接说明这条路并不免费，还需要用到终端。除非你的电脑上已经登录了 Codex 或 Claude Code，开始设置前会先简单确认你有付费 AI 账号、会用终端，也可以随时改用积分。
- **登录前就能看价格。** 价格页列出所有套餐和积分包：每个套餐适合做多大的游戏，美元价格和你所在地货币的估算，套餐比积分包多送的积分，大约能生成多少张图、多少个音效和 3D 模型，能分享多少个游戏，以及可以使用的 AI 模型。选好后登录，套餐页会直接选中它。
- 套餐显示银行卡、Apple Pay 和 Google Pay，积分包另外支持支付宝。想用支付宝时，按月订阅会提示你改买积分包。
- 价格显示为 "$"，不再写 "US$"。
- Codex 生图使用你选择的 Codex 模型。
- 安装游戏依赖时，包缓存和包仓库不再放进游戏文件夹、版本历史和文件列表。
- AI 用批量脚本生成的图片，每完成一张就会在对话里计数。
- 新手的新游戏只使用应用的语言；当 Codex 的模型不在你的 ChatGPT 套餐里时，首次使用页面会直接说明。
- OpenPixo 改用 Functional Source License 1.1 授权，每个版本发布两年后转为 Apache-2.0。1.0.8 及更早的版本仍是 Apache-2.0；技能、插件和模板仍是 Apache-2.0，因为它们会进到你的游戏里。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.8

- **Game hub** in the left bar, after the Workshop: every game you shared in one place, how often it was played this month, and who played together. Copy the link, play it, or open the game from its card; the monthly limit for playing together, the link and **Stop sharing** sit under **Settings**. Links whose project you deleted, or that you published from another computer, show here too, so you can free their slot. `pixo publish list` shows the same.
- Multiplayer rooms hold up to 20 players instead of 8. Testing two windows on your computer with `pixo rooms test` allows 20 as well.
- **New game** on My games opens the same game setup as the button in the sidebar.
- The AI picks focused design guides (sub-skills) for jobs like level pacing or enemy design, and the chat names them as "skill › sub-skill".
- An art style preset never brings its own look into a game that already has one, and walk and idle animations take the character's look from your picture.
- The Phaser starter game fills a 1280×720 window.
- A new game that has not been planned yet says in its empty chat that planning comes first, and the game area says the game is starting instead of "not running".
- Usage counts you agreed to share are now actually sent; 1.0.7 left them off.
- Fixes: the narrow chat box shows icons instead of one-letter labels, Settings says an AI needs sign-in as the first-run screens do, the first-run model picker names the default in your language, and the app no longer checks the game's run status every 1.5 seconds while nothing runs.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 左侧栏工坊后面新增「游戏管理」：你分享出去的游戏都在这里，能看到这个月被玩了多少次、有没有人一起玩。在卡片上可以复制链接、去玩一下或打开游戏；联机每月最多花多少积分、游戏链接和「停止分享」放在「设置」里。项目已经删掉、或在另一台电脑上发布的链接也会显示，方便你停止分享、腾出名额。`pixo publish list` 显示同样的内容。
- 联机房间最多可以 20 人，原来是 8 人。用 `pixo rooms test` 在本机开两个窗口测试时也一样是 20 人。
- 「我的游戏」里的「新建游戏」现在打开和侧栏按钮一样的游戏设置。
- AI 会为关卡节奏、敌人设计这类具体工作挑选更聚焦的设计指南（子技能），对话里显示为「技能 › 子技能」。
- 画风预设不会把自己的画风带进已经定好画风的游戏；行走和待机动画按你的图片里角色的样子来做。
- Phaser 起步游戏按 1280×720 的窗口来画。
- 还没规划的新游戏，空对话里会说明要先规划；游戏区域在启动时显示「正在启动」，不再显示「没有运行」。
- 你同意分享的统计计数现在会真正发送；1.0.7 里它没有打开。
- 修复：窄的输入框显示图标而不是单个字母，设置里和首次使用一样说明 AI 需要登录，首次使用的模型选择用你的语言写默认项，没有游戏在运行时不再每 1.5 秒查询一次运行状态。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.7

- Build each stage of a new game in a fresh conversation: approve the plan with **Approve and start in a new conversation**, or continue the next stage from the line under a stage reply. The new conversation keeps the plan and the project notes and sends far less each turn.
- `/compact` in the chat summarizes a long conversation, so later turns send less.
- Image viewer: zoom with the wheel, Fit and 1:1, sharp pixels above 100%, a pixel grid, the colour under the pointer (click to copy), and the arrow keys step through the images in the folder.
- With credits, the AI says what it is doing while it works, stops after 50 steps in one turn to report where it got to (type "continue" to go on), and runs noticeably faster.
- Routine steps (reading files, searching, running commands) fold into one line that says what they added up to.
- An art style preset is a starting point: once you pick a style reference or describe the look, new images follow you instead of the preset.
- Character turnarounds, icon sets, parallax layers and nine-slice panels come out with a real transparent background, not a painted magenta one.
- Usage data is off until you choose to share it. If you share, OpenPixo sends anonymous counts to its own server; your prompts, conversations, code, images and game files are never sent. PostHog is no longer used.
- Fixes: a chat that kept showing "running" after the run had ended, Godot checks failing on the .NET SDK message, the folder picker without a Documents folder, the approval chip running under the send button, and the daemon running out of memory or stopping itself on Windows under heavy load.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 新游戏的每个阶段可以在新对话里做：批准计划时点「批准，并在新对话中开始」，或者在阶段回复下面的那一行继续下一阶段。新对话带着计划和项目笔记，每轮发送的内容少得多。
- 在对话里输入 `/compact` 会把长对话总结成一段，之后每轮发送得更少。
- 图片查看器：滚轮缩放、适合窗口和 1:1、放大后像素保持清晰、像素网格、显示指针下的颜色（点击复制），方向键可以翻看同一文件夹里的图片。
- 用积分时，AI 一边做一边说明在做什么；一轮最多 50 步，到了会停下来说做到哪里（输入“继续”接着做）；速度也明显更快。
- 读文件、搜索、运行命令这类常规步骤会折叠成一行，说明一共做了什么。
- 画风预设只是起点：选了风格参考图或写了画面描述后，新图片按你的要求来，不再套用预设。
- 角色三视图、图标组、视差背景和九宫格面板现在是真正的透明背景，不再是画上去的品红色。
- 统计数据在你同意分享前不会发送。分享后，OpenPixo 只把匿名计数发到自己的服务器；你的提示词、对话、代码、图片和游戏文件都不会发送。不再使用 PostHog。
- 修复：运行已经结束但对话还显示“运行中”、Godot 检查因为 .NET SDK 提示而失败、没有“文档”文件夹时选不了文件夹、批准开关压在发送按钮下面，以及在 Windows 上负载大时 daemon 内存耗尽或把自己停掉。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.6

- 8-direction walk and idle animations: in **Generate**, draw a character's walk sheet (or idle sheet) in all eight directions, check it, then press **8-direction walk animation** (or **8-direction idle animation**) on the result. One short clip animates all eight directions at once, and you get transparent frames and a sprite sheet for your engine, with a looping preview of every direction. Characters with a sword on one side or a bag on the other come out right in every direction. With credits, one animation costs 10 credits.
- Right-click menus: on images, sounds and files the AI made (open, copy, save, attach, show in Explorer), on conversations (rename, fork, mark as unread, delete) and on projects.
- Switching AI mid-conversation, for example from OpenPixo credits to Codex, keeps the plan, gameplay and style you agreed on.
- Long conversations open faster: they show the latest 10 turns, and **Show earlier** brings back more.
- With credits, the AI looks at screenshots and art through a cheaper image reader, so long runs with many screenshots cost less.
- The AI picks the project skills it needs as it works, instead of loading them from words in your message.
- Codex speed is a Regular / Fast switch beside the reasoning setting, and the image model menu matches the other menus.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 8 方向行走和待机动画：在「生成」里先画角色的行走姿势图（或待机姿势图），8 个方向都画出来，检查一下，再在结果上点「8 方向行走动画」（或「8 方向待机动画」）。一段短片同时让 8 个方向动起来，得到透明帧和给引擎用的精灵图，每个方向都能循环预览。一边挂剑、另一边背包的角色，每个方向也都画得对。用积分时，一次动画 10 积分。
- 右键菜单：AI 做的图片、声音和文件（打开、复制、保存、作为上下文、在资源管理器中显示），对话（重命名、复制一份、标为未读、删除），以及项目。
- 对话中途换 AI（比如从 OpenPixo 积分换成 Codex）时，之前定好的计划、玩法和画风都会带过去。
- 长对话打开更快：只显示最近 10 轮，点「显示更早」再加载。
- 用积分时，AI 通过更便宜的看图模型看截图和美术，截图多的长任务花得更少。
- AI 在工作中按需选用项目技能，不再根据你消息里的字词自动加载。
- Codex 速度改成推理设置旁边的「常规 / 快速」开关；图片模型菜单和其他菜单样式一致。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.5

- A new game is made with you, one step at a time: gameplay, art style, engine, plan, then one stage at a time. Each step waits for your OK. You pick the look from 2–3 sample images, and after each stage the AI tells you how to try it before going on.
- Auto is the new default credits model: Claude Sonnet 5.5 writes a new game's plan, and DeepSeek V4.1 Flash does everything else. You can still pick a model yourself.
- The AI can now see pictures when it uses DeepSeek V4.1 Flash: your screenshots, its own art and how the game looks while it plays it. Set a style reference image, and the AI uses it when it makes new art.
- Art spending: choose **Ask me first** (the AI lists the art it wants to make and waits) or **Spend within budget**.
- Moving characters get real animation frames, and a set of small images is made together at the price of one. **Check animation frames** and **Align animation frames** fix frames that jump or slide.
- **Generate** has its own place in the left bar, next to the Workshop: make images, sound effects, voice, music and 3D models for any of your games, or before you have one, then save the results into a game. Presets show what they make as pictures, styles are picked from pictures, and recipes can now use your credits at a price you see first. Images come in eight shapes (21:9 included) at 1K, 2K or 4K, up to 8 at a time; a larger size costs a little more.
- **Export playable game** saves a web game as one HTML file that plays offline. Double-click it or send it to a friend.
- Pixel-art games stay sharp and their text stays readable.
- OpenPixo starts faster on Windows, and the update button no longer covers the window buttons.
- Fixes for long Codex conversations, slow Codex sign-in checks, games that would not build or playtest, and faster switching between conversations.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 新游戏和你一起一步步做：玩法、画风、引擎、计划，然后一次做一个阶段，每一步都等你同意。画风从 2–3 张样图里挑；每个阶段做完，AI 会告诉你怎么试玩，再继续。
- 新的默认积分模型「自动」：新游戏的计划由 Claude Sonnet 5.5 来写，其余交给 DeepSeek V4.1 Flash。你仍然可以自己选模型。
- 用 DeepSeek V4.1 Flash 时 AI 能看图了：你的截图、它自己做的美术、试玩时游戏的样子。设一张风格参考图，AI 做新美术时会参考它。
- 做素材怎么花积分：选「先问我」（AI 先列出要做的素材，等你同意），或「在预算内直接做」。
- 会动的角色有真正的动画帧；同一画风的一组小图一起做，只花一张图的钱。「检查动画帧」和「对齐动画帧」能修好跳动、滑步的帧。
- 「生成」在左侧栏有了自己的位置，就在工坊旁边：为任意一个游戏做图片、音效、配音、音乐和 3D 模型，还没有游戏也能先做，之后再保存到游戏里。预设用图片展示能做出什么，画风也看图挑选；配方现在也能用积分，花多少先告诉你。图片有 8 种比例（含 21:9），可选 1K、2K、4K，一次最多 8 张；尺寸越大积分略多。
- 「导出可玩版本」把网页游戏存成一个能离线玩的 HTML 文件，双击就能玩，也能直接发给朋友。
- 像素风游戏画面保持清晰，字也看得清。
- 在 Windows 上启动更快；更新按钮不再挡住窗口右上角的按钮。
- 修复了 Codex 长对话出错、Codex 登录检查太慢、游戏构建或试玩失败等问题，切换对话也更快。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.4

- Online features for web games: ask the AI for a leaderboard, racing ghosts (race a friend's best lap) or async battles (your saved team fights other players while you are away). Players don't sign in; each gets a generated name. It works on your public link with nothing to set up, and it is included in your plan.
- Try online features before publishing: the Share dialog adds 20 test players, shows what is stored and clears test data.
- More public games: when your plan's public games are all in use, publish another one for 100 credits, charged once. Updating it stays free.
- Clearer first run for people new to AI tools: the welcome screen explains what each way in costs and needs, plans and one-time credit packs sit side by side with their payment methods (packs take Alipay), and Home says what to do when no AI is ready yet.
- "Copy for your AI": if a command-line tool is missing, copy a ready-made message into an AI app you already have, and it installs and signs in the tool for you.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 网页游戏的在线功能：让 AI 加排行榜、赛车幽灵车（跟朋友的最好成绩比）或异步对战（你存好的队伍在你不在时和别的玩家对战）。玩家不用登录，系统会给每人起一个名字。发布到公开链接后直接能用，不用任何设置，包含在你的套餐里。
- 发布前先试：分享窗口里可以加 20 个测试玩家、查看存了什么、清空测试数据。
- 更多公开游戏：套餐里的公开游戏用满后，可以花 100 积分再发布一个，只扣一次，以后更新免费。
- 第一次使用更清楚：欢迎页说明每种方式要花什么、需要装什么；套餐和一次性积分包放在一起，并写明支付方式（积分包支持支付宝）；还没有可用的 AI 时，首页会告诉你下一步怎么做。
- “复制给你的 AI”：缺少命令行工具时，复制一段写好的话给你已有的 AI 应用，它会帮你安装并登录。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.3

- Games run without installing anything: OpenPixo now includes Node.js, so web and Phaser games install and start right away. In mainland China, game packages download from a domestic mirror.
- Starting a new game is simpler: one question per screen, and you pick how big the game is (a few hours, a couple of weeks, or a month or more). The questions about stores, Steam and price are gone.
- If it is your first game, you choose from 2D games in Phaser or Godot, with a plain explanation of each.
- If the engine you picked is not installed, OpenPixo says so before creating the game and helps you install it or switch to one that runs.
- The AI plans with you one step at a time: gameplay, then art, then engine, waiting for your answer each time. Quick games plan in one short round.
- The model list only shows tools you have installed. Each credits model shows roughly how much it costs compared with DeepSeek V4.1 Flash, and new accounts start on DeepSeek V4.1 Flash. DeepSeek V4 Pro has been removed; if you used it, you are moved to V4.1 Flash.
- Tuning: drag the divider between the game and the tuning panel, and see more settings at once.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 不用再装任何东西就能运行游戏：OpenPixo 自带 Node.js，网页和 Phaser 游戏可以直接安装依赖并启动。在中国大陆，游戏用到的包会从国内镜像下载。
- 新建游戏更简单：一屏一个问题，先选游戏大小（几个小时、一两周或一个月以上）。去掉了在哪里发售、Steam 和价格这些问题。
- 第一次做游戏时，只需要在 Phaser 或 Godot 的 2D 游戏里选，每个都有简单说明。
- 选的引擎这台电脑上还没装时，创建前就会告诉你，并帮你安装或改用能直接运行的引擎。
- AI 和你一步步规划：玩法、美术、引擎，每一步都等你回答。快速试玩的游戏只规划一轮。
- 模型列表只显示已安装的工具。每个积分模型旁边显示大约是 DeepSeek V4.1 Flash 的多少倍消耗，新账号默认用 DeepSeek V4.1 Flash。去掉了 DeepSeek V4 Pro，之前用它的会自动换成 V4.1 Flash。
- 调参：游戏画面和调参面板之间可以拖动调整高度，一屏能看到更多参数。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.2

- Security fix: updates the built-in web server to close a critical hole. Please update.
- Pick a quality for 3D models made with credits, from a quick rough shape to high detail.
- Edit a message you already sent and send it again. You can also roll back the files that reply changed.
- Press Esc to stop a reply, and ↑ to bring back your last prompt.
- Type `/` in the chat box for quick commands: `/new`, `/model`, `/undo`, `/run`, `/verify` and `/playtest`.
- Dots in the sidebar show which chats are waiting for you, still running or have a new reply. The taskbar shows progress and flashes when a reply is done.
- A cleaner window: a new title bar, resizable side panels, slightly larger text, and menus for reasoning effort and approvals.
- Help opens the support page and the changelog.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 安全修复：更新了内置的网页服务，修补一个严重漏洞，请尽快更新。
- 用积分生成 3D 模型时可以选质量，从快速出个大形到高细节。
- 已发出的消息可以编辑后重新发送，还可以撤回那次回复改动的文件。
- 按 Esc 停止回复，按 ↑ 找回上一条提示。
- 在输入框里输入 `/` 使用快捷命令：`/new`、`/model`、`/undo`、`/run`、`/verify` 和 `/playtest`。
- 侧栏的小圆点告诉你哪个对话在等你、还在运行或有新回复。任务栏会显示进度，回复完成时会闪烁。
- 界面更清爽：新的标题栏，可拖动调整的侧面板，字号稍大，推理强度和审批模式改成了菜单。
- 帮助菜单可以打开支持页和更新日志。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.1

- Turn one image into a textured 3D model, with credits or your own key, and rotate it right in the app.
- Make sound effects, voice lines and music with credits.
- Generate opens at once and shows an approximate cost with one click. Recipes are grouped by what you are making, and their forms read in Chinese.
- Files made with credits now download straight to your PC.
- Godot starters include what a game for sale needs from the first scene.
- Unity projects now get the same game-dev skills as Godot and Phaser, with Unity-specific guidance.
- OpenPixo has its own icon and start screen.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

- 用一张图生成带贴图的 3D 模型，可以用积分或你自己的 Key，还能在应用里直接旋转查看。
- 用积分制作音效、配音和音乐。
- 生成页打开更快，点一下就能看到大致费用。配方按你要做的东西分组，表单也有中文了。
- 用积分生成的文件现在直接下载到你的电脑。
- Godot 起步模板从第一个场景起就带着发售游戏需要的东西。
- Unity 项目现在也能用和 Godot、Phaser 一样的游戏开发 skill，并带有专门的 Unity 指引。
- OpenPixo 有了自己的图标和启动画面。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。

## OpenPixo 1.0.0

The first public release, for Windows.

- Plan a new game in chat: talk through gameplay, art and engine, approve a short plan, then build.
- Use your own Codex, Claude Code or OpenCode, or sign in and use hosted AI models with credits.
- Generate images and other game assets with credits, and approve an art budget so the agent can make art for your game.
- See what each turn changed: changed files and generated media appear right in the chat.
- Share a Web game through a public link, and let players join multiplayer rooms.
- Change your plan inside the app. Your balance updates by itself.
- Updates download in the background and apply when you restart.

This build is not code signed yet. Windows may show "Unknown publisher" the first time you run the installer; choose **More info**, then **Run anyway**. Windows with Smart App Control turned on will block it.

首个公开版本，支持 Windows。

- 在聊天里规划新游戏：先聊玩法、美术和引擎，批准一份简短计划，然后开始做。
- 可以用自己的 Codex、Claude Code 或 OpenCode，也可以登录后用积分使用托管 AI 模型。
- 用积分生成图片等游戏素材。批准美术预算后，agent 可以直接为游戏做美术。
- 每一轮改了什么一目了然：改动的文件和生成的媒体都显示在聊天里。
- 通过公开链接分享 Web 游戏，并让玩家加入联机房间。
- 在应用内更改套餐，余额会自动刷新。
- 更新在后台下载，重启后生效。

这个版本还没有代码签名。第一次运行安装包时，Windows 可能提示“未知发布者”，请点“更多信息”，再点“仍要运行”。开启了智能应用控制（Smart App Control）的 Windows 会直接拦截。
