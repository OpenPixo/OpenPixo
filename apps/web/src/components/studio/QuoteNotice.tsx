import type { RecipeRunQuote } from '@openpixo/contracts';
import { useI18n } from '../../i18n';

/** Show the extra picture and the external tool before someone confirms the request, and that a second press of an unanswered order is not a second charge. */
export function QuoteNotice({ quote, again, className }: { quote: RecipeRunQuote; again?: boolean | undefined; className?: string | undefined }) {
  const { t } = useI18n();
  return <>
    {quote.styleReference && <p className={className} role="status">{t('studio.styleReference.sending', { path: quote.styleReference })}</p>}
    {!quote.paid && quote.model.id && <p className={className} role="status">{t('studio.ownToolRoute', { model: quote.model.id })}</p>}
    {again && <p className={className} role="alert">{t('pay.again')}</p>}
  </>;
}
