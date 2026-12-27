import { execFile } from 'node:child_process';
import path from 'node:path';
import {
  FOLLOW_UP_PASS_TTL_MS,
  parseNewGameFollowUps,
  USER_APPROVAL_TTL_MS,
  type UserApprovalSignRequest,
  type UserConfirmationRefusal,
} from '@openpixo/contracts';

/** How a confirmation ended. A broker may answer `true` for approved and `false` for denied. */
export type UserConfirmationOutcome = 'approved' | UserConfirmationRefusal;

/** `target`: what in the project the request is about, when only its address says so. */
export type ConfirmationScope = UserApprovalSignRequest & { target?: string };

export type UserConfirmation = (scope: ConfirmationScope, method: string, body: unknown) => Promise<boolean | UserConfirmationOutcome>;

/** What a decision about the plan is, in fixed words. Nothing for a request the route refuses anyway. */
function planDecision({ decision, finished, resolution }: Record<string, unknown>): string[] {
  if (decision === 'approve') return ['Say yes to a change of the plan', '同意计划中的一处修改'];
  if (decision === 'take-back') return ['Take a change of the plan back', '撤回计划中的一处修改'];
  if (finished === true) return ['Mark a stage as finished', '把一个阶段标为已完成'];
  if (finished === false) return ['Open a finished stage again', '重新打开一个已完成的阶段'];
  if (resolution === 'accept') return ['Use the plan file as it was edited', '采用改过的计划文件'];
  if (resolution === 'restore') return ["Put OpenPixo's copy of the plan back. The edited file is lost.", '换回 OpenPixo 保存的计划，改过的文件不会保留'];
  return [];
}

// Never display prompts, arbitrary command text, credentials or raw request data.
export function confirmationMessage(scope: ConfirmationScope, method: string, input: unknown): string {
  const body = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const lines = ['Allow this request from outside the desktop app?', '是否允许来自桌面应用外部的请求？', '',
    method + '   ' + scope.action.replaceAll('-', ' ')];
  const field = (name: string, value: unknown) => {
    if (typeof value === 'number' && Number.isSafeInteger(value)) lines.push(name + '   ' + value);
    if (typeof value === 'string' && /^[a-zA-Z0-9_./:@-]{1,160}$/u.test(value)) lines.push(name + '   ' + value);
  };
  field('Project / 项目', scope.projectId);
  if (scope.action === 'game-plan-change') {
    field('Change or stage / 修改或阶段', scope.target);
    lines.push(...planDecision(body));
  }
  if (scope.action === 'art-budget-change' || scope.action === 'art-approve') {
    field('Credits / 积分', body.credits);
    field('Mode / 模式', body.mode);
  }
  if (scope.action.startsWith('account-')) {
    field('Plan / 套餐', body.sku);
    field('Minor units / 最小货币单位', body.expectedChargeMinor);
  }
  if (scope.action.startsWith('store-')) field('Item / 商品', body.name);
  // The cloud charges this price or nothing, so it is what a Yes here can cost.
  if (scope.action === 'store-purchase' || scope.action === 'motion-order') field('Credits / 积分', body.expectedCredits);
  if (scope.action === 'style-reference') {
    lines.push(body.autoReference === true
      ? 'Automatic image sharing with the image generator ON / 自动向图像生成服务发送参考图，开启'
      : 'Automatic image sharing with the image generator OFF / 自动向图像生成服务发送参考图，关闭');
  }
  if (scope.action === 'terminal-open') field('Shell / 终端', body.shell ?? 'default');
  if (scope.action === 'recipe-run' || scope.action === 'media-generate') field('Quote / 报价', body.quoteId);
  // A new game names what follows it; the Yes covers exactly these (`follow-up-passes.ts`).
  const declared = scope.action === 'project-create' && body.followUps !== undefined ? parseNewGameFollowUps(body.followUps) : null;
  const followUps = declared?.ok ? declared.followUps : null;
  if (followUps && Object.keys(followUps).length) {
    lines.push('', `Then, for ${FOLLOW_UP_PASS_TTL_MS / 60_000} minutes, without asking again:`, `随后 ${FOLLOW_UP_PASS_TTL_MS / 60_000} 分钟内不再询问：`);
    field('Design documents / 设计文档', followUps.documents);
    field('Reference images / 参考图', followUps.references);
    if (followUps.setup) lines.push('Save the game setup / 保存游戏设定');
    field('Install pack / 安装素材包', followUps.pack?.name);
    for (const id of followUps.characters ?? []) field('Install moving character / 安装动态角色', id);
    if (followUps.firstMessage) {
      lines.push('Start the agent with your first message. The OpenPixo agent spends credits.',
        '用你的第一条消息启动智能体。OpenPixo 智能体会消耗积分。');
    }
  }
  lines.push('', 'Deny requests you did not initiate.', '若非本人操作，请拒绝。');
  return lines.join('\n');
}

/** The Windows box closes itself this long after it opens, before the daemon stops waiting. */
export const WINDOWS_BOX_TIMEOUT_SECONDS = Math.max(10, Math.floor(USER_APPROVAL_TTL_MS / 1000) - 5);

/**
 * The Windows box. The daemon runs in the background, and Windows applies
 * MB_TOPMOST and MB_SETFOREGROUND only for a process that may take the
 * foreground, so a box of its own can open behind other windows. Windows itself
 * shows a box sent with WTSSendMessage to the user's session: it stays above
 * other windows and closes itself after its timeout, answering IDTIMEOUT
 * (32000), so none is left behind once the daemon has stopped waiting. Without
 * that API it falls back to a box of its own (MB_TOPMOST | MB_SETFOREGROUND,
 * 0x50000, which WinForms passes through). Style 0x50134 is Yes/No, a warning
 * icon and No as the default. Only base64 data enters this static script.
 * Exit 0 is Yes, 1 No, 2 no answer in time and 3 no box.
 */
export function windowsConfirmationScript(message: string): string {
  const text = Buffer.from(message, 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    "$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + text + "'))",
    "$title = 'OpenPixo'",
    '$answer = $null',
    'try { Add-Type -Namespace OpenPixoConfirm -Name Session -MemberDefinition '
      + `'[DllImport("wtsapi32.dll", CharSet = CharSet.Unicode)] public static extern bool WTSSendMessageW(IntPtr server, int session, string title, int titleBytes, string message, int messageBytes, int style, int timeoutSeconds, out int response, bool wait);'`
      + '; $response = 0'
      + '; if ([OpenPixoConfirm.Session]::WTSSendMessageW([IntPtr]::Zero, [Diagnostics.Process]::GetCurrentProcess().SessionId, $title, $title.Length * 2, $text, $text.Length * 2, 0x50134, '
      + WINDOWS_BOX_TIMEOUT_SECONDS + ', [ref]$response, $true)) { $answer = $response } } catch { }',
    'if ($null -eq $answer) { try { Add-Type -AssemblyName System.Windows.Forms'
      + "; $answer = [int][Windows.Forms.MessageBox]::Show($text, $title, 'YesNo', 'Warning', 'Button2', [Enum]::ToObject([Windows.Forms.MessageBoxOptions], 0x50000)) } catch { exit 3 } }",
    'if ($answer -eq 6) { exit 0 }',
    'if ($answer -eq 32000) { exit 2 }',
    'exit 1',
  ].join('; ');
}

/**
 * Exit 0 is Yes and exit 1 is No for every platform's helper (PowerShell,
 * osascript's Deny, zenity's No). Exit 2 from the Windows helper, or a helper
 * killed at the time limit, was not answered in time. Anything else means no
 * dialog could be shown.
 */
export function confirmationOutcome(error: (Error & { code?: unknown; killed?: boolean; signal?: unknown }) | null): UserConfirmationOutcome {
  if (!error) return 'approved';
  if (error.killed || (typeof error.signal === 'string' && error.signal.length > 0) || error.code === 2) return 'timeout';
  return error.code === 1 ? 'denied' : 'unavailable';
}

let pending = false;

/** A missing GUI, failure, timeout, or concurrent request is a refusal, and says which. */
export const confirmNativeAction: UserConfirmation = async (scope, method, body) => {
  if (pending) return 'busy';
  pending = true;
  try {
    const message = confirmationMessage(scope, method, body);
    const { SystemRoot, WINDIR, DISPLAY, WAYLAND_DISPLAY, XDG_RUNTIME_DIR, HOME, USERPROFILE, TEMP, TMP } = process.env;
    const env = { SystemRoot, WINDIR, DISPLAY, WAYLAND_DISPLAY, XDG_RUNTIME_DIR, HOME, USERPROFILE, TEMP, TMP };
    const run = (executable: string, args: string[]) => new Promise<UserConfirmationOutcome>(resolve => {
      execFile(executable, args, { windowsHide: true, env, timeout: USER_APPROVAL_TTL_MS, maxBuffer: 1024 },
        error => resolve(confirmationOutcome(error)));
    });
    if (process.platform === 'win32') {
      if (!SystemRoot || !path.isAbsolute(SystemRoot)) return 'unavailable';
      const shell = path.join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      return await run(shell, ['-NoProfile', '-NonInteractive', '-Sta', '-Command', windowsConfirmationScript(message)]);
    }
    if (process.platform === 'darwin') {
      return await run('/usr/bin/osascript', ['-e', 'on run argv',
        '-e', 'display dialog (item 1 of argv) with title "OpenPixo" buttons {"Deny", "Allow"} default button "Deny" cancel button "Deny" with icon caution',
        '-e', 'end run', '--', message]);
    }
    return await run('/usr/bin/zenity', ['--question', '--default-cancel', '--no-markup', '--title=OpenPixo', '--text', message]);
  } finally {
    pending = false;
  }
};
