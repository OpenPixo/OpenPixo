# Remove flat background

Clears a flat background colour around the subject, starting from the picture's edge, so the same colour inside the subject stays.

A local tool: it runs on this computer with no model, costs nothing and needs no price. 生成 offers it on any result
with one picture; the result is a new entry in history, saved into a game only when you press 保存到游戏.

## Inputs

- `source` (image-ref, required): the picture. From 生成 this is the result it is run on.
- `tolerance` (select `16`, `32`, `64`, default `32`): How close a colour counts as background.
- `name` (string, required): file name (lowercase, no spaces). From a result it is that result's name; from a saved
  picture it is that file's name.

## Pipeline

- `remove-bg` with `color: auto` (the edge's most common colour) and `fromEdges: true`, soft rim of 24.
- Output: `{{engine.assetRoot}}/images/{{name}}_cutout` (written only when you adopt the result).

## CLI

```bash
pixo recipe run openpixo/act-remove-bg --source-run <runId> --candidate <candidateId> --wait --json
pixo recipe run openpixo/act-remove-bg --project <id> --input source=assets/images/hero.png --input tolerance=32 --wait --json
```
