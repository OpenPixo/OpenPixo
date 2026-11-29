import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CAC } from "cac";

import { resolveRepoRoot } from "../catalog/export-catalog.ts";
import { parseMarketplace, readJson, readRecipe } from "./data.ts";

/**
 * What the website needs from this repository, in one file (`data/app.json`
 * in the website repository): the release notes, the official recipes and the
 * bundled Store snapshot. The website owns every page, word and price it shows;
 * this repository only says what the app ships.
 */
export interface SiteAppData {
  schema: 1;
  changelog: string;
  recipes: Record<string, unknown>[];
  marketplace: { plugins: Record<string, unknown>[] };
}

const STORE_FIELDS = ["name", "title", "description", "title_i18n", "description_i18n", "license", "pricing", "kind", "engines",
  "version", "tags", "assetLicense"] as const;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** Drops absent and empty values, so the website's strict parser sees only real fields. */
function compact(entry: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, entry[key]] as const)
    .filter(([, value]) => value !== undefined && value !== null && value !== ""));
}

export function exportSiteData(repoRoot: string): SiteAppData {
  const root = resolve(repoRoot);
  const recipesDir = join(root, "plugins/_official/recipes");
  const recipes = readdirSync(recipesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(recipesDir, entry.name, "pixo.json")))
    .map((entry) => entry.name).sort()
    .flatMap((name) => {
      const recipe = readRecipe(join(recipesDir, name, "pixo.json"));
      return recipe ? [compact(recipe as unknown as Record<string, unknown>, ["name", "title", "description", "title_i18n", "description_i18n", "surface", "category"])] : [];
    });
  const marketplace = readJson(join(root, "plugins/registry/official/openpixo-marketplace.json")) as { plugins?: unknown };
  // Validate with the same rules the website applies, then pass the source fields through.
  parseMarketplace(marketplace);
  const plugins = (marketplace.plugins as Record<string, unknown>[]).map((entry) => compact(entry, STORE_FIELDS));
  return { schema: 1, changelog: readFileSync(join(root, "CHANGELOG.md"), "utf8").replaceAll("\r\n", "\n"), recipes, marketplace: { plugins } };
}

export function writeSiteData(repoRoot: string, out: string): SiteAppData {
  const data = exportSiteData(repoRoot);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return data;
}

/**
 * Copies the Store artwork the app ships (`plugins/registry/official/covers` and `previews`) for
 * the website's Store pages: every entry's cover, and the numbered previews of asset packs, read in
 * order until one is missing as the app does. The output folder is the website's own copy and is
 * replaced as a whole, so a pack that left the catalogue loses its pictures too.
 */
export function writeStoreArtwork(repoRoot: string, outDir: string): { covers: number; previews: number } {
  const registry = join(resolve(repoRoot), "plugins/registry/official");
  const marketplace = readJson(join(registry, "openpixo-marketplace.json")) as { plugins?: unknown };
  parseMarketplace(marketplace);
  const out = resolve(outDir);
  rmSync(out, { recursive: true, force: true });
  let covers = 0;
  let previews = 0;
  for (const entry of marketplace.plugins as Record<string, unknown>[]) {
    const name = typeof entry.name === "string" ? entry.name : "";
    const slug = name.slice(name.lastIndexOf("/") + 1);
    if (!SLUG.test(slug)) continue;
    const cover = join(registry, "covers", `${slug}.webp`);
    if (existsSync(cover)) {
      mkdirSync(join(out, "covers"), { recursive: true });
      copyFileSync(cover, join(out, "covers", `${slug}.webp`));
      covers += 1;
    }
    if (entry.kind !== "asset-pack") continue;
    for (let index = 1; existsSync(join(registry, "previews", slug, `${index}.webp`)); index += 1) {
      mkdirSync(join(out, "previews", slug), { recursive: true });
      copyFileSync(join(registry, "previews", slug, `${index}.webp`), join(out, "previews", slug, `${index}.webp`));
      previews += 1;
    }
  }
  return { covers, previews };
}

export function registerSiteCommand(cli: CAC): void {
  cli.command("site <action>", "Export what the website needs from this repository (site export --out <website>/data/app.json)")
    .option("--out <path>", "Where to write the data file: data/app.json in the website repository")
    .option("--art <dir>", "Also copy the Store covers and pack previews here: public/assets/store in the website repository")
    .action((action: string, options: { out?: string; art?: string }) => {
      if (action !== "export") throw new Error(`Unsupported site action: ${action}`);
      if (!options.out) throw new Error("site export needs --out <website>/data/app.json");
      // pnpm runs the script from the package folder; a relative --out means where the command was typed.
      const out = resolve(process.env.INIT_CWD ?? process.cwd(), options.out);
      const data = writeSiteData(resolveRepoRoot(), out);
      console.log(`Wrote ${out}: ${data.recipes.length} recipes, ${data.marketplace.plugins.length} Store entries and the changelog.`);
      if (options.art) {
        const art = resolve(process.env.INIT_CWD ?? process.cwd(), options.art);
        const copied = writeStoreArtwork(resolveRepoRoot(), art);
        console.log(`Copied ${copied.covers} covers and ${copied.previews} pack previews to ${art}.`);
      }
      console.log('Run "pnpm generate" in the website repository next.');
    });
}
