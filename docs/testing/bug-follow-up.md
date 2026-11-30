# Bug follow-up workflow

A working playbook for routine bug follow-ups. Treat it as a default action shape, not a contract; use judgment when the situation doesn't fit cleanly.

- **Lead with a red spec.** Encode the bug as a falsifiable test that goes red before any source change. If a red spec can't be written cheaply, clarify scope rather than push forward on a guess.
- **Try the cheapest layer first.** e2e Vitest at the daemon HTTP boundary → app-local Vitest → Playwright UI → platform-native harnesses; drop down only when the cheaper layer can't see the symptom.
- **Hold the spec's scope.** Defects outside the bug's described boundary belong in a follow-up with their own red spec; list them in the PR body's "Adjacent issues" section.
- **Let the fix read as an invariant.** Prefer a named helper whose docblock describes what must hold over a bolt-on `if` guard with apologetic history-comments.
- **Diff against the baseline.** When neighboring suites have pre-existing failures, stash or check out the base before claiming "no new failures."
- **Link the issue from the PR body** with `Fixes #N` / `Closes #N` / `Resolves #N` when the PR closes one.
- **Stage human verification for visible bugs.** For UI, platform-native behavior, animations, or races, stand up a buggy-vs-fix comparison the reviewer can drive (two namespaced runtimes, one per branch), and seed data only through production HTTP APIs.

For a worked example of one full loop (red e2e spec → fix → green), see
`e2e/tests/dialog/stop-reconciles-message.test.ts`. How to write fast, isolated
tests is in [test-efficiency.zh-CN.md](test-efficiency.zh-CN.md).
