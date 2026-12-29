// ==================================================================
// Compact Paper & Pine language switcher (EN | తెలుగు | हिन्दी).
// Rendered in the sidebar footer, More sheet and Auth card header.
// ==================================================================
import { escapeHtml } from '../utils/escape.js';
import {
  SUPPORTED_LANGS,
  getLang,
  setLang,
  t,
  LANG_CHANGE_EVENT,
} from './index.js';

const PILL_LABELS = Object.freeze({
  en: 'EN',
  te: 'తెలుగు',
  hi: 'हिन्दी',
});

const PILL_NAMES = Object.freeze({
  en: 'English',
  te: 'తెలుగు',
  hi: 'हिन्दी',
});

/** Escaped HTML for the 3-pill toggle. variant: 'pine' | 'paper'. */
export function langSwitcherHtml({ variant = 'pine' } = {}) {
  const current = getLang();
  const safeVariant = variant === 'paper' ? 'paper' : 'pine';
  const pills = SUPPORTED_LANGS.map((code) => {
    const active = code === current;
    const name = escapeHtml(PILL_NAMES[code]);
    return `<button type="button" class="lang-pill${active ? ' is-active' : ''}" data-lang-btn="${code}" lang="${code}" aria-pressed="${active}" aria-label="${name}" title="${name}">${escapeHtml(PILL_LABELS[code])}</button>`;
  }).join('');
  return `<div class="lang-switcher lang-switcher--${safeVariant}" role="group" aria-label="${escapeHtml(t('lang.label'))}">${pills}</div>`;
}

/** Keep every rendered switcher's pressed state / label in sync. */
export function syncLangSwitchers(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const current = getLang();
  const label = t('lang.label');
  root.querySelectorAll('[data-lang-btn]').forEach((btn) => {
    const active = btn.dataset.langBtn === current;
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.toggle('is-active', active);
  });
  root.querySelectorAll('.lang-switcher').forEach((el) => {
    el.setAttribute('aria-label', label);
  });
}

let initialized = false;

/**
 * Install one delegated click handler for every language pill in the app.
 * Safe to call multiple times.
 */
export function initLanguageSwitcher() {
  if (initialized || typeof document === 'undefined') return;
  initialized = true;

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const btn = target ? target.closest('[data-lang-btn]') : null;
    if (!btn) return;
    event.preventDefault();
    event.stopPropagation();
    const next = btn.dataset.langBtn;
    if (!SUPPORTED_LANGS.includes(next) || next === getLang()) {
      syncLangSwitchers();
      return;
    }
    setLang(next);
  });

  window.addEventListener(LANG_CHANGE_EVENT, () => syncLangSwitchers());
}
