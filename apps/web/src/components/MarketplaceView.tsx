import { Button } from '@openpixo/components';
import { PRODUCT_CLI_NAME } from '@openpixo/contracts';
import { usePageNavigationReady } from '../observability/navigation-timing';
// Plan G4 / spec §11.6 — Marketplace catalog grid.
//
// Lists every installed plugin as a card grid (the most reliable
// snapshot of what the user can apply right now). Configured
// marketplaces are rendered as a secondary "Catalogs" panel so the
// user can register / refresh / remove without leaving the page.
//
// Click a card → navigate to /marketplace/:id (PluginDetailView).
// The installed catalogue is reached from Advanced settings.

import { useEffect, useState } from 'react';
import type { InstalledPluginRecord } from '@openpixo/contracts';
import { listPlugins, readCachedVisiblePlugins, type PluginMarketplace } from '../state/projects';
import { navigate } from '../router';
import { useI18n } from '../i18n';
import { localizePluginDescription, localizePluginTitle } from './plugins-home/localization';

export function MarketplaceView() {
  const { locale, t } = useI18n();
  const [plugins, setPlugins] = useState<InstalledPluginRecord[] | null>(null);
  const [marketplaces, setMarketplaces] = useState<PluginMarketplace[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const rows = plugins ?? readCachedVisiblePlugins();
  const loading = rows === null;
  usePageNavigationReady({
    page: 'marketplace',
    visible: !loading,
    ready: plugins !== null && marketplaces !== null && !loadFailed,
    failure: loadFailed,
  });
  const [filter, setFilter] = useState<'all' | 'trusted' | 'restricted'>('all');

  useEffect(() => {
    let cancelled = false;
    // The CLI can change installed plugins outside the app. Revalidate on
    // entry without blocking the grid on either read when it is already warm.
    void listPlugins().then((result) => {
      if (cancelled) return;
      const current = readCachedVisiblePlugins();
      if (current !== result) setLoadFailed(true);
      setPlugins(current ?? []);
    });
    void fetch('/api/marketplaces')
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        if (!cancelled) setMarketplaces(data?.marketplaces ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setMarketplaces([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const visible = (rows ?? []).filter((p) => filter === 'all' || p.trust === filter);

  return (
    <div className="marketplace-view" data-testid="marketplace-view">
      <header className="marketplace-view__header">
        <Button size="sm" variant="ghost" onClick={() => navigate({ kind: 'home', view: 'settings' })}>
          <span aria-hidden="true">←</span> {t('settings.title')}
        </Button>
        <h1>{t('marketplace.title')}</h1>
        <div className="marketplace-view__filters">
          <button
            type="button"
            data-active={filter === 'all'}
            onClick={() => setFilter('all')}
          >
            {t('common.all')}
          </button>
          <button
            type="button"
            data-active={filter === 'trusted'}
            onClick={() => setFilter('trusted')}
          >
            {t('marketplace.filterTrusted')}
          </button>
          <button
            type="button"
            data-active={filter === 'restricted'}
            onClick={() => setFilter('restricted')}
          >
            {t('marketplace.filterRestricted')}
          </button>
        </div>
      </header>

      {loading ? (
        <div className="marketplace-view__loading">{t('common.loading')}</div>
      ) : null}

      <section className="marketplace-view__grid" data-testid="marketplace-grid">
        {visible.length === 0 && !loading ? (
          <div className="marketplace-view__empty">
            {t('marketplace.emptyBefore')} <code>{PRODUCT_CLI_NAME} plugin install &lt;source&gt;</code>{t('marketplace.emptyAfter')}
          </div>
        ) : null}
        {visible.map((p) => (
          <button
            type="button"
            key={p.id}
            className="marketplace-view__card"
            onClick={() => navigate({ kind: 'marketplace-detail', pluginId: p.id })}
            data-plugin-id={p.id}
          >
            <div className="marketplace-view__card-title">{localizePluginTitle(locale, p)}</div>
            {localizePluginDescription(locale, p) ? (
              <div className="marketplace-view__card-desc">{localizePluginDescription(locale, p)}</div>
            ) : null}
            <div className="marketplace-view__card-meta">
              <span>v{p.version}</span>
              <span>{t('marketplace.trustPrefix')}{p.trust}</span>
              <span>{p.sourceKind}</span>
            </div>
          </button>
        ))}
      </section>

      <section className="marketplace-view__catalogs" data-testid="marketplace-catalogs">
        <h2>{t('marketplace.catalogsTitle')}</h2>
        {marketplaces === null ? (
          <div>{t('common.loading')}</div>
        ) : marketplaces.length === 0 ? (
          <div>
            {t('marketplace.catalogsEmpty')} <code>{PRODUCT_CLI_NAME} marketplace add &lt;url&gt;</code>.
          </div>
        ) : (
          <ul>
            {marketplaces.map((m) => (
              <li key={m.id}>
                <strong>{m.manifest.name ?? m.url}</strong>{' '}
                <span className="marketplace-view__catalog-trust">{t('marketplace.trustPrefix')}{m.trust}</span>
                {' · '}
                <a href={m.url} target="_blank" rel="noreferrer">{m.url}</a>
                {' · '}
                {t('marketplace.pluginCount', { count: String(m.manifest.plugins?.length ?? 0) })}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
