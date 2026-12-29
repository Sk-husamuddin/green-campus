// ==================================================================
// Sustainability Suggestions view (public): category filter pills and
// a responsive card grid backed by GET /suggestions with /meta labels.
// ==================================================================
import { getSuggestions } from '../api/client.js';
import { ICONS } from '../ui/icons.js';
import { escapeHtml, inlineErrorHtml } from '../utils/escape.js';
import { categoryLabel, onLangChange, t } from '../i18n/index.js';
import {
  FALLBACK_CATEGORIES,
  categoryBadgeFor,
  loadMeta,
  sdgChipsHtml,
} from './shared.js';

const VIEW_ID = 'view-suggestions';

function normalizeItems(raw) {
  const list = raw && Array.isArray(raw.items) ? raw.items : [];
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => ({
      id: item.id === null || item.id === undefined ? `suggestion-${index}` : String(item.id),
      category: typeof item.category === 'string' ? item.category : '',
      title: typeof item.title === 'string' ? item.title : '',
      text: typeof item.text === 'string' ? item.text : '',
      sdgs: Array.isArray(item.sdgs) ? item.sdgs : [],
      reason:
        item.reason === null || item.reason === undefined ? null : String(item.reason),
    }));
}

function pageHeaderHtml() {
  return `
    <header class="page-head">
      <div class="page-head__text">
        <p class="page-eyebrow">${escapeHtml(t('suggestions.eyebrow'))}</p>
        <h1 class="page-heading">${escapeHtml(t('suggestions.title'))}</h1>
        <p class="page-lede">${escapeHtml(t('suggestions.lede'))}</p>
      </div>
      <div class="page-actions">
        <a class="gc-btn gc-btn--primary" href="#/report">${ICONS.report}<span>${escapeHtml(t('common.reportAnIssue'))}</span></a>
        <a class="gc-btn gc-btn--secondary" href="#/dashboard">${ICONS.dashboard}<span>${escapeHtml(t('common.openDashboard'))}</span></a>
      </div>
    </header>
  `;
}

function skeletonCardsHtml() {
  return Array.from({ length: 6 })
    .map(
      () => `<div class="glass-card suggestion-card suggestion-card--skeleton" aria-hidden="true">
        <span class="skeleton skeleton-line" style="width: 34%;"></span>
        <span class="skeleton skeleton-line" style="width: 78%; height: 20px;"></span>
        <span class="skeleton skeleton-line" style="width: 100%;"></span>
        <span class="skeleton skeleton-line" style="width: 92%;"></span>
        <span class="skeleton skeleton-line" style="width: 46%; margin-top: auto;"></span>
      </div>`
    )
    .join('');
}

export function createSuggestionsView({ navigate } = {}) {
  const root = document.getElementById(VIEW_ID);
  if (!root) return { onEnter() {}, onLeave() {} };

  let active = false;
  let nav = typeof navigate === 'function' ? navigate : () => {};
  let activeCategory = null;
  let categories = FALLBACK_CATEGORIES.map((item) => ({ ...item }));
  let items = null;
  let loading = false;
  let error = null;
  let suggestionAbort = null;
  let metaAbort = null;
  let loadToken = 0;
  let metaToken = 0;

  function renderShell() {
    root.innerHTML = `
      <div class="page suggestions-page">
        ${pageHeaderHtml()}
        <div id="suggestion-pills" class="suggestion-pills" role="group" aria-label="${escapeHtml(t('suggestions.pillsAria'))}"></div>
        <div id="suggestion-grid" class="suggestion-grid" aria-live="polite"></div>
      </div>
    `;
  }

  function renderPills() {
    const slot = root.querySelector('#suggestion-pills');
    if (!slot) return;
    slot.setAttribute('aria-label', t('suggestions.pillsAria'));
    const pills = [
      `<button type="button" class="filter-pill${activeCategory === null ? ' is-active' : ''}" data-suggestion-category="" aria-pressed="${activeCategory === null}">${escapeHtml(t('suggestions.all'))}</button>`,
      ...categories.map((cat) => {
        const selected = activeCategory === cat.id;
        const label = categoryLabel(cat.id, cat.rawLabel || cat.label);
        return `<button type="button" class="filter-pill${selected ? ' is-active' : ''}" data-suggestion-category="${escapeHtml(cat.id)}" aria-pressed="${selected}">${escapeHtml(label)}</button>`;
      }),
    ];
    slot.innerHTML = pills.join('');
  }

  function renderGrid() {
    const slot = root.querySelector('#suggestion-grid');
    if (!slot) return;
    slot.setAttribute('aria-busy', String(loading));

    if (loading) {
      slot.className = 'suggestion-grid';
      slot.innerHTML = skeletonCardsHtml();
      return;
    }

    if (error) {
      slot.className = 'suggestion-grid';
      slot.innerHTML = `
        <section class="glass-card state-card suggestion-state" aria-label="${escapeHtml(t('suggestions.errorAria'))}">
          ${inlineErrorHtml(error, {
            error: 'load_failed',
            detail: t('suggestions.errLoad'),
          })}
          <button type="button" class="gc-btn gc-btn--primary" data-action="retry-suggestions">${ICONS.alert}<span>${escapeHtml(t('common.retry'))}</span></button>
        </section>
      `;
      return;
    }

    if (!items || items.length === 0) {
      slot.className = 'suggestion-grid';
      slot.innerHTML = `
        <section class="glass-card state-card suggestion-state" aria-label="${escapeHtml(t('suggestions.emptyAria'))}">
          <span class="state-card__icon" aria-hidden="true">${ICONS.suggestions}</span>
          <h2>${escapeHtml(t('suggestions.emptyTitle'))}</h2>
          <p>${escapeHtml(t('suggestions.emptyText'))}</p>
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-suggestion-category="">${escapeHtml(t('suggestions.showAll'))}</button>
        </section>
      `;
      return;
    }

    slot.className = 'suggestion-grid';
    slot.innerHTML = items
      .map((item) => {
        const hasReason = item.reason !== null;
        const reasonHtml = hasReason
          ? `<div class="suggestion-card__reason">
              <span class="suggestion-card__reason-label">${escapeHtml(t('suggestions.whyMatters'))}</span>
              <p>${escapeHtml(item.reason)}</p>
            </div>`
          : '';
        return `<article class="glass-card suggestion-card">
          <div class="suggestion-card__top">
            ${categoryBadgeFor(item.category, { categories })}
            <div class="suggestion-card__sdgs">${sdgChipsHtml(item.sdgs)}</div>
          </div>
          <h2 class="suggestion-card__title">${escapeHtml(item.title)}</h2>
          <p class="suggestion-card__text">${escapeHtml(item.text)}</p>
          ${reasonHtml}
        </article>`;
      })
      .join('');
  }

  async function loadMetaData() {
    metaAbort?.abort();
    const controller = new AbortController();
    metaAbort = controller;
    const token = ++metaToken;
    try {
      const meta = await loadMeta({ signal: controller.signal });
      if (!active || token !== metaToken) return;
      if (Array.isArray(meta.categories) && meta.categories.length > 0) {
        // Keep the shared (live-localized) meta entries by reference.
        categories = meta.categories;
        renderPills();
        if (items) renderGrid();
      }
    } catch (err) {
      // /meta is optional here: fallback category labels keep suggestions usable.
      if (err && err.name === 'AbortError') return;
    }
  }

  async function loadSuggestions(category) {
    suggestionAbort?.abort();
    const controller = new AbortController();
    suggestionAbort = controller;
    const token = ++loadToken;
    loading = true;
    error = null;
    renderGrid();

    try {
      const data = await getSuggestions(category, { signal: controller.signal });
      if (!active || token !== loadToken) return;
      loading = false;
      items = normalizeItems(data);
      renderGrid();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== loadToken) return;
      loading = false;
      items = null;
      error = err;
      renderGrid();
    }
  }

  // Re-render immediately in the new language, preserving filters and loaded items.
  onLangChange(() => {
    if (!active) return;
    categories = categories.map((cat) => ({
      ...cat,
      label: categoryLabel(cat.id, cat.rawLabel || cat.label),
    }));
    renderShell();
    renderPills();
    renderGrid();
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const pill = target.closest('[data-suggestion-category]');
    if (pill) {
      const raw = pill.dataset.suggestionCategory || '';
      const nextCategory = raw === '' ? null : raw;
      if (nextCategory === activeCategory && !error) return;
      activeCategory = nextCategory;
      renderPills();
      loadSuggestions(activeCategory);
      return;
    }

    const retry = target.closest('[data-action="retry-suggestions"]');
    if (retry) {
      event.preventDefault();
      loadSuggestions(activeCategory);
    }
  });

  return {
    onEnter(ctx = {}) {
      active = true;
      if (typeof ctx.navigate === 'function') nav = ctx.navigate;
      void nav;
      activeCategory = null;
      items = null;
      loading = true;
      error = null;
      categories = FALLBACK_CATEGORIES.map((item) => ({ ...item }));
      renderShell();
      renderPills();
      renderGrid();
      loadMetaData();
      loadSuggestions(null);
    },
    onLeave() {
      active = false;
      loadToken += 1;
      metaToken += 1;
      suggestionAbort?.abort();
      metaAbort?.abort();
      suggestionAbort = null;
      metaAbort = null;
    },
  };
}
