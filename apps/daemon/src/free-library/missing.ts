import { PRODUCT_CLI_NAME, type FreeLibraryFailedFile } from '@openpixo/contracts';

/** What `pixo sound add` and `pixo font add` print about files that did not arrive, with the command that asks for only those. */
export function missingFileLines(failed: readonly FreeLibraryFailedFile[], request: { command: 'sound' | 'font'; projectId: string; folder?: string | undefined }): string[] {
  if (!failed.length) return [];
  const { command, projectId, folder } = request;
  return [
    ...failed.map(file => `Did not arrive: ${file.id} (${file.message})`),
    `Everything else is in the game. Ask again for what is missing: ${PRODUCT_CLI_NAME} ${command} add ${failed.map(file => file.id).join(' ')} --project ${projectId}${
      folder ? ` --folder ${/\s/u.test(folder) ? JSON.stringify(folder) : folder}` : ''}`,
  ];
}
