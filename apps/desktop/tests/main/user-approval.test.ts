import { describe, expect, it, vi } from "vitest";
import { mintUserApproval, signUserApprovalToken } from "../../src/main/user-approval.js";

const SECRET = Buffer.from("shared-test-secret");
/** The same vector the daemon's test checks its verifier against. */
const VECTOR = "n1~2026-12-11T00:01:00.000Z~ktuFGtsCCYhxc7IhTazUFbF6sj_QfAVqAAfRrDMeQIY";

describe("user approvals signed in the main process", () => {
  it("signs exactly what the daemon verifies", () => {
    expect(signUserApprovalToken(SECRET, "game-plan-approve", "p1", { nonce: "n1", exp: "2026-12-11T00:01:00.000Z" })).toBe(VECTOR);
  });

  it("binds the action and the project", () => {
    const options = { nonce: "n1", exp: "2026-12-11T00:01:00.000Z" };
    expect(signUserApprovalToken(SECRET, "art-budget-change", "p1", options)).not.toBe(VECTOR);
    expect(signUserApprovalToken(SECRET, "game-plan-approve", "p2", options)).not.toBe(VECTOR);
    expect(signUserApprovalToken(SECRET, "game-plan-approve", null, options)).not.toBe(VECTOR);
  });

  it("mints a one-minute signature after the daemon handshake", async () => {
    const registerDesktopAuth = vi.fn(async () => true);
    const result = await mintUserApproval({ desktopAuthSecret: SECRET, registerDesktopAuth, now: () => Date.parse("2026-12-11T00:00:00.000Z"), nonce: () => "n1" },
      { action: "game-plan-approve", projectId: "p1" });
    expect(registerDesktopAuth).toHaveBeenCalledOnce();
    expect(result).toEqual({ ok: true, token: VECTOR });
  });

  it("refuses an unknown action, a malformed project, no secret, or a failed handshake", async () => {
    const deps = { desktopAuthSecret: SECRET };
    expect(await mintUserApproval(deps, { action: "delete-everything", projectId: "p1" })).toMatchObject({ ok: false });
    expect(await mintUserApproval(deps, { action: "game-plan-approve", projectId: "p1\nother" })).toMatchObject({ ok: false });
    expect(await mintUserApproval(deps, { action: "game-plan-approve", projectId: 5 })).toMatchObject({ ok: false });
    expect(await mintUserApproval(deps, { action: "game-plan-approve", projectId: "p1", baseDir: "/project" })).toMatchObject({ ok: false });
    expect(await mintUserApproval(deps, null)).toMatchObject({ ok: false });
    expect(await mintUserApproval({ desktopAuthSecret: null }, { action: "game-plan-approve", projectId: "p1" })).toMatchObject({ ok: false });
    expect(await mintUserApproval({ desktopAuthSecret: SECRET, registerDesktopAuth: async () => false }, { action: "store-purchase", projectId: null }))
      .toMatchObject({ ok: false });
  });
});
