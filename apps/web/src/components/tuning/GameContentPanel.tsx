import { useEffect, useId, useRef, useState } from 'react';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle, Input, Select } from '@openpixo/components';
import {
  GAME_CONTENT_LIMITS, GAME_CONTENT_PATH, createGameContent,
  type GameContentDocument, type GameContentIssue, type GameContentKind,
  type GameContentRequest, type GameContentRow, type GameContentSimulation,
} from '@openpixo/contracts';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import { checkpointsChanged } from '../checkpoints/client';
import { ProjectCheckpointHistory } from '../checkpoints/ProjectCheckpointHistory';
import { requestGameContent, TuningRequestError } from './tuning-api';
import { blankRow, cellValue, pasteCells } from './content-grid';
import styles from './GameContentPanel.module.css';

const PAGE = 25;
const singleRowTables: ReadonlySet<GameContentKind> = new Set(['items', 'enemies', 'skills', 'towers', 'waves', 'production']);
const limits = GAME_CONTENT_LIMITS;
const validNumber = (value: string, min: number, max: number) =>
  value !== '' && Number.isInteger(+value) && +value >= min && +value <= max;

interface Props {
  projectId: string;
  onClose: () => void;
  onSaved: (() => Promise<void>) | undefined;
}

export function GameContentPanel({ projectId, onClose, onSaved }: Props) {
  const { t } = useI18n();
  const title = useId();
  const [draft, setDraft] = useState<GameContentDocument>();
  const [hash, setHash] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [kind, setKind] = useState<GameContentKind>('items');
  const [page, setPage] = useState(0);
  const [seed, setSeed] = useState('1');
  const [count, setCount] = useState('10');
  const [trials, setTrials] = useState('1000');
  const [issues, setIssues] = useState<GameContentIssue[]>([]);
  const [simulation, setSimulation] = useState<GameContentSimulation>();
  const [notice, setNotice] = useState<'saved' | 'valid'>();
  const [error, setError] = useState<'failed' | 'plan' | 'pasteLimit'>();
  const [conflict, setConflict] = useState(false);
  const [dismiss, setDismiss] = useState<'close' | 'reload'>();
  const controller = useRef<AbortController>();
  const grid = useRef<HTMLDivElement>(null);
  const table = draft?.tables.find(entry => entry.kind === kind);
  const total = table?.rows.length ?? 0;
  const first = Math.min(page, Math.max(0, Math.ceil(total / PAGE) - 1)) * PAGE;
  const seedValid = validNumber(seed, 0, 0xffffffff);

  function select(next: GameContentKind, index = 0) {
    setKind(next);
    setPage(Math.floor(index / PAGE));
    grid.current?.scrollTo?.(0, 0);
    setSimulation(undefined);
  }

  function update(rows: GameContentRow[]) {
    if (!draft || !table || busy) return;
    setDraft({ ...draft, tables: draft.tables.map(entry => entry === table ? { ...entry, rows } : entry) });
    setDirty(true);
    setIssues([]);
    setNotice(undefined);
    setSimulation(undefined);
    setError(undefined);
  }

  // Preview operations share the daemon's validator and never advance the saved revision.
  async function request(action?: GameContentRequest['action']) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    setSimulation(undefined);
    try {
      const body: GameContentRequest | undefined = action && draft ? {
        action, document: draft, fileHash: hash,
        ...(action === 'generate' ? { kind, count: +count, seed: +seed } : {}),
        ...(action === 'simulate' ? { kind, trials: +trials, seed: +seed } : {}),
      } : undefined;
      const result = await requestGameContent(projectId, current.signal, body);
      if (current.signal.aborted) return;
      setIssues(result.issues);
      if (!action) {
        // A valid document can omit every table. Offer the defaults without writing them on open.
        const document = result.document.tables.length ? result.document : createGameContent();
        setConflict(false);
        setDraft(document);
        setHash(result.fileHash);
        setDirty(false);
        const target = document.tables.find(item => item.kind === kind) ?? document.tables[0];
        if (target) select(target.kind);
      } else if (result.issues.length === 0) {
        if (action === 'replace') {
          setDraft(result.document);
          setHash(result.fileHash);
          setDirty(false);
          setNotice('saved');
          checkpointsChanged(projectId);
          void onSaved?.().catch(() => {});
        } else if (action === 'generate') {
          setDraft(result.document);
          setDirty(true);
          select(kind, total);
        } else if (action === 'simulate') setSimulation(result.simulation);
        else setNotice('valid');
      }
    } catch (cause) {
      if (current.signal.aborted) return;
      const code = cause instanceof TuningRequestError ? cause.code : '';
      if (code === 'CONTENT_FILE_CHANGED') setConflict(true);
      else setError(code === 'GAME_PLAN_NOT_APPROVED' ? 'plan' : 'failed');
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void request();
    return () => controller.current?.abort();
    // Mounted once per project and only while the editor is open.
  }, [projectId]);

  const close = () => dirty ? setDismiss('close') : onClose();
  const rowIssues = issues.filter(issue => issue.kind === kind);
  const numeric = (label: string, value: string, setValue: (value: string) => void, min: number, max: number) =>
    <label>{label}<Input type="number" value={value} min={min} max={max} step={1}
      aria-invalid={!validNumber(value, min, max)} onChange={event => { setValue(event.target.value); setSimulation(undefined); }} /></label>;

  return <Dialog open size="lg" layout="sectioned" className={styles.dialog} ariaLabelledBy={title}
    onClose={onClose} closeOnBackdrop={!dirty && !busy} closeOnEscape={!dirty && !busy}>
    <DialogHeader>
      <DialogTitle id={title}>{t('game.content.title')}</DialogTitle>
      <code className={styles.path}>{GAME_CONTENT_PATH}</code>
      <ProjectCheckpointHistory projectId={projectId} disabled={dirty || busy} onRestored={() => {
        if (!dirty) void request();
        else setConflict(true);
      }} />
    </DialogHeader>
    <DialogBody className={styles.body}>
      {draft && table && <>
        <fieldset className={styles.tools} disabled={busy}>
          <Select aria-label={t('game.content.table')} value={kind} onChange={event => select(event.target.value as GameContentKind)}>
            {draft.tables.map(item => <option key={item.kind} value={item.kind}>
              {t(('game.content.' + item.kind) as TableKey)} ({item.rows.length})
            </option>)}
          </Select>
          {numeric(t('game.content.seed'), seed, setSeed, 0, 0xffffffff)}
          <div className={styles.pair}>
            {numeric(t('game.content.count'), count, setCount, 1, Math.min(limits.generate, limits.rows - total))}
            <Button size="sm" variant="secondary" disabled={!seedValid || !validNumber(count, 1, Math.min(limits.generate, limits.rows - total))}
              onClick={() => void request('generate')}>{t('game.content.generate')}</Button>
          </div>
          <div className={styles.pair}>
            {numeric(t('game.content.trials'), trials, setTrials, 1, limits.trials)}
            <Button size="sm" variant="secondary" disabled={!total || !seedValid || !validNumber(trials, 1, limits.trials)}
              onClick={() => void request('simulate')}>{t('game.content.simulate')}</Button>
          </div>
        </fieldset>
        <p className={styles.hint}>
          {t('game.content.hint')}{singleRowTables.has(kind) && <> {t('game.content.firstRow', { kind })}</>}
        </p>
        {simulation && <output className={styles.report}>{t('game.content.report', {
          metric: simulation.metric, trials: simulation.trials, mean: simulation.mean, min: simulation.min, max: simulation.max,
        })}</output>}
        <div className={styles.grid} ref={grid}>
          <table>
            <thead><tr><th>#</th>{table.columns.map(column => <th key={column.key} scope="col">
              {column.key}
            </th>)}<th /></tr></thead>
            <tbody>
              {table.rows.slice(first, first + PAGE).map((row, index) => {
                const rowIndex = first + index;
                return <tr key={rowIndex}>
                  <th scope="row">{rowIndex + 1}</th>
                  {table.columns.map((column, columnIndex) => {
                    const value = row[column.key];
                    const problem = rowIssues.find(issue => issue.row === rowIndex && issue.column === column.key);
                    const props = {
                      'aria-label': column.key + ' ' + (rowIndex + 1), disabled: busy, 'aria-invalid': !!problem, title: problem?.message,
                      onPaste: (event: React.ClipboardEvent) => {
                        const text = event.clipboardData.getData('text/plain');
                        if (!/[\t\r\n]/.test(text)) return;
                        event.preventDefault();
                        const next = pasteCells(table, rowIndex, columnIndex, text);
                        if (next) update(next);
                        else setError('pasteLimit');
                      },
                    };
                    function change(text: string) {
                      const rows = table!.rows.slice();
                      rows[rowIndex] = { ...row, [column.key]: cellValue(column, text) };
                      update(rows);
                    }
                    return <td key={column.key}>
                      {column.options ? <Select {...props} value={String(value ?? '')} onChange={event => change(event.target.value)}>
                        {!column.options.includes(String(value)) && <option value={String(value ?? '')}>{String(value ?? '')}</option>}
                        {column.options.map(option => <option key={option}>{option}</option>)}
                      </Select> : column.type === 'boolean'
                        ? <Input {...props} type="checkbox" checked={value === true} onChange={event => change(String(event.target.checked))} />
                        : <Input {...props} value={String(value ?? '')} type={column.type === 'number' ? 'number' : 'text'}
                            min={column.min} max={column.max} maxLength={limits.text} step={column.integer ? 1 : 'any'}
                            onChange={event => change(event.target.value)} />}
                    </td>;
                  })}
                  <td><Button size="icon" variant="ghost" disabled={busy} aria-label={t('game.content.remove', { row: rowIndex + 1 })}
                    onClick={() => update(table.rows.filter((_, i) => i !== rowIndex))}><Trash2 size={14} aria-hidden /></Button></td>
                </tr>;
              })}
            </tbody>
          </table>
          {!total && <p className={styles.empty}>{t('game.content.empty')}</p>}
        </div>
        <div className={styles.pager}>
          <Button size="sm" variant="ghost" disabled={busy || total >= limits.rows} onClick={() => {
            update([...table.rows, blankRow(table.columns)]);
            select(kind, total);
          }}><Plus size={14} aria-hidden />{t('game.content.add')}</Button>
          <span>{t('game.content.range', { start: total ? first + 1 : 0, end: Math.min(total, first + PAGE), total })}</span>
          <Button size="icon" variant="ghost" disabled={!first} aria-label={t('game.content.previous')}
            onClick={() => select(kind, first - PAGE)}><ChevronLeft size={15} aria-hidden /></Button>
          <Button size="icon" variant="ghost" disabled={first + PAGE >= total} aria-label={t('game.content.next')}
            onClick={() => select(kind, first + PAGE)}><ChevronRight size={15} aria-hidden /></Button>
        </div>
      </>}
      {issues.length > 0 && <div className={styles.issues} role="alert">
        <strong>{t('game.content.issues', { count: issues.length })}</strong>
        {issues.map((issue, i) => <Button size="sm" key={i} variant="ghost" onClick={() => issue.kind && select(issue.kind, issue.row)}>
          {[issue.kind && t(('game.content.' + issue.kind) as TableKey), issue.row !== undefined && '#' + (issue.row + 1), issue.column, issue.message].filter(Boolean).join(' · ')}
        </Button>)}
      </div>}
      {conflict && <p className={styles.error} role="alert">{t('game.content.conflict')}</p>}
      {error && <p className={styles.error} role="alert">{t(('game.content.' + error) as ErrorKey)}</p>}
    </DialogBody>
    <DialogFooter>
      <span role="status" className={styles.status}>{busy ? t('common.loading') : notice === 'saved' ? t('game.content.saved')
        : notice === 'valid' ? t('game.content.valid') : dirty ? t('game.content.dirty') : null}</span>
      {(conflict || error) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => dirty ? setDismiss('reload') : void request()}>{t('game.content.retry')}</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={close}>{t('game.content.close')}</Button>
      {draft && <>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void request('validate')}>{t('game.content.validate')}</Button>
        <Button size="sm" disabled={!dirty || busy || conflict} onClick={() => void request('replace')}>{t('game.content.save')}</Button>
      </>}
    </DialogFooter>
    <Dialog open={!!dismiss} size="sm" role="alertdialog" ariaLabel={t('game.content.confirm')} onClose={() => setDismiss(undefined)}>
      <DialogBody>{t('game.content.confirm')}</DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={() => setDismiss(undefined)}>{t('common.cancel')}</Button>
        <Button variant="danger" onClick={() => {
          if (dismiss === 'close') onClose();
          else { setDismiss(undefined); void request(); }
        }}>{t('game.content.discard')}</Button>
      </DialogFooter>
    </Dialog>
  </Dialog>;
}

type TableKey = `game.content.${GameContentKind}`;
type ErrorKey = `game.content.${'conflict' | 'failed' | 'plan' | 'pasteLimit'}`;
