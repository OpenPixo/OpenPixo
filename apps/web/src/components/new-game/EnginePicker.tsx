import { useId, type CSSProperties, type ReactNode } from 'react';
import type { GameEngineOption, GameTemplateSummary } from '@openpixo/contracts';
import { Check } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { splitTemplateName } from '../new-game-target';
import { onRadioGroupKeyDown, radioTabIndex } from './radio-keys';
import { SAMPLE_TEMPLATE_ID, templateDimension } from './wizard-state';
import styles from '../NewGameDialog.module.css';

const FRIENDLY_DESCRIPTIONS: Partial<Record<string, keyof Dict>> = {
  'phaser3-vite': 'game.launcher.engine.phaser3-vite',
  'threejs-vite': 'game.launcher.engine.threejs-vite',
  'godot4-2d': 'game.launcher.engine.godot4-2d',
  'godot4-3d': 'game.launcher.engine.godot4-3d',
  [SAMPLE_TEMPLATE_ID]: 'game.template.phaser3-sample-platformer',
};

/** A starter's name and one-line description in the UI language. */
export function useStarterText() {
  const { t, locale } = useI18n();
  const name = (template: GameTemplateSummary) => locale === 'zh-CN' ? template.nameZhCN || template.name : template.name;
  const description = (template: GameTemplateSummary) => {
    const friendly = FRIENDLY_DESCRIPTIONS[template.id];
    return friendly ? t(friendly) : (locale === 'zh-CN' ? template.descriptionZhCN : undefined) || template.description;
  };
  return { name, description };
}

/**
 * What the game is built with. Most people never need to choose, so it is one
 * line saying what was picked and by whom; "Change" opens every engine as cards.
 */
export function EnginePicker({ choices, starter, recommended, chosen, for3d = false, named = false, engines, loading, open, onOpen, onPick, onAuto, disabled, children }: {
  choices: readonly GameTemplateSummary[];
  /** What the game will start on. */
  starter: GameTemplateSummary | undefined;
  recommended: string;
  /** The user picked an engine themselves. */
  chosen: boolean;
  /** Nobody picked it: the user's own words ask for a 3D game. */
  for3d?: boolean;
  /** Nobody picked it: the user's own words name this engine. */
  named?: boolean;
  engines: readonly GameEngineOption[] | undefined;
  loading: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPick: (template: GameTemplateSummary) => void;
  onAuto: () => void;
  disabled?: boolean;
  /** Notices about the choice; always visible, open or not. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const text = useStarterText();
  return (
    <fieldset className={styles.section} disabled={disabled} data-testid="engine-picker">
      <legend className="sr-only">{t('game.launcher.engineLabel')}</legend>
      <div className={styles.engineRow}>
        <span className={styles.label} aria-hidden="true">{t('game.launcher.engineLabel')}</span>
        <span className={styles.engineNow} data-testid="engine-now" role={loading ? 'status' : undefined}>
          {starter ? (
            <>
              <strong>{text.name(starter)}</strong>
              {starter.id === SAMPLE_TEMPLATE_ID ? null : <span>{t(chosen ? 'game.engine.yours' : named ? 'game.engine.autoNamed' : for3d && templateDimension(starter) === '3d' ? 'game.engine.autoFor3d' : 'game.engine.auto')}</span>}
            </>
          ) : t(loading ? 'game.loading' : 'game.noTemplates')}
        </span>
        {choices.length ? (
          <span className={styles.engineActions}>
            {chosen && starter?.id !== SAMPLE_TEMPLATE_ID ? <button type="button" className={styles.textButton} onClick={onAuto}>{t('game.engine.letAuto')}</button> : null}
            <button type="button" className={styles.textButton} aria-expanded={open} aria-controls={`${id}-cards`} onClick={() => onOpen(!open)}>
              {t(open ? 'game.engine.close' : 'game.engine.change')}
            </button>
          </span>
        ) : null}
      </div>
      {children}
      {open && choices.length ? (
        <div id={`${id}-cards`} className={styles.grid} role="radiogroup" aria-label={t('game.launcher.engineLabel')} onKeyDown={onRadioGroupKeyDown}>
          {choices.map((template, index) => {
            const selected = template.id === starter?.id;
            const sample = template.id === SAMPLE_TEMPLATE_ID;
            const dimension = templateDimension(template).toUpperCase();
            const machine = engines?.find(item => item.engine === template.engine);
            return (
              <button key={template.id} type="button" role="radio" aria-checked={selected} aria-label={text.name(template)}
                aria-describedby={`${id}-${template.id}`} tabIndex={radioTabIndex(selected, index, Boolean(starter))}
                className={styles.card} style={{ ['--i' as string]: index } as CSSProperties} data-engine={template.engine}
                onClick={() => onPick(template)}>
                <span className={styles.art} aria-hidden="true">{sample ? <PlatformerGlyph /> : dimension === '3D' ? <CubeGlyph /> : <SpriteGlyph />}</span>
                <span className={styles.cardText}>
                  <span className={styles.cardTitle}>
                    <span className={styles.engine}>{splitTemplateName(text.name(template)).engine}</span>
                    <span className={styles.tag}>{sample ? t('game.template.sampleTag') : dimension}</span>
                    {template.id === recommended ? <span className={styles.recommended}>{t('game.wizard.suggested')}</span> : null}
                  </span>
                  <span id={`${id}-${template.id}`} className={styles.cardDescription}>{text.description(template)}</span>
                  {machine && !machine.available ? <span className={styles.machineMissing}>{t('game.wizard.engineMissing', { tool: machine.name })}</span> : null}
                </span>
                <span className={styles.tick} aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
              </button>
            );
          })}
        </div>
      ) : null}
    </fieldset>
  );
}

/** A little pixel sprite standing on the ground: 2D. */
function SpriteGlyph() {
  const pixels = [
    [2, 0], [3, 0], [4, 0],
    [1, 1], [2, 1], [3, 1], [4, 1], [5, 1],
    [1, 2], [3, 2], [5, 2],
    [1, 3], [2, 3], [3, 3], [4, 3], [5, 3],
    [2, 4], [4, 4],
    [1, 5], [5, 5],
  ];
  return (
    <svg width="28" height="28" viewBox="0 0 28 28">
      {pixels.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={5 + x! * 3} y={3 + y! * 3} width="3" height="3" fill="currentColor" />
      ))}
      <rect x="3" y="23" width="22" height="2" rx="1" fill="currentColor" opacity=".35" />
    </svg>
  );
}

/** Platforms, a coin, and a goal flag: a playable sample. */
function PlatformerGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 24h8m3-6h10M20 17V4l6 3-6 3" />
      <circle cx="10" cy="8" r="2.5" />
      <path d="M5 19v-5h4v5m-5 1h2m2 0h2" />
    </svg>
  );
}

/** A shaded isometric cube: 3D. */
function CubeGlyph() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" strokeLinejoin="round">
      <path d="M14 3.5 24 9v11l-10 5.5L4 20V9Z" fill="currentColor" opacity=".18" />
      <path d="M14 14.5 24 9v11l-10 5.5Z" fill="currentColor" opacity=".45" />
      <path d="M14 3.5 24 9l-10 5.5L4 9Z" fill="currentColor" opacity=".8" />
      <path d="M14 3.5 24 9v11l-10 5.5L4 20V9Zm0 11v11M4 9l10 5.5L24 9" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
