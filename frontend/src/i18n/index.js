// ==================================================================
// Green Campus — lightweight offline i18n runtime.
// - Supports 'en' | 'te' | 'hi'; persists choice in localStorage ('gc_lang')
// - t(key, vars) falls back to English, then to the key itself
// - Emits window 'gc:langchange' so mounted views can re-render in place
// ==================================================================
import en from './en.js';
import te from './te.js';
import hi from './hi.js';

export const SUPPORTED_LANGS = Object.freeze(['en', 'te', 'hi']);
export const LANG_STORAGE_KEY = 'gc_lang';
export const LANG_CHANGE_EVENT = 'gc:langchange';

const DICTS = Object.freeze({ en, te, hi });
const LOCALES = Object.freeze({ en: 'en-IN', te: 'te-IN', hi: 'hi-IN' });
const SPEECH_LOCALES = Object.freeze({ en: 'en-IN', te: 'te-IN', hi: 'hi-IN' });

const KNOWN_ENUM_KEYS = Object.freeze({
  category: ['water', 'electricity', 'waste', 'green_space', 'other'],
  status: ['pending', 'in_progress', 'awaiting_verification', 'resolved'],
  priority: ['low', 'medium', 'high'],
  role: ['student', 'faculty', 'staff', 'admin'],
  department: ['water', 'electricity', 'waste', 'green_space', 'other'],
  location: [
    'main_block',
    'cse_block',
    'library',
    'labs',
    'canteen',
    'boys_hostel',
    'girls_hostel',
    'sports_ground',
    'parking',
    'garden',
  ],
  pillar: ['Biosphere', 'Society', 'Economy', 'Partnership'],
});

function normalizeLang(lang) {
  const code = String(lang ?? '')
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return SUPPORTED_LANGS.includes(code) ? code : 'en';
}

function readStoredLang() {
  if (typeof window === 'undefined') return 'en';
  try {
    const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (stored && SUPPORTED_LANGS.includes(stored)) return stored;
  } catch {
    // Storage may be blocked (private mode); fall back to English.
  }
  return 'en';
}

let currentLang = normalizeLang(readStoredLang());

function syncDocumentLang() {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = currentLang;
  }
}

syncDocumentLang();

// --------------------------------------------------------------- core
export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  const next = normalizeLang(lang);
  currentLang = next;
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // Ignore storage write failures; language still applies for this session.
  }
  syncDocumentLang();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LANG_CHANGE_EVENT, { detail: { lang: next } }));
  }
  return next;
}

export function t(key, vars) {
  const name = String(key ?? '');
  const dict = DICTS[currentLang] || en;
  let template = dict[name];
  if (template === undefined) template = en[name];
  if (template === undefined) template = name;
  const text = String(template);
  if (!vars || typeof vars !== 'object') return text;
  return text.replace(/\{(\w+)\}/g, (match, token) => {
    if (!Object.prototype.hasOwnProperty.call(vars, token)) return match;
    const value = vars[token];
    return value === null || value === undefined ? '' : String(value);
  });
}

export function getLocale() {
  return LOCALES[currentLang] || LOCALES.en;
}

export function getSpeechLocale() {
  return SPEECH_LOCALES[currentLang] || SPEECH_LOCALES.en;
}

export function onLangChange(handler) {
  if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
  const listener = (event) => handler(event?.detail?.lang || getLang());
  window.addEventListener(LANG_CHANGE_EVENT, listener);
  return () => window.removeEventListener(LANG_CHANGE_EVENT, listener);
}

// ------------------------------------------------------ label helpers
function enumLabel(kind, value, fallback = '') {
  const key = String(value ?? '').trim();
  if (!key) return '';
  if (KNOWN_ENUM_KEYS[kind]?.includes(key)) return t(`${kind}.${key}`);
  const fallbackText = fallback === null || fallback === undefined ? '' : String(fallback).trim();
  if (fallbackText) return fallbackText;
  return key.replace(/_/g, ' ');
}

export function categoryLabel(value, fallback = '') {
  return enumLabel('category', value, fallback);
}

export function statusLabel(value, fallback = '') {
  return enumLabel('status', value, fallback);
}

export function priorityLabel(value, fallback = '') {
  return enumLabel('priority', value, fallback);
}

export function roleLabel(value, fallback = '') {
  return enumLabel('role', value, fallback);
}

export function departmentLabel(value, fallback = '') {
  return enumLabel('department', value, fallback);
}

/** Localized campus location name; unknown IDs keep the backend's English name. */
export function locationLabel(value, fallbackName = '') {
  return enumLabel('location', value, fallbackName);
}

export function pillarLabel(value, fallback = '') {
  return enumLabel('pillar', value, fallback);
}

// ------------------------------------------------- locale formatting
const numberFormatterCache = new Map();

export function formatNumberLocale(value, options = {}) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  try {
    const key = `${currentLang}:${JSON.stringify(options)}`;
    let formatter = numberFormatterCache.get(key);
    if (!formatter) {
      formatter = new Intl.NumberFormat(getLocale(), {
        numberingSystem: 'latn',
        ...options,
      });
      numberFormatterCache.set(key, formatter);
    }
    return formatter.format(num);
  } catch {
    return String(num);
  }
}

// ------------------------------------------- static DOM translation
/** Translate elements carrying data-i18n (textContent) or data-i18n-aria. */
export function translateDom(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria');
    if (key) el.setAttribute('aria-label', t(key));
  });
}

// Re-export dictionaries for tooling / key-parity checks.
export { en, te, hi };
