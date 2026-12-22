import { useId, useState } from 'react';
import { Input, Select } from '@openpixo/components';
import { GAME_PERSPECTIVES, GAME_SETUP_LIMITS, type GamePerspective } from '@openpixo/contracts';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { ArchitectureFields } from './ArchitectureFields';
import { GENRE_GROUPS, type WizardDraft } from './wizard-state';
import styles from '../NewGameDialog.module.css';

/**
 * Title, type and view, each optional, then how the world, combat and growth
 * work for anyone who already knows. The type and the view explain themselves
 * in plain words once chosen, and a type that is not listed can be written in.
 */
export function GameDetailFields({ draft, update, disabled }: {
  draft: WizardDraft; update: (patch: Partial<WizardDraft>) => void; disabled?: boolean;
}) {
  const t = useT();
  const id = useId();
  const [systemsOpen] = useState(Boolean(draft.architecture));
  return (
    <>
      <div className={styles.optionalField} data-wide="true">
        <label htmlFor={`${id}-title`}>{t('game.launcher.optionalTitle')}</label>
        <Input id={`${id}-title`} value={draft.title} maxLength={GAME_SETUP_LIMITS.title} disabled={disabled}
          placeholder={t('game.launcher.optionalTitlePlaceholder')} onChange={event => update({ title: event.target.value })} />
      </div>
      <div className={styles.optionalField}>
        <label htmlFor={`${id}-genre`}>{t('game.launcher.optionalGenre')}</label>
        <Select id={`${id}-genre`} value={draft.genre} disabled={disabled} aria-describedby={draft.genre ? `${id}-genre-hint` : undefined}
          onChange={event => update({ genre: event.target.value as WizardDraft['genre'] })}>
          <option value="">{t('game.launcher.optionalGenreAny')}</option>
          {GENRE_GROUPS.map(group => (
            <optgroup key={group.id} label={t(`game.wizard.genreGroup.${group.id}` as keyof Dict)}>
              {group.genres.map(genre => <option key={genre} value={genre}>{t(`game.wizard.genre.${genre}` as keyof Dict)}</option>)}
            </optgroup>
          ))}
          <option value="custom">{t('game.wizard.genre.custom')}</option>
        </Select>
        {draft.genre === 'custom' ? (
          <Input aria-label={t('game.wizard.genreCustomPlaceholder')} value={draft.genreCustom} maxLength={GAME_SETUP_LIMITS.genre} disabled={disabled}
            placeholder={t('game.wizard.genreCustomPlaceholder')} onChange={event => update({ genreCustom: event.target.value })} />
        ) : draft.genre ? <p id={`${id}-genre-hint`} className={styles.optionalHint}>{t(`game.wizard.genreHint.${draft.genre}` as keyof Dict)}</p> : null}
      </div>
      <div className={styles.optionalField}>
        <label htmlFor={`${id}-view`}>{t('game.launcher.optionalPerspective')}</label>
        <Select id={`${id}-view`} value={draft.perspective} disabled={disabled} aria-describedby={draft.perspective ? `${id}-view-hint` : undefined}
          onChange={event => update({ perspective: event.target.value as GamePerspective | '' })}>
          <option value="">{t('game.launcher.optionalPerspectiveAny')}</option>
          {GAME_PERSPECTIVES.map(view => <option key={view} value={view}>{t(`game.wizard.perspective.${view}` as keyof Dict)}</option>)}
        </Select>
        {draft.perspective ? <p id={`${id}-view-hint`} className={styles.optionalHint}>{t(`game.wizard.perspectiveHint.${draft.perspective}` as keyof Dict)}</p> : null}
      </div>
      <details className={styles.modulePicker} open={systemsOpen}>
        <summary>{t('game.launcher.systems')}</summary>
        <ArchitectureFields value={draft.architecture} disabled={disabled} onChange={architecture => update({ architecture })} />
      </details>
    </>
  );
}
