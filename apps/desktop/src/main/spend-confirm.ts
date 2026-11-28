import { BrowserWindow, dialog, type MessageBoxOptions } from "electron";
import type { DesktopConfirmSpendInput, DesktopConfirmSpendResult, DesktopSpendKind } from "@openpixo/sidecar-proto";
import { PRODUCT_NAME } from "@openpixo/contracts";

/**
 * The yes a spend needs while an agent is working (daemon `spending/spend-confirmation.ts`).
 *
 * It is a dialog of this main process on purpose. The page in the window, scripts in it and
 * anything that can reach the sidecar IPC (an agent's shell can) are all able to press
 * buttons in the web UI; none of them can answer a native dialog. The answer goes back on
 * the daemon's own IPC call, so nobody else can send one for it either. Refuse is the
 * default button and what Escape, closing the dialog and the timeout all mean.
 */

interface SpendText {
  title: string;
  why: string;
  what: Record<DesktopSpendKind, string>;
  credits: (n: string) => string;
  priceShown: string;
  forGame: (name: string) => string;
  approve: string;
  refuse: string;
}

const EN: SpendText = {
  title: "Confirm spending",
  why: "This arrived while the AI is working on your game. If you did not just ask for it, the AI may have, so check it before you approve.",
  what: {
    "store-purchase": "Buy a Workshop item",
    "character-brief": "Price a new animated character",
    "character-order": "Order an animated character",
    "motion-portrait": "Paint a portrait for a moving character",
    "motion-job": "Make a moving character",
    "media-generate": "Generate art with OpenPixo credits",
    "recipe-run": "Run an asset recipe with OpenPixo credits",
    "plan-change": "Change your plan and charge your saved card",
  },
  credits: (n) => `Cost: ${n} credits`,
  priceShown: "Cost: the price you were shown",
  forGame: (name) => `For: ${name}`,
  approve: "Approve",
  refuse: "Refuse",
};

const ZH: SpendText = {
  title: "确认花费",
  why: "这个请求是在 AI 处理你的游戏时发来的。如果不是你刚刚发起的，可能是 AI 发起的，请确认后再同意。",
  what: {
    "store-purchase": "购买工坊内容",
    "character-brief": "为新动画角色估价",
    "character-order": "订购动画角色",
    "motion-portrait": "为动态角色绘制立绘",
    "motion-job": "制作动态角色",
    "media-generate": "用 OpenPixo 积分生成素材",
    "recipe-run": "用 OpenPixo 积分运行素材配方",
    "plan-change": "更改套餐并从已保存的卡扣款",
  },
  credits: (n) => `花费：${n} 积分`,
  priceShown: "花费：你看到的报价",
  forGame: (name) => `用于：${name}`,
  approve: "同意",
  refuse: "拒绝",
};

export function spendConfirmText(locale: string): SpendText {
  return locale.trim().toLowerCase().startsWith("zh") ? ZH : EN;
}

/** The dialog's options; pure, so the wording and the safe defaults are testable without Electron. */
export function spendConfirmDialogOptions(input: DesktopConfirmSpendInput, systemLocale: string): MessageBoxOptions {
  const locale = input.locale ?? systemLocale;
  const text = spendConfirmText(locale);
  const lines = [
    text.what[input.kind],
    ...(input.item ? [`“${input.item}”`] : []),
    input.credits === null ? text.priceShown : text.credits(new Intl.NumberFormat(locale.startsWith("zh") ? "zh-CN" : "en").format(input.credits)),
    ...(input.project ? [text.forGame(`“${input.project}”`)] : []),
  ];
  return {
    type: "warning",
    title: `${PRODUCT_NAME} · ${text.title}`,
    message: lines.join("\n"),
    detail: text.why,
    // Index 0 is Refuse: the default, the cancel answer, and what a stray Enter does.
    buttons: [text.refuse, text.approve],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
}

export async function confirmSpendInDialog(input: DesktopConfirmSpendInput, systemLocale: string): Promise<DesktopConfirmSpendResult> {
  const options = spendConfirmDialogOptions(input, systemLocale);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), input.timeoutMs);
  try {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find(window => window.isVisible()) ?? null;
    if (parent) {
      if (parent.isMinimized()) parent.restore();
      parent.show();
      parent.focus();
    }
    const withSignal = { ...options, signal: timeout.signal };
    const answer = parent ? await dialog.showMessageBox(parent, withSignal) : await dialog.showMessageBox(withSignal);
    return { decision: !timeout.signal.aborted && answer.response === 1 ? "approved" : "refused" };
  } finally {
    clearTimeout(timer);
  }
}
