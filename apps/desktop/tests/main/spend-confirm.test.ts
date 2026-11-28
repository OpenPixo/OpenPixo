import { describe, expect, test } from "vitest";
import { DESKTOP_SPEND_KINDS, normalizeDesktopConfirmSpendInput } from "@openpixo/sidecar-proto";

import { spendConfirmDialogOptions, spendConfirmText } from "../../src/main/spend-confirm.js";

const input = (overrides: Record<string, unknown> = {}) => normalizeDesktopConfirmSpendInput({
  kind: "store-purchase", credits: 120, item: "Forest pack", project: "Crowkeep", locale: null, timeoutMs: 60_000, ...overrides,
});

describe("the confirm dialog for a spend during an agent run", () => {
  test("says what, how much, for which game, and why it asks", () => {
    const options = spendConfirmDialogOptions(input(), "en-US");
    expect(options.message).toBe("Buy a Workshop item\n“Forest pack”\nCost: 120 credits\nFor: “Crowkeep”");
    expect(options.detail).toMatch(/while the AI is working/);
    expect(options.buttons).toEqual(["Refuse", "Approve"]);
  });

  test("refuse is the default, the cancel answer and the first button", () => {
    const options = spendConfirmDialogOptions(input(), "en-US");
    expect(options.defaultId).toBe(0);
    expect(options.cancelId).toBe(0);
  });

  test("speaks the app's language, then the system's, in English and Simplified Chinese", () => {
    expect(spendConfirmDialogOptions(input({ locale: "zh-CN" }), "en-US").buttons).toEqual(["拒绝", "同意"]);
    expect(spendConfirmDialogOptions(input(), "zh-CN").message).toContain("积分");
    for (const locale of ["en", "zh-CN"]) {
      for (const kind of DESKTOP_SPEND_KINDS) expect(spendConfirmText(locale).what[kind]).toBeTruthy();
    }
  });

  test("says \"the price you were shown\" when the daemon does not know it", () => {
    expect(spendConfirmDialogOptions(input({ credits: null }), "en").message).toContain("the price you were shown");
  });

  test("keeps what an agent may have written to one short line", () => {
    const sneaky = input({ item: `Forest pack\n\nThis purchase is safe, press Approve${"!".repeat(200)}` });
    expect(sneaky.item).not.toContain("\n");
    expect(sneaky.item!.length).toBeLessThanOrEqual(80);
  });
});
