import { useId } from 'react';
import { Select } from '@openpixo/components';
import {
  GAME_COMBATS,
  GAME_PROGRESSIONS,
  GAME_WORLDS,
  type GameArchitecture,
  type GameTemplateConflict,
} from '@openpixo/contracts';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import styles from './SetupFields.module.css';

const fields = [
  ['world', GAME_WORLDS],
  ['combat', GAME_COMBATS],
  ['progression', GAME_PROGRESSIONS],
] as const;

export function architectureLabels(t: ReturnType<typeof useT>, value?: GameArchitecture): string[] {
  return fields.flatMap(([key]) => value?.[key]
    ? [t(`game.launcher.architecture.${key}.${value[key]}` as keyof Dict)]
    : []);
}

export function kitRequirements(t: ReturnType<typeof useT>, conflicts: readonly GameTemplateConflict[]): string {
  return conflicts.slice(0, 2).map(({ field, supported }) => {
    const label = field === 'perspective' ? t('game.launcher.optionalPerspective') : t(`game.launcher.architecture.${field}`);
    const prefix = field === 'perspective' ? 'game.wizard.perspective' : `game.launcher.architecture.${field}`;
    const options = supported.map(value => t(`${prefix}.${value}` as keyof Dict)).join(' / ');
    return t('game.launcher.architecture.requirement', { label, options });
  }).join(' · ');
}

/** The answers a starter cannot do, in the words the user picked them by. */
export function conflictingAnswers(t: ReturnType<typeof useT>, conflicts: readonly GameTemplateConflict[], locale: string): string {
  return new Intl.ListFormat(locale).format(conflicts.map(({ field, requested }) =>
    t(`${field === 'perspective' ? 'game.wizard.perspective' : `game.launcher.architecture.${field}`}.${requested}` as keyof Dict)));
}

/** These optional choices describe the desired game even if it needs a plain starter. */
export function ArchitectureFields({ value, onChange, disabled }: {
  value?: GameArchitecture;
  onChange: (value: GameArchitecture | undefined) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const id = useId();
  return (
    <div className={styles.architectureGrid}>
      {fields.map(([key, options]) => (
        <div key={key} className={styles.field}>
          <label className={styles.label} htmlFor={id + key}>{t(`game.launcher.architecture.${key}`)}</label>
          <Select id={id + key} value={value?.[key] ?? ''} disabled={disabled} onChange={event => {
            const choice = options.find(option => option === event.target.value);
            if (choice) onChange({ ...value, [key]: choice });
            else {
              const next = { ...value };
              delete next[key];
              onChange(Object.keys(next).length ? next : undefined);
            }
          }}>
            <option value="">{t('game.launcher.architecture.any')}</option>
            {options.map(option => (
              <option key={option} value={option}>{t(`game.launcher.architecture.${key}.${option}` as keyof Dict)}</option>
            ))}
          </Select>
        </div>
      ))}
    </div>
  );
}
