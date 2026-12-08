import { uploadProjectFiles } from '../../providers/registry';
import {
  STAGE_ATTACHMENT_EVENT,
  type StageAttachmentEventDetail,
} from '../../runtime/chat/project-file-reference';
import type { ChatAttachment } from '../../types';
import type { LightboxImageItem } from './ImageLightbox';

function baseName(path: string): string {
  return path.split('/').pop() || path;
}

function extensionFromMime(mime: string): string {
  const subtype = mime.split('/')[1]?.split(';')[0]?.toLowerCase() ?? '';
  if (subtype === 'jpeg') return 'jpg';
  if (subtype === 'svg+xml') return 'svg';
  if (/^[a-z0-9]+$/.test(subtype)) return subtype;
  return 'png';
}

function fileNameForUpload(item: LightboxImageItem, mime: string): string {
  const raw = (item.downloadName || item.title || 'image').trim().replace(/[\\/:*?"<>|]+/g, '_');
  if (/\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(raw)) return raw;
  const stem = raw.replace(/\.+$/, '') || 'image';
  return `${stem}.${extensionFromMime(mime)}`;
}

/**
 * Stages a viewed image in the active chat composer along with an optional AI edit prompt.
 *
 * - For in-project files (`item.projectPath`), stages the project reference directly without re-uploading.
 * - For inline non-project images (e.g. `/api/byok-image/...` or `data:image/...`), fetches the image
 *   bytes and uploads them into the project first so the agent receives a real project file path.
 */
export async function sendImageItemToChat({
  item,
  prompt,
  projectId,
}: {
  item: LightboxImageItem;
  prompt?: string;
  projectId?: string | null;
}): Promise<boolean> {
  let attachment: ChatAttachment | null = null;

  if (item.projectPath) {
    attachment = {
      path: item.projectPath,
      name: baseName(item.projectPath),
      kind: 'image',
      ...(typeof item.sizeBytes === 'number' ? { size: item.sizeBytes } : {}),
    };
  } else if (projectId) {
    const response = await fetch(item.src);
    if (!response.ok) return false;
    const blob = await response.blob();
    const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/png';
    const file = new File([blob], fileNameForUpload(item, mime), { type: mime });
    const uploaded = await uploadProjectFiles(projectId, [file]);
    const saved = uploaded.uploaded[0];
    if (!saved) return false;
    attachment = {
      path: saved.name,
      name: baseName(saved.name),
      kind: 'image',
      ...(typeof saved.size === 'number' ? { size: saved.size } : {}),
    };
  }

  if (!attachment) return false;

  const trimmed = prompt?.trim();
  const event = new CustomEvent<StageAttachmentEventDetail>(STAGE_ATTACHMENT_EVENT, {
    cancelable: true,
    detail: {
      attachments: [attachment],
      ...(trimmed ? { prompt: trimmed } : {}),
      revealChat: true,
    },
  });
  return !window.dispatchEvent(event);
}
