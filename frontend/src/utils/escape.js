// ==================================================================
// Shared safe-rendering helpers: HTML escaping, date formatting,
// enum badge builders, inline error/notice boxes and toasts.
//
// Rule: never put raw user text or API text into innerHTML. Every
// dynamic string rendered as HTML passes through escapeHtml() here.
// ==================================================================
import { ICONS } from '../ui/icons.js';
import {
  categoryLabel,
  departmentLabel as translateDepartmentLabel,
  getLocale,
  priorityLabel,
  roleLabel,
  statusLabel,
  t,
} from '../i18n/index.js';

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

export const escapeAttr = escapeHtml;

// ------------------------------------------------------------- enums
// These maps are live views over the i18n dictionaries, so every
// `LABELS[id]` read returns the label for the currently selected language.
// The underlying API enum values (e.g. `water`, `in_progress`) never change.
export const ROLE_LABELS = Object.freeze({
  get student() {
    return roleLabel('student');
  },
  get faculty() {
    return roleLabel('faculty');
  },
  get admin() {
    return roleLabel('admin');
  },
  get staff() {
    return roleLabel('staff');
  },
});

export const DEPARTMENT_LABELS = Object.freeze({
  get water() {
    return translateDepartmentLabel('water');
  },
  get electricity() {
    return translateDepartmentLabel('electricity');
  },
  get waste() {
    return translateDepartmentLabel('waste');
  },
  get green_space() {
    return translateDepartmentLabel('green_space');
  },
  get other() {
    return translateDepartmentLabel('other');
  },
});

export function departmentLabel(value) {
  const key = String(value ?? '').trim();
  if (!key) return '';
  return translateDepartmentLabel(key);
}

export const CATEGORY_LABELS = Object.freeze({
  get water() {
    return categoryLabel('water');
  },
  get electricity() {
    return categoryLabel('electricity');
  },
  get waste() {
    return categoryLabel('waste');
  },
  get green_space() {
    return categoryLabel('green_space');
  },
  get other() {
    return categoryLabel('other');
  },
});

export const STATUS_LABELS = Object.freeze({
  get pending() {
    return statusLabel('pending');
  },
  get in_progress() {
    return statusLabel('in_progress');
  },
  get awaiting_verification() {
    return statusLabel('awaiting_verification');
  },
  get resolved() {
    return statusLabel('resolved');
  },
});

export const PRIORITY_LABELS = Object.freeze({
  get low() {
    return priorityLabel('low');
  },
  get medium() {
    return priorityLabel('medium');
  },
  get high() {
    return priorityLabel('high');
  },
});

const STATUS_KEYS = new Set([
  'pending',
  'in_progress',
  'awaiting_verification',
  'resolved',
]);
const PRIORITY_KEYS = new Set(['low', 'medium', 'high']);
const ROLE_KEYS = new Set(['student', 'faculty', 'admin', 'staff']);
const CATEGORY_KEYS = new Set(['water', 'electricity', 'waste', 'green_space', 'other']);

function enumKey(value, allowed) {
  const key = String(value ?? '');
  return allowed.has(key) ? key : 'unknown';
}

function labelText(value, labels) {
  if (typeof value === 'string' && value.trim() && labels[value] === undefined) {
    return value.trim(); // custom backend label, always escaped by callers
  }
  if (value !== null && value !== undefined && labels[value]) return labels[value];
  return value === null || value === undefined ? '' : String(value);
}

// ----------------------------------------------------------- badges
export function roleBadge(role, label) {
  const text = label ? String(label) : labelText(role, ROLE_LABELS);
  if (!text) return '';
  const key = enumKey(role, ROLE_KEYS);
  return `<span class="gc-badge gc-badge--role gc-badge--role-${key}">${escapeHtml(text)}</span>`;
}

export function categoryBadge(category, label) {
  const text = label ? String(label) : labelText(category, CATEGORY_LABELS);
  if (!text) return '';
  const key = enumKey(category, CATEGORY_KEYS);
  return `<span class="gc-badge gc-badge--category gc-badge--cat-${key}">${escapeHtml(text)}</span>`;
}

export function statusBadge(status, label) {
  const text = label ? String(label) : labelText(status, STATUS_LABELS);
  if (!text) return '';
  const key = enumKey(status, STATUS_KEYS);
  const dot = key === 'unknown' ? '' : '<span class="gc-badge__dot" aria-hidden="true"></span>';
  return `<span class="gc-badge gc-badge--status gc-badge--status-${key}">${dot}<span>${escapeHtml(text)}</span></span>`;
}

export function priorityBadge(priority, label) {
  const text = label ? String(label) : labelText(priority, PRIORITY_LABELS);
  if (!text) return '';
  const key = enumKey(priority, PRIORITY_KEYS);
  return `<span class="gc-badge gc-badge--priority gc-badge--priority-${key}">${escapeHtml(text)}</span>`;
}

export function overdueBadge(label = t('common.overdue')) {
  const text = String(label ?? '').trim();
  if (!text) return '';
  return `<span class="gc-badge gc-badge--overdue">${escapeHtml(text)}</span>`;
}

// ------------------------------------------------------- date helpers
export function parseDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// Formatters are cached per locale (en-IN / te-IN / hi-IN) and rebuilt when
// the UI language changes.
const DATE_FORMATTER_CACHE = new Map();
const DATETIME_FORMATTER_CACHE = new Map();

function localeFormatter(cache, kind) {
  const locale = getLocale();
  let formatter = cache.get(locale);
  if (formatter) return formatter;
  const options =
    kind === 'datetime'
      ? { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { day: 'numeric', month: 'short', year: 'numeric' };
  try {
    formatter = new Intl.DateTimeFormat(locale, options);
  } catch {
    formatter = new Intl.DateTimeFormat('en-IN', options);
  }
  cache.set(locale, formatter);
  return formatter;
}

export function formatDate(value, fallback = '—') {
  const date = parseDate(value);
  return date ? localeFormatter(DATE_FORMATTER_CACHE, 'date').format(date) : fallback;
}

export function formatDateTime(value, fallback = '—') {
  const date = parseDate(value);
  return date ? localeFormatter(DATETIME_FORMATTER_CACHE, 'datetime').format(date) : fallback;
}

export function formatRelativeTime(value, now = Date.now(), fallback = '—') {
  const date = parseDate(value);
  if (!date) return fallback;
  const nowMs = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now();
  const diffMs = nowMs - date.getTime();
  const future = diffMs < 0;
  const absMs = Math.abs(diffMs);
  const minutes = Math.floor(absMs / 60000);
  if (minutes < 1) return t('common.justNow');
  if (minutes < 60) {
    return t(future ? 'common.minutesFromNow' : 'common.minutesAgo', { count: minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return t(future ? 'common.hoursFromNow' : 'common.hoursAgo', { count: hours });
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return t(future ? 'common.daysFromNow' : 'common.daysAgo', { count: days });
  }
  return formatDate(date, fallback);
}

export function formatHours(hours, fallback = '—') {
  if (hours === null || hours === undefined || hours === '') return fallback;
  const value = Number(hours);
  if (!Number.isFinite(value) || value < 0) return fallback;
  if (value < 1) return `${Math.round(value * 60)}m`;
  if (value < 24) return `${Number.isInteger(value) ? value : value.toFixed(1)}h`;
  return `${(value / 24).toFixed(1)}d`;
}

// ----------------------------------------------- inline error / notice
function defaultError() {
  return {
    error: 'error',
    detail: t('common.genericError'),
  };
}

/**
 * Normalize an ApiError, contract envelope ({error, detail}) or plain string
 * into an escaped-ready { error, detail } pair.
 */
export function toErrorEnvelope(input, fallback = null) {
  if (input === null || input === undefined || input === '') return null;
  const base = { ...defaultError(), ...(fallback || {}) };
  if (typeof input === 'string') {
    return { error: base.error, detail: input };
  }
  const code = input.error ?? input.code ?? base.error;
  const detail = input.detail ?? input.message ?? base.detail;
  return {
    error: String(code || base.error),
    detail: String(detail || base.detail),
  };
}

export function inlineErrorHtml(input, fallback) {
  const envelope = toErrorEnvelope(input, fallback);
  if (!envelope) return '';
  return `<div class="gc-inline-error" role="alert">
    <span class="gc-inline-error__code">${escapeHtml(envelope.error)}</span>
    <span class="gc-inline-error__detail">${escapeHtml(envelope.detail)}</span>
  </div>`;
}

export function setInlineError(element, input, fallback) {
  if (!element) return;
  if (!input) {
    clearInlineError(element);
    return;
  }
  element.innerHTML = inlineErrorHtml(input, fallback);
  element.hidden = false;
}

export function clearInlineError(element) {
  if (!element) return;
  element.innerHTML = '';
  element.hidden = true;
}

export function noticeHtml(text) {
  const message = String(text ?? '').trim();
  if (!message) return '';
  return `<div class="gc-inline-notice" role="status">
    <span class="gc-inline-notice__icon" aria-hidden="true">${ICONS.info}</span>
    <span class="gc-inline-notice__text">${escapeHtml(message)}</span>
  </div>`;
}

// ------------------------------------------------------------- toasts
const TOAST_TYPES = new Set(['info', 'success', 'warning', 'error']);
const TOAST_ICON_BY_TYPE = {
  info: ICONS.info,
  success: ICONS.check,
  warning: ICONS.alert,
  error: ICONS.error,
};

function ensureToastRegion() {
  let region = document.getElementById('gc-toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'gc-toast-region';
    region.className = 'gc-toast-region';
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('aria-atomic', 'false');
    document.body.appendChild(region);
  }
  return region;
}

/**
 * Render a non-blocking toast. Message text is assigned via textContent so raw
 * strings can never be interpreted as HTML.
 */
export function showToast(message, { type = 'info', duration = 3800, title = '' } = {}) {
  const text = String(message ?? '').trim();
  if (!text) return () => {};

  const kind = TOAST_TYPES.has(type) ? type : 'info';
  const region = ensureToastRegion();

  // Keep the stack short on small screens.
  while (region.children.length >= 3) {
    region.firstElementChild?.remove();
  }

  const toast = document.createElement('div');
  toast.className = `gc-toast gc-toast--${kind}`;
  toast.setAttribute('role', kind === 'error' || kind === 'warning' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'gc-toast__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = TOAST_ICON_BY_TYPE[kind]; // static, trusted SVG

  const body = document.createElement('div');
  body.className = 'gc-toast__body';
  if (title) {
    const titleEl = document.createElement('strong');
    titleEl.className = 'gc-toast__title';
    titleEl.textContent = String(title);
    body.appendChild(titleEl);
  }
  const messageEl = document.createElement('span');
  messageEl.className = 'gc-toast__msg';
  messageEl.textContent = text;
  body.appendChild(messageEl);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'gc-toast__close';
  closeBtn.setAttribute('aria-label', t('common.dismissNotification'));
  closeBtn.innerHTML = ICONS.close; // static, trusted SVG

  toast.append(icon, body, closeBtn);

  let timer = null;
  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (timer) clearTimeout(timer);
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 180);
  };
  closeBtn.addEventListener('click', dismiss);
  if (duration > 0) timer = setTimeout(dismiss, duration);

  region.appendChild(toast);
  return dismiss;
}

export function dismissAllToasts() {
  document.getElementById('gc-toast-region')?.replaceChildren();
}
