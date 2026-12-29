import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

/**
 * What a Godot export says about itself when it does not export.
 *
 * Godot puts its reasons on plain lines below the error, in the language of the user's editor,
 * and an export may fail for a reason that is no fault of the game: Godot is installed without
 * export templates, and most people who play their game from the editor never get them. The check
 * called every such game broken, without the reason (堕天, 2026-12-29).
 */
export interface GodotExportReport {
  /** Godot's name for its templates folder, such as `4.7.1.stable.mono`. */
  version?: string;
  /** Godot's own lines on what is wrong with the export, as it wrote them. */
  reasons: string[];
  /** Nothing is wrong but that the templates are not on this computer. */
  templatesMissing: boolean;
}

const VERSION = /^Godot Engine v(\d+(?:\.\d+)+\.[a-z]+\d*(?:\.mono)?)\b/;
const NOT_CONFIGURED = /^\s*ERROR: Cannot export project with preset .* due to configuration errors:\s*$/;
const TEMPLATE = /[\\/]export_templates[\\/][^\\/]+[\\/][^\\/]+$/;
const MAX_REASONS = 20;

/** Reads the whole output as it comes. The step log keeps only its start, and an import can fill that. */
export function createGodotExportReader() {
  const decoder = new StringDecoder('utf8');
  let tail = '', reading = false, version: string | undefined;
  const reasons: string[] = [];
  const line = (text: string) => {
    version ??= VERSION.exec(text)?.[1];
    if (NOT_CONFIGURED.test(text)) { reading = true; return; }
    if (!reading) return;
    if (/^\s+at: |^\s*ERROR:/.test(text)) { reading = false; return; }
    if (text.trim() && reasons.length < MAX_REASONS) reasons.push(text.trim().slice(0, 400));
  };
  return {
    append(chunk: Buffer | string) {
      const lines = (tail + (typeof chunk === 'string' ? chunk : decoder.write(chunk))).replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/);
      tail = (lines.pop() ?? '').slice(-8192);
      for (const text of lines) line(text);
    },
    finish(): GodotExportReport {
      line(tail); tail = '';
      // Each missing template is a sentence and the path below it. A line more is another reason.
      const templates = reasons.filter(reason => TEMPLATE.test(reason)).length;
      return { ...(version ? { version } : {}), reasons, templatesMissing: templates > 0 && reasons.length - templates <= templates };
    },
  };
}

export function godotTemplatesMissingText(version: string | undefined): string {
  return `Not exported: this computer has no Godot export templates${version ? ` for ${version}` : ''}. Nothing is wrong with the game for it. `
    + 'They are needed to make the finished download: in Godot, Editor > Manage Export Templates.';
}

/**
 * Whether only the release template is installed for a preset. A debug export then fails while
 * copying the template, though the game can be exported. Only where a release export needs no signing key.
 */
export async function onlyReleaseTemplate(gameDir: string, preset: string, templatesDir: string | null, version: string | undefined): Promise<boolean> {
  if (!templatesDir || !version) return false;
  const presets = await readFile(path.join(gameDir, 'export_presets.cfg'), 'utf8').catch(() => '');
  const block = presets.split(/(?=^\[preset\.\d+\]\s*$)/m).find(text => /^name\s*=\s*"([^"\r\n]+)"/m.exec(text)?.[1] === preset);
  const kind = /^platform\s*=\s*"(Windows|Linux|Web)\b/m.exec(block ?? '')?.[1]?.toLowerCase();
  if (!kind) return false;
  const names = (await readdir(path.join(templatesDir, version)).catch(() => [] as string[])).filter(name => name.startsWith(`${kind}_`));
  return names.some(name => name.includes('release')) && !names.some(name => name.includes('debug'));
}
