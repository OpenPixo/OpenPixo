import { useEffect, useRef } from 'react';
import { Button, Tag } from '@openpixo/components';
import type { StoreCatalogItem } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { useEntryCatalogs } from '../EntryCatalogs';
import { navigate } from '../../router';
import type { WorkshopKind } from '../../state/store';
import { engineName } from '../game/engine-names';
import { StoreCover } from './StoreCover';
import { StorePrice } from './StorePrice';
import { itemDescription, itemTitle, needsPurchase } from './workshop-catalog';
import styles from './StoreCard.module.css';

/**
 * A click anywhere on the card opens the item, except on another control inside it (Buy, Install).
 * The card handles the click itself because the browser sends it to the card, not to the title's
 * stretched target, when the press and release land on different layers while the hover lift animates.
 */
function opensItem(target: EventTarget, card: Element): boolean {
  const control = target instanceof Element ? target.closest('button, a, input, select, textarea') : null;
  return !control || !card.contains(control) || control.hasAttribute('data-card-open');
}

export function StoreCard({ item, installing = false, disabled = false, onInstall, onBuy, onStartGameWithPack, size = 'default', as: Wrapper = 'li' }: {
  item: StoreCatalogItem;
  installing?: boolean;
  disabled?: boolean;
  onInstall?: (item: StoreCatalogItem) => void;
  onBuy?: (item: StoreCatalogItem) => void;
  onStartGameWithPack?: (item: StoreCatalogItem) => void;
  /** `feature` is the large asset-pack card. */
  size?: 'default' | 'feature';
  as?: 'li' | 'div';
}) {
  const { t, locale } = useI18n();
  const { workshop } = useEntryCatalogs();
  // Scrolling past a row should not start a detail request for every card.
  const hover = useRef<number>();
  const cancelHover = () => window.clearTimeout(hover.current);
  useEffect(() => cancelHover, [workshop, item.name]);
  const prefetch = () => { void workshop.detail(item.name).refresh(); };
  const onHover = () => {
    cancelHover();
    hover.current = window.setTimeout(prefetch, 120);
  };
  const title = itemTitle(item, locale);
  const description = itemDescription(item, locale);
  const engines = item.engines.filter(engine => engine !== 'any');
  const paid = needsPurchase(item);
  const premium = Boolean(item.tags?.includes('premium'));
  return <Wrapper className={styles.slot} onPointerEnter={onHover} onPointerLeave={cancelHover} onFocus={prefetch}>
    <article className={styles.card} data-size={size} data-kind={item.kind} data-premium={premium ? 'true' : undefined} onClick={event => {
      if (!opensItem(event.target, event.currentTarget)) return;
      navigate({ kind: 'home', view: 'store', storeItemName: item.name });
    }}>
      <div className={styles.coverWrap}>
        <StoreCover item={item} zoom className={styles.cover} />
        {premium ? <span className={styles.premiumBadge}>{t('workshop.premium')}</span> : null}
      </div>
      <div className={styles.body}>
        <span className={styles.kind}>{t(`workshop.kind.${item.kind as WorkshopKind}`)}</span>
        <h3 className={styles.titleRow}>
          <button type="button" className={styles.title} data-card-open="">{title}</button>
        </h3>
        <p className={styles.description}>{description}</p>
        <div className={styles.footer}>
          <StorePrice item={item} />
          {engines.length ? <div className={styles.engines}>{engines.map(engine => <Tag key={engine}>{engineName(engine)}</Tag>)}</div> : null}
          {item.installedVersion || item.builtIn ? null : paid ? <Button variant="primary" size="sm" className={styles.action} disabled={disabled || !onBuy}
            aria-label={t('workshop.buyItem', { name: title })} onClick={() => onBuy?.(item)}>{t('workshop.buy')}</Button>
            : item.kind === 'asset-pack'
              ? onStartGameWithPack
                ? <Button variant="primary" size="sm" className={styles.action}
                  onClick={() => onStartGameWithPack(item)}>{t('workshop.pack.startNewGameShort')}</Button>
                : <Button variant="secondary" size="sm" className={styles.action}
                  onClick={() => navigate({ kind: 'home', view: 'store', storeItemName: item.name })}>{t('workshop.pack.addToGame')}</Button>
              : <Button variant="secondary" size="sm" className={styles.action} disabled={disabled || installing || !onInstall}
                aria-label={t('workshop.installItem', { name: title })} onClick={() => onInstall?.(item)}>{t(installing ? 'store.installing' : 'store.install')}</Button>}
        </div>
      </div>
    </article>
  </Wrapper>;
}
