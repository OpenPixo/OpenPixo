// Type-only, so this file loads no dictionary. The `.js` extension is for
// `scripts/tsconfig.json`, which also checks this file with NodeNext resolution.
import type { en } from './locales/en.js';

// Supported UI locales. Adding a new locale requires creating a new
// dictionary in `./locales/` and registering it in `./index.tsx`.
export type Locale = 'en' | 'zh-CN';

export const LOCALES: Locale[] = ['en', 'zh-CN'];

export const LOCALE_LABEL: Record<Locale, string> = {
  'en': 'English',
  'zh-CN': '简体中文',
};

export type LocaleDicts = Record<Locale, Dict>;

// Translation dictionary shape — flat keys, dot-namespaced. We keep it
// flat (not deeply nested) so missing-key TS errors point straight at the
// offending string instead of a generic object mismatch. The keys come from
// the English dictionary: add a text to `locales/en.ts` and `locales/zh-CN.ts`,
// never here.
export type Dict = Record<keyof typeof en, string>;
