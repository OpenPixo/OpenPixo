# Enlarge with sharp pixels

Makes the picture 2, 3 or 4 times bigger without blurring, so pixel art stays crisp.

A local tool: it runs on this computer with no model, costs nothing and needs no price. 生成 offers it on any result
with one picture; the result is a new entry in history, saved into a game only when you press 保存到游戏.

## Inputs

- `source` (image-ref, required): the picture. From 生成 this is the result it is run on.
- `scale` (select `2`, `3`, `4`, default `2`): Scale.
- `name` (string, required): file name (lowercase, no spaces). From a result it is that result's name; from a saved
  picture it is that file's name.

## Pipeline

- `resize` by `scale` with `filter: nearest`.
- Output: `{{engine.assetRoot}}/images/{{name}}_x{{scale}}` (written only when you adopt the result).

## CLI

```bash
pixo recipe run openpixo/act-resize --source-run <runId> --candidate <candidateId> --wait --json
pixo recipe run openpixo/act-resize --project <id> --input source=assets/images/hero.png --input scale=2 --wait --json
```
