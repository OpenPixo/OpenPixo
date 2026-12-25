import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ setPath: vi.fn(), start: vi.fn() }));
vi.mock("electron", () => ({ app: { setPath: electron.setPath }, crashReporter: { start: electron.start } }));

import { setUpDesktopCrashReporter } from "../../src/main/crash-diagnostics.js";

const root = mkdtempSync(join(tmpdir(), "pixo-crash-reporter-"));
afterEach(() => rmSync(root, { recursive: true, force: true }));

// The installed app sets it up while the sidecars start; desktop main asks again before the
// window. Every start launches another copy of the program and waits for it.
it("starts once, however often it is asked", () => {
  const dir = join(root, "logs", "desktop", "crashes");
  setUpDesktopCrashReporter(dir);
  expect(existsSync(dir)).toBe(true);
  expect(electron.setPath).toHaveBeenCalledExactlyOnceWith("crashDumps", dir);
  expect(electron.start).toHaveBeenCalledExactlyOnceWith({ uploadToServer: false, compress: false });

  setUpDesktopCrashReporter(join(root, "elsewhere"));
  expect(electron.setPath).toHaveBeenCalledOnce();
  expect(electron.start).toHaveBeenCalledOnce();
});
