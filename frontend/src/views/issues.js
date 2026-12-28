// ==================================================================
// Campus Issues view (auth): debounced filters, paginated cards,
// inline support and a detail drawer with photo, stepper and timeline.
// ==================================================================
import {
  getIssue,
  getStoredUser,
  listIssues,
  supportIssue,
} from '../api/client.js';
import { ICONS } from '../ui/icons.js';
import {
  escapeHtml,
  formatDateTime,
  inlineErrorHtml,
  overdueBadge,
  roleBadge,
  setInlineError,
  clearInlineError,
  showToast,
} from '../utils/escape.js';
import {
  buildIssueReceiptHtml,
  downloadIssuesCsv,
  printHtmlDocument,
} from '../utils/export.js';
import {
  assignedStaffHtml,
  categoryBadgeFor,
  formatInt,
  getCachedMeta,
  loadMeta,
  photoFlagHtml,
  priorityBadgeFor,
  safeCount,
  sdgChipsHtml,
  selectOptionsHtml,
  statusBadgeFor,
} from './shared.js';

const VIEW_ID = 'view-issues';
const PAGE_SIZE = 20;

function emptyDrawer() {
  return {
    open: false,
    id: null,
    loading: false,
    error: null,
    issue: null,
    supportLoading: false,
    supportError: null,
  };
}

function normalizeSummary(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const reporter =
    src.reporter && typeof src.reporter === 'object'
      ? {
          id: src.reporter.id,
          name: typeof src.reporter.name === 'string' ? src.reporter.name : '',
          role: typeof src.reporter.role === 'string' ? src.reporter.role : '',
        }
      : null;
  const assignedTo =
    src.assigned_to && typeof src.assigned_to === 'object'
      ? {
          id: src.assigned_to.id,
          name: typeof src.assigned_to.name === 'string' ? src.assigned_to.name : '',
          department:
            typeof src.assigned_to.department === 'string'
              ? src.assigned_to.department
              : '',
        }
      : null;
  const verifiedBy =
    src.verified_by && typeof src.verified_by === 'object'
      ? {
          id: src.verified_by.id,
          name: typeof src.verified_by.name === 'string' ? src.verified_by.name : '',
        }
      : null;
  return {
    id: src.id === undefined || src.id === null ? null : src.id,
    title: typeof src.title === 'string' ? src.title : '',
    description: typeof src.description === 'string' ? src.description : '',
    category: typeof src.category === 'string' ? src.category : '',
    priority: typeof src.priority === 'string' ? src.priority : '',
    status: typeof src.status === 'string' ? src.status : '',
    location_id: src.location_id === undefined || src.location_id === null ? '' : String(src.location_id),
    location_name: typeof src.location_name === 'string' ? src.location_name : '',
    location_detail: typeof src.location_detail === 'string' ? src.location_detail : '',
    sdgs: Array.isArray(src.sdgs) ? src.sdgs : [],
    reporter,
    support_count: safeCount(src.support_count),
    supported_by_me: src.supported_by_me === true,
    has_photo: src.has_photo === true,
    assigned_to: assignedTo,
    resolution_note: typeof src.resolution_note === 'string' ? src.resolution_note : '',
    has_resolution_photo: src.has_resolution_photo === true,
    submitted_at: typeof src.submitted_at === 'string' ? src.submitted_at : null,
    verified_by: verifiedBy,
    overdue: src.overdue === true,
    created_at: typeof src.created_at === 'string' ? src.created_at : '',
    updated_at: typeof src.updated_at === 'string' ? src.updated_at : '',
    resolved_at: typeof src.resolved_at === 'string' ? src.resolved_at : null,
  };
}

function normalizeDetail(raw, fallbackId) {
  const base = normalizeSummary(raw);
  const src = raw && typeof raw === 'object' ? raw : {};
  const history = Array.isArray(src.history)
    ? src.history
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry) => ({
          status: typeof entry.status === 'string' ? entry.status : '',
          note: typeof entry.note === 'string' ? entry.note : '',
          by_name: typeof entry.by_name === 'string' ? entry.by_name : '',
          at: typeof entry.at === 'string' ? entry.at : '',
        }))
    : [];
  const photo =
    typeof src.photo === 'string' && /^data:image\/(jpeg|png|webp);base64,/i.test(src.photo)
      ? src.photo
      : null;
  const resolutionPhoto =
    typeof src.resolution_photo === 'string' &&
    /^data:image\/(jpeg|png|webp);base64,/i.test(src.resolution_photo)
      ? src.resolution_photo
      : null;
  return {
    ...base,
    id: base.id === null ? fallbackId : base.id,
    photo,
    resolution_photo: resolutionPhoto,
    history,
  };
}

function normalizeList(raw, requestedPage) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const items = Array.isArray(src.items)
    ? src.items.filter((item) => item && typeof item === 'object').map(normalizeSummary)
    : [];
  return {
    items,
    total: safeCount(src.total),
    page: Math.max(1, safeCount(src.page) || requestedPage),
    page_size: safeCount(src.page_size) || PAGE_SIZE,
  };
}

function truncateText(value, max = 170) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function skeletonCardsHtml(count = 4) {
  return Array.from({ length: count })
    .map(
      () => `<div class="glass-card issue-card issue-card--skeleton" aria-hidden="true">
        <span class="skeleton skeleton-line" style="width: 68%; height: 20px;"></span>
        <span class="skeleton skeleton-line" style="width: 44%;"></span>
        <span class="skeleton skeleton-line" style="width: 86%;"></span>
        <span class="skeleton skeleton-line" style="width: 58%;"></span>
        <div class="issue-card__foot">
          <span class="skeleton skeleton-line" style="width: 38%;"></span>
          <span class="skeleton skeleton-pill"></span>
        </div>
      </div>`
    )
    .join('');
}

export function createIssuesView({ navigate } = {}) {
  const root = document.getElementById(VIEW_ID);
  if (!root) return { onEnter() {}, onLeave() {} };

  let active = false;
  let nav = typeof navigate === 'function' ? navigate : () => {};
  let user = null;

  let meta = null;
  let metaError = null;
  let metaAbort = null;
  let metaToken = 0;

  let filters = { q: '', category: '', location_id: '', status: '', sort: 'newest', mine: false };
  let page = 1;
  let list = null;
  let listLoading = false;
  let listError = null;
  let listAbort = null;
  let listToken = 0;
  let searchTimer = null;
  let exportingCsv = false;

  let drawer = emptyDrawer();
  let detailAbort = null;
  let detailToken = 0;

  // ----------------------------------------------------------- helpers
  function hasActiveFilters() {
    return Boolean(
      filters.q.trim() ||
        filters.category ||
        filters.location_id ||
        filters.status ||
        filters.sort !== 'newest' ||
        filters.mine === true
    );
  }

  function pageHeaderHtml() {
    return `
      <header class="page-head">
        <div class="page-head__text">
          <p class="page-eyebrow">Campus issue tracker</p>
          <h1 class="page-heading">Issues</h1>
          <p class="page-lede">Browse reported campus issues, filter by category or status, and support the fixes you care about.</p>
        </div>
        <div class="page-actions">
          <a class="gc-btn gc-btn--primary" href="#/report">${ICONS.report}<span>Report an issue</span></a>
        </div>
      </header>
    `;
  }

  function renderPageShell() {
    root.innerHTML = `
      <div class="page issues-page">
        ${pageHeaderHtml()}
        <div id="issues-filter-slot"></div>
        <div id="issues-list-slot"></div>
        <div id="issues-pagination-slot"></div>
      </div>
      <div id="issues-drawer-slot"></div>
    `;
  }

  function renderFilterSlot() {
    const slot = root.querySelector('#issues-filter-slot');
    if (!slot) return;
    if (!meta) {
      if (metaError) {
        slot.innerHTML = '';
      } else {
        slot.innerHTML = `<div class="glass-card filter-bar filter-bar--skeleton" aria-hidden="true">
          <span class="skeleton skeleton-input"></span>
          <span class="skeleton skeleton-input"></span>
          <span class="skeleton skeleton-input"></span>
          <span class="skeleton skeleton-input"></span>
        </div>`;
      }
      return;
    }

    slot.innerHTML = `
      <div class="glass-card filter-bar" role="search" aria-label="Filter issues">
        <div class="filter-field filter-field--search">
          <label class="filter-field__label" for="issues-search">Search</label>
          <input class="gc-input" id="issues-search" type="search" placeholder="Search title, description, detail…"
            maxlength="200" autocomplete="off" value="${escapeHtml(filters.q)}" />
        </div>
        <div class="filter-field">
          <label class="filter-field__label" for="issues-category">Category</label>
          <select class="gc-select" id="issues-category">
            ${selectOptionsHtml(meta.categories, filters.category, { placeholder: 'All categories' })}
          </select>
        </div>
        <div class="filter-field">
          <label class="filter-field__label" for="issues-location">Location</label>
          <select class="gc-select" id="issues-location">
            ${selectOptionsHtml(meta.locations, filters.location_id, { placeholder: 'All locations' })}
          </select>
        </div>
        <div class="filter-field">
          <label class="filter-field__label" for="issues-status">Status</label>
          <select class="gc-select" id="issues-status">
            ${selectOptionsHtml(meta.statuses, filters.status, { placeholder: 'All statuses' })}
          </select>
        </div>
        <div class="filter-field filter-field--sort">
          <label class="filter-field__label" for="issues-sort">Sort</label>
          <select class="gc-select" id="issues-sort">
            <option value="newest"${filters.sort === 'newest' ? ' selected' : ''}>Newest first</option>
            <option value="priority"${filters.sort === 'priority' ? ' selected' : ''}>Priority first</option>
          </select>
        </div>
        <div class="filter-field filter-field--toggle">
          <span class="filter-field__label">Scope</span>
          <label class="filter-check" for="issues-mine">
            <input type="checkbox" id="issues-mine"${filters.mine ? ' checked' : ''} />
            <span>My reports</span>
          </label>
        </div>
        <div class="filter-bar__actions">
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-action="export-csv"${exportingCsv ? ' disabled aria-busy="true"' : ''}>${ICONS.download}<span data-export-label>${exportingCsv ? 'Exporting…' : 'Export CSV'}</span></button>
          <button type="button" class="gc-btn gc-btn--ghost gc-btn--sm filter-clear" data-action="clear-filters"${hasActiveFilters() ? '' : ' disabled'}>Clear filters</button>
        </div>
      </div>
    `;
  }

  function updateClearState() {
    const btn = root.querySelector('[data-action="clear-filters"]');
    if (btn) btn.disabled = !hasActiveFilters();
  }

  function issueCardHtml(issue) {
    const idText = escapeHtml(issue.id);
    const supported = issue.supported_by_me === true;
    const count = formatInt(issue.support_count);
    const reporterName = issue.reporter?.name || 'Campus user';
    const role = issue.reporter?.role || '';
    const location = issue.location_name || issue.location_id || 'Unknown location';
    const snippet = truncateText(issue.description);
    const sdgsHtml = sdgChipsHtml(issue.sdgs);
    return `<article class="glass-card issue-card" data-issue-card="${idText}">
      <div class="issue-card__top">
        <button type="button" class="issue-card__link" data-open-issue="${idText}">${escapeHtml(issue.title || 'Untitled issue')}</button>
        <div class="issue-card__badges">
          ${priorityBadgeFor(issue.priority, meta)}
          ${statusBadgeFor(issue.status, meta)}
          ${issue.overdue === true ? overdueBadge('Overdue') : ''}
        </div>
      </div>
      <p class="issue-card__location">
        <span class="issue-card__pin" aria-hidden="true">${ICONS.globe}</span>
        <span>${escapeHtml(location)}${issue.location_detail ? ` · <span class="issue-card__detail">${escapeHtml(issue.location_detail)}</span>` : ''}</span>
      </p>
      <div class="issue-card__chips">
        ${categoryBadgeFor(issue.category, meta)}
        ${sdgsHtml}
        ${assignedStaffHtml(issue.assigned_to)}
        ${issue.has_photo ? photoFlagHtml() : ''}
        ${issue.has_resolution_photo ? photoFlagHtml('Includes a resolution proof photo') : ''}
      </div>
      ${snippet ? `<p class="issue-card__desc">${escapeHtml(snippet)}</p>` : ''}
      <div class="issue-card__foot">
        <div class="issue-card__reporter">
          <span class="issue-card__reporter-name">${escapeHtml(reporterName)}</span>
          ${roleBadge(role)}
          <time class="issue-card__time" datetime="${escapeHtml(issue.created_at)}">${escapeHtml(formatDateTime(issue.created_at))}</time>
        </div>
        <button type="button" class="gc-btn gc-btn--sm support-btn${supported ? ' is-supported' : ''}"
          data-support-id="${idText}" aria-pressed="${supported}"${supported ? ' disabled' : ''}>
          ${ICONS.check}<span>Me too · ${escapeHtml(count)}</span>
        </button>
      </div>
    </article>`;
  }

  function renderListArea() {
    const slot = root.querySelector('#issues-list-slot');
    if (!slot) return;

    if (!meta) {
      if (metaError) {
        slot.innerHTML = `<section class="glass-card state-card" aria-label="Issues error">
          ${inlineErrorHtml(metaError, {
            error: 'load_failed',
            detail: 'Unable to load filters and issues. Please try again.',
          })}
          <button type="button" class="gc-btn gc-btn--primary" data-action="retry-meta">${ICONS.alert}<span>Retry</span></button>
        </section>`;
      } else {
        slot.innerHTML = `<div class="issue-list" aria-busy="true">${skeletonCardsHtml()}</div>`;
      }
      return;
    }

    if (listLoading) {
      slot.innerHTML = `<div class="issue-list" aria-busy="true">${skeletonCardsHtml()}</div>`;
      return;
    }

    if (listError) {
      slot.innerHTML = `<section class="glass-card state-card" aria-label="Issues error">
        ${inlineErrorHtml(listError, {
          error: 'load_failed',
          detail: 'Unable to load issues. Please try again.',
        })}
        <button type="button" class="gc-btn gc-btn--primary" data-action="retry-list">${ICONS.alert}<span>Retry</span></button>
      </section>`;
      return;
    }

    if (!list) {
      slot.innerHTML = '';
      return;
    }

    if (list.items.length === 0) {
      const filtered = hasActiveFilters();
      slot.innerHTML = `<section class="glass-card state-card" aria-label="No issues">
        <span class="state-card__icon" aria-hidden="true">${ICONS.issues}</span>
        <h2>${filtered ? 'No issues match these filters' : 'No issues reported yet'}</h2>
        <p>${filtered ? 'Try a different search term or clear the filters to see every report.' : 'Be the first to report a campus sustainability issue.'}</p>
        ${
          filtered
            ? `<button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-action="clear-filters">Clear filters</button>`
            : `<a class="gc-btn gc-btn--primary gc-btn--sm" href="#/report">${ICONS.report}<span>Report an issue</span></a>`
        }
      </section>`;
      return;
    }

    slot.innerHTML = `<div class="issue-list">${list.items.map(issueCardHtml).join('')}</div>`;
  }

  function renderPagination() {
    const slot = root.querySelector('#issues-pagination-slot');
    if (!slot) return;
    if (!meta || !list || listLoading || listError) {
      slot.innerHTML = '';
      return;
    }
    const total = safeCount(list.total);
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const current = Math.min(Math.max(1, safeCount(list.page) || page), totalPages);
    const start = total === 0 ? 0 : (current - 1) * PAGE_SIZE + 1;
    const end = Math.min(total, current * PAGE_SIZE);
    slot.innerHTML = `
      <nav class="issues-pagination" aria-label="Issue pages">
        <p class="issues-pagination__info">Showing ${escapeHtml(formatInt(start))}–${escapeHtml(formatInt(end))} of ${escapeHtml(formatInt(total))} issues</p>
        <div class="issues-pagination__controls">
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-page="prev"${current <= 1 ? ' disabled' : ''}>${ICONS.arrowLeft}<span>Prev</span></button>
          <span class="issues-pagination__page">Page ${escapeHtml(formatInt(current))} of ${escapeHtml(formatInt(totalPages))}</span>
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-page="next"${current >= totalPages ? ' disabled' : ''}><span>Next</span>${ICONS.arrowRight}</button>
        </div>
      </nav>
    `;
  }

  // ------------------------------------------------------------- data
  async function ensureMeta() {
    if (meta) return meta;
    metaAbort?.abort();
    const controller = new AbortController();
    metaAbort = controller;
    const token = ++metaToken;
    metaError = null;
    renderFilterSlot();
    renderListArea();
    try {
      const data = await loadMeta({ signal: controller.signal });
      if (!active || token !== metaToken) return null;
      meta = data;
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') return null;
      if (!active || token !== metaToken) return null;
      metaError = err;
      return null;
    }
  }

  async function initLoad() {
    const data = await ensureMeta();
    if (!active) return;
    if (!data) {
      renderFilterSlot();
      renderListArea();
      renderPagination();
      return;
    }
    if (
      filters.location_id &&
      !data.locations.some((loc) => String(loc.id) === String(filters.location_id))
    ) {
      filters.location_id = '';
    }
    renderFilterSlot();
    await loadList();
  }

  async function loadList() {
    if (!active || !meta) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    listAbort?.abort();
    const controller = new AbortController();
    listAbort = controller;
    const token = ++listToken;
    listLoading = true;
    listError = null;
    renderListArea();
    renderPagination();

    const params = { page, page_size: PAGE_SIZE, sort: filters.sort };
    const q = filters.q.trim();
    if (q) params.q = q;
    if (filters.category) params.category = filters.category;
    if (filters.location_id) params.location_id = filters.location_id;
    if (filters.status) params.status = filters.status;
    if (filters.mine === true) params.mine = true;

    try {
      const data = await listIssues(params, { signal: controller.signal });
      if (!active || token !== listToken) return;
      list = normalizeList(data, page);
      const totalPages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
      if (list.total > 0 && list.page > totalPages) {
        page = totalPages;
        list = null;
        listLoading = true;
        renderListArea();
        renderPagination();
        return loadList();
      }
      page = list.page;
      listLoading = false;
      renderListArea();
      renderPagination();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== listToken) return;
      listLoading = false;
      listError = err;
      renderListArea();
      renderPagination();
    }
  }

  function clearFilters() {
    clearTimeout(searchTimer);
    searchTimer = null;
    filters = { q: '', category: '', location_id: '', status: '', sort: 'newest', mine: false };
    page = 1;
    renderFilterSlot();
    void loadList();
  }

  // ------------------------------------------------------------ export
  function activeExportFilters() {
    const params = { sort: filters.sort };
    const q = filters.q.trim();
    if (q) params.q = q;
    if (filters.category) params.category = filters.category;
    if (filters.location_id) params.location_id = filters.location_id;
    if (filters.status) params.status = filters.status;
    if (filters.mine === true) params.mine = true;
    return params;
  }

  function setExportButtonState(busy, labelText) {
    const btn = root.querySelector('[data-action="export-csv"]');
    if (!btn) return;
    btn.disabled = busy;
    if (busy) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    const label = btn.querySelector('[data-export-label]');
    if (label) label.textContent = labelText;
  }

  async function handleExportCsv() {
    if (exportingCsv) return;
    exportingCsv = true;
    setExportButtonState(true, 'Exporting…');

    try {
      const result = await downloadIssuesCsv(activeExportFilters(), {
        onProgress: ({ loaded, total, done }) => {
          if (done) return;
          const btn = root.querySelector('[data-action="export-csv"]');
          const label = btn ? btn.querySelector('[data-export-label]') : null;
          if (!label) return;
          label.textContent = total
            ? `Exporting ${formatInt(Math.min(loaded, total))}/${formatInt(total)}…`
            : 'Exporting…';
        },
      });
      if (result && result.count > 0) {
        showToast(
          `Exported ${formatInt(result.count)} issue${result.count === 1 ? '' : 's'} to CSV`,
          { type: 'success', title: 'CSV ready' }
        );
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      const detail =
        err && err.detail ? err.detail : 'Could not export issues. Please try again.';
      showToast(detail, { type: 'error', title: 'Export failed' });
    } finally {
      exportingCsv = false;
      setExportButtonState(false, 'Export CSV');
    }
  }

  // ----------------------------------------------------------- support
  function updateCardSupportButton(id, count, supported) {
    const buttons = root.querySelectorAll('[data-support-id]');
    buttons.forEach((btn) => {
      if (String(btn.dataset.supportId) !== String(id)) return;
      const label = btn.querySelector('span');
      if (label) label.textContent = `Me too · ${formatInt(count)}`;
      btn.classList.toggle('is-supported', supported);
      btn.setAttribute('aria-pressed', String(supported));
      btn.disabled = supported;
    });
  }

  function syncSupportInList(id, count, supported) {
    if (list && Array.isArray(list.items)) {
      const item = list.items.find((entry) => String(entry.id) === String(id));
      if (item) {
        item.support_count = count;
        item.supported_by_me = supported;
      }
    }
    updateCardSupportButton(id, count, supported);
  }

  async function handleCardSupport(btn) {
    const id = btn.dataset.supportId;
    if (!id || btn.disabled || btn.dataset.busy === 'true') return;
    const item = list?.items?.find((entry) => String(entry.id) === String(id));
    if (item && item.supported_by_me) return;
    const label = btn.querySelector('span');
    const previousText = label ? label.textContent : '';
    btn.dataset.busy = 'true';
    btn.disabled = true;
    if (label) label.textContent = 'Supporting…';

    try {
      const result = await supportIssue(id);
      const count =
        result && result.support_count !== undefined
          ? safeCount(result.support_count)
          : safeCount(item?.support_count) + 1;
      btn.dataset.busy = 'false';
      syncSupportInList(id, count, true);
      if (drawer.open && drawer.issue && String(drawer.issue.id) === String(id)) {
        drawer.issue.support_count = count;
        drawer.issue.supported_by_me = true;
        drawer.supportLoading = false;
        drawer.supportError = null;
        updateDrawerSupport();
      }
    } catch (err) {
      btn.dataset.busy = 'false';
      btn.disabled = false;
      if (label) label.textContent = previousText;
      if (err && err.name === 'AbortError') return;
      const detail = err && err.detail ? err.detail : 'Could not add your support. Please try again.';
      showToast(detail, { type: err && err.status === 409 ? 'warning' : 'error' });
    }
  }

  // ------------------------------------------------------------ drawer
  function drawerStepperHtml(status) {
    const labelFor = (id, fallback) => {
      const found = meta?.statuses?.find((item) => item.id === id);
      return found ? found.label : fallback;
    };
    const steps = [
      { id: 'pending', label: labelFor('pending', 'Pending') },
      { id: 'in_progress', label: 'Assigned / In Progress' },
      {
        id: 'awaiting_verification',
        label: labelFor('awaiting_verification', 'Awaiting Verification'),
      },
      { id: 'resolved', label: labelFor('resolved', 'Resolved') },
    ];
    let currentIndex = steps.findIndex((step) => step.id === status);
    if (currentIndex < 0) currentIndex = 0;
    return steps
      .map((step, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'active' : 'upcoming';
        const currentAttr = index === currentIndex ? ' aria-current="step"' : '';
        const marker =
          index < currentIndex ? ICONS.check : escapeHtml(formatInt(index + 1));
        const connector =
          index < steps.length - 1
            ? `<li class="stepper__connector${index < currentIndex ? ' is-done' : ''}" aria-hidden="true"></li>`
            : '';
        return `<li class="stepper__step stepper__step--${state}"${currentAttr}>
          <span class="stepper__marker" aria-hidden="true">${marker}</span>
          <span class="stepper__label">${escapeHtml(step.label)}</span>
        </li>${connector}`;
      })
      .join('');
  }

  function drawerSupportHtml(issue) {
    const isOwn = Boolean(
      user && issue.reporter && String(issue.reporter.id) === String(user.id)
    );
    const isResolved = issue.status === 'resolved';
    const supported = issue.supported_by_me === true;
    const count = safeCount(issue.support_count);
    let button = '';
    let note = '';

    if (supported) {
      button = `<button type="button" class="gc-btn gc-btn--green support-btn is-supported" disabled aria-pressed="true">${ICONS.check}<span>Supported</span></button>`;
      note = 'You already support this issue.';
    } else if (isOwn) {
      button = `<button type="button" class="gc-btn gc-btn--secondary support-btn" disabled aria-pressed="false">${ICONS.check}<span>Me too · ${escapeHtml(formatInt(count))}</span></button>`;
      note = "You can't support your own report.";
    } else if (isResolved) {
      button = `<button type="button" class="gc-btn gc-btn--secondary support-btn" disabled aria-pressed="false">${ICONS.check}<span>Me too · ${escapeHtml(formatInt(count))}</span></button>`;
      note = "Resolved issues can't be supported.";
    } else {
      button = `<button type="button" class="gc-btn gc-btn--primary support-btn" data-drawer-support="${escapeHtml(issue.id)}" aria-pressed="false"${drawer.supportLoading ? ' disabled' : ''}>${ICONS.check}<span>${drawer.supportLoading ? 'Adding support…' : `Me too · ${escapeHtml(formatInt(count))}`}</span></button>`;
      note = 'Add your voice to help prioritise this fix.';
    }

    const errorHtml = drawer.supportError
      ? inlineErrorHtml(drawer.supportError, {
          error: 'support_failed',
          detail: 'Could not add your support. Please try again.',
        })
      : '';
    return `${button}
      <p class="drawer-support__note">${escapeHtml(note)}</p>
      <div id="drawer-support-error"${drawer.supportError ? '' : ' hidden'}>${errorHtml}</div>`;
  }

  function drawerHistoryHtml(history) {
    const entries = Array.isArray(history) ? history : [];
    if (entries.length === 0) {
      return `<p class="chart-empty">No history entries yet.</p>`;
    }
    return `<ol class="timeline">
      ${entries
        .map((entry) => {
          const note = typeof entry.note === 'string' ? entry.note.trim() : '';
          const byName = entry.by_name || 'Campus team';
          return `<li class="timeline__item">
            <span class="timeline__dot" aria-hidden="true"></span>
            <div class="timeline__content">
              <div class="timeline__head">
                ${statusBadgeFor(entry.status, meta)}
                <time datetime="${escapeHtml(entry.at)}">${escapeHtml(formatDateTime(entry.at))}</time>
              </div>
              ${note ? `<p class="timeline__note">${escapeHtml(note)}</p>` : ''}
              <p class="timeline__by">by ${escapeHtml(byName)}</p>
            </div>
          </li>`;
        })
        .join('')}
    </ol>`;
  }

  function drawerDetailHtml(issue) {
    const location = issue.location_name || issue.location_id || 'Unknown location';
    const reporterName = issue.reporter?.name || 'Campus user';
    const role = issue.reporter?.role || '';
    const photoHtml = issue.photo
      ? `<div class="issue-detail__photo"><img data-detail-photo alt="Photo attached to this issue" /></div>`
      : '';
    const resolutionNote = typeof issue.resolution_note === 'string' ? issue.resolution_note.trim() : '';
    const hasResolution =
      Boolean(resolutionNote) ||
      Boolean(issue.resolution_photo) ||
      Boolean(issue.submitted_at) ||
      Boolean(issue.verified_by);
    const resolutionHtml = hasResolution
      ? `<section class="issue-detail__section issue-detail__resolution" aria-labelledby="issue-detail-resolution-title">
          <h3 id="issue-detail-resolution-title">Staff Resolution</h3>
          ${resolutionNote ? `<p class="issue-detail__desc">${escapeHtml(resolutionNote)}</p>` : '<p class="issue-detail__meta-line">No resolution note provided.</p>'}
          ${issue.submitted_at ? `<p class="issue-detail__meta-line">Submitted for verification <time datetime="${escapeHtml(issue.submitted_at)}">${escapeHtml(formatDateTime(issue.submitted_at))}</time></p>` : ''}
          ${
            issue.resolution_photo
              ? `<div class="issue-detail__proof"><img data-detail-resolution-photo alt="Staff resolution proof photo" /></div>`
              : issue.has_resolution_photo
                ? `<p class="issue-detail__meta-line">Proof photo attached.</p>`
                : ''
          }
          ${
            issue.verified_by
              ? `<p class="issue-detail__verified">${ICONS.check}<span>Verified by <strong>${escapeHtml(issue.verified_by.name)}</strong>${issue.resolved_at ? ` on <time datetime="${escapeHtml(issue.resolved_at)}">${escapeHtml(formatDateTime(issue.resolved_at))}</time>` : ''}</span></p>`
              : ''
          }
        </section>`
      : '';
    return `
      ${photoHtml}
      <div class="issue-detail__badges">
        ${categoryBadgeFor(issue.category, meta)}
        ${priorityBadgeFor(issue.priority, meta)}
        ${statusBadgeFor(issue.status, meta)}
        ${issue.overdue === true ? overdueBadge('Overdue') : ''}
      </div>
      ${issue.sdgs.length ? `<div class="sdg-chips issue-detail__sdgs">${sdgChipsHtml(issue.sdgs)}</div>` : ''}
      <dl class="issue-meta">
        <div class="issue-meta__row">
          <dt>Location</dt>
          <dd>${escapeHtml(location)}${issue.location_detail ? `<span class="issue-meta__detail">${escapeHtml(issue.location_detail)}</span>` : ''}</dd>
        </div>
        <div class="issue-meta__row">
          <dt>Reporter</dt>
          <dd><span>${escapeHtml(reporterName)}</span> ${roleBadge(role)}</dd>
        </div>
        <div class="issue-meta__row">
          <dt>Assigned to</dt>
          <dd>${issue.assigned_to ? assignedStaffHtml(issue.assigned_to) : '<span class="issue-meta__muted">Unassigned</span>'}</dd>
        </div>
        ${
          issue.verified_by
            ? `<div class="issue-meta__row">
                <dt>Verified by</dt>
                <dd><span>${escapeHtml(issue.verified_by.name)}</span> <span class="issue-meta__muted">Admin</span></dd>
              </div>`
            : ''
        }
        <div class="issue-meta__row">
          <dt>Reported</dt>
          <dd><time datetime="${escapeHtml(issue.created_at)}">${escapeHtml(formatDateTime(issue.created_at))}</time></dd>
        </div>
        <div class="issue-meta__row">
          <dt>Updated</dt>
          <dd><time datetime="${escapeHtml(issue.updated_at)}">${escapeHtml(formatDateTime(issue.updated_at))}</time></dd>
        </div>
      </dl>
      <section class="issue-detail__section" aria-labelledby="issue-detail-desc-title">
        <h3 id="issue-detail-desc-title">Description</h3>
        <p class="issue-detail__desc">${escapeHtml(issue.description || 'No description provided.')}</p>
      </section>
      ${resolutionHtml}
      <section class="issue-detail__section" aria-labelledby="issue-detail-stepper-title">
        <h3 id="issue-detail-stepper-title">Status progress</h3>
        <ol class="stepper" aria-label="Issue status progress">${drawerStepperHtml(issue.status)}</ol>
      </section>
      <section class="issue-detail__section issue-detail__support" aria-labelledby="issue-detail-support-title">
        <div class="issue-detail__support-head">
          <h3 id="issue-detail-support-title">Support</h3>
          <span class="issue-detail__support-count"><strong data-detail-support-count>${escapeHtml(formatInt(issue.support_count))}</strong> supporters</span>
        </div>
        <div id="drawer-support-box" class="drawer-support">${drawerSupportHtml(issue)}</div>
      </section>
      <section class="issue-detail__section" aria-labelledby="issue-detail-history-title">
        <h3 id="issue-detail-history-title">History</h3>
        ${drawerHistoryHtml(issue.history)}
      </section>
    `;
  }

  function renderDrawer() {
    const slot = root.querySelector('#issues-drawer-slot');
    if (!slot) return;
    if (!drawer.open) {
      slot.innerHTML = '';
      return;
    }
    let body = '';
    if (drawer.loading) {
      body = `<div class="drawer-loading"><span class="state-card__spinner" aria-hidden="true"></span><p>Loading issue details…</p></div>`;
    } else if (drawer.error) {
      body = `<div class="drawer-error">
        ${inlineErrorHtml(drawer.error, {
          error: 'load_failed',
          detail: 'Unable to load this issue. Please try again.',
        })}
        <div class="drawer-error__actions">
          <button type="button" class="gc-btn gc-btn--primary gc-btn--sm" data-drawer-retry="${escapeHtml(drawer.id)}">Retry</button>
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-drawer-close>Close</button>
        </div>
      </div>`;
    } else if (drawer.issue) {
      body = drawerDetailHtml(drawer.issue);
    }

    const title = drawer.issue
      ? drawer.issue.title || 'Issue details'
      : drawer.loading
        ? 'Loading issue…'
        : 'Issue details';

    slot.innerHTML = `
      <div class="issue-drawer-backdrop" data-drawer-close></div>
      <aside class="issue-drawer" role="dialog" aria-modal="true" aria-labelledby="issue-drawer-title" tabindex="-1">
        <header class="issue-drawer__head">
          <div class="issue-drawer__head-text">
            <p class="page-eyebrow">Issue details</p>
            <h2 class="issue-drawer__title" id="issue-drawer-title">${escapeHtml(title)}</h2>
          </div>
          <div class="issue-drawer__head-actions">
            ${drawer.issue ? `<button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-action="print-receipt">${ICONS.printer}<span>Print Receipt</span></button>` : ''}
            <button type="button" class="issue-drawer__close" data-drawer-close aria-label="Close issue details">${ICONS.close}</button>
          </div>
        </header>
        <div class="issue-drawer__body">${body}</div>
      </aside>
    `;

    const img = slot.querySelector('[data-detail-photo]');
    if (img && drawer.issue && drawer.issue.photo) img.src = drawer.issue.photo;
    const proofImg = slot.querySelector('[data-detail-resolution-photo]');
    if (proofImg && drawer.issue && drawer.issue.resolution_photo) {
      proofImg.src = drawer.issue.resolution_photo;
    }
  }

  function updateDrawerSupport() {
    const issue = drawer.issue;
    if (!issue) return;
    const box = root.querySelector('#drawer-support-box');
    if (box) box.innerHTML = drawerSupportHtml(issue);
    const countEl = root.querySelector('[data-detail-support-count]');
    if (countEl) countEl.textContent = formatInt(issue.support_count);
  }

  function closeDrawer() {
    detailAbort?.abort();
    detailAbort = null;
    detailToken += 1;
    drawer = emptyDrawer();
    renderDrawer();
  }

  async function openDrawer(id) {
    if (id === null || id === undefined || String(id).trim() === '') return;
    detailAbort?.abort();
    const controller = new AbortController();
    detailAbort = controller;
    const token = ++detailToken;
    drawer = { ...emptyDrawer(), open: true, id: String(id), loading: true };
    renderDrawer();
    root.querySelector('.issue-drawer')?.focus?.({ preventScroll: true });

    try {
      const raw = await getIssue(id, { signal: controller.signal });
      if (!active || token !== detailToken) return;
      if (!raw || typeof raw !== 'object') {
        drawer = {
          ...emptyDrawer(),
          open: true,
          id: String(id),
          error: { error: 'invalid_response', detail: 'Unable to load this issue.' },
        };
        renderDrawer();
        return;
      }
      drawer = {
        ...emptyDrawer(),
        open: true,
        id: String(id),
        issue: normalizeDetail(raw, id),
      };
      renderDrawer();
      root.querySelector('.issue-drawer')?.focus?.({ preventScroll: true });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== detailToken) return;
      drawer = {
        ...emptyDrawer(),
        open: true,
        id: String(id),
        error: err,
      };
      renderDrawer();
    }
  }

  async function handleDrawerSupport(id) {
    if (!drawer.open || !drawer.issue || drawer.supportLoading) return;
    if (String(drawer.issue.id) !== String(id)) return;
    drawer.supportLoading = true;
    drawer.supportError = null;
    updateDrawerSupport();

    try {
      const result = await supportIssue(id);
      const count =
        result && result.support_count !== undefined
          ? safeCount(result.support_count)
          : safeCount(drawer.issue.support_count) + 1;
      if (drawer.open && drawer.issue && String(drawer.issue.id) === String(id)) {
        drawer.issue.support_count = count;
        drawer.issue.supported_by_me = true;
        drawer.supportLoading = false;
        drawer.supportError = null;
        updateDrawerSupport();
      }
      syncSupportInList(id, count, true);
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (drawer.issue && String(drawer.issue.id) === String(id)) {
          drawer.supportLoading = false;
          updateDrawerSupport();
        }
        return;
      }
      if (drawer.open && drawer.issue && String(drawer.issue.id) === String(id)) {
        drawer.supportLoading = false;
        drawer.supportError = err;
        updateDrawerSupport();
      }
    }
  }

  // ------------------------------------------------------------ events
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.id !== 'issues-search') return;
    filters.q = target.value;
    updateClearState();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (!active) return;
      page = 1;
      void loadList();
    }, 300);
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    let changed = false;
    if (target.id === 'issues-category') {
      filters.category = target.value;
      changed = true;
    } else if (target.id === 'issues-location') {
      filters.location_id = target.value;
      changed = true;
    } else if (target.id === 'issues-status') {
      filters.status = target.value;
      changed = true;
    } else if (target.id === 'issues-sort') {
      filters.sort = target.value === 'priority' ? 'priority' : 'newest';
      changed = true;
    } else if (target.id === 'issues-mine') {
      filters.mine = target.checked === true;
      changed = true;
    }
    if (!changed) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    page = 1;
    updateClearState();
    void loadList();
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.closest('[data-action="export-csv"]')) {
      event.preventDefault();
      void handleExportCsv();
      return;
    }

    if (target.closest('[data-action="print-receipt"]')) {
      event.preventDefault();
      if (drawer.open && drawer.issue) {
        const html = buildIssueReceiptHtml(drawer.issue);
        printHtmlDocument(html, `Green Campus Issue ${drawer.issue.id} Receipt`);
      }
      return;
    }

    const supportBtn = target.closest('[data-support-id]');
    if (supportBtn) {
      event.preventDefault();
      void handleCardSupport(supportBtn);
      return;
    }

    const drawerSupport = target.closest('[data-drawer-support]');
    if (drawerSupport) {
      event.preventDefault();
      void handleDrawerSupport(drawerSupport.dataset.drawerSupport);
      return;
    }

    const retryDrawer = target.closest('[data-drawer-retry]');
    if (retryDrawer) {
      event.preventDefault();
      void openDrawer(retryDrawer.dataset.drawerRetry);
      return;
    }

    if (target.closest('[data-drawer-close]')) {
      event.preventDefault();
      closeDrawer();
      return;
    }

    const openBtn = target.closest('[data-open-issue]');
    if (openBtn) {
      event.preventDefault();
      void openDrawer(openBtn.dataset.openIssue);
      return;
    }

    const retryList = target.closest('[data-action="retry-list"]');
    if (retryList) {
      event.preventDefault();
      void loadList();
      return;
    }

    const retryMeta = target.closest('[data-action="retry-meta"]');
    if (retryMeta) {
      event.preventDefault();
      metaError = null;
      renderFilterSlot();
      renderListArea();
      void initLoad();
      return;
    }

    const clearBtn = target.closest('[data-action="clear-filters"]');
    if (clearBtn) {
      event.preventDefault();
      clearFilters();
      return;
    }

    const pageBtn = target.closest('[data-page]');
    if (pageBtn) {
      event.preventDefault();
      if (pageBtn.disabled) return;
      const totalPages = Math.max(1, Math.ceil(safeCount(list?.total) / PAGE_SIZE));
      if (pageBtn.dataset.page === 'prev') page = Math.max(1, page - 1);
      else page = Math.min(totalPages, page + 1);
      root.scrollTop = 0;
      void loadList();
      return;
    }

    const card = target.closest('[data-issue-card]');
    if (card && !target.closest('a, button, input, select, textarea, label')) {
      void openDrawer(card.dataset.issueCard);
    }
  });

  function handleGlobalKeydown(event) {
    if (!active || !drawer.open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeDrawer();
  }
  document.addEventListener('keydown', handleGlobalKeydown, true);

  return {
    onEnter(ctx = {}) {
      active = true;
      if (typeof ctx.navigate === 'function') nav = ctx.navigate;
      void nav;
      user = ctx.user || getStoredUser();
      meta = getCachedMeta();
      metaError = null;
      list = null;
      listError = null;
      listLoading = true;
      page = 1;
      clearTimeout(searchTimer);
      searchTimer = null;

      const query = ctx.query instanceof URLSearchParams ? ctx.query : new URLSearchParams();
      const locationParam = query.get('location_id') || '';
      const issueParam = query.get('issue_id') || '';
      filters = {
        q: '',
        category: '',
        location_id: locationParam,
        status: '',
        sort: 'newest',
        mine: false,
      };

      detailAbort?.abort();
      detailAbort = null;
      detailToken += 1;
      drawer = emptyDrawer();

      renderPageShell();
      renderFilterSlot();
      renderListArea();
      renderPagination();
      if (issueParam) void openDrawer(issueParam);
      void initLoad();
    },
    onLeave() {
      active = false;
      clearTimeout(searchTimer);
      searchTimer = null;
      listToken += 1;
      listAbort?.abort();
      listAbort = null;
      metaToken += 1;
      metaAbort?.abort();
      metaAbort = null;
      detailAbort?.abort();
      detailAbort = null;
      detailToken += 1;
      drawer = emptyDrawer();
      listLoading = false;
    },
  };
}
