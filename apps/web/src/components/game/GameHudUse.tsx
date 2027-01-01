import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@openpixo/components';
import type { GameHudApplyRequest, GameHudApplyResponse } from '@openpixo/contracts';
import { LoaderCircle } from 'lucide-react';

import { useT } from '../../i18n';
import type { Dict } from '../../i18n/types';
import { queueProjectComposerPrefill } from '../../state/composer-prefill';
import { askGameHud, hudFailure, useHudLanguage, type HudPreset } from './useGameHud';
import styles from './GameHud.module.css';

/** Says what would change, puts it into the game on a yes, and then what is still to do there. */
export function GameHudUse({ projectId, preset, onApplied, onClose }: { projectId: string; preset: HudPreset; onApplied: () => void; onClose: () => void }) {
  const t = useT(), language = useHudLanguage(), id = useId();
  const name = preset.name[language];
  const [replaceStyle, setReplaceStyle] = useState(false);
  /** Settings that somebody changed by hand. They stay, unless the creator says otherwise. */
  const [edited, setEdited] = useState<string | null>(null);
  const [plan, setPlan] = useState<GameHudApplyResponse | null>(null);
  const [done, setDone] = useState<GameHudApplyResponse | null>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<keyof Dict | null>(null), [tries, setTries] = useState(0);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(null); setPlan(null);
    askGameHud<GameHudApplyResponse>(projectId, 'apply', { preset: preset.id, dryRun: true, ...(replaceStyle ? { replaceStyle } : {}) } satisfies GameHudApplyRequest, controller.signal).then(answer => {
      if (controller.signal.aborted) return;
      setPlan(answer);
      if (!replaceStyle) setEdited(answer.files.find(one => one.role === 'style' && one.change === 'kept')?.file ?? null);
    }, cause => { if (!controller.signal.aborted) setFailed(hudFailure(cause, 'gameHud.applyFailed')); });
    return () => controller.abort();
  }, [projectId, preset.id, replaceStyle, tries]);
  // The button that was pressed is gone by then.
  useEffect(() => { if (done) result.current?.focus(); }, [done]);

  const apply = async () => {
    setBusy(true); setFailed(null);
    try {
      setDone(await askGameHud<GameHudApplyResponse>(projectId, 'apply', { preset: preset.id, ...(replaceStyle ? { replaceStyle } : {}) } satisfies GameHudApplyRequest));
      onApplied();
    } catch (cause) { setFailed(hudFailure(cause, 'gameHud.applyFailed')); }
    finally { setBusy(false); }
  };

  if (done) return <div ref={result} tabIndex={-1} role="status" className={styles.use} data-testid="game-hud-applied">
    <p>{t(done.used ? 'gameHud.done.connected' : 'gameHud.done.unconnected')}</p>
    {done.used ? null : <>
      <ul>{done.needs.map(need => <li key={need}>{t(`gameHud.need.${need}`)}</li>)}</ul>
      {done.example ? <details><summary>{t('gameHud.example')}</summary><pre>{done.example}</pre></details> : null}
    </>}
    <div className={styles.row}>
      {done.used ? null : <AskToConnect projectId={projectId} name={name} files={done.files.map(one => one.file)} needs={done.needs} primary />}
      <Button size="sm" variant="secondary" onClick={onClose}>{t('common.close')}</Button>
    </div>
  </div>;

  const changes = plan?.files.some(({ change }) => change === 'added' || change === 'updated') ?? false, diffs = plan?.files.filter(one => one.diff) ?? [];
  return <div className={styles.use} aria-busy={!plan && !failed}>
    {edited ? <fieldset className={styles.choice} disabled={busy}>
      <legend>{t('gameHud.edited.choice', { file: edited })}</legend>
      {[false, true].map(replace => <label key={String(replace)}><input type="radio" name={`${id}-settings`} checked={replaceStyle === replace} onChange={() => setReplaceStyle(replace)} />
        {replace ? t('gameHud.edited.replace', { name }) : t('gameHud.edited.keep')}</label>)}
    </fieldset> : null}
    {plan ? <>
      <ul className={styles.files}>{plan.files.map(({ file, change }) => <li key={file}><code>{file}</code> <span>{t(`gameHud.change.${change}`)}</span></li>)}</ul>
      {diffs.length ? <details><summary>{t('gameHud.diff')}</summary>{diffs.map(({ file, diff }) => <pre key={file} aria-label={file}>{diff}</pre>)}</details> : null}
      <p>{t(!changes ? 'gameHud.nothing' : plan.used ? 'gameHud.onlyFilesUsed' : 'gameHud.onlyFiles')}</p>
    </> : failed ? null : <p role="status" className={styles.wait}><LoaderCircle size={13} aria-hidden="true" className={styles.spinner} />{t('gameHud.checking')}</p>}
    {failed ? <p role="alert">{t(failed)}</p> : null}
    <div className={styles.row}>
      {failed ? <Button size="sm" variant="secondary" onClick={() => setTries(count => count + 1)}>{t('gameHud.retry')}</Button>
        : <Button size="sm" variant="primary" disabled={!changes || busy} onClick={() => { void apply(); }}>{t('gameHud.apply')}</Button>}
      <Button size="sm" variant="secondary" disabled={busy} onClick={onClose}>{t('gameHud.keep')}</Button>
    </div>
  </div>;
}

/** Copied files alone show nothing. The message only waits in the message box, and the creator sends it. */
export function AskToConnect({ projectId, name, files, needs, primary }: { projectId: string; name: string; files: string[]; needs: HudPreset['needs']; primary?: boolean }) {
  const t = useT();
  return <Button size="sm" variant={primary ? 'primary' : 'secondary'} onClick={() => queueProjectComposerPrefill(projectId, t('gameHud.askAi.prompt', {
    name, files: files.join(t('gameVerify.listSeparator')), list: needs.map(need => `- ${t(`gameHud.need.${need}`)}`).join('\n') }))}>{t('gameHud.askAi')}</Button>;
}
