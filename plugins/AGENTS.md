# OpenPixo plugins

## Boundaries

| Directory | Purpose |
| --- | --- |
| `_official/<tier>/<id>/` | First-party content that ships in the app. At startup the [daemon](../apps/daemon/src/plugins/bundled.ts) registers bundled plugins from `pixo.json` in this layout or `_official/<id>/`. |
| `registry/` | [Marketplace manifests](../docs/schemas/openpixo.marketplace.v1.json) and Store artwork. Check the referenced ids, versions and assets when changing a listed entry. |
| `spec/` | [Portable authoring kit](spec/README.md). Put new examples under `spec/examples/<id>/`. They stay outside the bundled catalogue. |
| `openpixo/` | Claude plugin that exposes `pixo mcp` to external agents. |

Keep bundled additions within the [game catalogue scope](../docs/coordination/PHASE1-CATALOG-REVIEW.md).
The presence of a generic example in the authoring kit does not qualify it for bundling.

## Authoring Rules

- Give runnable examples a portable `SKILL.md` with clear steps and links to
  longer material in `references/`. Keep display copy, inputs, pipelines,
  previews, capabilities and provenance in the [v1 manifest](../docs/schemas/openpixo.plugin.v1.json).
  The manifest is optional for portable examples and required for bundling.
- Follow the appropriate tier. [Styles](_official/styles/README.md) use
  `pixo.kind: "style"` with `pixo.style` and no runnable skill. Recipes
  declare `pixo.recipe`. Preserve the [art budget rules](../docs/hosted-media-and-art-budget.md)
  for generation and recipe changes.
- Set a real ISO 8601 `publishedAt` for new bundled manifests. Avoid single
  line breaks inside `description` and `description_i18n` paragraphs because
  the composer preserves them.
- Reference assets, scripts and MCP servers through the manifest. Keep
  app-private imports out of plugins. Use TypeScript for project-owned scripts.
- Update the matching `*.zh-CN.md` mirrors in the same change as contributor
  docs under `spec/`, including example READMEs.

### HTML-backed preview contract

For `_official/examples/` with `template.json` declaring `format: "html"` or
`referenceHtml`, commit the real `example.html`. Keep it synchronized with
`referenceHtml` when present. Posters are secondary.

- Set `pixo.preview.type` to `html` and `entry` to `./example.html`. Use
  `scroll` motion for documents, `deck` for slides and `static` only for fixed surfaces.
- Include `./example.html` in `pixo.useCase.exampleOutputs[].path` and
  `pixo.context.assets`. Check that `GET /api/plugins/<id>/preview` returns
  HTTP 200 with HTML. A baker skip on 404 is a failed preview for this case.

## Validation

```sh
pnpm guard
pnpm --filter @openpixo/plugin-runtime typecheck
pnpm --filter @openpixo/e2e test tests/plugin-published-at.test.ts tests/plugin-description-hardwrap.test.ts
```

With the built CLI, run `pixo plugin validate <folder> --json --no-daemon`
on each changed plugin folder. Omit `--no-daemon` and target your isolated
development daemon with `--daemon-url <url>` to check skill and atom references.
