import { useI18n } from '../../i18n';
import { projectRawUrl } from '../../providers/registry';
import styles from './StyleReferencePicker.module.css';

/** A one-run override. Subject pictures are picked separately and remain in their original order. */
export function StyleReferenceToggle({ projectId, path, enabled, onChange, disabled }: {
  projectId: string; path: string; enabled: boolean; onChange: (enabled: boolean) => void; disabled?: boolean | undefined;
}) {
  const { t } = useI18n();
  return <label className={styles.toggle} title={path} data-active={enabled}>
    <input type="checkbox" checked={enabled} disabled={disabled} onChange={event => onChange(event.target.checked)}
      aria-label={t('studio.styleReference.use')} />
    <img src={projectRawUrl(projectId, path)} alt="" />
    <span>{t(enabled ? 'studio.styleReference.use' : 'studio.styleReference.skip')}</span>
  </label>;
}
