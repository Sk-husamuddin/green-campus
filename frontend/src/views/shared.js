// ==================================================================
// Shared helpers for the Green Campus shell views.
// - Safe formatting/count helpers (never emits NaN/undefined)
// - Meta loading + in-memory cache (cleared only on success)
// - Escaped badge / SDG chip / option builders
// ==================================================================
import { getMeta } from '../api/client.js';
import { sdgById } from '../data/sdgs.js';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  categoryBadge,
  departmentLabel,
  escapeHtml,
  priorityBadge,
  statusBadge,
} from '../utils/escape.js';

export const PROJECT_SDG_IDS = Object.freeze([6, 7, 11, 12, 13]);

export const FALLBACK_CATEGORIES = Object.freeze([
  { id: 'water', label: 'Water', sdgs: [6, 12] },
  { id: 'electricity', label: 'Electricity', sdgs: [7, 13] },
  { id: 'waste', label: 'Waste', sdgs: [11, 12] },
  { id: 'green_space', label: 'Green Space', sdgs: [11, 13] },
  { id: 'other', label: 'Other', sdgs: [11] },
]);

export const FALLBACK_STATUSES = Object.freeze([
  { id: 'pending', label: 'Pending' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'awaiting_verification', label: 'Awaiting Verification' },
  { id: 'resolved', label: 'Resolved' },
]);

export const FALLBACK_PRIORITIES = Object.freeze([
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
]);

// Static, trusted inline SVG (no icon font / CDN).
export const PHOTO_ICON_SVG = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"></path><circle cx="12" cy="13" r="3.2"></circle></svg>`;

// ------------------------------------------------------------ numbers
export function safeCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.trunc(n));
}

export function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function safeNonNegative(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Deterministic grouped number string with up to maxFraction decimals. */
export function formatNumber(value, maxFraction = 1) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const digits = Math.max(0, Math.trunc(maxFraction));
  const factor = 10 ** digits;
  const rounded = Math.round(Math.abs(n) * factor) / factor;
  const [intPart, fracPart] = String(rounded).split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = n < 0 && rounded !== 0 ? '-' : '';
  return `${sign}${grouped}${fracPart ? `.${fracPart}` : ''}`;
}

export function formatInt(value) {
  return formatNumber(safeCount(value), 0);
}

export function formatPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0%';
  const clamped = Math.min(100, Math.max(0, n));
  return `${formatNumber(clamped, 1)}%`;
}

export function formatHoursValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  return `${formatNumber(n, 1)} hrs`;
}

// --------------------------------------------------------------- meta
function fallbackLabel(id) {
  return CATEGORY_LABELS[id] || STATUS_LABELS[id] || PRIORITY_LABELS[id] || String(id);
}

function normalizeLabeledList(list, fallback) {
  const items = Array.isArray(list) ? list : [];
  const out = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || item.id === null || item.id === undefined) continue;
    const id = String(item.id);
    const rawLabel = item.label;
    const label = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel : fallbackLabel(id);
    out.push({ ...item, id, label });
  }
  return out.length ? out : fallback.map((item) => ({ ...item }));
}

export function normalizeMeta(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const categories = normalizeLabeledList(src.categories, FALLBACK_CATEGORIES);
  const statuses = normalizeLabeledList(src.statuses, FALLBACK_STATUSES);
  const priorities = normalizeLabeledList(src.priorities, FALLBACK_PRIORITIES);
  const locations = (Array.isArray(src.locations) ? src.locations : [])
    .filter((loc) => loc && typeof loc === 'object' && loc.id !== null && loc.id !== undefined)
    .map((loc) => ({
      ...loc,
      id: String(loc.id),
      name: typeof loc.name === 'string' && loc.name.trim() ? loc.name : String(loc.id),
      row: Number(loc.row),
      col: Number(loc.col),
    }));
  return { categories, statuses, priorities, locations };
}

let metaCache = null;

export function getCachedMeta() {
  return metaCache;
}

export function clearMetaCache() {
  metaCache = null;
}

/**
 * Fetch /meta and cache only successful responses, so a failed attempt can
 * always be retried. Callers pass their own AbortSignal where needed.
 */
export async function loadMeta({ force = false, signal } = {}) {
  if (!force && metaCache) return metaCache;
  const raw = await getMeta({ signal });
  const normalized = normalizeMeta(raw);
  metaCache = normalized;
  return normalized;
}

// ------------------------------------------------------------- badges
function labelFromList(list, id) {
  if (!Array.isArray(list)) return '';
  const found = list.find((item) => item && String(item.id) === String(id));
  return found && typeof found.label === 'string' ? found.label : '';
}

export function categoryBadgeFor(value, meta) {
  const id = String(value ?? '');
  if (!id) return '';
  const label = labelFromList(meta?.categories, id) || CATEGORY_LABELS[id] || id;
  return categoryBadge(id, label);
}

export function statusBadgeFor(value, meta) {
  const id = String(value ?? '');
  if (!id) return '';
  const label = labelFromList(meta?.statuses, id) || STATUS_LABELS[id] || id;
  return statusBadge(id, label);
}

export function priorityBadgeFor(value, meta) {
  const id = String(value ?? '');
  if (!id) return '';
  const label = labelFromList(meta?.priorities, id) || PRIORITY_LABELS[id] || id;
  return priorityBadge(id, label);
}

export function sdgChipsHtml(sdgs) {
  if (!Array.isArray(sdgs) || sdgs.length === 0) return '';
  const seen = new Set();
  const chips = [];
  for (const raw of sdgs) {
    if (raw === null || raw === undefined || raw === '') continue;
    const key = String(raw);
    if (seen.has(key)) continue;
    seen.add(key);
    const numeric = Number(raw);
    const goal = Number.isInteger(numeric) ? sdgById.get(numeric) : null;
    const label = goal ? `SDG ${goal.id} · ${goal.shortName}` : `SDG ${key}`;
    const title = goal ? goal.name : '';
    chips.push(
      `<span class="sdg-chip"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(label)}</span>`
    );
  }
  return chips.join('');
}

export function photoFlagHtml(label = 'Includes a photo') {
  const text = escapeHtml(label);
  return `<span class="issue-photo-flag" title="${text}" aria-label="${text}">${PHOTO_ICON_SVG}</span>`;
}

/** Escaped assigned-staff chip: "Assigned to: Ravi Kumar · Water". */
export function assignedStaffHtml(assignedTo) {
  if (!assignedTo || typeof assignedTo !== 'object') return '';
  const name = typeof assignedTo.name === 'string' && assignedTo.name.trim()
    ? assignedTo.name.trim()
    : 'Staff member';
  const dept = departmentLabel(assignedTo.department);
  const suffix = dept ? ` · ${dept}` : '';
  return `<span class="assigned-chip" title="Assigned to: ${escapeHtml(name + suffix)}">Assigned to: <strong>${escapeHtml(name)}</strong>${escapeHtml(suffix)}</span>`;
}

// ------------------------------------------------------------ options
/** Build escaped <option> tags for a select. Preserves an unknown selected value. */
export function selectOptionsHtml(items, selectedValue, { placeholder = '' } = {}) {
  const rows = [];
  if (placeholder) rows.push(`<option value="">${escapeHtml(placeholder)}</option>`);
  const list = Array.isArray(items) ? items : [];
  const selected = selectedValue === null || selectedValue === undefined ? '' : String(selectedValue);
  let matched = false;
  for (const item of list) {
    if (!item || item.id === null || item.id === undefined) continue;
    const id = String(item.id);
    const label = item.label ?? item.name ?? id;
    const isSelected = id === selected;
    if (isSelected) matched = true;
    rows.push(
      `<option value="${escapeHtml(id)}"${isSelected ? ' selected' : ''}>${escapeHtml(label)}</option>`
    );
  }
  if (selected && !matched) {
    rows.push(`<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`);
  }
  return rows.join('');
}
