import { projectRawUrl } from '../../providers/registry';
import { resolveChatFileLink } from '../in-project-link';
import { isGalleryImagePath } from './turn-assets';

export interface ChatImageScope {
  projectId?: string | null;
  projectFileNames?: ReadonlySet<string>;
  projectResolvedDir?: string | null;
}

export interface ResolvedChatImageTarget {
  src: string;
  projectId: string;
  projectPath: string;
}

const PROJECT_FILE_URL_RE = /^\/api\/projects\/([^/]+)\/(?:raw|files)\/(.+?)(?:[?#].*)?$/;

/**
 * One percent-encoded part of a link the agent wrote, or null when it is not valid
 * encoding (`progress_50%.png`). This runs while a reply renders, so it must never throw:
 * a URIError here took the whole app down, again on every reopen of that conversation.
 */
function decodeUrlPart(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/**
 * Resolves a markdown image path (`concept/style-1.png` or `/api/projects/...`)
 * to its served URL and owning project file path, or null when it does not
 * refer to a project image.
 */
export function resolveChatImageTarget(src: string, scope: ChatImageScope): ResolvedChatImageTarget | null {
  if (!scope.projectId) return null;
  const projectUrlMatch = PROJECT_FILE_URL_RE.exec(src);
  if (projectUrlMatch) {
    const urlProjectId = decodeUrlPart(projectUrlMatch[1]!);
    const filePath = decodeUrlPart(projectUrlMatch[2]!);
    if (urlProjectId !== null && filePath !== null && urlProjectId === scope.projectId && isGalleryImagePath(filePath)) {
      return { src, projectId: urlProjectId, projectPath: filePath };
    }
  }
  const target = resolveChatFileLink(src, scope.projectFileNames, scope.projectId, scope.projectResolvedDir);
  if (!target || !isGalleryImagePath(target.filePath)) return null;
  const targetProjectId = target.kind === 'project-file' ? target.projectId : scope.projectId;
  return {
    src: projectRawUrl(targetProjectId, target.filePath),
    projectId: targetProjectId,
    projectPath: target.filePath,
  };
}

/**
 * Where an image the agent writes into its reply (`![label](concept/style-1.png)`) loads
 * from: an image file of this project, or of another project the reply names, served by
 * the daemon. Anything else (a path outside the project, `..`, a scheme, a non-image file)
 * is null, and the reply keeps the label.
 *
 * The prompt tells agents to show what they made by its project path, and the chat used to
 * drop every such image as an unsafe src: through the 鸦堡 run's planning (2026-11-21) the
 * owner saw only labels, never a style sample.
 */
export function chatImageSrc(src: string, scope: ChatImageScope): string | null {
  return resolveChatImageTarget(src, scope)?.src ?? null;
}
