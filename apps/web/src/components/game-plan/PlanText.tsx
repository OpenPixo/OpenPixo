import { useMemo } from 'react';
import { chatImageSrc } from '../../runtime/chat/chat-image-src';
import { isPathLikeChatHref, resolveChatFileLink } from '../../runtime/in-project-link';
import { renderMarkdown, type MarkdownLinkClickHandler } from '../../runtime/markdown';
import styles from './GamePlan.module.css';

/** The project the plan belongs to, for the pictures and files its text names. */
export interface PlanTextScope {
  projectId: string;
  fileNames: ReadonlySet<string>;
  resolvedDir: string | null;
  onOpenItem?: ((item: string) => void) | undefined;
}

/** A passage of the plan, rendered the way the chat renders Markdown. */
export function PlanText({ text, scope }: { text: string; scope: PlanTextScope }) {
  const content = useMemo(() => {
    const { projectId, fileNames, resolvedDir, onOpenItem } = scope;
    const onLinkClick: MarkdownLinkClickHandler = (href, event) => {
      const target = resolveChatFileLink(href, fileNames, projectId, resolvedDir);
      // The browser would open a path as a page of the app.
      if (target || isPathLikeChatHref(href)) event.preventDefault();
      if (target?.kind === 'workspace-file') onOpenItem?.(target.filePath);
    };
    return renderMarkdown(text, {
      onLinkClick,
      resolveImageSrc: (src) => chatImageSrc(src, { projectId, projectFileNames: fileNames, projectResolvedDir: resolvedDir }),
    });
  }, [text, scope]);
  return <div className={styles.text}>{content}</div>;
}
