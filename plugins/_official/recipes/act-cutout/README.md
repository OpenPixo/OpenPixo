# AI cutout

Cuts the subject out of any picture, busy backgrounds included, on a transparent background at the picture's own size.

An action on a result: 生成 offers it on any result with a picture, and a saved picture can be given as `source`. It
runs on OpenPixo's hosted background-removal service (`openpixo-remove-bg`) for one credit, priced and confirmed like
every hosted run; no own tool makes it. For a flat background, the free local tool `act-remove-bg` does the same at no
cost.

## Inputs

- `source` (image-ref, required): the picture. From 生成 this is the result it is run on.
- `name` (string, required): file name (lowercase, no spaces). From a result it is that result's name; from a saved
  picture it is that file's name.

## Pipeline

- Surface: `image`; requires `remove-bg`, which only the hosted `openpixo-remove-bg` has. One result.
- The service reads only the picture: no art style, no size, no shape. The cutout keeps the picture's size.
- Output: `{{engine.assetRoot}}/images/{{name}}_cutout` (written only when you adopt the result).

## CLI

```bash
pixo recipe quote openpixo/act-cutout --source-run <runId> --candidate <candidateId> --json
pixo recipe run openpixo/act-cutout --source-run <runId> --candidate <candidateId> --quote <quoteId> --wait --json
```
