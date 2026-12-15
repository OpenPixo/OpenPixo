import type { RecipeRunQuote } from '@openpixo/contracts';
import { useI18n } from '../../i18n';

/** Show the extra picture and the external tool before someone confirms the request. */
export function QuoteNotice({ quote, className }: { quote: RecipeRunQuote; className?: string | undefined }) {
  const { t } = useI18n();
  return <>
    {quote.styleReference && <p className={className} role="status">{t('studio.styleReference.sending', { path: quote.styleReference })}</p>}
    {!quote.paid && quote.model.id && <p className={className} role="status">{t('studio.ownToolRoute', { model: quote.model.id })}</p>}
  </>;
}
