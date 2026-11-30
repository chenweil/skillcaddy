/**
 * Server-side message catalog for the Web API.
 *
 * Every request runs inside `runWithLocale()`, so lib modules call `msg()`
 * without threading a locale argument through their signatures. Outside a
 * request (TUI, CLI, tests) the locale is the default, which keeps today's
 * Chinese output unchanged.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import en from './locales/en.js';
import zh from './locales/zh.js';

export const SUPPORTED_LOCALES = Object.freeze(['zh', 'en']);
export const DEFAULT_LOCALE = 'zh';
export const LOCALE_HEADER = 'x-skillcaddy-locale';

const DICTIONARIES = Object.freeze({ zh, en });
const PLACEHOLDER_RE = /\{(\w+)\}/g;
const localeStorage = new AsyncLocalStorage();

/** Map a BCP 47 tag such as `zh-CN` or `en-US` onto a supported locale, or null. */
export function normalizeLocale(value) {
  if (typeof value !== 'string') return null;
  const primary = value.trim().toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_LOCALES.includes(primary) ? primary : null;
}

/** Explicit client header first, then the first supported Accept-Language entry. */
export function resolveRequestLocale(headers = {}) {
  const explicit = normalizeLocale(headerValue(headers, LOCALE_HEADER));
  if (explicit) return explicit;

  const acceptLanguage = headerValue(headers, 'accept-language');
  if (typeof acceptLanguage === 'string') {
    for (const part of acceptLanguage.split(',')) {
      const locale = normalizeLocale(part.split(';')[0]);
      if (locale) return locale;
    }
  }
  return DEFAULT_LOCALE;
}

export function runWithLocale(locale, fn) {
  return localeStorage.run(normalizeLocale(locale) || DEFAULT_LOCALE, fn);
}

export function currentLocale() {
  return localeStorage.getStore() || DEFAULT_LOCALE;
}

export function msg(key, params = {}) {
  return msgFor(currentLocale(), key, params);
}

export function msgFor(locale, key, params = {}) {
  const dictionary = DICTIONARIES[normalizeLocale(locale) || DEFAULT_LOCALE];
  const template = dictionary[key] ?? DICTIONARIES[DEFAULT_LOCALE][key] ?? key;
  return interpolate(template, params);
}

export function interpolate(template, params = {}) {
  return template.replace(PLACEHOLDER_RE, (match, name) => (
    Object.hasOwn(params, name) ? String(params[name]) : match
  ));
}

function headerValue(headers, name) {
  const value = headers?.[name];
  return Array.isArray(value) ? value[0] : value;
}
