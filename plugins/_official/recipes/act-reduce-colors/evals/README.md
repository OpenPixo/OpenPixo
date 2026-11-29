# Evals: openpixo/act-reduce-colors

Status: passed: local tool, model `local` (no provider, nothing to spend).

This recipe runs only OpenPixo's own image steps on this computer, so the same picture always gives the
same file. `apps/daemon/tests/recipes/local-tools.test.ts` runs this manifest through the real recipe routes,
executor and image steps on real pictures and checks the result's pixels, size and file name.
