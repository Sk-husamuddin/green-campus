// ==================================================================
// Campus Dashboard view (public): KPIs, inline SVG charts, hotspot
// heatmap, estimated impact and key insights from /analytics/summary.
// ==================================================================
import {
  getAnalyticsSummary,
  getMeta,
  getStoredUser,
  isSignedIn,
  listIssues,
} from '../api/client.js';
import { ICONS } from '../ui/icons.js';
import { escapeHtml, inlineErrorHtml, showToast } from '../utils/escape.js';
import { buildAuditReportHtml, printHtmlDocument } from '../utils/export.js';
import {
  formatHoursValue,
  formatInt,
  formatNumber,
  formatPercent,
  loadMeta,
  safeCount,
  safeNonNegative,
  safeNumber,
} from './shared.js';

const VIEW_ID = 'view-dashboard';
const CHART_COLORS = Object.freeze({
  pending: '#7C7362',
  in_progress: '#2C5F78',
  awaiting_verification: '#A66E18',
  resolved: '#2B6B46',
  reported: '#2C5F78',
  trendResolved: '#2B6B46',
  water: '#2C5F78',
  electricity: '#A66E18',
  waste: '#6E5A49',
  green_space: '#3E6E47',
  other: '#5F6863',
});

const HEATMAP_LEVELS = Object.freeze([
  { background: '#EAE7DE', border: '#D5D0C3' },
  { background: '#CBE0D4', border: '#9EC3AE' },
  { background: '#EEDB9E', border: '#D4B96C' },
  { background: '#D17D60', border: '#B85A3A' },
]);

function normalizeSummary(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const totalsSrc = src.totals && typeof src.totals === 'object' ? src.totals : {};
  const totals = {
    total: safeCount(totalsSrc.total),
    pending: safeCount(totalsSrc.pending),
    in_progress: safeCount(totalsSrc.in_progress),
    awaiting_verification: safeCount(totalsSrc.awaiting_verification),
    resolved: safeCount(totalsSrc.resolved),
    overdue: safeCount(totalsSrc.overdue),
  };

  const rateSource = Number(src.resolution_rate);
  const resolutionRate = Number.isFinite(rateSource)
    ? Math.min(100, Math.max(0, rateSource))
    : 0;

  const avgRaw = src.avg_resolution_hours;
  const avgHours =
    avgRaw === null || avgRaw === undefined || avgRaw === ''
      ? null
      : Number.isFinite(Number(avgRaw)) && Number(avgRaw) >= 0
        ? Number(avgRaw)
        : null;

  const byCategory = Array.isArray(src.by_category) ? src.by_category : [];
  const byLocation = Array.isArray(src.by_location)
    ? src.by_location
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          location_id: item.location_id === null || item.location_id === undefined ? '' : String(item.location_id),
          location_name: typeof item.location_name === 'string' ? item.location_name : '',
          total: safeCount(item.total),
          open: safeCount(item.open),
        }))
    : [];

  const trendRaw = Array.isArray(src.trend) ? src.trend : [];
  const trend = trendRaw
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      date: typeof item.date === 'string' ? item.date : '',
      reported: safeCount(item.reported),
      resolved: safeCount(item.resolved),
    }))
    .slice(-7);

  const impactSrc = src.impact && typeof src.impact === 'object' ? src.impact : {};
  const impact = {
    water_litres_per_day: safeNonNegative(impactSrc.water_litres_per_day),
    energy_kwh_per_day: safeNonNegative(impactSrc.energy_kwh_per_day),
    waste_resolved_count: safeCount(impactSrc.waste_resolved_count),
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
    trend,
    impact,
    insights,
  };
}

function svgLegendHtml(items) {
  return `<div class="chart-legend">
    ${items
      .map(
        (item) =>
          `<span class="chart-legend__item"><span class="chart-legend__swatch" style="background: ${item.color};" aria-hidden="true"></span>${escapeHtml(item.label)}</span>`
      )
      .join('')}
  </div>`;
}

function buildCategoryBarChart(meta, byCategory) {
  const catMap = new Map();
  for (const item of Array.isArray(byCategory) ? byCategory : []) {
    if (!item || typeof item !== 'object') continue;
    catMap.set(String(item.category ?? ''), item);
  }
  const categories = Array.isArray(meta?.categories) ? meta.categories : [];
  const rows = categories.map((cat) => {
    const entry = catMap.get(String(cat.id)) || {};
    const pending = safeCount(entry.pending);
    const inProgress = safeCount(entry.in_progress);
    const awaiting = safeCount(entry.awaiting_verification);
    const resolved = safeCount(entry.resolved);
    return {
      id: String(cat.id),
      label: cat.label || String(cat.id),
      pending,
      in_progress: inProgress,
      awaiting_verification: awaiting,
      resolved,
      total: pending + inProgress + awaiting + resolved,
    };
  });

  const maxTotal = Math.max(1, ...rows.map((row) => row.total));
  const width = 560;
  const labelWidth = 112;
  const rightPad = 42;
  const top = 8;
  const rowHeight = 44;
  const barHeight = 16;
  const trackWidth = Math.max(40, width - labelWidth - rightPad);
  const height = top + rows.length * rowHeight + 4;

  const bars = rows
    .map((row, index) => {
      const barY = top + index * rowHeight + (rowHeight - barHeight) / 2;
      const centerY = barY + barHeight / 2 + 4;
      const segments = [
        { key: 'pending', count: row.pending, color: CHART_COLORS.pending },
        { key: 'in_progress', count: row.in_progress, color: CHART_COLORS.in_progress },
        {
          key: 'awaiting_verification',
          count: row.awaiting_verification,
          color: CHART_COLORS.awaiting_verification,
        },
        { key: 'resolved', count: row.resolved, color: CHART_COLORS.resolved },
      ];
      let cursor = labelWidth;
      let rects = '';
      for (const seg of segments) {
        if (seg.count <= 0) continue;
        const segWidth = (seg.count / maxTotal) * trackWidth;
        if (!Number.isFinite(segWidth) || segWidth <= 0) continue;
        rects += `<rect x="${cursor.toFixed(2)}" y="${barY.toFixed(2)}" width="${segWidth.toFixed(2)}" height="${barHeight}" fill="${seg.color}"><title>${escapeHtml(row.label)} · ${escapeHtml(seg.key.replace('_', ' '))}: ${escapeHtml(seg.count)}</title></rect>`;
        cursor += segWidth;
      }
      return `
        <text x="0" y="${centerY.toFixed(2)}" class="chart-label">${escapeHtml(row.label)}</text>
        <rect x="${labelWidth}" y="${barY.toFixed(2)}" width="${trackWidth}" height="${barHeight}" rx="4" fill="#EAE7DE" />
        ${rects}
        <text x="${width}" y="${centerY.toFixed(2)}" text-anchor="end" class="chart-value">${escapeHtml(formatInt(row.total))}</text>
      `;
    })
    .join('');

  return `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Stacked bar chart of issues by category and status" preserveAspectRatio="xMidYMid meet">
      ${bars}
    </svg>
    ${svgLegendHtml([
      { label: 'Pending', color: CHART_COLORS.pending },
      { label: 'In Progress', color: CHART_COLORS.in_progress },
      { label: 'Awaiting Verification', color: CHART_COLORS.awaiting_verification },
      { label: 'Resolved', color: CHART_COLORS.resolved },
    ])}
  `;
}

function buildStatusDoughnut(totals, meta) {
  const segments = [
    {
      key: 'pending',
      label: meta?.statuses?.find((s) => s.id === 'pending')?.label || 'Pending',
      count: safeCount(totals.pending),
      color: CHART_COLORS.pending,
    },
    {
      key: 'in_progress',
      label: meta?.statuses?.find((s) => s.id === 'in_progress')?.label || 'In Progress',
      count: safeCount(totals.in_progress),
      color: CHART_COLORS.in_progress,
    },
    {
      key: 'awaiting_verification',
      label:
        meta?.statuses?.find((s) => s.id === 'awaiting_verification')?.label ||
        'Awaiting Verification',
      count: safeCount(totals.awaiting_verification),
      color: CHART_COLORS.awaiting_verification,
    },
    {
      key: 'resolved',
      label: meta?.statuses?.find((s) => s.id === 'resolved')?.label || 'Resolved',
      count: safeCount(totals.resolved),
      color: CHART_COLORS.resolved,
    },
  ];
  const sum = segments.reduce((acc, seg) => acc + seg.count, 0);
  const centerTotal = safeCount(totals.total) || sum;
  const cx = 70;
  const cy = 70;
  const radius = 48;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  let arcs = '';
  if (sum > 0) {
    for (const seg of segments) {
      if (seg.count <= 0) continue;
      const dash = (seg.count / sum) * circumference;
      const gap = Math.max(0, circumference - dash);
      arcs += `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${seg.color}" stroke-width="16" stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${escapeHtml(seg.label)}: ${escapeHtml(seg.count)}</title></circle>`;
      offset += dash;
    }
  }

  return `
    <div class="doughnut-wrap">
      <svg class="chart-svg doughnut-svg" viewBox="0 0 140 140" role="img" aria-label="Issue status doughnut chart. Total ${escapeHtml(centerTotal)} issues." preserveAspectRatio="xMidYMid meet">
        <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#EAE7DE" stroke-width="16" />
        ${arcs}
        <text x="${cx}" y="${cy + 2}" text-anchor="middle" class="doughnut-total">${escapeHtml(formatInt(centerTotal))}</text>
        <text x="${cx}" y="${cy + 20}" text-anchor="middle" class="doughnut-caption">Total</text>
      </svg>
      <ul class="status-legend">
        ${segments
          .map(
            (seg) => `<li class="status-legend__item">
              <span class="status-legend__dot" style="background: ${seg.color};" aria-hidden="true"></span>
              <span class="status-legend__label">${escapeHtml(seg.label)}</span>
              <strong class="status-legend__count">${escapeHtml(formatInt(seg.count))}</strong>
            </li>`
          )
          .join('')}
      </ul>
    </div>
  `;
}

function formatUtcShortDate(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '—';
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return raw;
  try {
    return new Intl.DateTimeFormat('en', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  } catch {
    return raw.slice(0, 10);
  }
}

function buildTrendChart(trend) {
  const points = Array.isArray(trend) ? trend.slice(-7) : [];
  if (points.length === 0) {
    return `<p class="chart-empty">No trend data is available for the last 7 days.</p>`;
  }

  const width = 640;
  const height = 236;
  const left = 46;
  const right = 18;
  const top = 18;
  const bottom = 42;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const values = points.flatMap((point) => [point.reported, point.resolved]);
  const rawMax = Math.max(0, ...values);
  const maxValue = rawMax <= 4 ? Math.max(1, rawMax) : Math.ceil(rawMax / 4) * 4;
  const gridCount = maxValue <= 4 ? Math.max(1, maxValue) : 4;

  const xAt = (index) => {
    if (points.length === 1) return left + plotWidth / 2;
    return left + (plotWidth * index) / (points.length - 1);
  };
  const yAt = (value) => top + plotHeight - (safeCount(value) / maxValue) * plotHeight;

  let grid = '';
  for (let i = 0; i <= gridCount; i += 1) {
    const tickValue = (maxValue / gridCount) * i;
    const y = yAt(tickValue);
    grid += `<line x1="${left}" y1="${y.toFixed(2)}" x2="${width - right}" y2="${y.toFixed(2)}" stroke="#E2DDD0" stroke-width="1" />`;
    grid += `<text x="${left - 8}" y="${(y + 4).toFixed(2)}" text-anchor="end" class="chart-axis-text">${escapeHtml(formatNumber(tickValue, 1))}</text>`;
  }

  const reportedPoints = points.map((p, i) => `${xAt(i).toFixed(2)},${yAt(p.reported).toFixed(2)}`).join(' ');
  const resolvedPoints = points.map((p, i) => `${xAt(i).toFixed(2)},${yAt(p.resolved).toFixed(2)}`).join(' ');

  const xLabels = points
    .map(
      (point, i) =>
        `<text x="${xAt(i).toFixed(2)}" y="${(height - 16).toFixed(2)}" text-anchor="middle" class="chart-axis-text">${escapeHtml(formatUtcShortDate(point.date))}</text>`
    )
    .join('');

  const reportedDots = points
    .map(
      (point, i) =>
        `<circle cx="${xAt(i).toFixed(2)}" cy="${yAt(point.reported).toFixed(2)}" r="3.2" fill="${CHART_COLORS.reported}" stroke="#FFFFFF" stroke-width="1.5"><title>${escapeHtml(formatUtcShortDate(point.date))} · Reported: ${escapeHtml(point.reported)}</title></circle>`
    )
    .join('');
  const resolvedDots = points
    .map(
      (point, i) =>
        `<circle cx="${xAt(i).toFixed(2)}" cy="${yAt(point.resolved).toFixed(2)}" r="3.2" fill="${CHART_COLORS.trendResolved}" stroke="#FFFFFF" stroke-width="1.5"><title>${escapeHtml(formatUtcShortDate(point.date))} · Resolved: ${escapeHtml(point.resolved)}</title></circle>`
    )
    .join('');

  return `
    <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Seven day trend of reported versus resolved issues in UTC" preserveAspectRatio="xMidYMid meet">
      ${grid}
      <polyline points="${reportedPoints}" fill="none" stroke="${CHART_COLORS.reported}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      <polyline points="${resolvedPoints}" fill="none" stroke="${CHART_COLORS.trendResolved}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      ${reportedDots}
      ${resolvedDots}
      ${xLabels}
    </svg>
    ${svgLegendHtml([
      { label: 'Reported', color: CHART_COLORS.reported },
      { label: 'Resolved', color: CHART_COLORS.trendResolved },
    ])}
  `;
}

function buildHeatmap(meta, byLocation) {
  const locations = Array.isArray(meta?.locations) ? meta.locations : [];
  if (locations.length === 0) {
    return `<p class="chart-empty">Location data is unavailable right now.</p>`;
  }
  const statMap = new Map();
  for (const item of byLocation) {
    statMap.set(String(item.location_id), item);
  }

  const positionMap = new Map();
  for (const loc of locations) {
    const row = Number(loc.row);
    const col = Number(loc.col);
    if (Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < 3 && col >= 0 && col < 4) {
      positionMap.set(`${row},${col}`, loc);
    }
  }

  let cells = '';
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      const loc = positionMap.get(`${row},${col}`);
      const gridStyle = `grid-row: ${row + 1}; grid-column: ${col + 1};`;
      if (!loc) {
        cells += `<div class="heat-cell heat-cell--empty" style="${gridStyle}" aria-hidden="true"></div>`;
        continue;
      }
      const stat = statMap.get(String(loc.id));
      const open = safeCount(stat?.open);
      const total = safeCount(stat?.total);
      const level = open <= 0 ? 0 : Math.min(3, open);
      const tone = HEATMAP_LEVELS[level];
      const label = loc.name || stat?.location_name || loc.id;
      const href = `#/issues?location_id=${encodeURIComponent(String(loc.id))}`;
      cells += `<a class="heat-cell${level >= 3 ? ' heat-cell--hot' : ''}" style="${gridStyle} background: ${tone.background}; border-color: ${tone.border};"
        href="${escapeHtml(href)}"
        aria-label="${escapeHtml(`${label}: ${open} open of ${total} total issues. View issues at this location.`)}">
        <span class="heat-cell__name">${escapeHtml(label)}</span>
        <span class="heat-cell__count"><strong>${escapeHtml(formatInt(open))}</strong><span>open</span></span>
      </a>`;
    }
  }

  return `
    <div class="heatmap-grid" role="group" aria-label="Campus hotspot heatmap, 4 columns by 3 rows">${cells}</div>
    <div class="heatmap-legend">
      <span class="heatmap-legend__label">Fewer open issues</span>
      <span class="heatmap-legend__scale" aria-hidden="true"></span>
      <span class="heatmap-legend__label">More open issues</span>
    </div>
  `;
}

function pageHeaderHtml() {
  return `
    <header class="page-head">
      <div class="page-head__text">
        <p class="page-eyebrow">Campus overview</p>
        <h1 class="page-heading">Dashboard</h1>
        <p class="page-lede">Live campus issue totals, resolution progress, hotspot map and estimated sustainability impact.</p>
      </div>
      <div class="page-actions">
        <button type="button" class="gc-btn gc-btn--secondary" data-action="download-audit-pdf">${ICONS.download}<span data-pdf-label>Download Audit PDF</span></button>
        <a class="gc-btn gc-btn--primary" href="#/report">${ICONS.report}<span>Report an issue</span></a>
        <a class="gc-btn gc-btn--secondary" href="#/suggestions">${ICONS.suggestions}<span>Suggestions</span></a>
      </div>
    </header>
  `;
}

function renderLoading(root) {
  root.setAttribute('aria-busy', 'true');
  root.innerHTML = `
    <div class="page dash-page">
      ${pageHeaderHtml()}
      <div class="dash-skeleton" aria-label="Loading dashboard data">
        <div class="dash-kpis">
          ${Array.from({ length: 5 })
            .map(
              () => `<div class="glass-card kpi-card kpi-card--skeleton">
                <span class="skeleton skeleton-line" style="width: 46%;"></span>
                <span class="skeleton skeleton-value"></span>
                <span class="skeleton skeleton-line" style="width: 62%;"></span>
              </div>`
            )
            .join('')}
        </div>
        <div class="dash-charts">
          <div class="glass-card dash-card chart-card">
            <span class="skeleton skeleton-line" style="width: 32%;"></span>
            <span class="skeleton skeleton-chart"></span>
          </div>
          <div class="glass-card dash-card chart-card">
            <span class="skeleton skeleton-line" style="width: 32%;"></span>
            <span class="skeleton skeleton-chart"></span>
          </div>
          <div class="glass-card dash-card chart-card dash-chart-card--wide">
            <span class="skeleton skeleton-line" style="width: 26%;"></span>
            <span class="skeleton skeleton-chart"></span>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderError(root, error) {
  root.setAttribute('aria-busy', 'false');
  const message = inlineErrorHtml(error, {
    error: 'load_failed',
    detail: 'Unable to load dashboard data. Please try again.',
  });
  root.innerHTML = `
    <div class="page dash-page">
      ${pageHeaderHtml()}
      <section class="glass-card state-card" aria-label="Dashboard error">
        ${message}
        <button type="button" class="gc-btn gc-btn--primary" data-action="retry">${ICONS.alert}<span>Retry</span></button>
      </section>
    </div>
  `;
}

function renderDashboard(root, meta, data) {
  root.setAttribute('aria-busy', 'false');
  const { totals, resolution_rate: rate, avg_resolution_hours: avgHours } = data;
  const overdueHot = totals.overdue > 0;
  const isEmpty = totals.total === 0;

  const kpis = [
    { key: 'total', label: 'Total', value: totals.total, hint: 'All reported issues' },
    { key: 'pending', label: 'Pending', value: totals.pending, hint: 'Awaiting triage' },
    { key: 'in_progress', label: 'In Progress', value: totals.in_progress, hint: 'Being worked on' },
    { key: 'resolved', label: 'Resolved', value: totals.resolved, hint: 'Closed successfully' },
    {
      key: 'overdue',
      label: 'Overdue',
      value: totals.overdue,
      hint: overdueHot ? 'Needs attention' : 'None overdue',
    },
  ];

  const kpiHtml = kpis
    .map((item) => {
      const hot = item.key === 'overdue' && overdueHot;
      return `<article class="glass-card kpi-card${hot ? ' kpi-card--overdue' : ''}${item.key === 'overdue' ? ' kpi-card--overdue-slot' : ''}">
        <p class="kpi-card__label">${escapeHtml(item.label)}</p>
        <p class="kpi-card__value">${escapeHtml(formatInt(item.value))}</p>
        <p class="kpi-card__hint">${escapeHtml(item.hint)}</p>
      </article>`;
    })
    .join('');

  const emptyHtml = isEmpty
    ? `<section class="glass-card dash-empty" aria-live="polite">
        <span class="dash-empty__icon" aria-hidden="true">${ICONS.info}</span>
        <div class="dash-empty__text">
          <h2>No campus issues reported yet</h2>
          <p>Once students and faculty start reporting issues, live charts, hotspots and insights will appear here.</p>
        </div>
        <a class="gc-btn gc-btn--primary gc-btn--sm" href="#/report">${ICONS.report}<span>Report the first issue</span></a>
      </section>`
    : '';

  const assumptionsHtml = data.impact.assumptions.length
    ? `<ul class="impact-assumptions">
        ${data.impact.assumptions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>`
    : '';

  const insightsHtml = data.insights.length
    ? `<ul class="insights-list">
        ${data.insights.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>`
    : `<p class="chart-empty">No insights are available yet.</p>`;

  root.innerHTML = `
    <div class="page dash-page">
      ${pageHeaderHtml()}

      <section class="dash-kpis" aria-label="Issue totals">
        ${kpiHtml}
      </section>

      <div class="dash-chips" aria-label="Resolution metrics">
        <span class="metric-chip"><span class="metric-chip__label">Resolution rate</span><strong class="metric-chip__value">${escapeHtml(formatPercent(rate))}</strong></span>
        <span class="metric-chip"><span class="metric-chip__label">Avg resolution</span><strong class="metric-chip__value">${escapeHtml(formatHoursValue(avgHours))}</strong></span>
        <span class="metric-chip metric-chip--awaiting"><span class="metric-chip__label">Awaiting verification</span><strong class="metric-chip__value">${escapeHtml(formatInt(totals.awaiting_verification))}</strong></span>
      </div>

      ${emptyHtml}

      <section class="dash-charts" aria-label="Issue charts">
        <article class="glass-card dash-card chart-card">
          <header class="dash-card__head">
            <div>
              <h2 class="dash-card__title">Issues by category</h2>
              <p class="dash-card__subtitle">Status breakdown across all five categories</p>
            </div>
          </header>
          <div class="chart-body">${buildCategoryBarChart(meta, data.by_category)}</div>
        </article>

        <article class="glass-card dash-card chart-card">
          <header class="dash-card__head">
            <div>
              <h2 class="dash-card__title">Status mix</h2>
              <p class="dash-card__subtitle">Share of issues by current status</p>
            </div>
          </header>
          <div class="chart-body">${buildStatusDoughnut(totals, meta)}</div>
        </article>

        <article class="glass-card dash-card chart-card dash-chart-card--wide">
          <header class="dash-card__head">
            <div>
              <h2 class="dash-card__title">7-day trend</h2>
              <p class="dash-card__subtitle">Reported vs resolved issues (UTC dates)</p>
            </div>
          </header>
          <div class="chart-body">${buildTrendChart(data.trend)}</div>
        </article>
      </section>

      <div class="dash-lower">
        <section class="glass-card dash-card heatmap-card" aria-labelledby="heatmap-title">
          <header class="dash-card__head">
            <div>
              <h2 class="dash-card__title" id="heatmap-title">Campus Hotspot Heatmap</h2>
              <p class="dash-card__subtitle">Open issues by location. Select a block to view its issues.</p>
            </div>
          </header>
          ${buildHeatmap(meta, data.by_location)}
        </section>

        <section class="glass-card dash-card impact-card" aria-labelledby="impact-title">
          <header class="dash-card__head">
            <div>
              <div class="dash-card__eyebrow-row">
                <h2 class="dash-card__title" id="impact-title">Estimated Impact</h2>
                <span class="estimated-badge">Estimated</span>
              </div>
              <p class="dash-card__subtitle">Illustrative savings linked to resolved issues</p>
            </div>
          </header>
          <div class="impact-grid">
            <div class="impact-stat">
              <p class="impact-stat__value">${escapeHtml(formatNumber(data.impact.water_litres_per_day, 1))}<span>L/day</span></p>
              <p class="impact-stat__label">Water saved per day</p>
            </div>
            <div class="impact-stat">
              <p class="impact-stat__value">${escapeHtml(formatNumber(data.impact.energy_kwh_per_day, 1))}<span>kWh/day</span></p>
              <p class="impact-stat__label">Energy saved per day</p>
            </div>
            <div class="impact-stat">
              <p class="impact-stat__value">${escapeHtml(formatInt(data.impact.waste_resolved_count))}<span>issues</span></p>
              <p class="impact-stat__label">Waste issues resolved</p>
            </div>
          </div>
          ${assumptionsHtml}
        </section>
      </div>

      <section class="glass-card dash-card insights-card" aria-labelledby="insights-title">
        <header class="dash-card__head">
          <div>
            <h2 class="dash-card__title" id="insights-title">Key Insights</h2>
            <p class="dash-card__subtitle">Automatic observations from current campus data</p>
          </div>
        </header>
        ${insightsHtml}
      </section>
    </div>
  `;
}

export function createDashboardView({ navigate } = {}) {
  const root = document.getElementById(VIEW_ID);
  if (!root) return { onEnter() {}, onLeave() {} };

  let active = false;
  let nav = typeof navigate === 'function' ? navigate : () => {};
  let abortController = null;
  let loadToken = 0;

  async function load() {
    if (!active || !root) return;
    abortController?.abort();
    const controller = new AbortController();
    abortController = controller;
    const token = ++loadToken;
    renderLoading(root);

    try {
      const [summary, meta] = await Promise.all([
        getAnalyticsSummary({ signal: controller.signal }),
        loadMeta({ signal: controller.signal }),
      ]);
      if (!active || token !== loadToken) return;
      const data = normalizeSummary(summary);
      renderDashboard(root, meta, data);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== loadToken) return;
      renderError(root, err);
    }
  }

  function localDateStamp(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  async function handleDownloadAuditPdf(btn) {
    if (!btn || btn.dataset.busy === 'true') return;
    btn.dataset.busy = 'true';
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    const label = btn.querySelector('[data-pdf-label]');
    const previousLabel = label ? label.textContent : 'Download Audit PDF';
    if (label) label.textContent = 'Preparing PDF…';

    try {
      const [summary, meta] = await Promise.all([getAnalyticsSummary(), getMeta()]);
      const user = getStoredUser();
      let issues = [];
      let includeIssuesTable = false;

      if (isSignedIn() && user) {
        try {
          const result = await listIssues({ sort: 'priority', page: 1, page_size: 15 });
          issues = Array.isArray(result?.items)
            ? result.items.filter((item) => item && typeof item === 'object')
            : [];
          includeIssuesTable = issues.length > 0;
        } catch {
          // Signed-in accountability log is optional: still print the public report.
          issues = [];
          includeIssuesTable = false;
        }
      }

      const html = buildAuditReportHtml({
        summary,
        meta,
        issues,
        generatedBy: user ? { name: user.name, role: user.role } : null,
        includeIssuesTable,
      });
      printHtmlDocument(html, `Green Campus Audit Report ${localDateStamp()}`);
    } catch (err) {
      if (!err || err.name !== 'AbortError') {
        const detail =
          err && err.detail
            ? err.detail
            : 'Could not prepare the audit report. Please try again.';
        showToast(detail, { type: 'error', title: 'Report failed' });
      }
    } finally {
      const current = root.querySelector('[data-action="download-audit-pdf"]') || btn;
      if (current) {
        current.dataset.busy = 'false';
        current.disabled = false;
        current.removeAttribute('aria-busy');
        const currentLabel = current.querySelector('[data-pdf-label]');
        if (currentLabel) currentLabel.textContent = previousLabel;
      }
    }
  }

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const auditBtn = target.closest('[data-action="download-audit-pdf"]');
    if (auditBtn) {
      event.preventDefault();
      void handleDownloadAuditPdf(auditBtn);
      return;
    }

    const retry = target.closest('[data-action="retry"]');
    if (retry) {
      event.preventDefault();
      load();
    }
  });

  return {
    onEnter(ctx = {}) {
      active = true;
      if (typeof ctx.navigate === 'function') nav = ctx.navigate;
      void nav;
      load();
    },
    onLeave() {
      active = false;
      loadToken += 1;
      abortController?.abort();
      abortController = null;
    },
  };
}
