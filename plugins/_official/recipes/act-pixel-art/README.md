# Turn into pixel art

Shrinks the picture to a pixel-art size with clean, fully solid or fully clear pixels, and limits it to 24 colours.

A local tool: it runs on this computer with no model, costs nothing and needs no price. 生成 offers it on any result
with one picture; the result is a new entry in history, saved into a game only when you press 保存到游戏.

## Inputs

- `source` (image-ref, required): the picture. From 生成 this is the result it is run on.
- `size` (select `32`, `64`, `128`, default `64`): Longest side.
- `name` (string, required): file name (lowercase, no spaces). From a result it is that result's name; from a saved
  picture it is that file's name.

## Pipeline

- `pixelate` to `size` on the longest side with `sample: average` and `enlarge: false` (kept small), then `palette` with 24 colours.
- Output: `{{engine.assetRoot}}/images/{{name}}_pixel` (written only when you adopt the result).

## CLI

```bash
pixo recipe run openpixo/act-pixel-art --source-run <runId> --candidate <candidateId> --wait --json
pixo recipe run openpixo/act-pixel-art --project <id> --input source=assets/images/hero.png --input size=64 --wait --json
```
