import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { StoreCatalogItem, StoreItemDetail } from '@openpixo/contracts';
import { useOpenPixoAccount } from '../hooks/useOpenPixoAccount';
import { useI18n, type Locale } from '../i18n';
import { whenIdle } from '../runtime/when-idle';
import { fetchGameTemplates } from '../state/game-templates';
import { createEntry, type CacheEntry } from '../state/read-cache';
import { fetchStoreCatalog, fetchStoreItem, isWorkshopItem } from '../state/store';
import type { AppConfig } from '../types';
import { heroSlides, type WorkshopItem } from './store/workshop-catalog';
import { studioRecipes, studioStyles } from './studio/studio-cache';

const FRESH_MS = 30_000;

function createTemplates() {
  return createEntry(signal => fetchGameTemplates(signal), FRESH_MS);
}

/** Only warm the spotlight and the start of the first shelf, never remote icons. */
function warmCovers(items: StoreCatalogItem[]) {
  const visible = items.filter(isWorkshopItem) as WorkshopItem[];
  const first = heroSlides(visible)[0];
  if (!first) return;
  const spotlight = first.kind === 'toolkit' ? first.skills : [first.item];
  const covers = new Set([...spotlight, ...visible.filter(item => item.kind === 'asset-pack')].map(item => item.coverUrl));
  for (const url of [...covers].slice(0, 4)) {
    if (!url?.startsWith('/api/store/items/')) continue;
    const image = new Image();
    image.fetchPriority = 'low';
    image.src = url;
  }
}

function createWorkshop(locale: Locale) {
  const catalog = createEntry(signal => fetchStoreCatalog({}, locale, signal), FRESH_MS);
  const details = new Map<string, CacheEntry<StoreItemDetail>>();
  return {
    catalog,
    detail(name: string) {
      const key = name.toLowerCase();
      let entry = details.get(key);
      if (!entry) {
        entry = createEntry(signal => fetchStoreItem(name, locale, signal), FRESH_MS);
        details.set(key, entry);
        if (details.size > 12) details.delete(details.keys().next().value!);
      }
      return entry;
    },
    // A completed purchase or installation, or a price the cloud just named, beats any earlier GET,
    // including a read started on hover. Never carry a change into a different account.
    update(name: string, change: Partial<Pick<StoreCatalogItem, 'owned' | 'installedVersion' | 'pricing'>>) {
      const { value, pending } = catalog.get();
      if (value) catalog.set({ items: value.items.map(item => item.name === name ? { ...item, ...change } : item) });
      else if (pending) void catalog.refresh({ force: true });
      const entry = details.get(name.toLowerCase());
      if (!entry) return;
      const detail = entry.get();
      if (detail.value) entry.set({ ...detail.value, ...change });
      else if (detail.pending) void entry.refresh({ force: true });
    },
  };
}

interface EntryCatalogs {
  templates: ReturnType<typeof createTemplates>;
  workshop: ReturnType<typeof createWorkshop>;
  /** Undefined until the daemon has supplied the configured locations. */
  preferredParent?: string;
  /** The user said they have made games before, so New Game shows every engine at once. */
  experienced?: boolean;
}

const Catalogs = createContext<EntryCatalogs | null>(null);

/** Keep catalogues across page changes, but never across renderer sessions. */
export function EntryCatalogProvider({ config, prefetch, children }: {
  config: AppConfig | null;
  prefetch: boolean;
  children: ReactNode;
}) {
  const { locale } = useI18n();
  const { status } = useOpenPixoAccount({ load: false });
  const userId = status?.signedIn ? status.user?.id : null;
  const engines = JSON.stringify(config?.gameEnginePaths ?? {});
  const disabledSkills = JSON.stringify(config?.disabledSkills ?? []);
  const templates = useMemo(createTemplates, [engines]);
  const workshop = useMemo(() => createWorkshop(locale), [locale, userId, disabledSkills]);
  const preferredParent = config
    ? config.projectLocations?.find(location => location.id === config.defaultProjectLocationId)?.path ?? ''
    : undefined;
  const experienced = config?.gameExperience === 'experienced';
  const catalogs = useMemo(
    () => ({ templates, workshop, preferredParent, experienced }),
    [templates, workshop, preferredParent, experienced],
  );

  useEffect(() => {
    if (!prefetch) return;
    let active = true;
    const cancel = whenIdle(() => {
      if (document.visibilityState === 'hidden') return;
      void workshop.catalog.refresh().then(() => {
        const items = workshop.catalog.get().value?.items;
        if (active && items && document.visibilityState !== 'hidden') warmCovers(items);
      });
      prefetchStudioCatalogs(locale);
    });
    return () => { active = false; cancel(); };
  }, [prefetch, workshop, locale]);

  return <Catalogs.Provider value={catalogs}>{children}</Catalogs.Provider>;
}

export function prefetchStudioCatalogs(locale: Locale) {
  void studioRecipes().refresh();
  void studioStyles(locale).refresh();
}

export function useEntryCatalogs(): EntryCatalogs {
  const shared = useContext(Catalogs);
  const { locale } = useI18n();
  // Standalone surfaces own their own reads when rendered outside the shell.
  return useMemo(() => shared ?? { templates: createTemplates(), workshop: createWorkshop(locale) }, [shared, locale]);
}
