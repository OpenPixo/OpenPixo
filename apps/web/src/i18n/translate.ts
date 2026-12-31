import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';
import { LOCALES, type Dict, type Locale, type LocaleDicts } from './types';

// The words themselves, without React or the window's own language: code that reads or writes messages
// needs them in the language of the conversation.

type DictKey = keyof Dict;

export const DICTS: LocaleDicts = {
  'en': en,
  'zh-CN': zhCN,
};

export function resolveSystemLocale(languages: readonly string[]): Locale | null {
  for (const raw of languages) {
    const normalized = raw.trim();
    if (!normalized) continue;

    const exact = LOCALES.find((locale) => locale.toLowerCase() === normalized.toLowerCase());
    if (exact) return exact;

    const [language] = normalized.toLowerCase().split('-');
    if (language === 'zh') return 'zh-CN';
    if (language === 'en') return 'en';
  }
  return null;
}

/**
 * A `t()` bound to an explicit content-language tag rather than the app UI
 * locale. Used by the question-form card so host-rendered strings inside the
 * card (the "Other" chip, custom-answer copy) match the language the model
 * localized the form into — a Chinese form in an English UI must not mix
 * scripts. Returns null when the tag doesn't resolve to a bundled locale;
 * callers fall back to the context `t`.
 */
export function tForLanguageTag(
  tag: string | undefined,
): ((key: DictKey, vars?: Record<string, string | number>) => string) | null {
  if (!tag || !tag.trim()) return null;
  const locale = resolveSystemLocale([tag]);
  if (!locale) return null;
  const dict = DICTS[locale];
  return (key, vars) => {
    const raw = dict[key];
    if (!vars) return raw;
    return raw.replace(/\{(\w+)\}/g, (_, name: string) => {
      const v = vars[name];
      return v == null ? `{${name}}` : String(v);
    });
  };
}

/**
 * One string in every bundled locale, for text the app sent earlier and has to
 * recognise again after the user switches language (an art card's approval).
 */
export function tInEveryLocale(key: DictKey, vars?: Record<string, string | number>): string[] {
  return LOCALES.map((locale) => tForLanguageTag(locale)!(key, vars));
}
