import { useEffect, useId, useRef, useState } from 'react';
import { Select } from '@openpixo/components';
import { RUNTIME_CAPABILITY_MATRIX, type AgentApprovalMode } from '@openpixo/contracts';
import { useT } from '../../i18n';
import { APP_CONFIG_CHANGED_EVENT } from '../../state/config';
import { readSettings, updateSettings } from '../../state/settings-store';
import { chatSeam } from '../chat/ChatRoot';
import { Icon } from '../Icon';
import { ComposerMenuPicker } from './ComposerMenuPicker';
import styles from './ApprovalModePicker.module.css';

interface Props {
  agentId: string | null | undefined;
  unsupported?: boolean;
  mode?: AgentApprovalMode;
  onChange?: (mode: AgentApprovalMode) => void;
  variant?: 'toolbar' | 'settings';
}

export function ApprovalModePicker(props: Props) {
  return props.agentId ? <RuntimeApprovalModePicker key={props.agentId} {...props} agentId={props.agentId} /> : null;
}

function RuntimeApprovalModePicker({ agentId, unsupported, mode: initialMode = 'in-app', onChange, variant = 'toolbar' }: Props & { agentId: string }) {
  const t = useT();
  const id = useId();
  const known = RUNTIME_CAPABILITY_MATRIX[agentId as keyof typeof RUNTIME_CAPABILITY_MATRIX];
  const unavailable = unsupported || known?.approvals.state === 'unsupported';
  const [mode, setMode] = useState<AgentApprovalMode>(initialMode);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'load' | 'save' | null>(null);
  const savingRef = useRef(false);
  const revision = useRef(0);
  const alive = useRef(true);
  const changeRef = useRef(onChange);
  const initialModeRef = useRef(initialMode);
  changeRef.current = onChange;
  initialModeRef.current = initialMode;

  useEffect(() => {
    if (variant !== 'settings') return;
    revision.current += 1;
    setMode(initialMode);
    setLoaded(true);
  }, [initialMode, variant]);

  useEffect(() => {
    alive.current = true;
    async function refresh() {
      if (savingRef.current || unavailable) return;
      const request = ++revision.current;
      const config = await readSettings();
      if (!alive.current || request !== revision.current || savingRef.current) return;
      if (!config) {
        setError('load');
        return;
      }
      const next = config.agentApprovalModes?.[agentId] ?? 'in-app';
      setMode(next);
      setLoaded(true);
      setError(null);
      if (next !== initialModeRef.current) changeRef.current?.(next);
    }
    void refresh();
    window.addEventListener(APP_CONFIG_CHANGED_EVENT, refresh);
    if (variant === 'toolbar') window.addEventListener('focus', refresh);
    return () => {
      alive.current = false;
      revision.current += 1;
      window.removeEventListener(APP_CONFIG_CHANGED_EVENT, refresh);
      if (variant === 'toolbar') window.removeEventListener('focus', refresh);
    };
  }, [agentId, unavailable, variant]);

  async function save(next: AgentApprovalMode) {
    if (savingRef.current || unavailable || !loaded) return;
    if (variant === 'settings') {
      // Keep the dialog's synchronous draft handoff and existing autosave.
      revision.current += 1;
      setMode(next);
      setError(null);
      changeRef.current?.(next);
      return;
    }
    savingRef.current = true;
    revision.current += 1;
    setSaving(true);
    setError(null);
    const result = await updateSettings(
      { agentApprovalModes: (held) => ({ ...held, [agentId]: next }) },
      { retry: false },
    );
    if (alive.current) {
      if (result === 'saved') {
        setMode(next);
        changeRef.current?.(next);
      } else {
        setError('save');
      }
      setSaving(false);
    }
    // Still saving, so this picker does not read back what it just wrote.
    if (result === 'saved') window.dispatchEvent(new Event(APP_CONFIG_CHANGED_EVENT));
    savingRef.current = false;
  }

  // Codex works freely inside its sandbox and asks for the rest. Claude Code asks for every edit and command.
  const asksForTheRest = agentId === 'codex';
  const askLabel = t(asksForTheRest ? 'composer.approvals.askWhenNeeded' : 'composer.approvals.ask');
  const askHint = t(asksForTheRest ? 'settings.approvalMode.whenNeededHint' : 'settings.approvalMode.inAppHint');
  const modeHint = mode === 'skip'
    ? `${t('composer.approvals.autoHint')} ${t('settings.approvalMode.skipWarning')}`
    : askHint;
  const hint = unavailable ? t('settings.approvalMode.unsupported')
    : `${t('composer.approvals.nextTurn')} ${modeHint}`;
  const errorNote = error
    ? <span id={`${id}-error`} role="alert" className={styles.error}>{t(error === 'load' ? 'composer.approvals.loadFailed' : 'composer.approvals.saveFailed')}</span>
    : null;
  if (variant === 'toolbar') {
    // In the composer: the same chip-and-menu as reasoning effort, each choice
    // saying what it does, instead of a native select.
    return (
      <div {...chatSeam(styles.root)} title={hint} data-testid="approval-mode-picker">
        <ComposerMenuPicker
          label={t('composer.approvals.label')}
          hint={t('composer.approvals.nextTurn')}
          testId="approval-mode-chip"
          value={unavailable ? undefined : mode}
          onChange={(next) => void save(next === 'skip' ? 'skip' : 'in-app')}
          disabled={unavailable || !loaded || saving}
          busy={saving || (!unavailable && !loaded)}
          triggerLabel={unavailable ? t('composer.approvals.unavailable') : undefined}
          options={[
            {
              id: 'in-app',
              label: askLabel,
              description: askHint,
              leading: <Icon name="lock" size={14} />,
            },
            {
              id: 'skip',
              label: t('composer.approvals.auto'),
              description: t('settings.approvalMode.skipWarning'),
              leading: <Icon name="play" size={14} />,
            },
          ]}
        />
        {errorNote}
      </div>
    );
  }
  return (
    <div {...chatSeam(styles.settings)} title={hint} data-testid="approval-mode-picker">
      <label htmlFor={id}>{t('composer.approvals.label')}</label>
      <Select
        id={id}
        className={styles.select}
        aria-label={t('composer.approvals.label')}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        aria-busy={saving || (!unavailable && !loaded)}
        disabled={unavailable || !loaded || saving}
        value={unavailable ? 'unsupported' : mode}
        onChange={(event) => void save(event.target.value === 'skip' ? 'skip' : 'in-app')}
      >
        {unavailable ? <option value="unsupported">{t('composer.approvals.unavailable')}</option> : <>
          <option value="in-app">{askLabel}</option>
          <option value="skip">{t('composer.approvals.auto')}</option>
        </>}
      </Select>
      <span id={`${id}-hint`} role="note" className={styles.hint}>{hint}</span>
      {errorNote}
    </div>
  );
}
