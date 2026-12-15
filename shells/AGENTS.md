# Shell guide

Read the [root guide](../AGENTS.md) first. Shells provide the carrier, installation layout and user entry point for an exact distribution.

## Active shells

Read the [Terminal guide](terminal/AGENTS.md) before editing `shells/terminal/`. Terminal supplies a pinned official Node runtime and owns shell identity, repository configuration and CLI presentation.

## Boundary rules

- Use public package APIs. [Standalone](../packages/standalone/AGENTS.md) owns content verification, generation state and lifecycle policy. [Closure](../apps/closure/AGENTS.md) owns the content. Accept built artifacts through explicit inputs. Never import `apps/**`.
- Keep shell-specific environment variables, workflow context and storage credentials out of package contracts.
- Put tests in `shells/<name>/tests/`. Terminal has no `src/` directory.
