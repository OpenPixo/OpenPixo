import { useEffect, useId, useState, type ReactNode } from 'react';
import { Button, Dialog, DialogFooter, VisuallyHidden } from '@openpixo/components';
import type { StoreCatalogItem, StorePurchaseResponse } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { isCloudAccountAvailable, refreshOpenPixoCredits, useOpenPixoAccount, useOpenPixoCredits } from '../../hooks/useOpenPixoAccount';
import { usePaidRequest, type PaidAnswers, type PaidOrder } from '../../hooks/usePaidRequest';
import { purchaseStoreItem, storeErrorCode, StoreRequestError, type WorkshopKind } from '../../state/store';
import { formatCredits, unavailableReasonKey } from '../account/account-format';
import { SignInPanel } from '../account/CloudSignIn';
import { StoreCover } from './StoreCover';
import { CreditAmount } from './StorePrice';
import { itemTitle } from './workshop-catalog';
import styles from './BuyDialog.module.css';

type Phase = 'confirm' | 'success' | 'soon';

const ANSWERS: PaidAnswers = {
  // The daemon answers 5xx when the cloud gave it none; a closed Workshop is an answer.
  unanswered: error => !(error instanceof StoreRequestError) || (error.status >= 500 && error.code !== 'STORE_PURCHASE_UNAVAILABLE'),
  // The cloud looks whether the item is owned before it compares prices, so an earlier press did not buy it either.
  numberRefused: error => storeErrorCode(error) === 'STORE_PRICE_CHANGED',
};

/**
 * Spending credits on one paid Workshop item. Every account situation gets
 * its own state (checking, unavailable, signed out, short on credits, ready),
 * and the "purchases open soon" answer is a friendly end state, not an error.
 * A price that changed is shown and asked about again; it is never paid without another press.
 */
export function BuyDialog({ item, open, onClose, onPurchased, onPriceChanged, onChooseGame, onGetCredits }: {
  item: StoreCatalogItem | null;
  open: boolean;
  onClose: () => void;
  onPurchased: (item: StoreCatalogItem, result: StorePurchaseResponse) => void;
  /** The item costs `credits` now. The catalogue has to say so, here and wherever else the price is shown. */
  onPriceChanged: (item: StoreCatalogItem, credits: number) => void;
  /**
   * Offered after a purchase made away from the item's page, to open the page where a game is picked.
   * Buying never adds anything to a game: the user chooses the game, then adds.
   */
  onChooseGame?: (item: StoreCatalogItem) => void;
  onGetCredits: () => void;
}) {
  const { t, locale } = useI18n();
  const titleId = useId();
  const account = useOpenPixoAccount();
  const available = isCloudAccountAvailable(account.status);
  const signedIn = available && Boolean(account.status?.signedIn);
  const credits = useOpenPixoCredits(signedIn);
  const [phase, setPhase] = useState<Phase>('confirm');
  const [error, setError] = useState('');
  const [result, setResult] = useState<StorePurchaseResponse>();
  const { busy, pay, unanswered } = usePaidRequest(ANSWERS);
  useEffect(() => { if (open) { setPhase('confirm'); setError(''); setResult(undefined); } }, [open, item?.name]);
  if (!item) return null;

  const title = itemTitle(item, locale);
  const price = item.pricing.credits ?? 0;
  const balance = credits.credits?.available;
  const order: PaidOrder = { what: { kind: 'workshop-item', name: item.name }, price };
  // An earlier press got no answer. It can be asked about whatever is left: its credits may be what is missing.
  const mayBePaid = unanswered(order) !== null;
  const missing = balance === undefined ? 0 : Math.max(0, price - balance), shortfall = busy || mayBePaid ? 0 : missing;
  const fmt = (value: number) => formatCredits(value, locale);

  async function buy() {
    if (!item || busy) return;
    setError('');
    // The cloud charges an item once per account, so the order's number has nothing to add here.
    const answer = await pay(order, (_number, agreed) => purchaseStoreItem({ name: item.name, version: item.version, ...(agreed === null ? {} : { expectedCredits: agreed }) }));
    if (answer.kind === 'paid') {
      setResult(answer.value);
      setPhase('success');
      onPurchased(item, answer.value);
      return;
    }
    if (!('error' in answer)) return;
    const cause = answer.error, code = storeErrorCode(cause);
    if (code === 'STORE_PURCHASE_UNAVAILABLE') { setPhase('soon'); return; }
    if (code === 'INSUFFICIENT_CREDITS') { setError(t('workshop.buy.insufficientTitle')); return; }
    if (code === 'UNAUTHORIZED' || code === 'ACCOUNT_SIGNED_OUT' || code === 'ACCOUNT_LOGIN_EXPIRED') { setError(t('workshop.buy.signInAgain')); return; }
    if (cause instanceof StoreRequestError && code === 'STORE_PRICE_CHANGED') {
      const { credits: now } = cause;
      setError(now === undefined ? t('pay.priceChanged') : t('workshop.buy.priceChanged', { count: fmt(now) }));
      if (now !== undefined) onPriceChanged(item, now);
      return;
    }
    console.warn('[Store] purchase failed:', cause);
    // Without an answer, `pay.again` below says what to do.
    if (answer.kind === 'refused') setError(t('workshop.buy.failed'));
  }

  const getCredits = () => { onClose(); onGetCredits(); };
  const close = <Button variant="ghost" disabled={busy} onClick={onClose}>{t('workshop.buy.close')}</Button>;

  let body: ReactNode;
  let footer: ReactNode;
  if (phase === 'success') {
    body = <div className={styles.outcome} data-state="success">
      <span className={styles.outcomeMark} aria-hidden="true" />
      <h3>{t('workshop.buy.successTitle')}</h3>
      <p>{t('workshop.buy.successBody', { name: title, count: fmt(result?.creditsSpent ?? price), balance: fmt(result?.balance ?? 0) })}</p>
      {item.kind === 'asset-pack' ? <p className={styles.muted}>{t('workshop.buy.packNext')}</p> : null}
    </div>;
    footer = <>{close}{onChooseGame ? <Button variant="primary" onClick={() => { onClose(); onChooseGame(item); }}>{t('workshop.buy.chooseGame')}</Button> : null}</>;
  } else if (phase === 'soon') {
    body = <div className={styles.outcome} data-state="soon">
      <span className={styles.outcomeMark} aria-hidden="true" />
      <h3>{t('workshop.buy.soonTitle')}</h3>
      <p>{t('workshop.buy.soonBody', { name: title })}</p>
    </div>;
    footer = <Button variant="primary" onClick={onClose}>{t('workshop.buy.gotIt')}</Button>;
  } else if (account.loading) {
    body = <p className={styles.muted} role="status">{t('workshop.buy.checking')}</p>;
    footer = close;
  } else if (!available) {
    body = <p className={styles.muted}>{t(unavailableReasonKey(account.status?.availability ?? null) ?? 'account.unavailableOffline')}</p>;
    footer = close;
  } else if (!signedIn) {
    body = <div className={styles.signIn}>
      <h3>{t('workshop.buy.signedOutTitle')}</h3>
      <p className={styles.muted}>{t('workshop.buy.signedOutBody')}</p>
      <SignInPanel onSignedIn={() => { void refreshOpenPixoCredits(); }} />
    </div>;
    footer = close;
  } else if (credits.loading) {
    body = <p className={styles.muted} role="status">{t('workshop.buy.checking')}</p>;
    footer = close;
  } else if (balance === undefined) {
    body = <div role="alert" className={styles.inlineError}>{t('account.creditsLoadFailed')}</div>;
    footer = <>{close}<Button variant="primary" onClick={() => { void credits.refresh(); }}>{t('account.retry')}</Button></>;
  } else {
    body = <>
      <dl className={styles.ledger}>
        <div><dt>{t('workshop.buy.balance')}</dt><dd><CreditAmount credits={balance} /></dd></div>
        <div><dt>{t('workshop.buy.price')}</dt><dd className={styles.minus}>−&nbsp;<CreditAmount credits={price} /></dd></div>
        {mayBePaid || missing > shortfall ? null : <div className={styles.total} data-short={shortfall > 0}><dt>{t('workshop.buy.after')}</dt>
          <dd>{shortfall > 0 ? <span className={styles.short}>{t('workshop.buy.shortfall', { count: fmt(shortfall) })}</span> : <CreditAmount credits={balance - price} />}</dd></div>}
      </dl>
      {shortfall > 0 ? <p className={styles.hint}>{t('workshop.buy.insufficientBody')}</p> : null}
      <p className={styles.note}>{t('workshop.buy.note')}</p>
      {mayBePaid ? <p className={styles.inlineError} role="alert">{t('pay.again')}</p> : null}
    </>;
    footer = <>
      <Button variant="ghost" disabled={busy} onClick={onClose}>{t('store.action.cancel')}</Button>
      {shortfall > 0 ? <Button variant="primary" onClick={getCredits}>{t('workshop.credits.get')}</Button>
        : <Button variant="primary" disabled={busy} onClick={() => { void buy(); }}>{busy ? t('workshop.buy.buying') : t('workshop.buy.confirm', { count: fmt(price) })}</Button>}
    </>;
  }

  return <Dialog open={open} onClose={onClose} size="sm" ariaLabelledBy={titleId} closeOnBackdrop={!busy} closeOnEscape={!busy}
    className={styles.dialog} data-testid="workshop-buy-dialog">
    <div className={styles.head}>
      <div className={styles.thumb}><StoreCover item={item} eager /></div>
      <div className={styles.headCopy}>
        <span className={styles.kind}>{t('workshop.buy.eyebrow')} · {t(`workshop.kind.${item.kind as WorkshopKind}`)}</span>
        <h2 id={titleId} className={styles.title}>{title}</h2>
        <span className={styles.price}><CreditAmount credits={price} /></span>
      </div>
    </div>
    <div className={styles.body}>
      {body}
      {error ? <p className={styles.inlineError} role="alert">{error}</p> : null}
      <VisuallyHidden role="status" aria-live="polite">
        {phase === 'success' ? t('workshop.buy.successTitle') : phase === 'soon' ? t('workshop.buy.soonTitle') : ''}
      </VisuallyHidden>
    </div>
    <DialogFooter className={styles.footer}>{footer}</DialogFooter>
  </Dialog>;
}
