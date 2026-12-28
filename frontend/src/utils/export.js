// ==================================================================
// Offline-safe export helpers for Green Campus:
// - Formula-safe CSV export of all filtered issues (paginated, BOM)
// - Executive PDF audit report (print-ready light-paper HTML)
// - Single-issue verification receipt (print-ready HTML)
//
// Rule: every dynamic value rendered into print HTML passes through
// escapeHtml(); photo data URLs are validated before being embedded.
// No external libraries, CDN scripts or backend changes required.
// ==================================================================
import { listIssues } from '../api/client.js';
import { sdgById } from '../data/sdgs.js';
import {
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  departmentLabel,
  escapeHtml,
  formatDateTime,
  showToast,
} from './escape.js';
import {
  formatHoursValue,
  formatInt,
  formatNumber,
  formatPercent,
  normalizeMeta,
  safeCount,
  safeNonNegative,
} from '../views/shared.js';

const EXPORT_PAGE_SIZE = 50;
const EXPORT_MAX_PAGES = 20;
const EXPORT_MAX_ROWS = 1000;
const PHOTO_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,/i;

export const ISSUE_CSV_COLUMNS = Object.freeze([
  'id',
  'title',
  'category',
  'priority',
  'status',
  'overdue',
  'location_name',
  'location_detail',
  'sdgs',
  'reporter_name',
  'reporter_role',
  'assigned_to_name',
  'assigned_department',
  'support_count',
  'has_photo',
  'has_resolution_photo',
  'resolution_note',
  'verified_by_name',
  'created_at',
  'submitted_at',
  'resolved_at',
  'updated_at',
]);

const STATUS_KEYS = new Set(['pending', 'in_progress', 'awaiting_verification', 'resolved']);
const PRIORITY_KEYS = new Set(['low', 'medium', 'high']);

// --------------------------------------------------------- CSV helpers
const FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;

/**
 * Convert any value into a CSV cell:
 * - null/undefined -> ""
 * - neutralise Excel formula injection (= + - @ tab CR) with a leading apostrophe
 * - RFC-4180 escape double quotes, commas and newlines
 */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  const trimmed = text.trim();
  if (FORMULA_TRIGGER_RE.test(text) || (trimmed !== '' && FORMULA_TRIGGER_RE.test(trimmed))) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function localDateStamp(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function triggerBlobDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function issueCsvRow(issue) {
  const src = issue && typeof issue === 'object' ? issue : {};
  const reporter = src.reporter && typeof src.reporter === 'object' ? src.reporter : {};
  const assigned = src.assigned_to && typeof src.assigned_to === 'object' ? src.assigned_to : {};
  const verifier = src.verified_by && typeof src.verified_by === 'object' ? src.verified_by : {};
  const sdgs = Array.isArray(src.sdgs) ? src.sdgs.join('; ') : '';
  return [
    src.id,
    src.title,
    src.category,
    src.priority,
    src.status,
    src.overdue === true ? 'true' : 'false',
    src.location_name,
    src.location_detail,
    sdgs,
    reporter.name,
    reporter.role,
    assigned.name,
    assigned.department,
    src.support_count === null || src.support_count === undefined ? '' : src.support_count,
    src.has_photo === true ? 'true' : 'false',
    src.has_resolution_photo === true ? 'true' : 'false',
    src.resolution_note,
    verifier.name,
    src.created_at,
    src.submitted_at,
    src.resolved_at,
    src.updated_at,
  ]
    .map(csvCell)
    .join(',');
}

function buildCsvParams(filters) {
  const src = filters && typeof filters === 'object' ? filters : {};
  const params = {};
  for (const key of ['category', 'location_id', 'status', 'q', 'sort']) {
    const value = src[key];
    if (typeof value === 'string' && value.trim() !== '') params[key] = value.trim();
  }
  if (src.mine === true) params.mine = true;
  if (src.assigned_to_me === true) params.assigned_to_me = true;
  return params;
}

/**
 * Fetch every issue matching `filters` (50 per page, capped at 20 pages /
 * 1000 rows) and download a UTF-8 BOM CSV without photo base64 payloads.
 */
export async function downloadIssuesCsv(filters = {}, { onProgress } = {}) {
  const params = buildCsvParams(filters);
  const notify = typeof onProgress === 'function' ? onProgress : null;
  const rows = [];
  let total = null;
  let page = 1;

  while (page <= EXPORT_MAX_PAGES && rows.length < EXPORT_MAX_ROWS) {
    if (notify) notify({ page, loaded: rows.length, total, done: false });
    const response = await listIssues({ ...params, page, page_size: EXPORT_PAGE_SIZE });
    const items =
      response && Array.isArray(response.items)
        ? response.items.filter((item) => item && typeof item === 'object')
        : [];
    if (response && response.total !== undefined && response.total !== null) {
      total = safeCount(response.total);
    }
    rows.push(...items);
    if (rows.length >= EXPORT_MAX_ROWS) {
      rows.length = EXPORT_MAX_ROWS;
      break;
    }
    if (items.length === 0) break;
    if (total !== null && rows.length >= total) break;
    if (items.length < EXPORT_PAGE_SIZE) break;
    page += 1;
  }

  if (notify) {
    notify({ page, loaded: rows.length, total: total ?? rows.length, done: true });
  }

  if (rows.length === 0) {
    showToast('No matching issues to export', { type: 'info' });
    return { count: 0, total: total ?? 0, fileName: '' };
  }

  const csvBody = rows.map(issueCsvRow).join('\r\n');
  const csv = `\uFEFF${ISSUE_CSV_COLUMNS.join(',')}\r\n${csvBody}\r\n`;
  const fileName = `green-campus-issues-${localDateStamp()}.csv`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, fileName);

  return { count: rows.length, total: total ?? rows.length, fileName };
}

// --------------------------------------------------------- print helper
let activePrintCleanup = null;

/**
 * Render `innerHtml` into a temporary #print-report-root mounted directly on
 * document.body (outside the overflow:hidden app shell), trigger the browser
 * print dialog, then clean up on afterprint / focus fallback.
 */
export function printHtmlDocument(innerHtml, title) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (typeof activePrintCleanup === 'function') activePrintCleanup();

  const previousTitle = document.title;
  const root = document.createElement('div');
  root.id = 'print-report-root';
  root.innerHTML = typeof innerHtml === 'string' ? innerHtml : '';
  document.body.appendChild(root);
  document.body.classList.add('is-printing-report');
  if (title) document.title = String(title);

  let cleaned = false;
  let hardTimeout = null;
  let focusTimeout = null;

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    if (hardTimeout) clearTimeout(hardTimeout);
    if (focusTimeout) clearTimeout(focusTimeout);
    window.removeEventListener('afterprint', cleanup);
    window.removeEventListener('focus', handleFocus);
    root.remove();
    document.body.classList.remove('is-printing-report');
    document.title = previousTitle;
    if (activePrintCleanup === cleanup) activePrintCleanup = null;
  }

  function handleFocus() {
    if (cleaned) return;
    if (focusTimeout) clearTimeout(focusTimeout);
    focusTimeout = setTimeout(cleanup, 600);
  }

  activePrintCleanup = cleanup;
  window.addEventListener('afterprint', cleanup);
  window.addEventListener('focus', handleFocus);
  hardTimeout = setTimeout(cleanup, 120000);

  try {
    if (typeof window.print === 'function') window.print();
    else cleanup();
  } catch (err) {
    cleanup();
    throw err;
  }
}

// ------------------------------------------------- report normalisation
function safeDash(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

function truncateText(value, max = 140) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function personName(value) {
  if (typeof value === 'string') return value.trim();
  if (value && typeof value === 'object' && typeof value.name === 'string') return value.name.trim();
  return '';
}

function requesterName(generatedBy) {
  return personName(generatedBy);
}

function requesterRole(generatedBy) {
  if (!generatedBy || typeof generatedBy !== 'object') return '';
  if (typeof generatedBy.role !== 'string') return '';
  const role = generatedBy.role.trim();
  if (!role) return '';
  return ROLE_LABELS[role] || role;
}

function normalizeReportSummary(raw, meta) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const tSrc = src.totals && typeof src.totals === 'object' ? src.totals : {};
  const pending = safeCount(tSrc.pending);
  const inProgress = safeCount(tSrc.in_progress);
  const awaiting = safeCount(tSrc.awaiting_verification);
  const resolved = safeCount(tSrc.resolved);
  const totals = {
    total:
      tSrc.total === null || tSrc.total === undefined
        ? pending + inProgress + awaiting + resolved
        : safeCount(tSrc.total),
    pending,
    in_progress: inProgress,
    awaiting_verification: awaiting,
    resolved,
    overdue: safeCount(tSrc.overdue),
  };

  const rateRaw = Number(src.resolution_rate);
  const resolutionRate = Number.isFinite(rateRaw)
    ? Math.min(100, Math.max(0, rateRaw))
    : 0;

  const avgRaw = src.avg_resolution_hours;
  let avgHours = null;
  if (avgRaw !== null && avgRaw !== undefined && avgRaw !== '') {
    const n = Number(avgRaw);
    if (Number.isFinite(n) && n >= 0) avgHours = n;
  }

  // Category breakdown, using meta labels/order plus any extra summary rows.
  const catMeta = new Map();
  for (const cat of meta.categories) catMeta.set(String(cat.id), cat);
  const catSummary = new Map();
  for (const item of Array.isArray(src.by_category) ? src.by_category : []) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.category ?? item.id ?? '').trim();
    if (!id) continue;
    catSummary.set(id, item);
  }
  const categoryIds = [];
  for (const id of catMeta.keys()) if (!categoryIds.includes(id)) categoryIds.push(id);
  for (const id of catSummary.keys()) if (!categoryIds.includes(id)) categoryIds.push(id);
  const byCategory = categoryIds.map((id) => {
    const item = catSummary.get(id) || {};
    const cPending = safeCount(item.pending);
    const cInProgress = safeCount(item.in_progress);
    const cAwaiting = safeCount(item.awaiting_verification);
    const cResolved = safeCount(item.resolved);
    const cTotal =
      item.total === null || item.total === undefined
        ? cPending + cInProgress + cAwaiting + cResolved
        : safeCount(item.total);
    const metaLabel = catMeta.get(id)?.label;
    return {
      id,
      label: metaLabel || CATEGORY_LABELS[id] || id.replace(/_/g, ' '),
      total: cTotal,
      pending: cPending,
      in_progress: cInProgress,
      awaiting_verification: cAwaiting,
      resolved: cResolved,
    };
  });

  // Location hotspots, sorted by open issues descending.
  const locMeta = new Map();
  for (const loc of meta.locations) locMeta.set(String(loc.id), loc);
  const locSummary = new Map();
  for (const item of Array.isArray(src.by_location) ? src.by_location : []) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.location_id ?? item.id ?? '').trim();
    if (!id) continue;
    locSummary.set(id, item);
  }
  const locIds = [];
  for (const id of locMeta.keys()) if (!locIds.includes(id)) locIds.push(id);
  for (const id of locSummary.keys()) if (!locIds.includes(id)) locIds.push(id);
  const byLocation = locIds
    .map((id) => {
      const item = locSummary.get(id) || {};
      const metaLoc = locMeta.get(id);
      const label =
        (typeof item.location_name === 'string' && item.location_name.trim()) ||
        metaLoc?.name ||
        id.replace(/_/g, ' ');
      return {
        id,
        name: label,
        total: item.total === null || item.total === undefined ? 0 : safeCount(item.total),
        open: safeCount(item.open),
      };
    })
    .sort((a, b) => b.open - a.open || b.total - a.total || a.name.localeCompare(b.name));

  const impactSrc = src.impact && typeof src.impact === 'object' ? src.impact : {};
  const impact = {
    water: safeNonNegative(impactSrc.water_litres_per_day),
    energy: safeNonNegative(impactSrc.energy_kwh_per_day),
    waste: safeCount(impactSrc.waste_resolved_count),
    assumptions: Array.isArray(impactSrc.assumptions)
      ? impactSrc.assumptions
          .filter((item) => typeof item === 'string' && item.trim() !== '')
          .map((item) => item.trim())
      : [],
  };

  const insights = Array.isArray(src.insights)
    ? src.insights
        .filter((item) => typeof item === 'string' && item.trim() !== '')
        .map((item) => item.trim())
    : [];

  return {
    totals,
    resolution_rate: resolutionRate,
    avg_resolution_hours: avgHours,
    by_category: byCategory,
    by_location: byLocation,
    impact,
    insights,
  };
}

function enumKey(value, allowed) {
  const key = String(value ?? '');
  return allowed.has(key) ? key : 'unknown';
}

function printStatusPill(value) {
  const text = typeof value === 'string' && value.trim() ? value.trim() : '';
  const key = enumKey(text, STATUS_KEYS);
  const label = STATUS_LABELS[key] || text;
  if (!label) return '';
  return `<span class="gc-print-pill gc-print-pill--status-${key}">${escapeHtml(label)}</span>`;
}

function printPriorityPill(value) {
  const text = typeof value === 'string' && value.trim() ? value.trim() : '';
  const key = enumKey(text, PRIORITY_KEYS);
  const label = PRIORITY_LABELS[key] || text;
  if (!label) return '';
  return `<span class="gc-print-pill gc-print-pill--priority-${key}">${escapeHtml(label)}</span>`;
}

function printOverduePill() {
  return '<span class="gc-print-pill gc-print-pill--overdue">Overdue</span>';
}

function printAssignedStaff(issue) {
  const assigned = issue && typeof issue.assigned_to === 'object' ? issue.assigned_to : null;
  if (!assigned) return '';
  const name = personName(assigned) || 'Staff member';
  const dept = departmentLabel(assigned.department);
  return dept ? `${name} · ${dept}` : name;
}

// -------------------------------------------------------- audit report
/**
 * Build a light-paper executive audit report HTML document fragment.
 * All dynamic fields are escaped.
 */
export function buildAuditReportHtml({
  summary,
  meta,
  issues,
  generatedBy,
  includeIssuesTable = false,
} = {}) {
  const normalizedMeta = normalizeMeta(meta);
  const data = normalizeReportSummary(summary, normalizedMeta);
  const issueList = Array.isArray(issues)
    ? issues.filter((item) => item && typeof item === 'object')
    : [];
  const generatedName = requesterName(generatedBy);
  const generatedRole = requesterRole(generatedBy);
  const generatedAt = formatDateTime(new Date());
  const totals = data.totals;

  const kpis = [
    { label: 'Total', value: formatInt(totals.total) },
    { label: 'Pending', value: formatInt(totals.pending) },
    { label: 'In Progress', value: formatInt(totals.in_progress) },
    { label: 'Awaiting Verification', value: formatInt(totals.awaiting_verification) },
    { label: 'Resolved', value: formatInt(totals.resolved) },
    { label: 'Overdue', value: formatInt(totals.overdue) },
    { label: 'Resolution Rate', value: formatPercent(data.resolution_rate) },
    { label: 'Avg Resolution Time', value: formatHoursValue(data.avg_resolution_hours) },
  ];
  const kpiHtml = kpis
    .map(
      (item) => `<div class="gc-print-kpi">
        <p class="gc-print-kpi__label">${escapeHtml(item.label)}</p>
        <p class="gc-print-kpi__value">${escapeHtml(item.value)}</p>
      </div>`
    )
    .join('');

  const assumptionsHtml = data.impact.assumptions.length
    ? `<div class="gc-print-assumptions">
        <p class="gc-print-subhead">Impact assumptions</p>
        <ul>${data.impact.assumptions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
      </div>`
    : '';

  const categoryRowsHtml = data.by_category.length
    ? data.by_category
        .map(
          (row) => `<tr>
            <td>${escapeHtml(row.label)}</td>
            <td class="num">${escapeHtml(formatInt(row.total))}</td>
            <td class="num">${escapeHtml(formatInt(row.pending))}</td>
            <td class="num">${escapeHtml(formatInt(row.in_progress))}</td>
            <td class="num">${escapeHtml(formatInt(row.awaiting_verification))}</td>
            <td class="num">${escapeHtml(formatInt(row.resolved))}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="gc-print-empty">No category breakdown is available yet.</td></tr>';

  const locationRowsHtml = data.by_location.length
    ? data.by_location
        .map((row) => {
          const isHotspot = row.open >= 3;
          return `<tr class="${isHotspot ? 'gc-print-row--hotspot' : ''}">
            <td>${escapeHtml(row.name)}</td>
            <td class="num">${escapeHtml(formatInt(row.total))}</td>
            <td class="num">${escapeHtml(formatInt(row.open))}</td>
            <td>${
              isHotspot
                ? '<span class="gc-print-pill gc-print-pill--hotspot">Hotspot</span>'
                : '<span class="gc-print-pill gc-print-pill--clear">Normal</span>'
            }</td>
          </tr>`;
        })
        .join('')
    : '<tr><td colspan="4" class="gc-print-empty">No location statistics are available yet.</td></tr>';

  const insightsHtml = data.insights.length
    ? `<ul class="gc-print-insights">${data.insights
        .map((item) => `<li>${escapeHtml(item)}</li>`)
        .join('')}</ul>`
    : '<p class="gc-print-empty">No insights are available yet.</p>';

  let accountabilityHtml = '';
  if (includeIssuesTable === true) {
    const topIssues = issueList.slice(0, 15);
    const logRows = topIssues
      .map((issue) => {
        const location =
          (typeof issue.location_name === 'string' && issue.location_name.trim()) ||
          safeDash(issue.location_id);
        const note = typeof issue.resolution_note === 'string' ? issue.resolution_note.trim() : '';
        const verifier = personName(issue.verified_by);
        const statusText =
          STATUS_LABELS[enumKey(issue.status, STATUS_KEYS)] ||
          (typeof issue.status === 'string' ? issue.status : '');
        return `<tr>
          <td class="gc-print-nowrap">#${escapeHtml(safeDash(issue.id))}</td>
          <td>${escapeHtml(safeDash(typeof issue.title === 'string' && issue.title.trim() ? issue.title : ''))}</td>
          <td>${escapeHtml(location)}</td>
          <td>${
            statusText
              ? `<span class="gc-print-pill gc-print-pill--status-${enumKey(issue.status, STATUS_KEYS)}">${escapeHtml(statusText)}</span>`
              : '—'
          }</td>
          <td>${escapeHtml(safeDash(printAssignedStaff(issue) || ''))}</td>
          <td>${escapeHtml(note ? truncateText(note, 120) : '—')}</td>
          <td>${escapeHtml(safeDash(verifier || ''))}</td>
        </tr>`;
      })
      .join('');
    accountabilityHtml = `<section class="gc-print-section">
      <h2 class="gc-print-h2">Accountability Log</h2>
      <p class="gc-print-note">Top ${escapeHtml(formatInt(topIssues.length))} priority issues, showing assignment, resolution note and verification.</p>
      ${
        topIssues.length
          ? `<table class="gc-print-table gc-print-table--log">
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Title</th>
                  <th scope="col">Location</th>
                  <th scope="col">Status</th>
                  <th scope="col">Assigned Staff</th>
                  <th scope="col">Resolution Note</th>
                  <th scope="col">Verified By</th>
                </tr>
              </thead>
              <tbody>${logRows}</tbody>
            </table>`
          : '<p class="gc-print-empty">No issues are available for the accountability log.</p>'
      }
    </section>`;
  }

  const requesterHtml = generatedName
    ? `<div><dt>Requested by</dt><dd>${escapeHtml(generatedName)}${
        generatedRole ? ` <span class="gc-print-muted">(${escapeHtml(generatedRole)})</span>` : ''
      }</dd></div>`
    : '';

  return `<article class="gc-print-doc gc-print-audit">
    <header class="gc-print-header">
      <p class="gc-print-kicker">Green Campus · Campus Operations</p>
      <h1 class="gc-print-title">Green Campus — Sustainability &amp; Accountability Audit Report</h1>
      <dl class="gc-print-meta">
        <div><dt>Generated</dt><dd>${escapeHtml(generatedAt)}</dd></div>
        ${requesterHtml}
      </dl>
    </header>

    <section class="gc-print-section">
      <h2 class="gc-print-h2">Executive Summary</h2>
      <div class="gc-print-kpis">${kpiHtml}</div>
    </section>

    <section class="gc-print-section">
      <h2 class="gc-print-h2">Estimated Impact</h2>
      <p class="gc-print-note">Illustrative savings estimated from resolved issues.</p>
      <div class="gc-print-impact">
        <div class="gc-print-impact__card">
          <p class="gc-print-impact__value">${escapeHtml(formatNumber(data.impact.water, 1))} <span>L/day</span></p>
          <p class="gc-print-impact__label">Water saved per day</p>
        </div>
        <div class="gc-print-impact__card">
          <p class="gc-print-impact__value">${escapeHtml(formatNumber(data.impact.energy, 1))} <span>kWh/day</span></p>
          <p class="gc-print-impact__label">Energy saved per day</p>
        </div>
        <div class="gc-print-impact__card">
          <p class="gc-print-impact__value">${escapeHtml(formatInt(data.impact.waste))} <span>issues</span></p>
          <p class="gc-print-impact__label">Waste issues resolved</p>
        </div>
      </div>
      ${assumptionsHtml}
    </section>

    <section class="gc-print-section">
      <h2 class="gc-print-h2">Category Breakdown</h2>
      <table class="gc-print-table">
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" class="num">Total</th>
            <th scope="col" class="num">Pending</th>
            <th scope="col" class="num">In Progress</th>
            <th scope="col" class="num">Awaiting Verification</th>
            <th scope="col" class="num">Resolved</th>
          </tr>
        </thead>
        <tbody>${categoryRowsHtml}</tbody>
        <tfoot>
          <tr>
            <td>All categories</td>
            <td class="num">${escapeHtml(formatInt(totals.total))}</td>
            <td class="num">${escapeHtml(formatInt(totals.pending))}</td>
            <td class="num">${escapeHtml(formatInt(totals.in_progress))}</td>
            <td class="num">${escapeHtml(formatInt(totals.awaiting_verification))}</td>
            <td class="num">${escapeHtml(formatInt(totals.resolved))}</td>
          </tr>
        </tfoot>
      </table>
    </section>

    <section class="gc-print-section">
      <h2 class="gc-print-h2">Campus Location Hotspots</h2>
      <p class="gc-print-note">Locations with 3 or more open issues are flagged as hotspots.</p>
      <table class="gc-print-table">
        <thead>
          <tr>
            <th scope="col">Location</th>
            <th scope="col" class="num">Total Issues</th>
            <th scope="col" class="num">Open Issues</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>${locationRowsHtml}</tbody>
      </table>
    </section>

    <section class="gc-print-section">
      <h2 class="gc-print-h2">Key Insights</h2>
      ${insightsHtml}
    </section>

    ${accountabilityHtml}

    <section class="gc-print-signoff">
      <div class="gc-print-signoff__item">
        <p class="gc-print-signoff__label">Prepared by</p>
        <div class="gc-print-signoff__line"></div>
        <p class="gc-print-signoff__hint">${
          generatedName
            ? escapeHtml(generatedRole ? `${generatedName} · ${generatedRole}` : generatedName)
            : 'Name &amp; signature'
        }</p>
      </div>
      <div class="gc-print-signoff__item">
        <p class="gc-print-signoff__label">Verified by / Sustainability Officer</p>
        <div class="gc-print-signoff__line"></div>
        <p class="gc-print-signoff__hint">Name &amp; signature</p>
      </div>
      <div class="gc-print-signoff__item">
        <p class="gc-print-signoff__label">Date</p>
        <div class="gc-print-signoff__line"></div>
        <p class="gc-print-signoff__hint">DD / MM / YYYY</p>
      </div>
    </section>
  </article>`;
}

// -------------------------------------------------- issue receipt HTML
function sdgLabel(raw) {
  const numeric = Number(raw);
  const goal = Number.isInteger(numeric) ? sdgById.get(numeric) : null;
  return goal ? `SDG ${goal.id} · ${goal.shortName}` : `SDG ${String(raw)}`;
}

/**
 * Build a single-issue Verification Receipt HTML fragment.
 */
export function buildIssueReceiptHtml(issue) {
  const src = issue && typeof issue === 'object' ? issue : {};
  const id = safeDash(src.id);
  const title = typeof src.title === 'string' && src.title.trim() ? src.title.trim() : 'Untitled issue';
  const status = typeof src.status === 'string' ? src.status : '';
  const priority = typeof src.priority === 'string' ? src.priority : '';
  const overdue = src.overdue === true;
  const locationName =
    (typeof src.location_name === 'string' && src.location_name.trim()) ||
    (typeof src.location_id === 'string' && src.location_id.trim()) ||
    'Unknown location';
  const locationDetail =
    typeof src.location_detail === 'string' ? src.location_detail.trim() : '';
  const sdgs = Array.isArray(src.sdgs) ? src.sdgs.filter((s) => s !== null && s !== undefined && s !== '') : [];
  const sdgHtml = sdgs.length
    ? sdgs.map((sdg) => escapeHtml(sdgLabel(sdg))).join(' · ')
    : '—';

  const reporter =
    src.reporter && typeof src.reporter === 'object' ? src.reporter : null;
  const reporterName = personName(reporter) || 'Campus user';
  const reporterRoleRaw = reporter && typeof reporter.role === 'string' ? reporter.role.trim() : '';
  const reporterRole = reporterRoleRaw ? ROLE_LABELS[reporterRoleRaw] || reporterRoleRaw : '';

  const assigned = src.assigned_to && typeof src.assigned_to === 'object' ? src.assigned_to : null;
  const assignedName = assigned ? personName(assigned) || 'Staff member' : '';
  const assignedDept = assigned ? departmentLabel(assigned.department) : '';
  const assignedText = assignedName
    ? assignedDept
      ? `${assignedName} · ${assignedDept}`
      : assignedName
    : 'Unassigned';

  const resolutionNote =
    typeof src.resolution_note === 'string' ? src.resolution_note.trim() : '';
  const verifierName = personName(src.verified_by);
  const submittedAt = src.submitted_at ? formatDateTime(src.submitted_at) : '';
  const resolvedAt = src.resolved_at ? formatDateTime(src.resolved_at) : '';
  const createdAt = formatDateTime(src.created_at);
  const updatedAt = formatDateTime(src.updated_at);
  const description = typeof src.description === 'string' ? src.description.trim() : '';

  const photo =
    typeof src.photo === 'string' && PHOTO_DATA_URL_RE.test(src.photo) ? src.photo : null;
  const resolutionPhoto =
    typeof src.resolution_photo === 'string' && PHOTO_DATA_URL_RE.test(src.resolution_photo)
      ? src.resolution_photo
      : null;

  const photosHtml =
    photo || resolutionPhoto
      ? `<section class="gc-print-section">
          <h2 class="gc-print-h2">Photo Evidence</h2>
          <div class="gc-print-photos${photo && resolutionPhoto ? '' : ' gc-print-photos--single'}">
            ${
              photo
                ? `<figure class="gc-print-photo">
                    <img src="${escapeHtml(photo)}" alt="Before photo for issue ${escapeHtml(id)}" />
                    <figcaption>Before — reported issue</figcaption>
                  </figure>`
                : ''
            }
            ${
              resolutionPhoto
                ? `<figure class="gc-print-photo">
                    <img src="${escapeHtml(resolutionPhoto)}" alt="After photo, resolution proof for issue ${escapeHtml(id)}" />
                    <figcaption>After — resolution proof</figcaption>
                  </figure>`
                : ''
            }
          </div>
        </section>`
      : '';

  const history = Array.isArray(src.history)
    ? src.history.filter((entry) => entry && typeof entry === 'object')
    : [];
  const historyHtml = history.length
    ? `<ol class="gc-print-timeline">
        ${history
          .map((entry) => {
            const note = typeof entry.note === 'string' ? entry.note.trim() : '';
            const by = personName(entry.by_name) || 'Campus team';
            return `<li class="gc-print-timeline__item">
              <span class="gc-print-timeline__dot" aria-hidden="true"></span>
              <div class="gc-print-timeline__body">
                <div class="gc-print-timeline__head">
                  ${printStatusPill(entry.status)}
                  <span class="gc-print-timeline__time">${escapeHtml(formatDateTime(entry.at))}</span>
                </div>
                ${note ? `<p class="gc-print-timeline__note">${escapeHtml(note)}</p>` : ''}
                <p class="gc-print-timeline__by">by ${escapeHtml(by)}</p>
              </div>
            </li>`;
          })
          .join('')}
      </ol>`
    : '<p class="gc-print-empty">No history entries yet.</p>';

  return `<article class="gc-print-doc gc-print-receipt">
    <header class="gc-print-header">
      <p class="gc-print-kicker">Green Campus · Verification Receipt</p>
      <h1 class="gc-print-title">Issue Verification Receipt</h1>
      <dl class="gc-print-meta">
        <div><dt>Issue ID</dt><dd>#${escapeHtml(id)}</dd></div>
        <div><dt>Generated</dt><dd>${escapeHtml(formatDateTime(new Date()))}</dd></div>
      </dl>
    </header>

    <section class="gc-print-section">
      <div class="gc-print-receipt-top">
        <div class="gc-print-receipt-top__text">
          <p class="gc-print-label">Title</p>
          <h2 class="gc-print-receipt-title">${escapeHtml(title)}</h2>
        </div>
        <div class="gc-print-pills">
          ${printStatusPill(status)}
          ${printPriorityPill(priority)}
          ${overdue ? printOverduePill() : ''}
        </div>
      </div>
      <dl class="gc-print-facts">
        <div>
          <dt>Location</dt>
          <dd>${escapeHtml(locationName)}${
            locationDetail ? ` <span class="gc-print-muted">· ${escapeHtml(locationDetail)}</span>` : ''
          }</dd>
        </div>
        <div>
          <dt>SDGs</dt>
          <dd>${sdgHtml}</dd>
        </div>
        <div>
          <dt>Reporter</dt>
          <dd>${escapeHtml(reporterName)}${
            reporterRole ? ` <span class="gc-print-muted">(${escapeHtml(reporterRole)})</span>` : ''
          }</dd>
        </div>
        <div>
          <dt>Assigned Staff</dt>
          <dd>${escapeHtml(assignedText)}</dd>
        </div>
        <div>
          <dt>Reported</dt>
          <dd>${escapeHtml(createdAt)}</dd>
        </div>
        <div>
          <dt>Last Updated</dt>
          <dd>${escapeHtml(updatedAt)}</dd>
        </div>
      </dl>
    </section>

    ${
      description
        ? `<section class="gc-print-section">
            <h2 class="gc-print-h2">Description</h2>
            <p class="gc-print-body">${escapeHtml(description)}</p>
          </section>`
        : ''
    }

    <section class="gc-print-section">
      <h2 class="gc-print-h2">Resolution &amp; Verification</h2>
      <dl class="gc-print-facts">
        <div class="gc-print-fact--wide">
          <dt>Resolution Note</dt>
          <dd>${escapeHtml(resolutionNote || 'No resolution note provided.')}</dd>
        </div>
        <div>
          <dt>Verified By</dt>
          <dd>${
            verifierName
              ? `${escapeHtml(verifierName)}${resolvedAt ? ` <span class="gc-print-muted">· ${escapeHtml(resolvedAt)}</span>` : ''}`
              : 'Not yet verified'
          }</dd>
        </div>
        <div>
          <dt>Submitted for Verification</dt>
          <dd>${escapeHtml(submittedAt || '—')}</dd>
        </div>
      </dl>
    </section>

    ${photosHtml}

    <section class="gc-print-section">
      <h2 class="gc-print-h2">History Timeline</h2>
      ${historyHtml}
    </section>

    <footer class="gc-print-receipt-footer">
      <span>Green Campus accountability record</span>
      <span>Issue #${escapeHtml(id)} · ${escapeHtml(formatDateTime(new Date()))}</span>
    </footer>
  </article>`;
}
