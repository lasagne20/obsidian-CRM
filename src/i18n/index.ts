import { EN } from './en';
import { FR } from './fr';

export type Language = 'en' | 'fr';
export type LanguageSetting = 'auto' | 'en' | 'fr';

/**
 * Resolve the effective language from a language setting and the Obsidian
 * locale (e.g. "fr", "fr-FR", "en", "en-US").
 */
export function detectLanguage(locale?: string): Language {
  const normalized = (locale || '').toLowerCase();
  return normalized.startsWith('fr') ? 'fr' : 'en';
}

let currentDict: Record<string, string> = EN;

/**
 * Set the active UI language. Pass the Obsidian locale when the setting is
 * 'auto' so the interface follows the app language.
 */
export function setLanguage(setting: LanguageSetting, obsidianLocale?: string) {
  const language = setting === 'auto' ? detectLanguage(obsidianLocale) : setting;
  currentDict = language === 'fr' ? FR : EN;
}

/**
 * Translate a key, with optional {placeholder} interpolation.
 * Falls back to English, then to the raw key (makes missing entries
 * visible instead of silently empty).
 */
export function t(key: string, params?: Record<string, string | number>): string {
  let value = currentDict[key] ?? EN[key] ?? key;
  if (params) {
    for (const [name, paramValue] of Object.entries(params)) {
      value = value.split(`{${name}}`).join(String(paramValue));
    }
  }
  return value;
}
