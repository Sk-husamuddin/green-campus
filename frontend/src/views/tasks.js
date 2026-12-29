// ==================================================================
// Department Staff "My Tasks" view (#/tasks, staff only).
// - Needs Action (in_progress): admin/rework note, photo thumbnail,
//   required resolution note + optional resized proof photo upload.
// - Sent for Verification (awaiting_verification): read-only waiting cards.
// - Verified & Resolved (resolved): completed archive.
// ==================================================================
import {
  getIssue,
  getStoredUser,
  listIssues,
  submitResolution,
} from '../api/client.js';
import { ICONS } from '../ui/icons.js';
import {
  categoryBadge,
  departmentLabel,
  escapeHtml,
  formatDateTime,
  inlineErrorHtml,
  overdueBadge,
  priorityBadge,
  showToast,
  statusBadge,
} from '../utils/escape.js';
import { onLangChange, t } from '../i18n/index.js';
import { formatInt, safeCount } from './shared.js';

const VIEW_ID = 'view-tasks';
const PAGE_SIZE = 50;
const NOTE_MIN = 5;
const NOTE_MAX = 500;
const PHOTO_MAX_EDGE = 1024;
const PHOTO_MAX_CHARS = 2_000_000;
const DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,/i;

// ------------------------------------------------------- photo helpers
// Helper errors carry an i18n key so messages always render in the active language.
function photoError(key) {
  const err = new Error(key);
  err.i18nKey = key;
  return err;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(photoError('photo.errRead'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(photoError('photo.errNotImage'));
    img.src = src;
  });
}

function encodeCanvasJpeg(canvas, startQuality = 0.9) {
  let quality = startQuality;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > PHOTO_MAX_CHARS && quality > 0.25) {
    quality = Math.max(0.2, Math.round((quality - 0.1) * 10) / 10);
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

async function resizePhotoToJpeg(file) {
  const sourceUrl = await readFileAsDataUrl(file);
  if (!sourceUrl) throw photoError('photo.errRead');
  const img = await loadImageElement(sourceUrl);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (!naturalWidth || !naturalHeight) {
    throw photoError('photo.errDimensions');
  }

  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  let canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw photoError('photo.errResizeUnsupported');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let dataUrl = encodeCanvasJpeg(canvas, 0.9);

  let attempts = 0;
  while (dataUrl.length > PHOTO_MAX_CHARS && attempts < 5) {
    attempts += 1;
    const nextWidth = Math.max(1, Math.round(canvas.width * 0.75));
    const nextHeight = Math.max(1, Math.round(canvas.height * 0.75));
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = nextWidth;
    nextCanvas.height = nextHeight;
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) break;
    nextCtx.fillStyle = '#ffffff';
    nextCtx.fillRect(0, 0, nextWidth, nextHeight);
    nextCtx.drawImage(canvas, 0, 0, nextWidth, nextHeight);
    canvas = nextCanvas;
    dataUrl = encodeCanvasJpeg(canvas, 0.8);
  }

  if (dataUrl.length > PHOTO_MAX_CHARS) {
    throw photoError('photo.errTooLarge');
  }
  if (!dataUrl.startsWith('data:image/jpeg;base64,')) {
    throw photoError('photo.errEncode');
  }
  return dataUrl;
}

// ------------------------------------------------------------ normalize
function normalizeAssigned(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
    department: typeof raw.department === 'string' ? raw.department : '',
  };
}

function normalizeVerifiedBy(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : '',
  };
}

function normalizeIssue(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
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
    reporter: src.reporter && typeof src.reporter === 'object' ? src.reporter : null,
    has_photo: src.has_photo === true,
    assigned_to: normalizeAssigned(src.assigned_to),
    resolution_note: typeof src.resolution_note === 'string' ? src.resolution_note : '',
    has_resolution_photo: src.has_resolution_photo === true,
    submitted_at: typeof src.submitted_at === 'string' ? src.submitted_at : null,
    verified_by: normalizeVerifiedBy(src.verified_by),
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
  return {
    ...base,
    id: base.id === null ? fallbackId : base.id,
    photo,
    history,
  };
}

function normalizeList(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const items = Array.isArray(src.items)
    ? src.items
        .filter((item) => item && typeof item === 'object')
        .map(normalizeIssue)
    : [];
  return {
    items,
    total: safeCount(src.total),
    page: Math.max(1, safeCount(src.page) || 1),
    page_size: safeCount(src.page_size) || PAGE_SIZE,
  };
}

function truncateText(value, max = 180) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function createTaskState() {
  return {
    note: '',
    noteError: '',
    photo: null,
    photoName: '',
    photoBusy: false,
    photoError: null,
    photoToken: 0,
    submitting: false,
    submitError: null,
  };
}

function skeletonCardsHtml(count = 3) {
  return Array.from({ length: count })
    .map(
      () => `<div class="glass-card task-card task-card--skeleton" aria-hidden="true">
        <span class="skeleton skeleton-line" style="width: 62%; height: 20px;"></span>
        <span class="skeleton skeleton-line" style="width: 40%;"></span>
        <span class="skeleton skeleton-line" style="width: 88%;"></span>
        <span class="skeleton skeleton-input" style="height: 88px;"></span>
        <span class="skeleton skeleton-pill"></span>
      </div>`
    )
    .join('');
}

export function createTasksView({ navigate } = {}) {
  const root = document.getElementById(VIEW_ID);
  if (!root) return { onEnter() {}, onLeave() {} };

  let active = false;
  let nav = typeof navigate === 'function' ? navigate : () => {};
  let user = null;

  let loading = false;
  let loadError = null;
  let loadAbort = null;
  let loadToken = 0;
  let list = null;
  let activeTab = 'needs';

  let details = new Map();
  let detailGeneration = 0;
  const taskStates = new Map();

  // ----------------------------------------------------------- helpers
  function getTaskState(id) {
    const key = String(id);
    if (!taskStates.has(key)) taskStates.set(key, createTaskState());
    return taskStates.get(key);
  }

  function itemsByTab() {
    const items = list?.items || [];
    return {
      needs: items.filter((item) => item.status === 'in_progress'),
      awaiting: items.filter((item) => item.status === 'awaiting_verification'),
      resolved: items.filter((item) => item.status === 'resolved'),
    };
  }

  function tabDefs() {
    const grouped = itemsByTab();
    return [
      {
        id: 'needs',
        label: t('tasks.tabNeeds'),
        items: grouped.needs,
        emptyTitle: t('tasks.emptyNeedsTitle'),
        emptyText: t('tasks.emptyNeedsText'),
      },
      {
        id: 'awaiting',
        label: t('tasks.tabAwaiting'),
        items: grouped.awaiting,
        emptyTitle: t('tasks.emptyAwaitingTitle'),
        emptyText: t('tasks.emptyAwaitingText'),
      },
      {
        id: 'resolved',
        label: t('tasks.tabResolved'),
        items: grouped.resolved,
        emptyTitle: t('tasks.emptyResolvedTitle'),
        emptyText: t('tasks.emptyResolvedText'),
      },
    ];
  }

  function locationText(issue) {
    const location = issue.location_name || issue.location_id || t('common.unknownLocation');
    return issue.location_detail ? `${location} · ${issue.location_detail}` : location;
  }

  // ------------------------------------------------------------ markup
  function shellHtml() {
    const staffName = user?.name || t('tasks.staffFallback');
    const dept = departmentLabel(user?.department);
    const identity = dept ? `${staffName} · ${dept}` : staffName;
    return `
      <div class="page tasks-page">
        <header class="page-head">
          <div class="page-head__text">
            <p class="page-eyebrow">${escapeHtml(t('tasks.eyebrow'))}</p>
            <h1 class="page-heading">${escapeHtml(t('tasks.title'))}</h1>
            <p class="page-lede">${escapeHtml(t('tasks.lede', { identity }))}</p>
          </div>
          <div class="page-actions">
            <button type="button" class="gc-btn gc-btn--secondary" data-tasks-refresh>
              ${ICONS.tasks}<span>${escapeHtml(t('tasks.refresh'))}</span>
            </button>
          </div>
        </header>
        <div id="tasks-tabs-slot"></div>
        <div id="tasks-content-slot"></div>
      </div>
    `;
  }

  function renderAccessDenied() {
    root.innerHTML = `<div class="page tasks-page">
      <section class="glass-card state-card" aria-label="${escapeHtml(t('tasks.accessAria'))}">
        <span class="state-card__icon" aria-hidden="true">${ICONS.manage}</span>
        <h2>${escapeHtml(t('tasks.accessTitle'))}</h2>
        <p>${escapeHtml(t('tasks.accessText'))}</p>
        <a class="gc-btn gc-btn--primary gc-btn--sm" href="#/login">${escapeHtml(t('tasks.goLogin'))}</a>
      </section>
    </div>`;
  }

  function renderTabs() {
    const slot = root.querySelector('#tasks-tabs-slot');
    if (!slot) return;
    const defs = tabDefs();
    if (!defs.some((tab) => tab.id === activeTab)) activeTab = 'needs';
    slot.innerHTML = `<div class="tasks-tabs" role="tablist" aria-label="${escapeHtml(t('tasks.tabsAria'))}">
      ${defs
        .map((tab) => {
          const selected = tab.id === activeTab;
          const count = list ? formatInt(tab.items.length) : '—';
          return `<button type="button" class="tasks-tab${selected ? ' is-active' : ''}" role="tab"
            id="tasks-tab-${escapeHtml(tab.id)}" aria-selected="${selected}" aria-controls="tasks-panel"
            data-task-tab="${escapeHtml(tab.id)}">
            <span class="tasks-tab__label">${escapeHtml(tab.label)}</span>
            <span class="tasks-tab__count">${escapeHtml(count)}</span>
          </button>`;
        })
        .join('')}
    </div>`;
  }

  function localizeTaskError(err, fallbackKey) {
    if (!err || typeof err !== 'object') return err;
    if (err.detailKey) return { error: err.error, detail: t(err.detailKey) };
    return { error: err.error, detail: err.detail || t(fallbackKey) };
  }

  function adminNoteHtml(issue, detailState) {
    if (!detailState || detailState.loading) {
      if (issue.status === 'in_progress') {
        return `<p class="task-instruction task-instruction--loading">${escapeHtml(t('tasks.loadingAdminNote'))}</p>`;
      }
      return '';
    }
    if (detailState.error) {
      return `<div class="task-detail-error">
        ${inlineErrorHtml(detailState.error, {
          error: 'detail_failed',
          detail: t('tasks.detailError'),
        })}
        <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-task-detail-retry="${escapeHtml(issue.id)}">${escapeHtml(t('tasks.retryDetails'))}</button>
      </div>`;
    }
    const history = Array.isArray(detailState.issue?.history) ? detailState.issue.history : [];
    const entry = [...history]
      .reverse()
      .find((item) => item.note && item.status === 'in_progress');
    if (!entry) return '';
    return `<div class="task-instruction">
      <p class="task-instruction__label">${escapeHtml(t('tasks.adminNoteLabel'))}</p>
      <p class="task-instruction__text">${escapeHtml(entry.note)}</p>
      <p class="task-instruction__by">${escapeHtml(t('tasks.byNameDate', { name: entry.by_name || t('common.admin'), date: formatDateTime(entry.at) }))}</p>
    </div>`;
  }

  function thumbnailHtml(issue, detailState) {
    const detail = detailState?.issue || null;
    const photo = detail?.photo || null;
    if (photo) {
      const alt = t('tasks.photoAlt', { title: issue.title || t('common.untitledIssue') });
      return `<div class="task-thumb">
        <img src="${escapeHtml(photo)}" alt="${escapeHtml(alt)}" />
      </div>`;
    }
    if (detailState?.loading || (issue.has_photo && !detailState)) {
      return `<div class="task-thumb task-thumb--loading" aria-label="${escapeHtml(t('tasks.photoLoadingAria'))}"><span class="skeleton" style="width:100%;height:100%;display:block;"></span></div>`;
    }
    if (issue.has_photo && detailState?.error) {
      return `<div class="task-thumb task-thumb--empty"><span>${escapeHtml(t('tasks.photoUnavailable'))}</span></div>`;
    }
    return `<div class="task-thumb task-thumb--empty"><span>${escapeHtml(t('tasks.noPhoto'))}</span></div>`;
  }

  function needsCardHtml(issue) {
    const idText = escapeHtml(issue.id);
    const state = getTaskState(issue.id);
    const detailState = details.get(String(issue.id));
    const title = issue.title || t('common.untitledIssue');
    const snippet = truncateText(issue.description);
    const noteCount = state.note.length;
    return `<article class="glass-card task-card" data-task-card="${idText}">
      <div class="task-card__head">
        <div class="task-card__title-wrap">
          <h2 class="task-card__title">${escapeHtml(title)}</h2>
          <p class="task-card__location">
            <span class="task-card__pin" aria-hidden="true">${ICONS.globe}</span>
            <span>${escapeHtml(locationText(issue))}</span>
          </p>
        </div>
        <div class="task-card__badges">
          ${statusBadge(issue.status)}
          ${priorityBadge(issue.priority)}
          ${issue.overdue ? overdueBadge() : ''}
          ${categoryBadge(issue.category)}
        </div>
      </div>
      <div class="task-card__body">
        ${thumbnailHtml(issue, detailState)}
        <div class="task-card__info">
          ${snippet ? `<p class="task-card__desc">${escapeHtml(snippet)}</p>` : ''}
          ${adminNoteHtml(issue, detailState)}
        </div>
      </div>
      <div class="task-form">
        <div class="gc-field">
          <label class="gc-field__label" for="task-note-${idText}">${escapeHtml(t('tasks.resolutionNote'))} <span class="task-required">${escapeHtml(t('tasks.resolutionNoteMeta', { min: NOTE_MIN, max: NOTE_MAX }))}</span></label>
          <textarea class="gc-input task-textarea" id="task-note-${idText}" data-task-note="${idText}"
            rows="4" minlength="${NOTE_MIN}" maxlength="${NOTE_MAX}" required
            placeholder="${escapeHtml(t('tasks.resolutionPlaceholder'))}"
            aria-describedby="task-note-error-${idText} task-note-count-${idText}"
            ${state.submitting ? 'disabled' : ''}>${escapeHtml(state.note)}</textarea>
          <div class="task-textarea__foot">
            <p class="gc-field__error" id="task-note-error-${idText}" data-task-note-error="${idText}" role="alert"${state.noteError ? '' : ' hidden'}>${escapeHtml(state.noteError)}</p>
            <span class="task-note-count" id="task-note-count-${idText}" data-task-note-count="${idText}">${escapeHtml(noteCount)}/${NOTE_MAX}</span>
          </div>
        </div>
        <div class="gc-field task-photo-field">
          <label class="gc-field__label" for="task-photo-${idText}">${escapeHtml(t('tasks.proofPhoto'))} <span class="task-required">${escapeHtml(t('tasks.proofMeta'))}</span></label>
          <input class="gc-input task-file" id="task-photo-${idText}" type="file"
            accept="image/jpeg,image/png,image/webp" data-task-photo="${idText}"
            ${state.photoBusy || state.submitting ? 'disabled' : ''} />
          ${state.photoBusy ? `<p class="task-photo__busy"><span class="state-card__spinner" aria-hidden="true"></span>${escapeHtml(t('report.processingPhoto'))}</p>` : ''}
          ${
            state.photo
              ? `<div class="task-photo-preview">
                  <img src="${escapeHtml(state.photo)}" alt="${escapeHtml(t('tasks.proofPreviewAlt'))}" />
                  <div class="task-photo-preview__meta">
                    <p class="task-photo-preview__name">${escapeHtml(state.photoName || 'proof.jpg')}</p>
                    <p class="task-photo-preview__hint">${escapeHtml(t('tasks.readyToAttach'))}</p>
                  </div>
                  <button type="button" class="gc-btn gc-btn--ghost gc-btn--sm" data-task-photo-remove="${idText}"${state.submitting ? ' disabled' : ''}>${escapeHtml(t('common.remove'))}</button>
                </div>`
              : ''
          }
          ${state.photoError ? `<div>${inlineErrorHtml(localizeTaskError(state.photoError, 'photo.errProcess'), { error: 'photo_error', detail: t('photo.errProcess') })}</div>` : ''}
        </div>
        ${state.submitError ? `<div>${inlineErrorHtml(state.submitError, { error: 'submit_failed', detail: t('tasks.errSubmit') })}</div>` : ''}
        <div class="task-form__actions">
          <button type="button" class="gc-btn gc-btn--primary task-submit" data-task-submit="${idText}"
            ${state.submitting || state.photoBusy ? 'disabled' : ''} aria-busy="${state.submitting}">
            ${ICONS.check}<span>${escapeHtml(state.submitting ? t('tasks.submitting') : t('tasks.submit'))}</span>
          </button>
        </div>
      </div>
    </article>`;
  }

  function awaitingCardHtml(issue) {
    const idText = escapeHtml(issue.id);
    const title = issue.title || t('common.untitledIssue');
    const note = (issue.resolution_note || '').trim();
    return `<article class="glass-card task-card task-card--awaiting" data-task-card="${idText}">
      <div class="task-card__head">
        <div class="task-card__title-wrap">
          <h2 class="task-card__title">${escapeHtml(title)}</h2>
          <p class="task-card__location">
            <span class="task-card__pin" aria-hidden="true">${ICONS.globe}</span>
            <span>${escapeHtml(locationText(issue))}</span>
          </p>
        </div>
        <div class="task-card__badges">
          ${statusBadge(issue.status)}
          ${priorityBadge(issue.priority)}
          ${issue.overdue ? overdueBadge() : ''}
          ${categoryBadge(issue.category)}
        </div>
      </div>
      <div class="task-resolution">
        <p class="task-resolution__label">${escapeHtml(t('tasks.submittedNote'))}</p>
        <p class="task-resolution__note">${escapeHtml(note || t('tasks.noResolutionNote'))}</p>
        <p class="task-resolution__meta">
          ${escapeHtml(t('manage.submitted'))} <time datetime="${escapeHtml(issue.submitted_at || '')}">${escapeHtml(formatDateTime(issue.submitted_at))}</time>${escapeHtml(issue.has_resolution_photo ? t('tasks.proofAttached') : t('tasks.noProof'))}
        </p>
      </div>
      <div class="task-waiting">
        <span class="task-waiting__pill">${ICONS.info}<span>${escapeHtml(t('tasks.waiting'))}</span></span>
      </div>
    </article>`;
  }

  function resolvedCardHtml(issue) {
    const idText = escapeHtml(issue.id);
    const title = issue.title || t('common.untitledIssue');
    const note = (issue.resolution_note || '').trim();
    const verifier = issue.verified_by?.name || t('common.admin');
    const verifiedDate = issue.resolved_at
      ? ` <time datetime="${escapeHtml(issue.resolved_at)}">${escapeHtml(formatDateTime(issue.resolved_at))}</time>`
      : '';
    return `<article class="glass-card task-card task-card--resolved" data-task-card="${idText}">
      <div class="task-card__head">
        <div class="task-card__title-wrap">
          <h2 class="task-card__title">${escapeHtml(title)}</h2>
          <p class="task-card__location">
            <span class="task-card__pin" aria-hidden="true">${ICONS.globe}</span>
            <span>${escapeHtml(locationText(issue))}</span>
          </p>
        </div>
        <div class="task-card__badges">
          ${statusBadge(issue.status)}
          ${priorityBadge(issue.priority)}
          ${categoryBadge(issue.category)}
        </div>
      </div>
      <div class="task-resolution task-resolution--done">
        <p class="task-resolution__label">${escapeHtml(t('tasks.resolutionNoteDone'))}</p>
        <p class="task-resolution__note">${escapeHtml(note || t('tasks.noResolutionNote'))}</p>
        <p class="task-resolution__meta">
          ${escapeHtml(t('manage.submitted'))} <time datetime="${escapeHtml(issue.submitted_at || '')}">${escapeHtml(formatDateTime(issue.submitted_at))}</time>
        </p>
        <p class="task-verified">
          ${ICONS.check}
          <span>${escapeHtml(t('issues.verifiedBy'))} <strong>${escapeHtml(verifier)}</strong>${issue.resolved_at ? ` ${escapeHtml(t('issues.on'))}${verifiedDate}` : ''}</span>
        </p>
      </div>
    </article>`;
  }

  function renderContent() {
    const slot = root.querySelector('#tasks-content-slot');
    if (!slot) return;

    if (loading && !list) {
      slot.innerHTML = `<div class="task-list" aria-busy="true">${skeletonCardsHtml()}</div>`;
      return;
    }

    if (loadError && !list) {
      slot.innerHTML = `<section class="glass-card state-card" aria-label="${escapeHtml(t('tasks.noTasks'))}">
        ${inlineErrorHtml(loadError, {
          error: 'load_failed',
          detail: t('tasks.loadError'),
        })}
        <button type="button" class="gc-btn gc-btn--primary" data-tasks-retry>${ICONS.alert}<span>${escapeHtml(t('common.retry'))}</span></button>
      </section>`;
      return;
    }

    if (!list) {
      slot.innerHTML = '';
      return;
    }

    const defs = tabDefs();
    const current = defs.find((tab) => tab.id === activeTab) || defs[0];
    if (!current || current.items.length === 0) {
      slot.innerHTML = `<section class="glass-card state-card" aria-label="${escapeHtml(current?.label || t('tasks.noTasks'))}">
        <span class="state-card__icon" aria-hidden="true">${ICONS.tasks}</span>
        <h2>${escapeHtml(current?.emptyTitle || t('tasks.emptyFallbackTitle'))}</h2>
        <p>${escapeHtml(current?.emptyText || t('tasks.emptyFallbackText'))}</p>
      </section>`;
      return;
    }

    let cards = '';
    if (current.id === 'needs') {
      cards = current.items.map(needsCardHtml).join('');
    } else if (current.id === 'awaiting') {
      cards = current.items.map(awaitingCardHtml).join('');
    } else {
      cards = current.items.map(resolvedCardHtml).join('');
    }
    slot.innerHTML = `<div class="task-list" role="tabpanel" id="tasks-panel" aria-labelledby="tasks-tab-${escapeHtml(current.id)}">${cards}</div>`;
  }

  function renderAll() {
    renderTabs();
    renderContent();
  }

  // -------------------------------------------------------------- data
  async function fetchDetail(id) {
    const key = String(id);
    const current = details.get(key);
    if (current?.loading) return;
    const generation = detailGeneration;
    details.set(key, { loading: true, error: null, issue: current?.issue || null });
    if (active && activeTab === 'needs') renderContent();
    try {
      const raw = await getIssue(id);
      if (!active || generation !== detailGeneration) return;
      details.set(key, { loading: false, error: null, issue: normalizeDetail(raw, id) });
      if (activeTab === 'needs') renderContent();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || generation !== detailGeneration) return;
      details.set(key, { loading: false, error: err, issue: null });
      if (activeTab === 'needs') renderContent();
    }
  }

  function loadDetailsForNeedsAction() {
    if (!list) return;
    for (const item of list.items) {
      if (item.status !== 'in_progress') continue;
      const existing = details.get(String(item.id));
      if (existing && !existing.error) continue;
      void fetchDetail(item.id);
    }
  }

  async function loadTasks() {
    if (!active) return;
    loadAbort?.abort();
    const controller = new AbortController();
    loadAbort = controller;
    const token = ++loadToken;
    detailGeneration += 1;
    loading = true;
    loadError = null;
    if (list) renderAll();
    else {
      renderTabs();
      renderContent();
    }

    try {
      const raw = await listIssues(
        { assigned_to_me: true, sort: 'priority', page_size: PAGE_SIZE },
        { signal: controller.signal }
      );
      if (!active || token !== loadToken) return;
      const normalized = normalizeList(raw);
      list = normalized;
      details = new Map();
      const liveIds = new Set(normalized.items.map((item) => String(item.id)));
      for (const key of [...taskStates.keys()]) {
        if (!liveIds.has(key)) taskStates.delete(key);
      }
      loading = false;
      renderAll();
      loadDetailsForNeedsAction();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== loadToken) return;
      loading = false;
      loadError = err;
      renderAll();
    }
  }

  // ------------------------------------------------------------ actions
  function setNoteErrorDom(id, message) {
    const key = String(id);
    const input = root.querySelector(`[data-task-note="${key}"]`);
    const errorEl = root.querySelector(`[data-task-note-error="${key}"]`);
    if (input) {
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
    if (errorEl) {
      errorEl.textContent = message || '';
      errorEl.hidden = !message;
    }
  }

  async function handleSubmit(id) {
    const key = String(id);
    const state = getTaskState(id);
    if (state.submitting || state.photoBusy) return;
    const note = state.note.trim();
    if (note.length < NOTE_MIN) {
      state.noteError = t('tasks.errNoteMin', { min: NOTE_MIN });
      setNoteErrorDom(key, state.noteError);
      root.querySelector(`[data-task-note="${key}"]`)?.focus();
      return;
    }
    if (note.length > NOTE_MAX) {
      state.noteError = t('tasks.errNoteMax', { max: NOTE_MAX });
      setNoteErrorDom(key, state.noteError);
      root.querySelector(`[data-task-note="${key}"]`)?.focus();
      return;
    }
    state.noteError = '';
    state.submitError = null;
    state.submitting = true;
    renderContent();

    try {
      await submitResolution(id, {
        note,
        ...(state.photo ? { photo: state.photo } : {}),
      });
      if (!active) return;
      state.submitting = false;
      state.note = '';
      state.noteError = '';
      state.photo = null;
      state.photoName = '';
      state.photoError = null;
      state.photoToken += 1;
      showToast(t('tasks.toastSubmitted'), {
        type: 'success',
        title: t('tasks.toastSubmittedTitle'),
      });
      await loadTasks();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        state.submitting = false;
        if (active) renderContent();
        return;
      }
      if (!active) return;
      state.submitting = false;
      state.submitError = err;
      renderContent();
    }
  }

  async function handlePhotoSelect(id, file) {
    const key = String(id);
    const state = getTaskState(id);
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      state.photoError = {
        error: 'invalid_photo',
        detailKey: 'photo.errInvalidType',
      };
      state.photo = null;
      state.photoName = '';
      renderContent();
      return;
    }
    const token = ++state.photoToken;
    state.photoBusy = true;
    state.photo = null;
    state.photoName = '';
    state.photoError = null;
    renderContent();
    try {
      const dataUrl = await resizePhotoToJpeg(file);
      if (!active || token !== state.photoToken) return;
      state.photo = dataUrl;
      state.photoName = file.name || 'proof.jpg';
      state.photoBusy = false;
      state.photoError = null;
      renderContent();
    } catch (err) {
      if (!active || token !== state.photoToken) return;
      state.photo = null;
      state.photoName = '';
      state.photoBusy = false;
      state.photoError = {
        error: 'photo_error',
        detailKey: err && err.i18nKey ? err.i18nKey : 'photo.errProcess',
      };
      renderContent();
    }
  }

  // Re-render in the new language from state; typed resolution notes and
  // selected proof photos live in taskStates and survive the switch.
  function rerenderForLanguage() {
    if (!active) return;
    if (!user || user.role !== 'staff') {
      renderAccessDenied();
      return;
    }
    const scrollTop = root.scrollTop;
    root.innerHTML = shellHtml();
    renderAll();
    root.scrollTop = scrollTop;
  }

  onLangChange(rerenderForLanguage);

  // ------------------------------------------------------------- events
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLTextAreaElement)) return;
    if (!target.matches('[data-task-note]')) return;
    const key = String(target.dataset.taskNote || '');
    if (!key) return;
    const state = getTaskState(key);
    state.note = target.value;
    if (state.noteError) {
      state.noteError = '';
      setNoteErrorDom(key, '');
    }
    const counter = root.querySelector(`[data-task-note-count="${key}"]`);
    if (counter) counter.textContent = `${target.value.length}/${NOTE_MAX}`;
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (!target.matches('[data-task-photo]')) return;
    const key = String(target.dataset.taskPhoto || '');
    const file = target.files && target.files[0] ? target.files[0] : null;
    void handlePhotoSelect(key, file);
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const tabBtn = target.closest('[data-task-tab]');
    if (tabBtn) {
      event.preventDefault();
      const tab = tabBtn.dataset.taskTab;
      if (tab === 'needs' || tab === 'awaiting' || tab === 'resolved') {
        activeTab = tab;
        renderAll();
        if (activeTab === 'needs') loadDetailsForNeedsAction();
      }
      return;
    }

    const refresh = target.closest('[data-tasks-refresh], [data-tasks-retry]');
    if (refresh) {
      event.preventDefault();
      void loadTasks();
      return;
    }

    const retryDetail = target.closest('[data-task-detail-retry]');
    if (retryDetail) {
      event.preventDefault();
      void fetchDetail(retryDetail.dataset.taskDetailRetry);
      return;
    }

    const removePhoto = target.closest('[data-task-photo-remove]');
    if (removePhoto) {
      event.preventDefault();
      const key = String(removePhoto.dataset.taskPhotoRemove || '');
      const state = getTaskState(key);
      state.photoToken += 1;
      state.photo = null;
      state.photoName = '';
      state.photoBusy = false;
      state.photoError = null;
      renderContent();
      return;
    }

    const submitBtn = target.closest('[data-task-submit]');
    if (submitBtn) {
      event.preventDefault();
      void handleSubmit(submitBtn.dataset.taskSubmit);
    }
  });

  // ---------------------------------------------------------- lifecycle
  return {
    onEnter(ctx = {}) {
      active = true;
      if (typeof ctx.navigate === 'function') nav = ctx.navigate;
      void nav;
      user = ctx.user || getStoredUser();

      list = null;
      loading = false;
      loadError = null;
      activeTab = 'needs';
      details = new Map();
      detailGeneration += 1;
      taskStates.clear();

      if (!user || user.role !== 'staff') {
        renderAccessDenied();
        return;
      }

      root.innerHTML = shellHtml();
      renderAll();
      void loadTasks();
    },
    onLeave() {
      active = false;
      loadToken += 1;
      detailGeneration += 1;
      loadAbort?.abort();
      loadAbort = null;
      loading = false;
      for (const state of taskStates.values()) {
        state.photoToken += 1;
      }
    },
  };
}
