import { readdir, unlink } from "node:fs/promises";
import { join, relative } from "node:path";

export function isPrivateConfig(name: string): boolean {
  return /^\.env(?:\.|$)|^\.npmrc$/i.test(name);
}

// Dependencies and after-pack hooks can introduce files outside the builder's
// normal glob filters. Only strip files from the newly assembled staging tree.
// Cache hits and extracted archives are read-only and must fail closed.
export async function checkDistributionConfig(root: string, mode: "strip" | "reject"): Promise<void> {
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop()!;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Unexpected link in Windows distribution: " + relative(root, path));
      if (isPrivateConfig(entry.name)) {
        if (mode === "reject" || !entry.isFile()) {
          throw new Error("Private configuration in Windows distribution: " + relative(root, path));
        }
        await unlink(path);
      } else if (entry.isDirectory()) {
        pending.push(path);
      }
    }
  }
}
