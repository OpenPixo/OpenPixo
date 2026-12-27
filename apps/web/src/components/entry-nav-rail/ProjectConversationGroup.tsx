import { isSubmitEnter } from '../../utils/ime';
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Button, ConfirmDialog } from '@openpixo/components';

import type { Conversation, Project } from '../../types';
import { useT } from '../../i18n';
import { navigate } from '../../router';

import { CONVERSATIONS_CHANGED_EVENT, createConversation, deleteConversation, listConversations, patchConversation } from '../../state/projects';
import { acknowledgeProjectCompletion } from '../../hooks/useProjectRunStatuses';
import { RUNS_CHANGED_EVENT } from '../../providers/daemon';
import { CONVERSATION_SEEN_EVENT, canMarkConversationUnread, conversationHasNewReply, conversationSeenTimes, markConversationUnread } from '../../state/conversation-seen';
import { QUEUED_CHAT_SENDS_EVENT, conversationsWithQueuedSends } from '../../state/queued-chat-sends';
import { copyToClipboard } from '../../lib/copy-to-clipboard';
import { useContextMenu, type ContextMenuEntry } from '../context-menu/ContextMenu';
import { Icon } from '../Icon';
import styles from './ProjectConversationGroup.module.css';

interface Props {
  project: Project;

  activeProjectId?: string | null;
  activeConversationId?: string | null;
  activeFileName?: string | null;
  children: ReactNode;
}

function storedExpanded(key: string): boolean {
  try { return window.localStorage.getItem(key) === 'true'; } catch { return false; }
}

type ConversationDot = 'needs-input' | 'running' | 'queued-sends' | 'new-reply' | null;

/**
 * One mark per conversation row, most urgent first: waiting on the user
 * (orange), still working (green), holding queued messages that only go out
 * once it is opened (orange), a reply finished while the user was elsewhere
 * (blue). The conversation on screen needs none of those that ask for attention,
 * but its turn is not called working while it waits for an approval.
 */
function conversationDotStatus(conversation: Conversation, seen: Readonly<Record<string, number>>, queued: ReadonlySet<string>, onScreen: boolean): ConversationDot {
  const running = conversation.latestRun?.status === 'running' || conversation.latestRun?.status === 'queued';
  if (conversation.needsInput && (running || !onScreen)) return 'needs-input';
  if (running) return 'running';
  if (!onScreen && queued.has(conversation.id)) return 'queued-sends';
  if (!onScreen && conversationHasNewReply(conversation, seen)) return 'new-reply';
  return null;
}

function ConversationStatusDot({ status, t }: { status: ConversationDot; t: ReturnType<typeof useT> }) {
  if (status === 'needs-input') return <span className={styles.needsInput} role="img" aria-label={t('designs.status.awaitingInput')} title={t('designs.status.awaitingInput')} data-testid="conversation-needs-input" />;
  if (status === 'running') return <span className={styles.running} role="img" aria-label={t('chat.record.running')} title={t('chat.record.running')} />;
  if (status === 'queued-sends') return <span className={styles.needsInput} role="img" aria-label={t('chat.queuedWaiting')} title={t('chat.queuedWaiting')} data-testid="conversation-queued-sends" />;
  if (status === 'new-reply') return <span className={styles.newReply} role="img" aria-label={t('chat.newReply')} title={t('chat.newReply')} data-testid="conversation-new-reply" />;
  return null;
}

export function ProjectConversationGroup({ project,  activeProjectId,
  activeConversationId, activeFileName = null, children }: Props) {
  const t = useT();
  const listId = useId();
  const scope = `${project.id}:${"local"}`;
  const storageKey = `openpixo:project-sessions:${scope}`;
  const active = activeProjectId === project.id;
  const [expansion, setExpansion] = useState(() => ({ key: storageKey, open: active || storedExpanded(storageKey) }));
  const expanded = expansion.key === storageKey ? expansion.open : active || storedExpanded(storageKey);
  const [snapshot, setSnapshot] = useState<{ scope: string; items: Conversation[]; loading: boolean; failed: boolean }>({
    scope, items: [], loading: true, failed: false,
  });
  const [creating, setCreating] = useState(false);
  const [createFailed, setCreateFailed] = useState(false);
  const pending = useRef(false);
  const generation = useRef(0);
  const readGeneration = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  useEffect(() => {
    generation.current += 1;
    pending.current = false;
    setCreating(false);
    setCreateFailed(false);
    return () => { generation.current += 1; };
  }, [scope]);

  const expand = useCallback((open: boolean) => {
    setExpansion({ key: storageKey, open });
    try { window.localStorage.setItem(storageKey, String(open)); } catch { /* Navigation still works without storage. */ }
  }, [storageKey]);

  useEffect(() => { if (active) expand(true); }, [active, activeConversationId, expand]);

  const refresh = useCallback(async () => {
    const read = ++readGeneration.current;
    setSnapshot((current) => current.scope === scope
      ? { ...current, loading: current.items.length === 0, failed: false } : { scope, items: [], loading: true, failed: false });
    try {
      const items = await listConversations(project.id, {  throwOnError: true });
      if (read !== readGeneration.current || scope !== scopeRef.current) return;
      setSnapshot({ scope, items: items.filter((item) => item.projectId === project.id)
        .sort((a, b) => b.updatedAt - a.updatedAt), loading: false, failed: false });
    } catch {
      if (read !== readGeneration.current || scope !== scopeRef.current) return;
      // One failed read says nothing about the list already shown: keep it, and the timer below asks again.
      setSnapshot((current) => {
        const items = current.scope === scope ? current.items : [];
        return { scope, items, loading: false, failed: items.length === 0 };
      });
    }
  }, [project.id, scope]);

  useEffect(() => {
    if (!expanded) return;
    void refresh();
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ projectId: string }>).detail?.projectId === project.id) void refresh();
    };
    const focused = () => { void refresh(); };
    window.addEventListener(CONVERSATIONS_CHANGED_EVENT, changed);
    window.addEventListener(RUNS_CHANGED_EVENT, focused);
    window.addEventListener('focus', focused);
    return () => {
      readGeneration.current += 1;
      window.removeEventListener(CONVERSATIONS_CHANGED_EVENT, changed);
      window.removeEventListener(RUNS_CHANGED_EVENT, focused);
      window.removeEventListener('focus', focused);
    };
  }, [expanded, refresh, project.id, project.updatedAt, activeConversationId]);

  /* While a conversation here is running, look again every few seconds so its
     dot turns into "new reply" when it ends, including a run started from the
     CLI or another window. */
  const anyRunning = snapshot.scope === scope && snapshot.items.some((item) => item.latestRun?.status === 'running' || item.latestRun?.status === 'queued');
  useEffect(() => {
    if (!expanded || !anyRunning) return;
    const timer = window.setInterval(() => { void refresh(); }, 4000);
    return () => window.clearInterval(timer);
  }, [expanded, anyRunning, refresh]);

  const [seen, setSeen] = useState(conversationSeenTimes);
  useEffect(() => {
    const update = () => setSeen(conversationSeenTimes());
    window.addEventListener(CONVERSATION_SEEN_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(CONVERSATION_SEEN_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);

  const [queued, setQueued] = useState<ReadonlySet<string>>(() => conversationsWithQueuedSends(project.id));
  useEffect(() => {
    const update = () => setQueued(conversationsWithQueuedSends(project.id));
    update();
    window.addEventListener(QUEUED_CHAT_SENDS_EVENT, update);
    return () => window.removeEventListener(QUEUED_CHAT_SENDS_EVENT, update);
  }, [project.id]);

  const contextMenu = useContextMenu();
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [deleting, setDeleting] = useState<{ conversation: Conversation; pending: boolean } | null>(null);
  const forking = useRef(false);

  function conversationTitle(conversation: Conversation): string {
    return conversation.title || t('chat.untitledConversation');
  }

  async function commitRename(conversation: Conversation, draft: string) {
    setRenaming(null);
    const title = draft.trim();
    if (!title || title === (conversation.title ?? '')) return;
    // Shown at once; the list read after the write confirms or reverts it.
    setSnapshot((shown) => ({ ...shown,
      items: shown.items.map((item) => (item.id === conversation.id ? { ...item, title } : item)) }));
    const updated = await patchConversation(project.id, conversation.id, { title });
    if (!updated) {
      contextMenu.notify(t('contextMenu.session.renameFailed'), 'error');
      void refresh();
    }
  }

  async function forkConversation(conversation: Conversation) {
    if (forking.current) return;
    forking.current = true;
    try {
      const fork = await createConversation(project.id, undefined, { seedFromConversationId: conversation.id, throwOnError: true });
      if (!fork) throw new Error('fork failed');
      openConversation(fork.id);
    } catch {
      contextMenu.notify(t('contextMenu.session.forkFailed'), 'error');
    } finally {
      forking.current = false;
    }
  }

  async function confirmDelete() {
    if (!deleting || deleting.pending) return;
    const { conversation } = deleting;
    setDeleting({ conversation, pending: true });
    const onScreen = active && activeConversationId === conversation.id;
    const ok = await deleteConversation(project.id, conversation.id);
    setDeleting(null);
    if (!ok) {
      contextMenu.notify(t('contextMenu.session.deleteFailed'), 'error');
      return;
    }
    const remaining = snapshot.items.filter((item) => item.id !== conversation.id);
    setSnapshot((shown) => ({ ...shown, items: shown.items.filter((item) => item.id !== conversation.id) }));
    // The conversation on screen is gone: move to the next one, or to the
    // project, which opens (or starts) one of its own.
    if (onScreen) {
      navigate({ kind: 'project', projectId: project.id, conversationId: remaining[0]?.id ?? null, fileName: activeFileName });
    }
  }

  function conversationMenu(event: ReactMouseEvent, conversation: Conversation) {
    const entries: ContextMenuEntry[] = [
      { id: 'rename', label: t('contextMenu.session.rename'), icon: 'pencil', shortcut: 'R',
        onSelect: () => setRenaming({ id: conversation.id, draft: conversation.title ?? '' }) },
      { id: 'fork', label: t('contextMenu.session.fork'), icon: 'fork', shortcut: 'F',
        onSelect: () => void forkConversation(conversation) },
    ];
    const onScreen = active && activeConversationId === conversation.id;
    if (!onScreen && canMarkConversationUnread(conversation, seen)) {
      entries.push({ id: 'mark-unread', label: t('contextMenu.session.markUnread'), icon: 'mail', shortcut: 'U',
        onSelect: () => { markConversationUnread(conversation); } });
    }
    const copy = (text: string) => () => {
      void copyToClipboard(text).then((copied) =>
        contextMenu.notify(t(copied ? 'contextMenu.copied' : 'contextMenu.copyFailed'), copied ? 'success' : 'error'));
    };
    entries.push(
      { kind: 'separator', id: 'sep-copy' },
      { kind: 'submenu', id: 'copy', label: t('contextMenu.copy'), icon: 'copy', items: [
        { id: 'copy-title', label: t('contextMenu.session.copyTitle'), onSelect: copy(conversationTitle(conversation)) },
        { id: 'copy-id', label: t('contextMenu.session.copyId'), onSelect: copy(conversation.id) },
      ] },
      { kind: 'separator', id: 'sep-delete' },
      { id: 'delete', label: t('contextMenu.session.delete'), icon: 'trash', shortcut: 'D', danger: true,
        onSelect: () => setDeleting({ conversation, pending: false }) },
    );
    contextMenu.openAt(event, conversationTitle(conversation), entries);
  }

  function openConversation(id: string) {
    acknowledgeProjectCompletion(project.id);
    navigate({ kind: 'project', projectId: project.id, conversationId: id,
      fileName: active ? activeFileName : null });
  }

  async function newConversation() {
    if (pending.current) return;
    pending.current = true;
    setCreating(true);
    setCreateFailed(false);
    const started = generation.current;
    try {
      const conversation = await createConversation(project.id, undefined, {  throwOnError: true });
      if (started !== generation.current || scope !== scopeRef.current) return;
      if (!conversation) throw new Error('Conversation creation failed');
      expand(true);
      openConversation(conversation.id);
    } catch {
      if (started === generation.current && scope === scopeRef.current) setCreateFailed(true);
    } finally {
      if (started === generation.current) {
        pending.current = false;
        setCreating(false);
      }
    }
  }

  const current = snapshot.scope === scope ? snapshot : { items: [], loading: true, failed: false };
  return (
    <div className={styles.group} data-testid="project-conversation-group" data-project-id={project.id} data-active={active} data-expanded={expanded}>
      <div className={styles.header}>
        {/* A compact disclosure chevron and a "+" (always shown on the open or
            expanded project, on hover/focus elsewhere). */}
        <Button variant="ghost" size="icon" className={`${styles.action} ${styles.expand}`}
          aria-label={`${project.name} · ${t('chat.conversationsHeading')}`}
          aria-expanded={expanded} aria-controls={listId} onClick={() => expand(!expanded)}>
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />
        </Button>
        <div className={styles.project}>{children}</div>
        <Button variant="ghost" size="icon" className={`${styles.action} ${styles.add}`}
          aria-label={`${t('chat.newSession')} · ${project.name}`} title={t('chat.newSession')}
          disabled={creating} aria-busy={creating || undefined} onClick={() => void newConversation()}>
          <Icon name={creating ? 'spinner' : 'plus'} size={14} />
        </Button>
      </div>
      {createFailed ? <p className={styles.notice} role="alert">{t('chat.forkConversationFailed')}</p> : null}
      {expanded ? (
        <div id={listId} className={styles.conversations}>
          {current.loading ? <p className={styles.notice} role="status">{t('common.loading')}</p>
            : current.failed ? <div className={styles.notice} role="alert">
              <span>{t('common.unavailable')}</span>
              <Button variant="ghost" size="sm" onClick={() => void refresh()}>{t('promptTemplates.retry')}</Button>
            </div>
            : current.items.length === 0 ? <p className={styles.notice}>{t('chat.emptyConversations')}</p>
            : <ul className={styles.list} aria-label={`${project.name} · ${t('chat.conversationsHeading')}`}>
              {current.items.map((conversation) => (
                <li key={conversation.id}>
                  {renaming?.id === conversation.id ? (
                    <input
                      autoFocus
                      className={styles.rename}
                      aria-label={t('contextMenu.session.rename')}
                      value={renaming.draft}
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => setRenaming({ id: conversation.id, draft: event.target.value })}
                      onBlur={(event) => {
                        if (event.currentTarget.dataset.skipCommit === '1') return;
                        void commitRename(conversation, event.currentTarget.value);
                      }}
                      onKeyDown={(event) => {
                        if (isSubmitEnter(event)) {
                          event.preventDefault();
                          event.currentTarget.dataset.skipCommit = '1';
                          void commitRename(conversation, event.currentTarget.value);
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          event.currentTarget.dataset.skipCommit = '1';
                          setRenaming(null);
                        }
                      }}
                    />
                  ) : (
                  <Button variant="ghost" className={styles.conversation}
                    aria-current={active && activeConversationId === conversation.id ? 'page' : undefined}
                    data-testid="rail-conversation"
                    data-conversation-id={conversation.id}
                    onClick={() => openConversation(conversation.id)}
                    onContextMenu={(event: ReactMouseEvent) => conversationMenu(event, conversation)}
                    title={conversation.title || t('chat.untitledConversation')}>
                    <Icon name="comment" size={13} />
                    <span>{conversation.title || t('chat.untitledConversation')}</span>
                    <ConversationStatusDot
                      status={conversationDotStatus(conversation, seen, queued, active && activeConversationId === conversation.id)}
                      t={t} />
                  </Button>
                  )}
                </li>
              ))}
            </ul>}
        </div>
      ) : null}
      {contextMenu.menu}
      <ConfirmDialog
        open={deleting !== null}
        title={t('contextMenu.session.deleteTitle')}
        destructive
        busy={deleting?.pending ?? false}
        confirmLabel={t('contextMenu.session.delete')}
        cancelLabel={t('designs.renameCancel')}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void confirmDelete()}
      >
        <p>{t('contextMenu.session.deleteBody', { title: deleting ? conversationTitle(deleting.conversation) : '' })}</p>
      </ConfirmDialog>
    </div>
  );
}
