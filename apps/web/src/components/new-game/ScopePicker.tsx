import { GAME_SCOPES, type GameScope } from '@openpixo/contracts';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { onRadioGroupKeyDown, radioTabIndex } from './radio-keys';
import styles from '../NewGameDialog.module.css';

/** How big the game is meant to be. One is always chosen, so it never blocks. */
export function ScopePicker({ value, onChange, disabled }: { value: GameScope; onChange: (scope: GameScope) => void; disabled?: boolean }) {
  const t = useT();
  return (
    <fieldset className={styles.section} disabled={disabled}>
      <legend className={styles.label}>{t('game.launcher.scopeLabel')}</legend>
      <div className={styles.scopeGroup} role="radiogroup" aria-label={t('game.launcher.scopeLabel')} onKeyDown={onRadioGroupKeyDown}>
        {GAME_SCOPES.map((scope, index) => (
          <button key={scope} type="button" role="radio" aria-checked={value === scope} tabIndex={radioTabIndex(value === scope, index, true)}
            className={styles.scopePill} onClick={() => onChange(scope)}>
            <span className={styles.scopePillTitle}>{t(`game.wizard.scope.${scope}` as keyof Dict)}</span>
            <span className={styles.scopePillMeta}>{t(`game.wizard.scopeTime.${scope}` as keyof Dict)} · {t(`game.wizard.scopeHint.${scope}` as keyof Dict)}</span>
          </button>
        ))}
      </div>
      {/* The times above are for the whole game. To someone new, "3–15 days" read as the wait before they could play. */}
      <p className={styles.scopeFirst}>{t('game.launcher.scopeFirst')}</p>
    </fieldset>
  );
}
