// ==================================================================
// Admin Issue Management view:
// - Highlighted Awaiting Verification queue (proof review + verify)
// - Priority-sorted table with staff assignment (auto-matched by
//   category), category/priority edits, inline notes and reset modal.
// ==================================================================
import {
  clearAuth,
  getAnalyticsSummary,
  getIssue,
  getMeta,
  getStoredUser,
  listIssues,
  listStaff,
  resetDemo,
  updateIssue,
  verifyIssue,
} from '../api/client.js';
import { ICONS } from '../ui/icons.js';
import {
  clearInlineError,
  departmentLabel,
  escapeHtml,
  formatDateTime,
  inlineErrorHtml,
  overdueBadge,
  roleBadge,
  setInlineError,
  showToast,
} from '../utils/escape.js';
import { onLangChange, t } from '../i18n/index.js';
import {
  buildAuditReportHtml,
  downloadIssuesCsv,
  printHtmlDocument,
} from '../utils/export.js';
import {
  assignedStaffHtml,
  formatInt,
  getCachedMeta,
  loadMeta,
  priorityBadgeFor,
  safeCount,
  selectOptionsHtml,
  statusBadgeFor,
} from './shared.js';

const VIEW_ID = 'view-manage';
const PAGE_SIZE = 20;
const DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,/i;

function normalizeAssigned(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    department: typeof raw.department === 'string' ? raw.department : '',
  };
}

function normalizeIssue(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const reporter =
    src.reporter && typeof src.reporter === 'object'
      ? {
          id: src.reporter.id,
          name: typeof src.reporter.name === 'string' ? src.reporter.name : '',
          role: typeof src.reporter.role === 'string' ? src.reporter.role : '',
        }
      : null;
  return {
    id: src.id === undefined || src.id === null ? null : src.id,
    title: typeof src.title === 'string' ? src.title : '',
    description: typeof src.description === 'string' ? src.description : '',
    category: typeof src.category === 'string' ? src.category : '',
    priority: typeof src.priority === 'string' ? src.priority : '',
    status: typeof src.status === 'string' ? src.status : '',
    location_id:
      src.location_id === undefined || src.location_id === null
        ? ''
        : String(src.location_id),
    location_name: typeof src.location_name === 'string' ? src.location_name : '',
    location_detail: typeof src.location_detail === 'string' ? src.location_detail : '',
    sdgs: Array.isArray(src.sdgs) ? src.sdgs : [],
    reporter,
    support_count: safeCount(src.support_count),
    supported_by_me: src.supported_by_me === true,
    has_photo: src.has_photo === true,
    report_count: Math.max(1, safeCount(src.report_count) || 1),
    duplicate_reports_count: safeCount(src.duplicate_reports_count),
    assigned_to: normalizeAssigned(src.assigned_to),
    resolution_note: typeof src.resolution_note === 'string' ? src.resolution_note : '',
    has_resolution_photo: src.has_resolution_photo === true,
    submitted_at: typeof src.submitted_at === 'string' ? src.submitted_at : null,
    verified_by:
      src.verified_by && typeof src.verified_by === 'object'
        ? { id: src.verified_by.id, name: typeof src.verified_by.name === 'string' ? src.verified_by.name : '' }
        : null,
    overdue: src.overdue === true,
    created_at: typeof src.created_at === 'string' ? src.created_at : '',
    updated_at: typeof src.updated_at === 'string' ? src.updated_at : '',
    resolved_at: typeof src.resolved_at === 'string' ? src.resolved_at : null,
  };
}

function normalizeDetail(raw, fallbackId) {
  const base = normalizeIssue(raw);
  const src = raw && typeof raw === 'object' ? raw : {};
  const photo =
    typeof src.photo === 'string' && DATA_URL_RE.test(src.photo) ? src.photo : null;
  const resolutionPhoto =
    typeof src.resolution_photo === 'string' && DATA_URL_RE.test(src.resolution_photo)
      ? src.resolution_photo
      : null;
  return {
    ...base,
    id: base.id === null ? fallbackId : base.id,
    photo,
    resolution_photo: resolutionPhoto,
  };
}

function normalizeList(raw, requestedPage) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const items = Array.isArray(src.items)
    ? src.items
        .filter((item) => item && typeof item === 'object')
        .map(normalizeIssue)
    : [];
  return {
    items,
    total: safeCount(src.total),
    page: Math.max(1, safeCount(src.page) || requestedPage),
    page_size: safeCount(src.page_size) || PAGE_SIZE,
  };
}

function truncateText(value, max = 180) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function skeletonRowsHtml(count = 5) {
  return Array.from({ length: count })
    .map(
      () => `<div class="manage-skeleton-row" aria-hidden="true">
        <div class="manage-skeleton-row__issue">
          <span class="skeleton skeleton-line" style="width: 72%; height: 18px;"></span>
          <span class="skeleton skeleton-line" style="width: 48%;"></span>
        </div>
        <span class="skeleton skeleton-input"></span>
        <span class="skeleton skeleton-input"></span>
        <span class="skeleton skeleton-input"></span>
        <span class="skeleton skeleton-input"></span>
        <span class="skeleton skeleton-pill"></span>
      </div>`
    )
    .join('');
}

export function createManageView({ navigate } = {}) {
  const root = document.getElementById(VIEW_ID);
  if (!root) return { onEnter() {}, onLeave() {} };

  let active = false;
  let nav = typeof navigate === 'function' ? navigate : () => {};

  let meta = null;
  let metaError = null;
  let metaAbort = null;
  let metaToken = 0;

  let staff = null;
  let staffError = null;
  let staffAbort = null;
  let staffToken = 0;

  let filters = { q: '', category: '', location_id: '', status: '' };
  let page = 1;
  let list = null;
  let listLoading = false;
  let listError = null;
  let listAbort = null;
  let listToken = 0;
  let searchTimer = null;

  let rows = new Map();
  let modalOpen = false;
  let resetting = false;
  let modalError = null;

  // Verification queue state
  let queueItems = [];
  let queueLoading = false;
  let queueError = null;
  let queueAbort = null;
  let queueToken = 0;
  let queueExpandedId = null;
  let queueDetails = new Map();
  let queueDetailAbort = null;
  let queueDetailToken = 0;
  let queueNotes = new Map();
  let queueSubmittingId = null;
  let queueActionErrors = new Map();

  // ----------------------------------------------------------- helpers
  function hasActiveFilters() {
    return Boolean(
      filters.q.trim() || filters.category || filters.location_id || filters.status
    );
  }

  function staffOptions() {
    return (staff || []).map((member) => ({
      id: String(member.id),
      label: `${member.name || t('common.staffMember')} · ${departmentLabel(member.department) || t('common.general')}`,
    }));
  }

  function staffForCategory(category) {
    if (!Array.isArray(staff)) return null;
    return staff.find((member) => member.department === category) || null;
  }

  function initialStaffId(issue) {
    if (issue.assigned_to && issue.assigned_to.id !== undefined && issue.assigned_to.id !== null) {
      return String(issue.assigned_to.id);
    }
    const matched = staffForCategory(issue.category);
    return matched ? String(matched.id) : '';
  }

  function renderPageShell() {
    root.innerHTML = `
      <div class="page manage-page">
        <header class="page-head">
          <div class="page-head__text">
            <p class="page-eyebrow">${escapeHtml(t('manage.eyebrow'))}</p>
            <h1 class="page-heading">${escapeHtml(t('manage.title'))}</h1>
            <p class="page-lede">${escapeHtml(t('manage.lede'))}</p>
          </div>
          <div class="page-actions manage-head-actions">
            <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-action="manage-export-csv">${ICONS.download}<span data-export-label>${escapeHtml(t('common.exportCsv'))}</span></button>
            <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-action="manage-audit-pdf">${ICONS.printer}<span data-pdf-label>${escapeHtml(t('common.auditPdf'))}</span></button>
            <button type="button" class="gc-btn gc-btn--danger" data-reset-open>${ICONS.alert}<span>${escapeHtml(t('manage.resetDemo'))}</span></button>
          </div>
        </header>
        <div id="manage-queue-slot"></div>
        <div id="manage-filter-slot"></div>
        <div id="manage-table-slot"></div>
        <div id="manage-pagination-slot"></div>
      </div>
      <div id="manage-modal-slot"></div>
    `;
  }

  // ------------------------------------------------- verification queue
  function queueCardHtml(issue) {
    const idText = escapeHtml(issue.id);
    const key = String(issue.id);
    const expanded = queueExpandedId === key;
    const detailState = queueDetails.get(key);
    const detail = detailState?.issue || null;
    const title = issue.title || t('common.untitledIssue');
    const location = issue.location_name || issue.location_id || t('common.unknownLocation');
    const resolutionNote =
      (detail?.resolution_note ?? issue.resolution_note ?? '').trim();
    const noteValue = queueNotes.get(key) ?? '';
    const submitting = queueSubmittingId === key;
    const actionError = queueActionErrors.get(key);

    let reviewHtml = '';
    if (expanded) {
      if (detailState?.loading && !detail) {
        reviewHtml = `<div class="verify-card__loading">
          <span class="state-card__spinner" aria-hidden="true"></span>
          <p>${escapeHtml(t('manage.queueLoading'))}</p>
        </div>`;
      } else if (detailState?.error) {
        reviewHtml = `<div class="verify-card__error">
          ${inlineErrorHtml(detailState.error, {
            error: 'detail_failed',
            detail: t('manage.queueDetailError'),
          })}
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-verify-retry="${idText}">${escapeHtml(t('manage.retryProof'))}</button>
        </div>`;
      } else {
        const shown = detail || issue;
        const noteText = (shown.resolution_note || issue.resolution_note || '').trim();
        const proof = detail?.resolution_photo || null;
        const submittedAt = shown.submitted_at || issue.submitted_at;
        reviewHtml = `<div class="verify-review">
          <div class="verify-proof">
            <p class="verify-proof__label">${escapeHtml(t('manage.staffNote'))}</p>
            <p class="verify-note-text">${escapeHtml(noteText || t('issues.noResolutionNote'))}</p>
            ${
              submittedAt
                ? `<p class="verify-proof__meta">${escapeHtml(t('manage.submitted'))} <time datetime="${escapeHtml(submittedAt)}">${escapeHtml(formatDateTime(submittedAt))}</time></p>`
                : ''
            }
            ${
              proof
                ? `<div class="verify-proof__photo"><img src="${escapeHtml(proof)}" alt="${escapeHtml(t('manage.proofAlt', { title }))}" /></div>`
                : shown.has_resolution_photo || issue.has_resolution_photo
                  ? `<p class="verify-proof__meta">${escapeHtml(t('manage.proofUnavailable'))}</p>`
                  : `<p class="verify-proof__meta">${escapeHtml(t('manage.noProof'))}</p>`
            }
          </div>
          <div class="gc-field verify-note-field">
            <label class="gc-field__label" for="verify-note-${idText}">${escapeHtml(t('manage.verifyNote'))} <span class="verify-optional">${escapeHtml(t('manage.verifyNoteOptional'))}</span></label>
            <textarea class="gc-input verify-note" id="verify-note-${idText}" data-verify-note="${idText}"
              rows="2" maxlength="500" placeholder="${escapeHtml(t('manage.verifyNotePlaceholder'))}"
              ${submitting ? 'disabled' : ''}>${escapeHtml(noteValue)}</textarea>
          </div>
          ${
            actionError
              ? `<div>${inlineErrorHtml(actionError, {
                  error: 'verify_failed',
                  detail: t('manage.verifyError'),
                })}</div>`
              : ''
          }
          <div class="verify-actions">
            <button type="button" class="gc-btn gc-btn--green" data-verify-approve="${idText}"${submitting ? ' disabled' : ''}>
              ${ICONS.check}<span>${escapeHtml(submitting ? t('manage.saving') : t('manage.approveResolve'))}</span>
            </button>
            <button type="button" class="gc-btn gc-btn--danger" data-verify-sendback="${idText}"${submitting ? ' disabled' : ''}>
              ${ICONS.alert}<span>${escapeHtml(t('manage.sendBack'))}</span>
            </button>
          </div>
        </div>`;
      }
    }

    return `<article class="verify-card${expanded ? ' is-open' : ''}" data-verify-card="${idText}">
      <div class="verify-card__head">
        <button type="button" class="verify-card__toggle" data-verify-toggle="${idText}"
          aria-expanded="${expanded}" aria-controls="verify-review-${idText}">
          <span class="verify-card__titles">
            <span class="verify-card__title">${escapeHtml(title)}</span>
            <span class="verify-card__loc">${escapeHtml(location)}${issue.location_detail ? ` · ${escapeHtml(issue.location_detail)}` : ''}</span>
          </span>
        </button>
        <div class="verify-card__badges">
          ${issue.report_count > 1 ? `<span class="report-count-pill">${escapeHtml(t('issues.reportsCount', { count: formatInt(issue.report_count) }))}</span>` : ''}
          ${statusBadgeFor(issue.status, meta)}
          ${priorityBadgeFor(issue.priority, meta)}
          ${issue.overdue ? overdueBadge() : ''}
        </div>
      </div>
      <div class="verify-card__summary">
        <div class="verify-card__summary-main">
          ${assignedStaffHtml(issue.assigned_to) || `<span class="assigned-chip">${escapeHtml(t('common.unassigned'))}</span>`}
          ${
            resolutionNote
              ? `<p class="verify-card__excerpt">${escapeHtml(truncateText(resolutionNote, 180))}</p>`
              : `<p class="verify-card__excerpt verify-card__excerpt--empty">${escapeHtml(t('manage.noResolutionNote'))}</p>`
          }
        </div>
        <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm verify-card__open" data-verify-toggle="${idText}"
          aria-expanded="${expanded}" aria-controls="verify-review-${idText}">
          ${escapeHtml(expanded ? t('manage.hideReview') : t('manage.reviewProof'))}
        </button>
      </div>
      ${expanded ? `<div class="verify-card__review-wrap" id="verify-review-${idText}">${reviewHtml}</div>` : ''}
    </article>`;
  }

  function renderQueueSlot() {
    const slot = root.querySelector('#manage-queue-slot');
    if (!slot) return;

    if (queueLoading && queueItems.length === 0) {
      slot.innerHTML = `<div class="glass-card verify-queue verify-queue--skeleton" aria-busy="true">
        <span class="skeleton skeleton-line" style="width: 30%; height: 18px;"></span>
        <span class="skeleton skeleton-line" style="width: 58%;"></span>
        <div class="verify-queue__list">
          <div class="verify-card verify-card--skeleton">
            <span class="skeleton skeleton-line" style="width: 54%; height: 18px;"></span>
            <span class="skeleton skeleton-line" style="width: 36%;"></span>
            <span class="skeleton skeleton-pill"></span>
          </div>
        </div>
      </div>`;
      return;
    }

    if (queueError && queueItems.length === 0) {
      slot.innerHTML = `<section class="glass-card verify-queue verify-queue--error" aria-label="${escapeHtml(t('manage.queueEyebrow'))}">
        ${inlineErrorHtml(queueError, {
          error: 'load_failed',
          detail: t('manage.queueError'),
        })}
        <button type="button" class="gc-btn gc-btn--primary gc-btn--sm" data-action="retry-queue">${ICONS.alert}<span>${escapeHtml(t('common.retryQueue'))}</span></button>
      </section>`;
      return;
    }

    if (queueItems.length === 0) {
      slot.innerHTML = '';
      return;
    }

    slot.innerHTML = `<section class="glass-card verify-queue" aria-labelledby="verify-queue-title">
      <header class="verify-queue__head">
        <div>
          <p class="verify-queue__eyebrow">${escapeHtml(t('manage.queueEyebrow'))}</p>
          <h2 class="verify-queue__title" id="verify-queue-title">${escapeHtml(t('status.awaiting_verification'))}
            <span class="verify-queue__count">${escapeHtml(formatInt(queueItems.length))}</span>
          </h2>
          <p class="verify-queue__lede">${escapeHtml(t('manage.queueLede'))}</p>
        </div>
      </header>
      ${
        queueError
          ? `<div class="verify-queue__error">${inlineErrorHtml(queueError, {
              error: 'load_failed',
              detail: t('manage.queueRefreshError'),
            })}</div>`
          : ''
      }
      <div class="verify-queue__list">${queueItems.map(queueCardHtml).join('')}</div>
    </section>`;
  }

  async function fetchQueueDetail(id) {
    const key = String(id);
    queueDetailAbort?.abort();
    const controller = new AbortController();
    queueDetailAbort = controller;
    const token = ++queueDetailToken;
    const existing = queueDetails.get(key);
    queueDetails.set(key, {
      loading: true,
      error: null,
      issue: existing?.issue || null,
    });
    renderQueueSlot();
    try {
      const raw = await getIssue(id, { signal: controller.signal });
      if (!active || token !== queueDetailToken || queueExpandedId !== key) return;
      queueDetails.set(key, {
        loading: false,
        error: null,
        issue: normalizeDetail(raw, id),
      });
      renderQueueSlot();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== queueDetailToken || queueExpandedId !== key) return;
      queueDetails.set(key, { loading: false, error: err, issue: null });
      renderQueueSlot();
    }
  }

  function toggleQueueItem(id) {
    const key = String(id);
    if (queueExpandedId === key) {
      queueExpandedId = null;
      queueDetailAbort?.abort();
      queueDetailToken += 1;
      renderQueueSlot();
      return;
    }
    queueExpandedId = key;
    renderQueueSlot();
    const existing = queueDetails.get(key);
    if (!existing || existing.error) {
      void fetchQueueDetail(key);
    }
  }

  function syncQueueTextareasAfterRender() {
    if (!queueExpandedId) return;
    const textarea = root.querySelector(`[data-verify-note="${queueExpandedId}"]`);
    if (textarea) {
      const saved = queueNotes.get(queueExpandedId);
      if (typeof saved === 'string' && textarea.value !== saved) textarea.value = saved;
    }
  }

  async function loadQueue() {
    if (!active) return;
    queueAbort?.abort();
    const controller = new AbortController();
    queueAbort = controller;
    const token = ++queueToken;
    queueLoading = true;
    queueError = null;
    renderQueueSlot();
    try {
      const raw = await listIssues(
        { status: 'awaiting_verification', sort: 'priority', page: 1, page_size: 50 },
        { signal: controller.signal }
      );
      if (!active || token !== queueToken) return;
      const normalized = normalizeList(raw, 1);
      queueItems = normalized.items;
      queueLoading = false;
      queueError = null;

      const liveIds = new Set(queueItems.map((item) => String(item.id)));
      if (queueExpandedId && !liveIds.has(String(queueExpandedId))) {
        queueExpandedId = null;
        queueDetailAbort?.abort();
        queueDetailToken += 1;
      }
      for (const key of [...queueDetails.keys()]) {
        if (!liveIds.has(key)) queueDetails.delete(key);
      }
      for (const key of [...queueNotes.keys()]) {
        if (!liveIds.has(key)) queueNotes.delete(key);
      }
      for (const key of [...queueActionErrors.keys()]) {
        if (!liveIds.has(key)) queueActionErrors.delete(key);
      }
      renderQueueSlot();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== queueToken) return;
      queueLoading = false;
      queueError = err;
      renderQueueSlot();
    }
  }

  async function handleVerify(id, approved) {
    const key = String(id);
    if (queueSubmittingId) return;
    const textarea = root.querySelector(`[data-verify-note="${key}"]`);
    const note = (textarea ? textarea.value : queueNotes.get(key) || '').trim();
    queueSubmittingId = key;
    queueActionErrors.delete(key);
    renderQueueSlot();
    syncQueueTextareasAfterRender();
    try {
      await verifyIssue(id, {
        approved,
        ...(note ? { note } : {}),
      });
      if (!active) return;
      queueSubmittingId = null;
      queueNotes.delete(key);
      queueDetails.delete(key);
      queueActionErrors.delete(key);
      queueItems = queueItems.filter((item) => String(item.id) !== key);
      if (queueExpandedId === key) {
        queueExpandedId = null;
        queueDetailAbort?.abort();
        queueDetailToken += 1;
      }
      showToast(
        approved
          ? t('manage.approvedToast')
          : t('manage.sentBackToast'),
        {
          type: approved ? 'success' : 'info',
          title: approved ? t('manage.approvedTitle') : t('manage.sentBackTitle'),
        }
      );
      renderQueueSlot();
      await Promise.all([loadQueue(), loadList()]);
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (active) {
          queueSubmittingId = null;
          renderQueueSlot();
          syncQueueTextareasAfterRender();
        }
        return;
      }
      if (!active) return;
      queueSubmittingId = null;
      queueActionErrors.set(key, err);
      renderQueueSlot();
      syncQueueTextareasAfterRender();
    }
  }

  // ------------------------------------------------------------- filters
  function renderFilterSlot() {
    const slot = root.querySelector('#manage-filter-slot');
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
      <div class="glass-card filter-bar" role="search" aria-label="${escapeHtml(t('manage.filterAria'))}">
        <div class="filter-field filter-field--search">
          <label class="filter-field__label" for="manage-search">${escapeHtml(t('common.search'))}</label>
          <input class="gc-input" id="manage-search" type="search" placeholder="${escapeHtml(t('common.searchPlaceholder'))}"
            maxlength="200" autocomplete="off" value="${escapeHtml(filters.q)}" />
        </div>
        <div class="filter-field">
          <label class="filter-field__label" for="manage-category">${escapeHtml(t('common.category'))}</label>
          <select class="gc-select" id="manage-category">
            ${selectOptionsHtml(meta.categories, filters.category, { placeholder: t('common.allCategories') })}
          </select>
        </div>
        <div class="filter-field">
          <label class="filter-field__label" for="manage-location">${escapeHtml(t('common.location'))}</label>
          <select class="gc-select" id="manage-location">
            ${selectOptionsHtml(meta.locations, filters.location_id, { placeholder: t('common.allLocations') })}
          </select>
        </div>
        <div class="filter-field">
          <label class="filter-field__label" for="manage-status">${escapeHtml(t('common.status'))}</label>
          <select class="gc-select" id="manage-status">
            ${selectOptionsHtml(meta.statuses, filters.status, { placeholder: t('common.allStatuses') })}
          </select>
        </div>
        <button type="button" class="gc-btn gc-btn--ghost gc-btn--sm filter-clear" data-action="clear-manage-filters"${hasActiveFilters() ? '' : ' disabled'}>${escapeHtml(t('common.clearFilters'))}</button>
      </div>
    `;
  }

  function updateClearState() {
    const btn = root.querySelector('[data-action="clear-manage-filters"]');
    if (btn) btn.disabled = !hasActiveFilters();
  }

  function renderPagination() {
    const slot = root.querySelector('#manage-pagination-slot');
    if (!slot) return;
    if (!meta || !staff || !list || listLoading || listError) {
      slot.innerHTML = '';
      return;
    }
    const total = safeCount(list.total);
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const current = Math.min(Math.max(1, safeCount(list.page) || page), totalPages);
    const start = total === 0 ? 0 : (current - 1) * PAGE_SIZE + 1;
    const end = Math.min(total, current * PAGE_SIZE);
    slot.innerHTML = `
      <nav class="issues-pagination manage-pagination" aria-label="${escapeHtml(t('manage.paginationAria'))}">
        <p class="issues-pagination__info">${escapeHtml(t('common.showingRange', { start: formatInt(start), end: formatInt(end), total: formatInt(total) }))}</p>
        <div class="issues-pagination__controls">
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-page="prev"${current <= 1 ? ' disabled' : ''}>${ICONS.arrowLeft}<span>${escapeHtml(t('common.prev'))}</span></button>
          <span class="issues-pagination__page">${escapeHtml(t('common.pageOf', { current: formatInt(current), total: formatInt(totalPages) }))}</span>
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-page="next"${current >= totalPages ? ' disabled' : ''}><span>${escapeHtml(t('common.next'))}</span>${ICONS.arrowRight}</button>
        </div>
      </nav>
    `;
  }

  // --------------------------------------------------------------- table
  function clearRowTimers() {
    rows.forEach((row) => {
      if (row.timer) clearTimeout(row.timer);
      row.timer = null;
    });
  }

  function rowHtml(issue) {
    const idText = escapeHtml(issue.id);
    const reporter = issue.reporter || { name: '', role: '' };
    const location = issue.location_name || issue.location_id || t('common.unknownLocation');
    const reporterName = reporter.name || t('common.campusUser');
    const title = issue.title || t('common.untitledIssue');
    const overdue = issue.overdue ? overdueBadge() : '';
    const assignedId = initialStaffId(issue);
    const actionLabel = issue.status === 'pending' ? t('manage.assignSave') : t('manage.update');
    return `<tr class="manage-row" data-row-id="${idText}">
      <td class="manage-cell manage-cell--issue" data-label="${escapeHtml(t('manage.colIssue'))}">
        <div class="manage-issue">
          <p class="manage-issue__title">${escapeHtml(title)}</p>
          <p class="manage-issue__loc">${escapeHtml(location)}${issue.location_detail ? ` · ${escapeHtml(issue.location_detail)}` : ''}</p>
          <div class="manage-issue__meta" data-meta-slot>${issue.report_count > 1 ? `<span class="report-count-pill">${escapeHtml(t('issues.reportsCount', { count: formatInt(issue.report_count) }))}</span>` : ''}${statusBadgeFor(issue.status, meta)}${overdue}</div>
        </div>
      </td>
      <td class="manage-cell" data-label="${escapeHtml(t('manage.colAssignedStaff'))}">
        <select class="gc-select manage-select manage-select--staff" data-field="assigned_to_id" aria-label="${escapeHtml(t('manage.assignedStaffAria', { title }))}">
          ${selectOptionsHtml(staffOptions(), assignedId, { placeholder: t('manage.chooseStaff') })}
        </select>
      </td>
      <td class="manage-cell" data-label="${escapeHtml(t('manage.colCategory'))}">
        <select class="gc-select manage-select" data-field="category" aria-label="${escapeHtml(t('manage.categoryAria', { title }))}">
          ${selectOptionsHtml(meta.categories, issue.category)}
        </select>
      </td>
      <td class="manage-cell" data-label="${escapeHtml(t('manage.colPriority'))}">
        <select class="gc-select manage-select" data-field="priority" aria-label="${escapeHtml(t('manage.priorityAria', { title }))}">
          ${selectOptionsHtml(meta.priorities, issue.priority)}
        </select>
      </td>
      <td class="manage-cell manage-cell--note" data-label="${escapeHtml(t('manage.colNote'))}">
        <input class="gc-input manage-note" type="text" maxlength="500" placeholder="${escapeHtml(t('manage.notePlaceholder'))}"
          data-field="note" autocomplete="off" aria-label="${escapeHtml(t('manage.noteAria', { title }))}" />
      </td>
      <td class="manage-cell manage-cell--meta" data-label="${escapeHtml(t('manage.colReporterUpdated'))}">
        <div class="manage-reporter">
          <span class="manage-reporter__name">${escapeHtml(reporterName)}</span>
          ${roleBadge(reporter.role)}
        </div>
        <p class="manage-updated" data-updated-slot>${escapeHtml(formatDateTime(issue.updated_at))}</p>
      </td>
      <td class="manage-cell manage-cell--action" data-label="${escapeHtml(t('manage.colAction'))}">
        <div class="manage-save-wrap">
          <button type="button" class="gc-btn gc-btn--primary gc-btn--sm" data-save-id="${idText}" disabled>
            ${ICONS.check}<span data-save-label>${escapeHtml(actionLabel)}</span>
          </button>
          <span class="manage-saved-badge" data-saved-slot role="status" hidden>${ICONS.check}<span>${escapeHtml(t('manage.saved'))}</span></span>
        </div>
        <p class="manage-row-hint" data-row-hint>${escapeHtml(t('manage.noChanges'))}</p>
        <div class="manage-row-error" data-row-error hidden></div>
      </td>
    </tr>`;
  }

  function renderTableArea() {
    const slot = root.querySelector('#manage-table-slot');
    if (!slot) return;

    if (!meta || !staff) {
      if (metaError || staffError) {
        slot.innerHTML = `<section class="glass-card state-card" aria-label="${escapeHtml(t('manage.title'))}">
          ${inlineErrorHtml(metaError || staffError, {
            error: 'load_failed',
            detail: t('manage.errMeta'),
          })}
          <button type="button" class="gc-btn gc-btn--primary" data-action="retry-manage-meta">${ICONS.alert}<span>${escapeHtml(t('common.retry'))}</span></button>
        </section>`;
      } else {
        slot.innerHTML = `<div class="glass-card manage-table-card manage-table-skeleton" aria-busy="true">${skeletonRowsHtml()}</div>`;
      }
      return;
    }

    if (listLoading) {
      slot.innerHTML = `<div class="glass-card manage-table-card manage-table-skeleton" aria-busy="true">${skeletonRowsHtml()}</div>`;
      return;
    }

    if (listError) {
      slot.innerHTML = `<section class="glass-card state-card" aria-label="${escapeHtml(t('manage.title'))}">
        ${inlineErrorHtml(listError, {
          error: 'load_failed',
          detail: t('issues.errList'),
        })}
        <button type="button" class="gc-btn gc-btn--primary" data-action="retry-manage-list">${ICONS.alert}<span>${escapeHtml(t('common.retry'))}</span></button>
      </section>`;
      return;
    }

    if (!list) {
      slot.innerHTML = '';
      return;
    }

    if (list.items.length === 0) {
      const filtered = hasActiveFilters();
      slot.innerHTML = `<section class="glass-card state-card" aria-label="${escapeHtml(t('manage.title'))}">
        <span class="state-card__icon" aria-hidden="true">${ICONS.manage}</span>
        <h2>${escapeHtml(filtered ? t('issues.emptyFilteredTitle') : t('manage.emptyTitle'))}</h2>
        <p>${escapeHtml(filtered ? t('issues.emptyFilteredText') : t('manage.emptyText'))}</p>
        ${
          filtered
            ? `<button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-action="clear-manage-filters">${escapeHtml(t('common.clearFilters'))}</button>`
            : `<a class="gc-btn gc-btn--secondary gc-btn--sm" href="#/issues">${escapeHtml(t('manage.openIssues'))}</a>`
        }
      </section>`;
      return;
    }

    clearRowTimers();
    rows = new Map();
    for (const issue of list.items) {
      rows.set(String(issue.id), {
        id: issue.id,
        issue,
        original: {
          status: issue.status,
          category: issue.category,
          priority: issue.priority,
          assigned_to_id: issue.assigned_to?.id ?? null,
        },
        saving: false,
        saved: false,
        error: null,
        timer: null,
      });
    }

    slot.innerHTML = `<div class="glass-card manage-table-card">
      <div class="manage-table-wrap">
        <table class="manage-table">
          <caption class="visually-hidden">${escapeHtml(t('manage.tableCaption'))}</caption>
          <thead>
            <tr>
              <th scope="col">${escapeHtml(t('manage.colIssue'))}</th>
              <th scope="col">${escapeHtml(t('manage.colAssignedStaff'))}</th>
              <th scope="col">${escapeHtml(t('manage.colCategory'))}</th>
              <th scope="col">${escapeHtml(t('manage.colPriority'))}</th>
              <th scope="col">${escapeHtml(t('manage.colNote'))}</th>
              <th scope="col">${escapeHtml(t('manage.colReporterUpdated'))}</th>
              <th scope="col">${escapeHtml(t('manage.colAction'))}</th>
            </tr>
          </thead>
          <tbody>${list.items.map(rowHtml).join('')}</tbody>
        </table>
      </div>
    </div>`;

    // Pending rows auto-select the matching department staff, so initialize
    // each row's dirty/button state immediately after rendering.
    for (const key of rows.keys()) updateRowDirty(key);
  }

  function findRowEl(id) {
    const key = String(id);
    const elements = root.querySelectorAll('tr[data-row-id]');
    for (const el of elements) {
      if (el.dataset.rowId === key) return el;
    }
    return null;
  }

  function computePatch(row, tr) {
    const patch = {};
    const staffSel = tr.querySelector('[data-field="assigned_to_id"]');
    const categorySel = tr.querySelector('[data-field="category"]');
    const prioritySel = tr.querySelector('[data-field="priority"]');
    const noteInput = tr.querySelector('[data-field="note"]');
    const originalAssigned =
      row.original.assigned_to_id === null || row.original.assigned_to_id === undefined
        ? null
        : Number(row.original.assigned_to_id);
    if (staffSel && staffSel.value !== '') {
      const selected = Number(staffSel.value);
      if (Number.isInteger(selected) && selected > 0 && selected !== originalAssigned) {
        patch.assigned_to_id = selected;
      }
    }
    if (categorySel && categorySel.value !== row.original.category) {
      patch.category = categorySel.value;
    }
    if (prioritySel && prioritySel.value !== row.original.priority) {
      patch.priority = prioritySel.value;
    }
    const note = noteInput ? noteInput.value.trim() : '';
    if (note !== '') patch.note = note;
    return patch;
  }

  function updateRowDirty(id) {
    const key = String(id);
    const row = rows.get(key);
    const tr = findRowEl(key);
    if (!row || !tr) return;
    if (row.saving) {
      const saveBtn = tr.querySelector('[data-save-id]');
      if (saveBtn) saveBtn.disabled = true;
      const hint = tr.querySelector('[data-row-hint]');
      if (hint) hint.hidden = true;
      return;
    }
    const patch = computePatch(row, tr);
    const dirty = Object.keys(patch).length > 0;
    const saveBtn = tr.querySelector('[data-save-id]');
    if (saveBtn) saveBtn.disabled = !dirty;
    const hint = tr.querySelector('[data-row-hint]');
    if (hint) {
      hint.hidden = dirty || row.saved;
      hint.textContent = t('manage.noChanges');
    }
  }

  function renderRowState(id) {
    const key = String(id);
    const row = rows.get(key);
    const tr = findRowEl(key);
    if (!row || !tr) return;

    tr.querySelectorAll('select, input').forEach((control) => {
      control.disabled = row.saving;
    });

    const saveBtn = tr.querySelector('[data-save-id]');
    const saveLabel = saveBtn ? saveBtn.querySelector('[data-save-label]') : null;
    if (saveLabel) {
      const idleLabel = row.issue.status === 'pending' ? t('manage.assignSave') : t('manage.update');
      saveLabel.textContent = row.saving ? t('manage.saving') : idleLabel;
    }
    if (saveBtn) {
      saveBtn.classList.toggle('is-loading', row.saving);
      saveBtn.setAttribute('aria-busy', String(row.saving));
    }

    const savedBadge = tr.querySelector('[data-saved-slot]');
    if (savedBadge) savedBadge.hidden = !row.saved;

    const errorBox = tr.querySelector('[data-row-error]');
    if (errorBox) {
      if (row.error) {
        setInlineError(errorBox, row.error, {
          error: 'save_failed',
          detail: t('manage.saveError'),
        });
      } else {
        clearInlineError(errorBox);
      }
    }

    if (row.saving) {
      const hint = tr.querySelector('[data-row-hint]');
      if (hint) hint.hidden = true;
      if (saveBtn) saveBtn.disabled = true;
    } else {
      updateRowDirty(key);
    }
  }

  function renderRowMeta(id) {
    const key = String(id);
    const row = rows.get(key);
    const tr = findRowEl(key);
    if (!row || !tr) return;
    const metaSlot = tr.querySelector('[data-meta-slot]');
    if (metaSlot) {
      metaSlot.innerHTML = `${statusBadgeFor(row.issue.status, meta)}${
        row.issue.overdue === true ? overdueBadge() : ''
      }`;
    }
    const updatedSlot = tr.querySelector('[data-updated-slot]');
    if (updatedSlot) updatedSlot.textContent = formatDateTime(row.issue.updated_at);
  }

  function syncRowControls(tr, row) {
    const staffSel = tr.querySelector('[data-field="assigned_to_id"]');
    const categorySel = tr.querySelector('[data-field="category"]');
    const prioritySel = tr.querySelector('[data-field="priority"]');
    if (staffSel) {
      staffSel.value =
        row.original.assigned_to_id === null || row.original.assigned_to_id === undefined
          ? initialStaffId(row.issue)
          : String(row.original.assigned_to_id);
    }
    if (categorySel) categorySel.value = row.original.category;
    if (prioritySel) prioritySel.value = row.original.priority;
  }

  function handleRowEdit(target) {
    const tr = target.closest('tr[data-row-id]');
    if (!tr) return;
    const key = tr.dataset.rowId;
    const row = rows.get(key);
    if (!row || row.saving) return;
    if (row.timer) {
      clearTimeout(row.timer);
      row.timer = null;
    }
    row.saved = false;
    row.error = null;
    const savedBadge = tr.querySelector('[data-saved-slot]');
    if (savedBadge) savedBadge.hidden = true;
    const errorBox = tr.querySelector('[data-row-error]');
    if (errorBox) clearInlineError(errorBox);

    if (
      target instanceof HTMLSelectElement &&
      target.dataset.field === 'category' &&
      row.issue.status === 'pending' &&
      (row.original.assigned_to_id === null || row.original.assigned_to_id === undefined)
    ) {
      const matched = staffForCategory(target.value);
      const staffSel = tr.querySelector('[data-field="assigned_to_id"]');
      if (matched && staffSel) staffSel.value = String(matched.id);
    }
    updateRowDirty(key);
  }

  async function saveRow(id) {
    const key = String(id);
    const row = rows.get(key);
    const tr = findRowEl(key);
    if (!row || !tr || row.saving) return;
    const patch = computePatch(row, tr);
    if (Object.keys(patch).length === 0) {
      updateRowDirty(key);
      return;
    }

    if (row.timer) {
      clearTimeout(row.timer);
      row.timer = null;
    }
    row.saving = true;
    row.saved = false;
    row.error = null;
    renderRowState(key);

    try {
      const updated = await updateIssue(row.id, patch);
      const result = updated && typeof updated === 'object' ? updated : {};
      row.saving = false;
      row.original = {
        status: typeof result.status === 'string' ? result.status : row.original.status,
        category: typeof result.category === 'string' ? result.category : row.original.category,
        priority: typeof result.priority === 'string' ? result.priority : row.original.priority,
        assigned_to_id:
          result.assigned_to && result.assigned_to.id !== undefined
            ? result.assigned_to.id
            : row.original.assigned_to_id,
      };
      row.issue = { ...row.issue, ...result };
      if (list && Array.isArray(list.items)) {
        const index = list.items.findIndex((item) => String(item.id) === key);
        if (index >= 0) list.items[index] = { ...list.items[index], ...result };
      }
      const noteInput = tr.querySelector('[data-field="note"]');
      if (noteInput) noteInput.value = '';
      syncRowControls(tr, row);
      row.saved = true;
      row.error = null;
      if (active) {
        renderRowMeta(key);
        renderRowState(key);
      }
      row.timer = setTimeout(() => {
        const current = rows.get(key);
        if (current !== row) return;
        row.saved = false;
        row.timer = null;
        if (active) renderRowState(key);
      }, 3200);
    } catch (err) {
      row.saving = false;
      row.saved = false;
      if (err && err.name === 'AbortError') {
        if (active) renderRowState(key);
        return;
      }
      row.error = err;
      if (active) renderRowState(key);
    }
  }

  // ------------------------------------------------------------ exports
  function localDateStamp(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function manageExportFilters() {
    const params = { sort: 'priority' };
    const q = filters.q.trim();
    if (q) params.q = q;
    if (filters.category) params.category = filters.category;
    if (filters.location_id) params.location_id = filters.location_id;
    if (filters.status) params.status = filters.status;
    return params;
  }

  async function handleManageExportCsv(btn) {
    if (!btn || btn.dataset.busy === 'true') return;
    btn.dataset.busy = 'true';
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    const label = btn.querySelector('[data-export-label]');
    if (label) label.textContent = t('common.exporting');

    try {
      const result = await downloadIssuesCsv(manageExportFilters(), {
        onProgress: ({ loaded, total, done }) => {
          if (done) return;
          const currentLabel = btn.querySelector('[data-export-label]');
          if (!currentLabel) return;
          currentLabel.textContent = total
            ? t('common.exportingProgress', {
                loaded: formatInt(Math.min(loaded, total)),
                total: formatInt(total),
              })
            : t('common.exporting');
        },
      });
      if (result && result.count > 0) {
        showToast(t('common.exportedCount', { count: formatInt(result.count) }), {
          type: 'success',
          title: t('common.csvReady'),
        });
      }
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        const detail =
          err && err.detail ? err.detail : t('common.exportFailedDetail');
        showToast(detail, { type: 'error', title: t('common.exportFailed') });
      }
    } finally {
      btn.dataset.busy = 'false';
      if (btn.isConnected) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        const currentLabel = btn.querySelector('[data-export-label]');
        if (currentLabel) currentLabel.textContent = t('common.exportCsv');
      }
    }
  }

  async function handleManageAuditPdf(btn) {
    if (!btn || btn.dataset.busy === 'true') return;
    btn.dataset.busy = 'true';
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    const label = btn.querySelector('[data-pdf-label]');
    if (label) label.textContent = t('common.preparingPdf');

    try {
      const [summary, meta] = await Promise.all([getAnalyticsSummary(), getMeta()]);
      let issues = [];
      try {
        const result = await listIssues({ sort: 'priority', page: 1, page_size: 15 });
        issues = Array.isArray(result?.items)
          ? result.items.filter((item) => item && typeof item === 'object')
          : [];
      } catch {
        issues = [];
      }
      const user = getStoredUser();
      const html = buildAuditReportHtml({
        summary,
        meta,
        issues,
        generatedBy: user ? { name: user.name, role: user.role } : null,
        includeIssuesTable: true,
      });
      printHtmlDocument(html, `Green Campus Audit Report ${localDateStamp()}`);
    } catch (err) {
      if (!err || err.name !== 'AbortError') {
        const detail =
          err && err.detail
            ? err.detail
            : t('common.auditFailedDetail');
        showToast(detail, { type: 'error', title: t('common.reportFailed') });
      }
    } finally {
      btn.dataset.busy = 'false';
      if (btn.isConnected) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        const currentLabel = btn.querySelector('[data-pdf-label]');
        if (currentLabel) currentLabel.textContent = t('common.auditPdf');
      }
    }
  }

  // ------------------------------------------------------------- modal
  function renderModal() {
    const slot = root.querySelector('#manage-modal-slot');
    if (!slot) return;
    if (!modalOpen) {
      slot.innerHTML = '';
      return;
    }
    const errorHtml = modalError
      ? `<div id="reset-modal-error">${inlineErrorHtml(modalError, {
          error: 'reset_failed',
          detail: t('manage.modalError'),
        })}</div>`
      : '';
    slot.innerHTML = `
      <div class="app-modal-backdrop" data-modal-close></div>
      <section class="app-modal" role="dialog" aria-modal="true" aria-labelledby="reset-modal-title">
        <span class="app-modal__icon" aria-hidden="true">${ICONS.alert}</span>
        <h2 class="app-modal__title" id="reset-modal-title">${escapeHtml(t('manage.modalTitle'))}</h2>
        <p class="app-modal__text">${escapeHtml(t('manage.modalText'))}</p>
        ${errorHtml}
        <div class="app-modal__actions">
          <button type="button" class="gc-btn gc-btn--secondary" data-modal-close${resetting ? ' disabled' : ''}>${escapeHtml(t('common.cancel'))}</button>
          <button type="button" class="gc-btn gc-btn--danger" data-reset-confirm${resetting ? ' disabled' : ''}>${escapeHtml(resetting ? t('manage.resetting') : t('manage.resetDemo'))}</button>
        </div>
      </section>
    `;
  }

  function openModal() {
    modalOpen = true;
    resetting = false;
    modalError = null;
    renderModal();
    root.querySelector('.app-modal [data-modal-close].gc-btn')?.focus({ preventScroll: true });
  }

  function closeModal() {
    if (resetting) return;
    modalOpen = false;
    modalError = null;
    renderModal();
    root.querySelector('[data-reset-open]')?.focus({ preventScroll: true });
  }

  async function handleResetConfirm() {
    if (resetting) return;
    resetting = true;
    modalError = null;
    renderModal();

    try {
      await resetDemo();
      resetting = false;
      modalOpen = false;
      modalError = null;
      clearAuth();
      showToast(t('manage.resetToast'), { type: 'success' });
      const modalSlot = root.querySelector('#manage-modal-slot');
      if (modalSlot) modalSlot.innerHTML = '';
      nav('/login', { replace: true });
    } catch (err) {
      resetting = false;
      if (err && err.name === 'AbortError') {
        renderModal();
        return;
      }
      modalError = err;
      renderModal();
    }
  }

  // -------------------------------------------------------------- data
  async function ensureMeta() {
    if (meta) return meta;
    metaAbort?.abort();
    const controller = new AbortController();
    metaAbort = controller;
    const token = ++metaToken;
    metaError = null;
    renderFilterSlot();
    renderTableArea();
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

  async function ensureStaff() {
    if (staff) return staff;
    staffAbort?.abort();
    const controller = new AbortController();
    staffAbort = controller;
    const token = ++staffToken;
    staffError = null;
    renderTableArea();
    try {
      const data = await listStaff({ signal: controller.signal });
      if (!active || token !== staffToken) return null;
      const items = Array.isArray(data?.items)
        ? data.items
            .filter((item) => item && typeof item === 'object' && item.role === 'staff')
            .map((item) => ({
              id: item.id,
              name: typeof item.name === 'string' ? item.name : '',
              email: typeof item.email === 'string' ? item.email : '',
              role: 'staff',
              department: typeof item.department === 'string' ? item.department : '',
            }))
        : [];
      staff = items;
      return items;
    } catch (err) {
      if (err && err.name === 'AbortError') return null;
      if (!active || token !== staffToken) return null;
      staffError = err;
      return null;
    }
  }

  async function initLoad() {
    const [metaData, staffData] = await Promise.all([ensureMeta(), ensureStaff()]);
    if (!active) return;
    if (!metaData || !staffData) {
      renderFilterSlot();
      renderQueueSlot();
      renderTableArea();
      renderPagination();
      return;
    }
    if (
      filters.location_id &&
      !metaData.locations.some((loc) => String(loc.id) === String(filters.location_id))
    ) {
      filters.location_id = '';
    }
    renderFilterSlot();
    await loadList();
  }

  async function loadList() {
    if (!active || !meta || !staff) return;
    clearTimeout(searchTimer);
    searchTimer = null;
    listAbort?.abort();
    const controller = new AbortController();
    listAbort = controller;
    const token = ++listToken;
    listLoading = true;
    listError = null;
    renderTableArea();
    renderPagination();

    const params = { sort: 'priority', page, page_size: PAGE_SIZE };
    const q = filters.q.trim();
    if (q) params.q = q;
    if (filters.category) params.category = filters.category;
    if (filters.location_id) params.location_id = filters.location_id;
    if (filters.status) params.status = filters.status;

    try {
      const data = await listIssues(params, { signal: controller.signal });
      if (!active || token !== listToken) return;
      list = normalizeList(data, page);
      const totalPages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
      if (list.total > 0 && list.page > totalPages) {
        page = totalPages;
        list = null;
        listLoading = true;
        renderTableArea();
        renderPagination();
        return loadList();
      }
      page = list.page;
      listLoading = false;
      renderTableArea();
      renderPagination();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== listToken) return;
      listLoading = false;
      listError = err;
      renderTableArea();
      renderPagination();
    }
  }

  function clearFilters() {
    clearTimeout(searchTimer);
    searchTimer = null;
    filters = { q: '', category: '', location_id: '', status: '' };
    page = 1;
    renderFilterSlot();
    void loadList();
  }

  // ------------------------------------------- language switch (edits kept)
  function captureRowDrafts() {
    const drafts = new Map();
    root.querySelectorAll('tr[data-row-id]').forEach((tr) => {
      const key = tr.dataset.rowId;
      const staffSel = tr.querySelector('[data-field="assigned_to_id"]');
      const categorySel = tr.querySelector('[data-field="category"]');
      const prioritySel = tr.querySelector('[data-field="priority"]');
      const noteInput = tr.querySelector('[data-field="note"]');
      drafts.set(key, {
        assigned_to_id: staffSel ? staffSel.value : null,
        category: categorySel ? categorySel.value : null,
        priority: prioritySel ? prioritySel.value : null,
        note: noteInput ? noteInput.value : '',
      });
    });
    return drafts;
  }

  function restoreRowDrafts(drafts) {
    if (!drafts || drafts.size === 0) return;
    for (const [key, draft] of drafts.entries()) {
      const tr = findRowEl(key);
      if (!tr) continue;
      const staffSel = tr.querySelector('[data-field="assigned_to_id"]');
      const categorySel = tr.querySelector('[data-field="category"]');
      const prioritySel = tr.querySelector('[data-field="priority"]');
      const noteInput = tr.querySelector('[data-field="note"]');
      if (staffSel && draft.assigned_to_id !== null) staffSel.value = draft.assigned_to_id;
      if (categorySel && draft.category !== null) categorySel.value = draft.category;
      if (prioritySel && draft.priority !== null) prioritySel.value = draft.priority;
      if (noteInput) noteInput.value = draft.note || '';
    }
    for (const key of rows.keys()) updateRowDirty(key);
  }

  // Re-render page, verification queue, table and modal in the new language
  // while keeping unsaved row edits, open review cards, notes and filters.
  onLangChange(() => {
    if (!active) return;
    const scrollTop = root.scrollTop;
    const rowDrafts = captureRowDrafts();
    renderPageShell();
    renderQueueSlot();
    syncQueueTextareasAfterRender();
    renderFilterSlot();
    renderTableArea();
    restoreRowDrafts(rowDrafts);
    renderPagination();
    renderModal();
    root.scrollTop = scrollTop;
  });

  // ------------------------------------------------------------ events
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === 'manage-search') {
      filters.q = target.value;
      updateClearState();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (!active) return;
        page = 1;
        void loadList();
      }, 300);
      return;
    }
    if (target instanceof HTMLTextAreaElement && target.matches('[data-verify-note]')) {
      const key = String(target.dataset.verifyNote || '');
      if (key) queueNotes.set(key, target.value);
      return;
    }
    if (
      (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
      target.closest('tr[data-row-id]')
    ) {
      handleRowEdit(target);
    }
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (target.id === 'manage-category') {
      filters.category = target.value;
    } else if (target.id === 'manage-location') {
      filters.location_id = target.value;
    } else if (target.id === 'manage-status') {
      filters.status = target.value;
    } else if (target.closest('tr[data-row-id]')) {
      handleRowEdit(target);
      return;
    } else {
      return;
    }
    clearTimeout(searchTimer);
    searchTimer = null;
    page = 1;
    updateClearState();
    void loadList();
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const csvBtn = target.closest('[data-action="manage-export-csv"]');
    if (csvBtn) {
      event.preventDefault();
      void handleManageExportCsv(csvBtn);
      return;
    }

    const pdfBtn = target.closest('[data-action="manage-audit-pdf"]');
    if (pdfBtn) {
      event.preventDefault();
      void handleManageAuditPdf(pdfBtn);
      return;
    }

    if (target.closest('[data-reset-open]')) {
      event.preventDefault();
      openModal();
      return;
    }

    if (target.closest('[data-modal-close]')) {
      event.preventDefault();
      closeModal();
      return;
    }

    const confirmReset = target.closest('[data-reset-confirm]');
    if (confirmReset) {
      event.preventDefault();
      void handleResetConfirm();
      return;
    }

    const verifyToggle = target.closest('[data-verify-toggle]');
    if (verifyToggle) {
      event.preventDefault();
      toggleQueueItem(verifyToggle.dataset.verifyToggle);
      return;
    }

    const verifyRetry = target.closest('[data-verify-retry]');
    if (verifyRetry) {
      event.preventDefault();
      void fetchQueueDetail(verifyRetry.dataset.verifyRetry);
      return;
    }

    const approveBtn = target.closest('[data-verify-approve]');
    if (approveBtn) {
      event.preventDefault();
      void handleVerify(approveBtn.dataset.verifyApprove, true);
      return;
    }

    const sendBackBtn = target.closest('[data-verify-sendback]');
    if (sendBackBtn) {
      event.preventDefault();
      void handleVerify(sendBackBtn.dataset.verifySendback, false);
      return;
    }

    const retryQueue = target.closest('[data-action="retry-queue"]');
    if (retryQueue) {
      event.preventDefault();
      void loadQueue();
      return;
    }

    const saveBtn = target.closest('[data-save-id]');
    if (saveBtn) {
      event.preventDefault();
      void saveRow(saveBtn.dataset.saveId);
      return;
    }

    const retryList = target.closest('[data-action="retry-manage-list"]');
    if (retryList) {
      event.preventDefault();
      void loadList();
      return;
    }

    const retryMeta = target.closest('[data-action="retry-manage-meta"]');
    if (retryMeta) {
      event.preventDefault();
      metaError = null;
      staffError = null;
      renderFilterSlot();
      renderQueueSlot();
      renderTableArea();
      void initLoad();
      return;
    }

    const clearBtn = target.closest('[data-action="clear-manage-filters"]');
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
    }
  });

  function handleGlobalKeydown(event) {
    if (!active || event.key !== 'Escape') return;
    if (modalOpen && !resetting) {
      event.preventDefault();
      event.stopPropagation();
      closeModal();
    }
  }
  document.addEventListener('keydown', handleGlobalKeydown, true);

  return {
    onEnter(ctx = {}) {
      active = true;
      if (typeof ctx.navigate === 'function') nav = ctx.navigate;
      meta = getCachedMeta();
      metaError = null;
      staff = null;
      staffError = null;
      list = null;
      listError = null;
      listLoading = true;
      page = 1;
      filters = { q: '', category: '', location_id: '', status: '' };
      modalOpen = false;
      resetting = false;
      modalError = null;
      clearTimeout(searchTimer);
      searchTimer = null;
      clearRowTimers();
      rows = new Map();

      queueItems = [];
      queueLoading = true;
      queueError = null;
      queueExpandedId = null;
      queueDetails = new Map();
      queueNotes = new Map();
      queueActionErrors = new Map();
      queueSubmittingId = null;
      queueToken += 1;
      queueDetailToken += 1;

      renderPageShell();
      renderQueueSlot();
      renderFilterSlot();
      renderTableArea();
      renderPagination();
      renderModal();
      void loadQueue();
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
      staffToken += 1;
      staffAbort?.abort();
      staffAbort = null;
      queueToken += 1;
      queueAbort?.abort();
      queueAbort = null;
      queueDetailToken += 1;
      queueDetailAbort?.abort();
      queueDetailAbort = null;
      clearRowTimers();
      modalOpen = false;
      resetting = false;
      modalError = null;
      queueSubmittingId = null;
      queueLoading = false;
      renderModal();
      listLoading = false;
    },
  };
}
