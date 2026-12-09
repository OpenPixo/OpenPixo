import { Fragment } from 'react';
import { useI18n } from '../../i18n';
import neutral from './tools-theme.module.css';

/** Where a page under 工具 is: `工具 / 我的动态角色`. A step with somewhere to go is a link; one without is where you are. */
export function Crumbs({ trail }: { trail: ReadonlyArray<{ label: string; onClick?: () => void }> }) {
  const { t } = useI18n();
  return <nav className={neutral.crumbs} aria-label={t('tools.title')} data-testid="tools-crumbs">
    {trail.map((step, i) => <Fragment key={`${i}:${step.label}`}>
      {i > 0 && <span className={neutral.crumbSep} aria-hidden="true">/</span>}
      {step.onClick
        ? <button type="button" onClick={step.onClick}>{step.label}</button>
        : <span aria-current="page">{step.label}</span>}
    </Fragment>)}
  </nav>;
}
