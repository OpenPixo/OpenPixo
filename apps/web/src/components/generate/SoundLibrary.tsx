import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, SegmentedTabs, Select } from '@openpixo/components';
import {
  SOUND_LIBRARY_TERMS_NOTE, SOUND_LIBRARY_TERMS_NOTE_ZH, type SoundLibraryAddResponse, type SoundLibraryItem, type SoundLibraryKind,
  type SoundLibraryLabel, type SoundLibrarySearchResponse,
} from '@openpixo/contracts';
import { useI18n } from '../../i18n';
import type { Dict } from '../../i18n/types';

type DictKey = keyof Dict;
import styles from './SoundLibrary.module.css';

const PAGE = 50;
const SEARCH_DELAY_MS = 250;
const LENGTHS = { short: { maxSeconds: 1 }, medium: { minSeconds: 1, maxSeconds: 3 }, long: { minSeconds: 3 }, loop: { loop: true } } as const;
type Length = keyof typeof LENGTHS;
const LENGTH_LABELS: Record<Length, DictKey> = {
  short: 'soundLibrary.lengthShort', medium: 'soundLibrary.lengthMedium', long: 'soundLibrary.lengthLong', loop: 'soundLibrary.lengthLoop',
};

interface Filters { style: string; genre: string; category: string; group: string; feel: string; length: Length | '' }
const NO_FILTERS: Filters = { style: '', genre: '', category: '', group: '', feel: '', length: '' };

type AddState = { status: 'adding' } | { status: 'added'; path: string; alreadyPresent: boolean } | { status: 'failed'; message: string };

function searchParams(kind: SoundLibraryKind, words: string, filters: Filters, offset: number): URLSearchParams {
  const params = new URLSearchParams({ kind, limit: String(PAGE) });
  if (offset) params.set('offset', String(offset));
  if (words.trim()) params.set('q', words.trim());
  for (const name of ['style', 'genre', 'category', 'group', 'feel'] as const) if (filters[name]) params.set(name, filters[name]);
  if (filters.length) for (const [name, value] of Object.entries(LENGTHS[filters.length])) params.set(name, String(value));
  return params;
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || !data) throw new Error(data?.error?.message ?? `HTTP ${response.status}`);
  return data;
}

/**
 * 音效库 on 生成 (docs/sound-library.md): OpenPixo's free music and sound effects, searched by the daemon
 * (`GET /api/sound-library`) and added to the game picked at the top (`POST /api/sound-library/add`), the
 * same endpoints `pixo sound` uses. Listening plays the public file; adding needs a signed-in account.
 */
export function SoundLibrary({ projectId, gameName, readOnly, active = true, onFilesChanged, onOpenAccount }: {
  projectId: string | null;
  /** False while the page shows another section: what is playing stops. */
  active?: boolean | undefined;
  gameName?: string | undefined;
  readOnly?: boolean | undefined;
  onFilesChanged: (projectId: string) => Promise<void> | void;
  onOpenAccount?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const zh = locale === 'zh-CN';
  const [kind, setKind] = useState<SoundLibraryKind>('music');
  const [words, setWords] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [result, setResult] = useState<SoundLibrarySearchResponse | null>(null);
  const [items, setItems] = useState<SoundLibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [adds, setAdds] = useState<Record<string, AddState>>({});
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const request = useRef(0);

  // A new search replaces the list; typing waits a moment so each key is not a request.
  useEffect(() => {
    const id = ++request.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/sound-library?${searchParams(kind, words, filters, 0)}`, { headers: { Accept: 'application/json' } })
        .then(response => readJson<SoundLibrarySearchResponse>(response))
        .then(data => { if (id === request.current) { setResult(data); setItems(data.items); setFailed(false); } })
        .catch(() => { if (id === request.current) setFailed(true); })
        .finally(() => { if (id === request.current) setLoading(false); });
    }, words ? SEARCH_DELAY_MS : 0);
    return () => window.clearTimeout(timer);
  }, [kind, words, filters, attempt]);

  const more = useCallback(async () => {
    const id = request.current;
    try {
      const data = await readJson<SoundLibrarySearchResponse>(await fetch(`/api/sound-library?${searchParams(kind, words, filters, items.length)}`));
      if (id === request.current) setItems(previous => [...previous, ...data.items]);
    } catch { /* the button stays for another try */ }
  }, [kind, words, filters, items.length]);

  // Leaving the page, or this section, stops what is playing.
  useEffect(() => () => { audio.current?.pause(); }, []);
  useEffect(() => { if (!active) { audio.current?.pause(); setPlaying(null); } }, [active]);
  const toggle = useCallback((item: SoundLibraryItem) => {
    const player = audio.current ??= new Audio();
    if (playing === item.id) { player.pause(); setPlaying(null); return; }
    player.onended = () => setPlaying(null);
    player.src = item.url;
    setPlaying(item.id);
    void Promise.resolve(player.play()).catch(() => setPlaying(null));
  }, [playing]);

  const add = useCallback(async (item: SoundLibraryItem) => {
    if (!projectId) return;
    setAdds(previous => ({ ...previous, [item.id]: { status: 'adding' } }));
    try {
      const data = await readJson<SoundLibraryAddResponse>(await fetch('/api/sound-library/add', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ projectId, ids: [item.id] }),
      }));
      const file = data.added.find(entry => entry.id === item.id);
      if (!file) {
        // Signed out since the list was read: show the sign-in line again.
        setResult(previous => previous && data.notice ? { ...previous, signedIn: data.signedIn, notice: data.notice } : previous);
        setAdds(previous => { const next = { ...previous }; delete next[item.id]; return next; });
        return;
      }
      setAdds(previous => ({ ...previous, [item.id]: { status: 'added', path: file.path, alreadyPresent: file.alreadyPresent } }));
      await onFilesChanged(projectId);
    } catch (error) {
      setAdds(previous => ({ ...previous, [item.id]: { status: 'failed', message: error instanceof Error ? error.message : String(error) } }));
    }
  }, [projectId, onFilesChanged]);

  const vocabulary = result?.vocabulary ?? null;
  const label = useCallback((list: readonly SoundLibraryLabel[] | undefined, key: string | undefined) => {
    if (!key) return '';
    const found = list?.find(entry => entry.key === key);
    return found ? (zh ? found.zh : found.en) : key;
  }, [zh]);
  const groups = useMemo(() => vocabulary?.sfx.groups.filter(group => group.category === filters.category) ?? [], [vocabulary, filters.category]);
  const set = (name: keyof Filters, value: string) => setFilters(previous => ({ ...previous, [name]: value, ...(name === 'category' ? { group: '' } : {}) }));
  const pickKind = (value: string) => { setKind(value as SoundLibraryKind); setFilters(NO_FILTERS); };

  const meta = (item: SoundLibraryItem) => item.kind === 'music'
    ? [label(vocabulary?.music.genres, item.genre), label(vocabulary?.music.styles, item.style),
      item.feel.map(key => label(vocabulary?.music.moods, key)).join(zh ? '、' : ', ')]
    : [label(vocabulary?.sfx.categories, item.category), label(vocabulary?.sfx.groups.filter(group => group.category === item.category), item.group),
      label(vocabulary?.sfx.styles, item.style), item.feel.map(key => label(vocabulary?.sfx.feels, key)).join(zh ? '、' : ', ')];
  const select = (name: keyof Filters, title: DictKey, options: readonly SoundLibraryLabel[]) => (
    <label className={styles.filter}>
      <span className={styles.filterLabel}>{t(title)}</span>
      <Select className={styles.select} aria-label={t(title)} value={filters[name]} onChange={event => set(name, event.target.value)}>
        <option value="">{t('soundLibrary.any')}</option>
        {options.map(option => <option key={option.key} value={option.key}>{zh ? option.zh : option.en}</option>)}
      </Select>
    </label>
  );

  const signedOut = result?.notice === 'signed-out';
  const canAdd = Boolean(projectId) && !readOnly && result?.signedIn === true;
  const notice = failed ? 'unavailable' : result?.notice ?? null;

  return <div className={styles.library} data-testid="sound-library">
    <header className={styles.header}>
      <h2 className={styles.title}>{t('soundLibrary.title')}</h2>
      <p className={styles.lead}>{t('soundLibrary.lead')}</p>
    </header>
    {signedOut && <div className={styles.banner} role="status">
      <span>{t('soundLibrary.signedOut')}</span>
      {onOpenAccount && <Button variant="primary" size="sm" onClick={onOpenAccount}>{t('soundLibrary.signIn')}</Button>}
    </div>}
    {(notice === 'unavailable' || notice === 'not-configured') && <div className={styles.banner} role="status">
      <span>{t(notice === 'unavailable' ? 'soundLibrary.unavailable' : 'soundLibrary.notConfigured')}</span>
      {notice === 'unavailable' && <Button variant="secondary" size="sm" onClick={() => setAttempt(value => value + 1)}>{t('soundLibrary.retry')}</Button>}
    </div>}
    {!projectId && <p className={styles.hint}>{t('soundLibrary.noGame')}</p>}

    <div className={styles.controls}>
      <SegmentedTabs className={styles.kinds} label={t('soundLibrary.kindLabel')} value={kind} onValueChange={pickKind}
        items={[{ value: 'music', label: t('soundLibrary.music') }, { value: 'sfx', label: t('soundLibrary.sfx') }]} />
      <Input type="search" className={styles.search} value={words} onChange={event => setWords(event.target.value)}
        placeholder={t('soundLibrary.search')} aria-label={t('soundLibrary.search')} />
    </div>
    {vocabulary && <div className={styles.filters}>
      {kind === 'music' ? <>
        {select('style', 'soundLibrary.gameStyle', vocabulary.music.styles)}
        {select('genre', 'soundLibrary.genre', vocabulary.music.genres)}
        {select('feel', 'soundLibrary.mood', vocabulary.music.moods)}
      </> : <>
        {select('style', 'soundLibrary.style', vocabulary.sfx.styles)}
        {select('category', 'soundLibrary.category', vocabulary.sfx.categories)}
        {filters.category && groups.length > 0 && select('group', 'soundLibrary.group', groups)}
        {select('feel', 'soundLibrary.feel', vocabulary.sfx.feels)}
        <label className={styles.filter}>
          <span className={styles.filterLabel}>{t('soundLibrary.length')}</span>
          <Select className={styles.select} aria-label={t('soundLibrary.length')} value={filters.length} onChange={event => set('length', event.target.value)}>
            <option value="">{t('soundLibrary.any')}</option>
            {(Object.keys(LENGTHS) as Length[]).map(key => <option key={key} value={key}>{t(LENGTH_LABELS[key])}</option>)}
          </Select>
        </label>
      </>}
    </div>}

    {loading && !items.length ? <p className={styles.hint}>{t('soundLibrary.loading')}</p>
      : result && !items.length && !notice ? <p className={styles.hint}>{t('soundLibrary.empty')}</p> : null}
    <ul className={styles.rows} aria-busy={loading}>
      {items.map(item => {
        const state = adds[item.id];
        const title = zh && item.titleZh ? item.titleZh : item.title;
        const isPlaying = playing === item.id;
        return <li key={item.id} className={styles.row} data-playing={isPlaying || undefined}>
          <button type="button" className={styles.play} onClick={() => toggle(item)}
            aria-label={t(isPlaying ? 'soundLibrary.pause' : 'soundLibrary.play', { title })} aria-pressed={isPlaying}>
            <span aria-hidden="true">{isPlaying ? '❚❚' : '▶'}</span>
          </button>
          <div className={styles.what}>
            <span className={styles.name}>{title}</span>
            <span className={styles.meta}>{meta(item).filter(Boolean).join(' · ')}</span>
            {state?.status === 'added' && <span className={styles.added}>
              {t(state.alreadyPresent ? 'soundLibrary.alreadyThere' : 'soundLibrary.added', { path: state.path })}
            </span>}
            {state?.status === 'failed' && <span className={styles.failed}>{t('soundLibrary.addFailed', { message: state.message })}</span>}
          </div>
          <span className={styles.length}>
            {item.loop ? `${t('soundLibrary.loop')} · ` : ''}{t('soundLibrary.seconds', { n: item.seconds })}{item.bpm ? ` · ${item.bpm} BPM` : ''}
          </span>
          <Button variant={state?.status === 'added' ? 'ghost' : 'secondary'} size="sm" className={styles.add}
            disabled={!canAdd || state?.status === 'adding' || state?.status === 'added'} onClick={() => void add(item)}
            aria-label={projectId && gameName ? t('soundLibrary.addToLabel', { game: gameName, title }) : t('soundLibrary.addNoGame')}>
            {state?.status === 'adding' ? t('soundLibrary.adding') : state?.status === 'added' ? '✓' : t('soundLibrary.addNoGame')}
          </Button>
        </li>;
      })}
    </ul>
    {result && items.length < result.total && <div className={styles.more}>
      <span className={styles.count}>{t('soundLibrary.count', { shown: items.length, total: result.total })}</span>
      <Button variant="secondary" size="sm" onClick={() => void more()}>{t('soundLibrary.more')}</Button>
    </div>}
    <p className={styles.terms} data-testid="sound-library-terms">{zh ? SOUND_LIBRARY_TERMS_NOTE_ZH : SOUND_LIBRARY_TERMS_NOTE}</p>
  </div>;
}
