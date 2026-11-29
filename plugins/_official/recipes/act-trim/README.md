# Trim empty edges

Crops the transparent space around the subject, with an optional margin.

A local tool: it runs on this computer with no model, costs nothing and needs no price. 生成 offers it on any result
with one picture; the result is a new entry in history, saved into a game only when you press 保存到游戏.

## Inputs

- `source` (image-ref, required): the picture. From 生成 this is the result it is run on.
- `padding` (select `0`, `2`, `8`, default `0`): Margin.
- `name` (string, required): file name (lowercase, no spaces). From a result it is that result's name; from a saved
  picture it is that file's name.

## Pipeline

- `trim` to the visible pixels, then `padding` transparent pixels on every side.
- Output: `{{engine.assetRoot}}/images/{{name}}_trimmed` (written only when you adopt the result).

## CLI

```bash
pixo recipe run openpixo/act-trim --source-run <runId> --candidate <candidateId> --wait --json
pixo recipe run openpixo/act-trim --project <id> --input source=assets/images/hero.png --input padding=0 --wait --json
```
