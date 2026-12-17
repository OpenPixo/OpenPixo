import { execFile } from 'node:child_process';
import path from 'node:path';
import { USER_APPROVAL_TTL_MS, type UserApprovalSignRequest, type UserConfirmationRefusal } from '@openpixo/contracts';

/** How a confirmation ended. A broker may answer `true` for approved and `false` for denied. */
export type UserConfirmationOutcome = 'approved' | UserConfirmationRefusal;

export type UserConfirmation = (scope: UserApprovalSignRequest, method: string, body: unknown) => Promise<boolean | UserConfirmationOutcome>;

// Never display prompts, arbitrary command text, credentials or raw request data.
export function confirmationMessage(scope: UserApprovalSignRequest, method: string, input: unknown): string {
  const body = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const lines = ['Allow this request from outside the desktop app?', '是否允许来自桌面应用外部的请求？', '',
    method + '   ' + scope.action.replaceAll('-', ' ')];
  const field = (name: string, value: unknown) => {
    if (typeof value === 'number' && Number.isSafeInteger(value)) lines.push(name + '   ' + value);
    if (typeof value === 'string' && /^[a-zA-Z0-9_./:@-]{1,160}$/u.test(value)) lines.push(name + '   ' + value);
  };
  field('Project / 项目', scope.projectId);
  if (scope.action === 'art-budget-change' || scope.action === 'art-approve') {
    field('Credits / 积分', body.credits);
    field('Mode / 模式', body.mode);
  }
  if (scope.action.startsWith('account-')) {
    field('Plan / 套餐', body.sku);
    field('Minor units / 最小货币单位', body.expectedChargeMinor);
  }
  if (scope.action.startsWith('store-')) field('Item / 商品', body.name);
  if (scope.action === 'style-reference') {
    lines.push(body.autoReference === true
      ? 'Automatic image sharing with the image generator ON / 自动向图像生成服务发送参考图，开启'
      : 'Automatic image sharing with the image generator OFF / 自动向图像生成服务发送参考图，关闭');
  }
  if (scope.action === 'terminal-open') field('Shell / 终端', body.shell ?? 'default');
  if (scope.action === 'recipe-run' || scope.action === 'media-generate') field('Quote / 报价', body.quoteId);
  lines.push('', 'Deny requests you did not initiate.', '若非本人操作，请拒绝。');
  return lines.join('\n');
}

/**
 * The Windows box. MB_TOPMOST | MB_SETFOREGROUND (0x50000) keeps it above other
 * windows and asks for the foreground, which Windows grants only when its focus
 * rules allow; otherwise the taskbar button flashes. WinForms hands options it
 * does not name straight to MessageBox. Only base64 data enters this static
 * script, and "No" is the default.
 */
export function windowsConfirmationScript(message: string): string {
  const text = Buffer.from(message, 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    "$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + text + "'))",
    '$options = [Enum]::ToObject([Windows.Forms.MessageBoxOptions], 0x50000)',
    "if ([Windows.Forms.MessageBox]::Show($text, 'OpenPixo', 'YesNo', 'Warning', 'Button2', $options) -eq 'Yes') { exit 0 }",
    'exit 1',
  ].join('; ');
}

/**
 * Exit 0 is Yes and exit 1 is No for every platform's helper (PowerShell,
 * osascript's Deny, zenity's No). A helper killed at the time limit was not
 * answered in time. Anything else means no dialog could be shown.
 */
export function confirmationOutcome(error: (Error & { code?: unknown; killed?: boolean; signal?: unknown }) | null): UserConfirmationOutcome {
  if (!error) return 'approved';
  if (error.killed || (typeof error.signal === 'string' && error.signal.length > 0)) return 'timeout';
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
