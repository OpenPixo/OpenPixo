import type { MarketplacePluginEntry, StoreItemKind } from '../plugins/marketplace.js';
import type { PluginExample } from '../plugins/manifest.js';
import type { ArtStyle } from './styles.js';

export interface StoreCatalogQuery {
  kind?: StoreItemKind;
  engine?: string;
  q?: string;
  pricing?: 'free' | 'paid';
}

export interface StoreCatalogItem extends Pick<MarketplacePluginEntry,
  'name' | 'version' | 'title' | 'title_i18n' | 'description' | 'description_i18n' | 'assetLicense'> {
  kind: StoreItemKind;
  engines: string[];
  /** `listCredits` on a free item is its usual price, shown struck through beside "free for a limited time". */
  pricing: NonNullable<MarketplacePluginEntry['pricing']>;
  license: string;
  installedVersion?: string;
  examples?: PluginExample[];
  style?: ArtStyle;
  /** Daemon-served cover artwork (`/api/store/items/:name/cover`), absent when the item ships none. */
  coverUrl?: string;
  /** Catalogue tags (genre, contents, mood) used for Workshop shelves and search. */
  tags?: string[];
  /** True once the signed-in account owns this paid item. Always absent for free items. */
  owned?: boolean;
  /**
   * Present when this skill ships with OpenPixo and the agent already reads it
   * whenever a task calls for it, in every project on a matching engine: there
   * is nothing to install. `enabled` is false when the user switched it off
   * (app config `disabledSkills`); `skillId` is the id that switch uses.
   */
  builtIn?: { skillId: string; enabled: boolean };
}

export interface StoreCatalogResponse { items: StoreCatalogItem[] }

export interface StoreItemDetail extends StoreCatalogItem {
  previews: string[];
  requires: NonNullable<MarketplacePluginEntry['requires']>;
  versions: string[];
}

export interface StoreInstallRequest {
  name: string;
  version?: string;
  projectId?: string;
}

export interface StoreInstallResponse {
  pluginId: string;
  name: string;
  version: string;
  projectId?: string;
  /** An asset pack's folder inside the project, relative to the project root (`assets/packs/<pack>`). */
  folder?: string;
  /** How many files an asset pack wrote. */
  files?: number;
  warnings: string[];
}

/** One file of a Workshop asset pack, as `pack.json` lists it. Paths are relative to the pack folder. */
export interface WorkshopPackFile {
  path: string;
  size: number;
  sha256: string;
  /** `icon`, `ui-panel`, `ui-button`, `ui-element`, `sprite`, `sprite-frame`, `sheet` or `readme`. */
  kind: string;
  /** What the image shows. */
  title: string;
  /** How a game uses it. */
  use: string;
  sheet?: string;
  width?: number;
  height?: number;
}

/** `pack.json` at the root of an installed asset pack: what every file is, for people and agents. */
export interface WorkshopPackManifest {
  schema: 1;
  name: string;
  version: string;
  title: string;
  license: string;
  commercialUse: boolean;
  attributionRequired: boolean;
  files: WorkshopPackFile[];
  animations: Array<{ name: string; frames: string[]; fps: number }>;
}

/** Spend credits on a paid Workshop item. The cloud prices it by SKU. */
export interface StorePurchaseRequest {
  name: string;
  version?: string;
  /**
   * The price the user saw and agreed to. When the item costs something else now, the answer is STORE_PRICE_CHANGED
   * with `StorePriceChangedDetails`, and nothing is charged. Without it the item costs what it costs now.
   */
  expectedCredits?: number;
}

/** `error.details` of STORE_PRICE_CHANGED: the price now, when the cloud said it. */
export interface StorePriceChangedDetails { credits: number }

export interface StorePurchaseResponse {
  name: string;
  version: string;
  creditsSpent: number;
  /** Available credits after the purchase. */
  balance: number;
  entitlementId: string;
}
