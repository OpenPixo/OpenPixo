import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Input, Textarea } from '@openpixo/components';
import { GAME_CONTROL_SCHEMES, GAME_LANGUAGES, GAME_PLAYER_MODES, GAME_SETUP_LIMITS } from '@openpixo/contracts';
import { Check, ChevronDown } from 'lucide-react';
import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { onRadioGroupKeyDown, radioTabIndex } from './radio-keys';
import { draftResolution, integerScaleTo1080p, perspectiveDimension, resolutionChoices, suggestedSetup, type LookFacts, type WizardDraft } from './wizard-state';
import styles from './SetupFields.module.css';

type Update = (patch: Partial<WizardDraft>) => void;

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter(item => item !== value) : [...list, value];
}

/**
 * Secondary options, folded away under "More settings". The body stays mounted
 * and animates with the shared `.accordion-collapsible`; while folded it is
 * inert, so focus and screen readers skip it. `reveal` opens it when something
 * inside needs the user.
 */
export function MoreSettings({ children, label, defaultOpen = false, reveal = false, openRequest, testId }: {
  children: ReactNode; label?: string; defaultOpen?: boolean; reveal?: boolean; openRequest?: number; testId?: string;
}) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (reveal) setOpen(true); }, [reveal]);
  useEffect(() => { if (openRequest) setOpen(true); }, [openRequest]);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (open) body.removeAttribute('inert'); else body.setAttribute('inert', '');
  }, [open]);
  return (
    <div className={styles.more} data-open={open} data-testid={testId}>
      <button type="button" className={styles.moreToggle} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
        <ChevronDown size={15} aria-hidden="true" className={styles.moreChevron} />
        {label ?? t('game.wizard.more')}
      </button>
      <div id={id} ref={bodyRef} className={`accordion-collapsible${open ? ' open' : ''}`} aria-hidden={!open}>
        <div className="accordion-collapsible-inner">
          <div className={styles.moreBody}>{children}</div>
        </div>
      </div>
    </div>
  );
}

/** A labelled row of compact toggles; `multiple` makes them checkboxes, otherwise a radio group. */
export function ChipGroup<T extends string>({ label, values, selected, multiple, labelFor, onToggle, hint }: {
  label: string; values: readonly T[]; selected: readonly T[]; multiple?: boolean;
  labelFor: (value: T) => string; onToggle: (value: T) => void; hint?: string;
}) {
  const id = useId();
  const anySelected = values.some(value => selected.includes(value));
  return (
    <fieldset className={styles.field}>
      <legend id={id} className={styles.label}>{label}</legend>
      <div className={styles.chips} role={multiple ? 'group' : 'radiogroup'} aria-labelledby={id} onKeyDown={multiple ? undefined : onRadioGroupKeyDown}>
        {values.map((value, index) => {
          const on = selected.includes(value);
          return (
            <button key={value} type="button" className={styles.chip} data-selected={on}
              role={multiple ? 'checkbox' : 'radio'} aria-checked={on} tabIndex={multiple ? undefined : radioTabIndex(on, index, anySelected)}
              onClick={() => onToggle(value)}>
              {multiple ? <span className={styles.chipTick} aria-hidden="true"><Check size={12} strokeWidth={2.5} /></span> : null}
              {labelFor(value)}
            </button>
          );
        })}
      </div>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
    </fieldset>
  );
}

/** A checkbox with a title and one line of explanation; `brand` marks the primary choice. */
export function ToggleRow({ checked, onChange, title, hint, disabled, tone }: {
  checked: boolean; onChange: (checked: boolean) => void; title: string; hint: string; disabled?: boolean; tone?: 'brand';
}) {
  return (
    <label className={styles.toggleRow} data-tone={tone}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
      <span>
        <strong>{title}</strong>
        <span className={styles.hint}>{hint}</span>
      </span>
    </label>
  );
}

/** Who plays and which languages the game speaks. */
export function AudienceFields({ draft, update }: { draft: WizardDraft; update: Update }) {
  const t = useT();
  const players = draft.players.some(mode => mode.startsWith('online')) ? 'online' : draft.players.includes('local-coop') ? 'local' : 'single';
  return (
    <>
      <ChipGroup label={t('game.wizard.players')} multiple values={GAME_PLAYER_MODES} selected={draft.players}
        labelFor={value => t(`game.wizard.player.${value}` as keyof Dict)}
        onToggle={value => update({ players: toggle(draft.players, value) })} hint={t(`game.wizard.playersHint.${players}`)} />
      <ChipGroup label={t('game.wizard.languages')} multiple values={GAME_LANGUAGES} selected={draft.languages}
        labelFor={value => t(`game.wizard.language.${value}` as keyof Dict)}
        onToggle={value => update({ languages: toggle(draft.languages, value) })} hint={t('game.wizard.languagesHint')} />
    </>
  );
}

/**
 * Screen size, scaling and controls. `draft` carries the suggestions already
 * (`withSuggestedSetup`), so each starts on a sensible answer and none is asked for.
 */
export function ScreenFields({ draft, update, looks }: { draft: WizardDraft; update: Update; looks: readonly LookFacts[] }) {
  const t = useT();
  const id = useId();
  const suggestion = suggestedSetup(draft, looks);
  const resolutions = [...resolutionChoices(draft, looks), 'custom'];
  const checked = resolutions.includes(draft.resolution);
  const invalid = draft.resolution === 'custom' && Boolean(draft.customWidth || draft.customHeight) && !draftResolution(draft);
  const threeDimensional = perspectiveDimension(draft.perspective) === '3d';
  // Stretching distorts the art; a setup that already has it keeps showing it.
  const scalings = draft.scaling === 'stretch' ? ['pixel-perfect', 'fit', 'stretch'] as const : ['pixel-perfect', 'fit'] as const;
  const label = (value: string) => {
    if (value === 'custom') return t('game.wizard.resolutionCustomHint');
    const scale = integerScaleTo1080p(value);
    return scale ? t('game.wizard.resolutionScale', { scale: String(scale) }) : t(`game.wizard.resolutionLabel.${value}` as keyof Dict);
  };
  return (
    <>
      <fieldset className={styles.field}>
        <legend id={`${id}-size`} className={styles.label}>{t(threeDimensional ? 'game.wizard.resolution3d' : 'game.wizard.resolution')}</legend>
        <div className={styles.resolutionGrid} role="radiogroup" aria-labelledby={`${id}-size`} onKeyDown={onRadioGroupKeyDown}>
          {resolutions.map((value, index) => (
            <button key={value} type="button" role="radio" aria-checked={draft.resolution === value} className={styles.resolution}
              tabIndex={radioTabIndex(draft.resolution === value, index, checked)} onClick={() => update({ resolution: value })}>
              <span className={styles.resolutionSize}>{value === 'custom' ? t('game.wizard.resolutionCustom') : value.replace('x', ' × ')}</span>
              <span className={styles.resolutionLabel}>
                {label(value)}
                {value === suggestion.resolution ? <span className={styles.suggested}>{t('game.wizard.suggested')}</span> : null}
              </span>
            </button>
          ))}
        </div>
        {draft.resolution === 'custom' ? (
          <div className={styles.customSize}>
            <Input aria-label={t('game.wizard.width')} placeholder={t('game.wizard.width')} inputMode="numeric" value={draft.customWidth}
              aria-invalid={invalid || undefined} onChange={event => update({ customWidth: event.target.value.replace(/\D/g, '') })} />
            <span aria-hidden="true">×</span>
            <Input aria-label={t('game.wizard.height')} placeholder={t('game.wizard.height')} inputMode="numeric" value={draft.customHeight}
              aria-invalid={invalid || undefined} onChange={event => update({ customHeight: event.target.value.replace(/\D/g, '') })} />
          </div>
        ) : null}
        <p className={styles.hint}>{t(threeDimensional ? 'game.wizard.resolutionHint3d' : 'game.wizard.resolutionHint')}</p>
      </fieldset>
      {threeDimensional ? null : (
        <ChipGroup label={t('game.wizard.scaling')} values={scalings} selected={[draft.scaling]}
          labelFor={value => t(`game.wizard.scaling.${value}` as keyof Dict)}
          // Scaling follows the suggested size until one is chosen, so choosing it settles both.
          onToggle={value => update({ resolution: draft.resolution, scaling: value })}
          hint={t(`game.wizard.scalingHint.${draft.scaling}` as keyof Dict)} />
      )}
      <ChipGroup label={t('game.wizard.controls')} multiple values={GAME_CONTROL_SCHEMES} selected={draft.controls}
        labelFor={value => t(`game.wizard.control.${value}` as keyof Dict)}
        onToggle={value => update({ controls: toggle(draft.controls, value) })} hint={t('game.wizard.controlsHint')} />
    </>
  );
}

export function NotesField({ draft, update }: { draft: WizardDraft; update: Update }) {
  const t = useT();
  const id = useId();
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>{t('game.wizard.notes')}</label>
      <Textarea id={id} className={styles.textarea} rows={2} value={draft.notes} maxLength={GAME_SETUP_LIMITS.notes}
        placeholder={t('game.wizard.notesPlaceholder')} onChange={event => update({ notes: event.target.value })} />
    </div>
  );
}
