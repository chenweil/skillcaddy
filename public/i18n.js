import zh from './locales/zh.js';
import en from './locales/en.js';

// Web 界面的语言层。首选用户在顶栏手动选过的语言（localStorage），
// 否则跟随浏览器语言；两者都不是中文时用英文。
export const LOCALE_STORAGE_KEY = 'skillcaddy.locale';
export const SUPPORTED_LOCALES = Object.freeze(['zh', 'en']);
const FALLBACK_LOCALE = 'zh';
const DICTIONARIES = Object.freeze({ zh, en });
const HTML_LANG = Object.freeze({ zh: 'zh-CN', en: 'en' });
const INTL_LOCALE = Object.freeze({ zh: 'zh-CN', en: 'en-US' });
const PLACEHOLDER_RE = /\{(\w+)\}/g;

// data-i18n-* 属性 → 要写入的 DOM 属性；data-i18n 本身写 textContent。
const ATTRIBUTE_BINDINGS = Object.freeze([
  ['i18nTitle', 'title'],
  ['i18nPlaceholder', 'placeholder'],
  ['i18nAriaLabel', 'aria-label']
]);

export function normalizeLocale(value) {
  if (typeof value !== 'string') return null;
  const primary = value.trim().toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_LOCALES.includes(primary) ? primary : null;
}

export function detectLocale({ storage = globalThis.localStorage, languages = browserLanguages() } = {}) {
  const stored = normalizeLocale(readStored(storage));
  if (stored) return stored;
  for (const language of languages) {
    const locale = normalizeLocale(language);
    if (locale) return locale;
  }
  return 'en';
}

let activeLocale = detectLocale();

export function getLocale() {
  return activeLocale;
}

export function getIntlLocale() {
  return INTL_LOCALE[activeLocale];
}

export function t(key, params = {}) {
  const template = DICTIONARIES[activeLocale][key] ?? DICTIONARIES[FALLBACK_LOCALE][key];
  if (template === undefined) {
    console.warn(`[i18n] missing key: ${key}`);
    return key;
  }
  return interpolate(template, params);
}

export function interpolate(template, params = {}) {
  return template.replace(PLACEHOLDER_RE, (match, name) => (
    Object.hasOwn(params, name) ? String(params[name]) : match
  ));
}

/** 切换语言：持久化后整页重载。所有界面状态都在 URL 和 localStorage 里，重载可原样恢复。 */
export function setLocale(locale) {
  const next = normalizeLocale(locale);
  if (!next || next === activeLocale) return;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch (error) {
    console.warn('[i18n] cannot persist locale', error);
  }
  window.location.reload();
}

/** 把 index.html 里带 data-i18n* 标记的静态文案换成当前语言。 */
export function applyStaticTranslations(root = document) {
  document.documentElement.lang = HTML_LANG[activeLocale];
  for (const node of root.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  for (const [datasetKey, attribute] of ATTRIBUTE_BINDINGS) {
    const selector = `[data-${datasetKey.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}]`;
    for (const node of root.querySelectorAll(selector)) {
      node.setAttribute(attribute, t(node.dataset[datasetKey]));
    }
  }
}

/** 所有 API 请求都带上界面语言，服务端据此返回同语言的提示和错误。 */
export function localeHeaders(headers = {}) {
  return { ...headers, 'X-Skillcaddy-Locale': activeLocale };
}

function readStored(storage) {
  try {
    return storage?.getItem(LOCALE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function browserLanguages() {
  const nav = globalThis.navigator;
  if (!nav) return [];
  return nav.languages?.length ? [...nav.languages] : [nav.language].filter(Boolean);
}
