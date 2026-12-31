import { useCachedRead } from '../../state/read-cache';
import { useEntryCatalogs } from '../EntryCatalogs';

export function useHomeTemplates() {
  const { templates } = useEntryCatalogs();
  const { value } = useCachedRead(templates);
  return { templates: Array.isArray(value?.templates) ? value.templates : [] };
}
