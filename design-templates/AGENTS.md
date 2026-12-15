# Game media templates

Keep reusable image, video and audio workflows with a current game or asset
production use. Check the [catalogue rules](../docs/coordination/PHASE1-CATALOG-REVIEW.md)
before adding a family. A visual style alone, generic layouts and standalone
WebGL showcases fall outside this catalogue. Game implementation, asset
processing and validation belong in [skills](../skills/AGENTS.md).

## Adding a design template

1. Follow the [authoring checklist](../docs/skills-contributing.md). Create
   `design-templates/<id>/SKILL.md` with a unique lowercase kebab-case `name`,
   English `description` and `pixo.example_prompt`, specific `triggers` and
   explicit `pixo.mode`. Use `image`, `video`, `audio` or, for a real-time
   game GPU artifact, `prototype`. Include the workflow and output checks.
2. Ship a finished `example.html` that opens from disk. Keep licensed assets
   in the bundle and use relative `./assets/` URLs. Preserve attribution.
3. Optional `examples/<key>.html` files become `<id>:<key>` cards sharing
   the parent workflow. Bake each sample into a single HTML file. The scanner
   skips nested source folders.

## Verify discovery and preview

- Refresh `GET /api/design-templates` and check the `designTemplates` array.
  Fetch the body at `GET /api/design-templates/:id`. A user's template
  shadows a bundled one of the same name.
- Keep ids distinct across both registries. The [shared routes](../apps/daemon/src/routes/static-resource.ts)
  serve `/api/skills/:id/example` and `/api/skills/:id/assets/*` for both.
  Verify the rendered sample and its assets through those URLs.

```sh
pnpm --filter @openpixo/daemon test tests/routes/skill-asset-rewrite.test.ts
pnpm --filter @openpixo/e2e test tests/localized-content.test.ts
```
