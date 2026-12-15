import { useEffect, useId, useRef, useState } from 'react';
import { Button, Select } from '@openpixo/components';
import type { ProjectAsset } from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import { projectRawUrl, uploadProjectFiles } from '../../providers/registry';
import { setProjectStyleReference } from '../../providers/styles';
import styles from './StyleReferencePicker.module.css';

const REFERENCE_IMAGE = /\.(?:png|jpe?g|webp)$/iu;

/** Automatic reuse is opt-in for each picture, including replacements. */
export function StyleReferencePicker({ projectId, current, assets, files, disabled, autoReference = false, onImported }: {
  projectId: string; current: string | null; assets: ProjectAsset[]; disabled?: boolean;
  files?: string[] | undefined; autoReference?: boolean | undefined; onImported?: (() => void) | undefined;
}) {
  const { locale, t } = useI18n();
  const selectId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState(current ?? '');
  const [automatic, setAutomatic] = useState(!!current && autoReference);
  const [local, setLocal] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setLocal(null); setChoice(current ?? ''); setAutomatic(!!current && autoReference); setError('');
  }, [projectId, current, autoReference]);
  useEffect(() => {
    if (!local || !URL.createObjectURL) return;
    const url = URL.createObjectURL(local);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [local]);
  // The asset gallery is paged, so include game files and the current path even when off the first page.
  const images = [...new Set([...(files ?? []), ...assets.filter(asset => asset.kind === 'image').map(asset => asset.relPath),
    current ?? '', choice].filter(name => REFERENCE_IMAGE.test(name)))].sort((a, b) => a.localeCompare(b));
  const src = local ? preview : choice ? projectRawUrl(projectId, choice) : null;
  const changed = Boolean(local || (choice && (choice !== current || automatic || autoReference)));

  function choosePicture(path: string) {
    setLocal(null); setChoice(path); setAutomatic(path === current && autoReference); setError('');
  }

  function chooseFile(file: File | undefined) {
    if (!file) return;
    if (!REFERENCE_IMAGE.test(file.name) || !file.size || file.size > 16 * 1024 * 1024) {
      setError(t('studio.styleReference.invalid')); return;
    }
    setLocal(file); setPreview(''); setChoice(''); setAutomatic(false); setError('');
  }

  async function save(clear = false) {
    if (disabled || pending) return;
    setPending(true); setError('');
    try {
      let path = clear ? null : choice;
      if (!clear && local) {
        const result = await uploadProjectFiles(projectId, [local]);
        const imported = result.uploaded[0]?.path;
        if (!imported) { setError(t('studio.styleReference.uploadFailed')); return; }
        // On a failed save the imported file can be retried without making a second copy.
        path = imported;
        setLocal(null); setChoice(path); onImported?.();
      }
      await setProjectStyleReference(projectId, path, !clear && automatic, locale);
    } catch { setError(t('studio.styleReference.saveFailed')); }
    finally { setPending(false); }
  }

  return <section className={styles.reference} aria-labelledby={`${selectId}-title`}>
    <div className={styles.text}>
      <h4 id={`${selectId}-title`}>{t('studio.styleReference.title')}</h4>
      <p>{t('studio.styleReference.description')}</p>
    </div>
    {images.length > 0 && <div className={styles.strip} role="group" aria-label={t('studio.styleReference.choose')}>
      {images.slice(0, 12).map(path => <Button key={path} type="button" variant="ghost" className={styles.picture}
        aria-label={path} title={path} aria-pressed={path === choice} disabled={disabled || pending} onClick={() => choosePicture(path)}>
        <img src={projectRawUrl(projectId, path)} alt="" loading="lazy" />
      </Button>)}
    </div>}
    <div className={styles.row}>
      {src && <img className={styles.thumb} src={src} alt={local?.name ?? choice} />}
      <label className={styles.field} htmlFor={selectId}>
        <span>{current ? t('studio.styleReference.current') : t('studio.styleReference.none')}</span>
        <Select id={selectId} value={choice} disabled={disabled || pending || images.length === 0}
          onChange={event => choosePicture(event.target.value)}>
          <option value="">{local?.name ?? t('studio.styleReference.choose')}</option>
          {images.map(path => <option key={path} value={path}>{path}</option>)}
        </Select>
      </label>
      <input ref={input} type="file" hidden disabled={disabled || pending} accept=".png,.jpg,.jpeg,.webp"
        onChange={event => { chooseFile(event.target.files?.[0]); event.target.value = ''; }} />
      <Button type="button" size="sm" variant="secondary" disabled={disabled || pending}
        onClick={() => input.current?.click()}>{t('studio.styleReference.import')}</Button>
    </div>
    <label className={styles.automatic}>
      <input type="checkbox" checked={automatic} disabled={disabled || pending || (!local && !choice)}
        onChange={event => setAutomatic(event.target.checked)} />
      {t('studio.styleReference.automatic')}
    </label>
    <p className={styles.hint}>{t(automatic ? 'studio.styleReference.automaticHint' : 'studio.styleReference.manualHint')}</p>
    <div className={styles.row}>
      <Button size="sm" disabled={disabled || pending || !changed}
        aria-busy={pending} onClick={() => void save()}>{t(local ? 'studio.styleReference.importAndSet' : 'studio.styleReference.set')}</Button>
      {current && <Button size="sm" variant="ghost" disabled={disabled || pending}
        onClick={() => void save(true)}>{t('studio.styleReference.clear')}</Button>}
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
