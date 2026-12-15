# Chat 组件维护规约

先读[仓库总则](../../../../../AGENTS.md)、[应用分工](../../../../AGENTS.md)和 [Web 规约](../../../AGENTS.md#chat-ui-conventions)。Plan 胶囊、自动滚动、运行状态、上下文、素材和改动列表的行为以 Web 规约为准。下文路径相对 `apps/web/`。

## 0. 界面文案

沿用已确认的设计文案。执行记录复用 `chat.record.*`。新增可见文字和无障碍标签都要补齐 `src/i18n/types.ts`、`src/i18n/locales/en.ts` 和 `src/i18n/locales/zh-CN.ts`。

## 1. 分层

按以下顺序确定归属。

1. 脱离 chat 仍通用的基础控件放在 `packages/components/`，产品布局和业务流程留在应用内。
2. 至少三个 chat 业务组件共用的控件放在 `src/components/chat/primitives/`。先查已有的 `Foldable`、`StatusMark` 和 `ToolRow`。
3. 纯数据处理放在 `src/runtime/chat/`，保持无 JSX、无 DOM。
4. 其余业务组件放在 `src/components/chat/`，样式与组件同名共置。

## 1b. 执行记录共用一个 CSS Module

`primitives/record.module.css` 统一管理 `Foldable`、`ToolRow`、`StatusMark`、`SayText` 和 `FileButton`。层级缩进、工具行外边距和竖线起点依赖同一套父子选择器。增行或改缩进在这个文件完成，不拆散，也不把无关样式放进来。

## 2. 主题与样式

- 组件颜色只用 `--chat-*` 语义变量，例如 `var(--chat-bg-panel)` 和 `var(--chat-text)`。禁止直接引用全局颜色、硬编码色值或在组件里写 `[data-theme]` 分支。
- `src/state/appearance.ts` 当前强制亮色。每个新变量仍要在 `ChatRoot.module.css` 的亮暗两个作用域定义，暂时同值也要写全。
- 通用按钮和隐藏文字用 `@openpixo/components` 的 `Button` 和 `VisuallyHidden`。不要新增旧式全局控件类，也不要把组件样式写进 `src/index.css` 或 `src/styles/chat.css`。
- 设计稿用于划分区域的虚线框不属于界面，见决策 D31。

## 3. 缺少事件时的显示

按本轮实际事件渲染，所有运行时和历史回放共用同一判断。不要按代理名称推测能力，也不要用空字符串、`0s` 或破折号补数据。

| 情况 | 应有表现 |
| --- | --- |
| 没有任务清单 | 执行记录平铺，隐藏 Plan 胶囊，别借用上一轮的清单。 |
| 没有工具调用 | 保留已有的思考和正文。由 `build-turn-blocks.ts` 决定记录结构，不凭空加工具行。 |
| 没有思考内容 | 不补思考正文。首个输出前，运行中的空记录达到 `ExecutionShell.tsx` 的等待阈值后可显示「思考中」。 |
| 没有耗时或上下文上限 | 省略对应耗时或上下文指示器。 |
| 终端输出缺失或被遮蔽 | 保留可用的命令和折叠行为，只显示实际收到的输出或遮蔽标记。 |

## 4. 修改后核对

检查文案、主题映射和缺失事件。涉及执行记录时对照实时流和恢复后的同一轮，确认没有重复历史内容。涉及底部浮层时覆盖贴底、向上滚动和发送队列展开。

## 5. 测试

- 测试放在 `apps/web/tests/`。纯函数用不启动 jsdom 的单测，DOM 测试文件首行写 `// @vitest-environment jsdom`。
- 断言可观察行为、角色、ARIA 或稳定的 `data-testid`。禁止断言 CSS 类名和具体声明。
- 从仓库根运行 `pnpm --filter @openpixo/web typecheck` 和相关测试。例子见 [Web 命令](../../../AGENTS.md#commands)。首个输出和续做分别看 `tests/components/chat/waiting-first-output.test.tsx` 与 `tests/components/ChatPane.continue-owner.test.tsx`。

## 6. 设计稿冲突

同一版设计稿的状态标题、示例 DOM 和说明不一致时，以 `cmp-ops` 的说明文字为准。把新冲突记入[技术设计](../../../../../specs/current/chat-panel-next.md)的待决表。历史交付稿不改变当前产品范围。
