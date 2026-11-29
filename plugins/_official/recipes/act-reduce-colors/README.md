# Reduce colours

Redraws the picture with only its most used colours, and saves that palette as .gpl and .hex files.

A local tool: it runs on this computer with no model, costs nothing and needs no price. 生成 offers it on any result
with one picture; the result is a new entry in history, saved into a game only when you press 保存到游戏.

## Inputs

- `source` (image-ref, required): the picture. From 生成 this is the result it is run on.
- `colors` (select `4`, `8`, `16`, `32`, default `16`): Colours.
- `name` (string, required): file name (lowercase, no spaces). From a result it is that result's name; from a saved
  picture it is that file's name.

## Pipeline

- `palette` with `apply: true`: the most used colours, every visible pixel moved to the nearest one.
- Output: `{{engine.assetRoot}}/images/{{name}}_{{colors}}colors` (written only when you adopt the result).

## CLI

```bash
pixo recipe run openpixo/act-reduce-colors --source-run <runId> --candidate <candidateId> --wait --json
pixo recipe run openpixo/act-reduce-colors --project <id> --input source=assets/images/hero.png --input colors=16 --wait --json
```
