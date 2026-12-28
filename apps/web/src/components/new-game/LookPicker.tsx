import { useId, useMemo, useState } from 'react';
import { Button, Textarea } from '@openpixo/components';
import { GAME_SETUP_LIMITS, type ArtStyle } from '@openpixo/contracts';
import { Check } from 'lucide-react';
import { useI18n } from '../../i18n';
import { useLookPreview } from './LookPreview';
import { shownLooks } from './style-order';
import styles from './LookPicker.module.css';

/** Tiles before "show all", beside the "decide in chat" one: two rows of five. */
const FIRST_LOOKS = 9;

export interface LookPickerProps {
  /** Every look on offer, best fit first (`orderLooks`). */
  looks: readonly ArtStyle[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  picked: readonly string[];
  onPick: (picked: string[]) => void;
  direction: string;
  onDirection: (direction: string) => void;
  /** Whether the game starts in 2D or 3D, to say so when a picked look is only the other. */
  startsIn?: '2d' | '3d' | null;
  /** The user attached pictures of their own. */
  pictures?: boolean;
  disabled?: boolean;
}

/**
 * The game's look, as pictures to compare. Nothing is required and nothing is
 * final: the look is settled in chat, from samples when the agent can make
 * them. No look is greyed out or hidden for not matching another answer, and
 * every pick is a toggle, so there is always a way back.
 */
export function LookPicker({ looks, loading, failed, onRetry, picked, onPick, direction, onDirection, pictures = false, startsIn = null, disabled }: LookPickerProps) {
  const { t, locale } = useI18n();
  const id = useId();
  const [showAll, setShowAll] = useState(false);
  const [full, setFull] = useState(false);
  const { preview, triggers, hide } = useLookPreview();
  const shown = useMemo(() => (showAll ? [...looks] : shownLooks(looks, picked, FIRST_LOOKS)), [looks, picked, showAll]);
  const chosen = picked.flatMap(look => looks.filter(item => item.id === look));
  // Chinese quotes each name, so one ending in Latin letters does not run into the next word.
  const names = (items: readonly ArtStyle[]) => locale.startsWith('zh')
    ? items.map(item => item.title).join('”、“')
    : new Intl.ListFormat(locale).format(items.map(item => item.title));
  const max = GAME_SETUP_LIMITS.styleOptions;
  const elsewhere = startsIn ? chosen.filter(look => !look.dimension.includes(startsIn)) : [];

  function toggle(look: string) {
    const removing = picked.includes(look);
    if (!removing && picked.length >= max) { setFull(true); return; }
    setFull(false);
    onPick(removing ? picked.filter(item => item !== look) : [...picked, look]);
  }

  const status = full ? t('game.look.full', { max: String(max) })
    : chosen.length > 1 ? t('game.look.many', { looks: names(chosen) })
      : chosen.length === 1 ? t('game.look.one', { look: chosen[0]!.title })
        : t(direction.trim() ? 'game.look.described' : pictures ? 'game.look.pictures' : 'game.look.none');

  return (
    <fieldset className={styles.picker} disabled={disabled} data-testid="look-picker">
      <legend className={styles.legend}>{t('game.look.label')}</legend>
      <div className={styles.head}>
        <p id={`${id}-hint`} className={styles.hint}>{t('game.look.hint', { max: String(max) })}</p>
        {looks.length > FIRST_LOOKS ? (
          <button type="button" className={styles.showAll} aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
            {showAll ? t('game.look.showFewer') : t('game.look.showAll', { count: String(looks.length) })}
          </button>
        ) : null}
      </div>
      {failed ? (
        <div className={styles.failed} role="status">
          <span>{t('game.wizard.stylesFailed')}</span>
          <Button size="sm" variant="secondary" onClick={onRetry}>{t('game.wizard.stylesRetry')}</Button>
        </div>
      ) : !loading && !looks.length ? null : (
        <div className={styles.grid} role="group" aria-label={t('game.look.label')} aria-describedby={`${id}-hint`} aria-busy={loading || undefined} onPointerLeave={hide}>
          <button type="button" className={styles.tile} aria-pressed={picked.length === 0} onPointerEnter={hide}
            onClick={() => { setFull(false); onPick([]); }}>
            <span className={[styles.picture, styles.mosaic].join(' ')} aria-hidden="true">
              {looks.slice(0, 4).map(look => <LookPicture key={look.id} look={look} />)}
              <PickedMark />
            </span>
            <span className={styles.name}>{t('game.look.auto')}</span>
          </button>
          {loading && !looks.length ? Array.from({ length: FIRST_LOOKS }, (_, index) => <span key={index} className={styles.skeleton} />) : null}
          {shown.map(look => (
            <button key={look.id} type="button" className={styles.tile} aria-pressed={picked.includes(look.id)} aria-label={look.title}
              aria-description={look.description || undefined} data-testid={`look-${look.id}`} onClick={() => toggle(look.id)} {...triggers(look)}>
              <span className={styles.picture} aria-hidden="true">
                <LookPicture look={look} />
                {look.dimension.includes('2d') ? null : <span className={styles.dimension}>3D</span>}
                <PickedMark />
              </span>
              <span className={styles.name}>{look.title}</span>
            </button>
          ))}
        </div>
      )}
      <p className={styles.status} aria-live="polite" data-full={full || undefined} data-testid="look-status">
        {status}
        {elsewhere.length ? <span className={styles.mismatch}>{' '}{t(startsIn === '2d' ? 'game.look.is3d' : 'game.look.is2d', { looks: names(elsewhere) })}</span> : null}
      </p>
      <Textarea
        className={styles.direction}
        rows={1}
        value={direction}
        maxLength={GAME_SETUP_LIMITS.direction}
        aria-label={t('game.look.describe')}
        placeholder={t('game.look.describePlaceholder')}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault(); }}
        onChange={event => onDirection(event.target.value.replace(/\r?\n/g, ' '))}
      />
      {preview}
    </fieldset>
  );
}

function PickedMark() {
  return <span className={styles.check}><Check size={12} strokeWidth={3} /></span>;
}

/** The look's first preview, or its palette when it has none or the picture fails to load. */
function LookPicture({ look }: { look: ArtStyle }) {
  const [failed, setFailed] = useState(false);
  if (look.previews?.length && !failed) {
    return <img src={`/api/styles/${encodeURIComponent(look.id)}/previews/0`} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />;
  }
  return (
    <span className={styles.palette}>
      {(look.palette ?? []).slice(0, 6).map(color => <span key={color} style={{ background: color }} />)}
    </span>
  );
}
