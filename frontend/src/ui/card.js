import { getAnalyticsSummary } from '../api/client.js';
import { projectSDGs, sdgById } from '../data/sdgs.js';
import { onLangChange, pillarLabel, t } from '../i18n/index.js';
import { escapeHtml } from '../utils/escape.js';

// Earthy Paper & Pine accents for the ivory SDG detail card (3D globe colors stay in data/sdgs.js).
const CARD_GROUP_COLORS = Object.freeze({
  Biosphere: '#2B6B46',
  Society: '#B85A3A',
  Economy: '#A66E18',
  Partnership: '#2C5F78',
});

// Badge tiles carry white icons/numerals, so ochre uses a deeper accessible tone (>= 4.5:1).
const CARD_BADGE_COLORS = Object.freeze({
  Biosphere: '#2B6B46',
  Society: '#B85A3A',
  Economy: '#8A5A12',
  Partnership: '#2C5F78',
});

// ------------------------------------------------- live SDG stats cache
// Public /analytics/summary is refreshed on globe init, card render and when
// returning to the Globe view. Any failure clears and hides the slot silently.
const LIVE_SDG_IDS = [6, 7, 11, 12, 13];

let liveSdgStats = null; // Map<number, { total, resolved }> | null
let liveStatsPromise = null;

function parseSdgStats(summary) {
  if (!summary || typeof summary !== 'object' || !Array.isArray(summary.by_sdg)) {
    throw new Error('Invalid analytics summary');
  }
  const map = new Map();
  for (const id of LIVE_SDG_IDS) map.set(id, { total: 0, resolved: 0 });
  for (const entry of summary.by_sdg) {
    if (!entry || typeof entry !== 'object') continue;
    const id = Number(entry.sdg);
    if (!Number.isInteger(id) || !map.has(id)) continue;
    const totalNumber = Number(entry.total);
    const resolvedNumber = Number(entry.resolved);
    const total = Number.isFinite(totalNumber) ? Math.max(0, Math.trunc(totalNumber)) : 0;
    const resolved = Number.isFinite(resolvedNumber)
      ? Math.min(total, Math.max(0, Math.trunc(resolvedNumber)))
      : 0;
    map.set(id, { total, resolved });
  }
  return map;
}

/** Fill the currently rendered SDG card slot from the in-memory cache. */
export function populateLiveSdgStats() {
  const slot = document.querySelector('#sdg-live-stats[data-live-stats="sdg"]');
  if (!slot) return;
  if (!liveSdgStats) {
    slot.innerHTML = '';
    slot.hidden = true;
    return;
  }
  const sdgId = Number(slot.dataset.sdgId);
  const stat = Number.isInteger(sdgId) ? liveSdgStats.get(sdgId) : null;
  if (!stat) {
    slot.innerHTML = '';
    slot.hidden = true;
    return;
  }
  slot.innerHTML = `
    <div class="card-live-stats__row">
      <span>${escapeHtml(t('card.totalReports'))}: <strong>${escapeHtml(stat.total)}</strong> · ${escapeHtml(t('card.resolved'))}: <strong>${escapeHtml(stat.resolved)}</strong></span>
    </div>
  `;
  slot.hidden = false;
}

/** Hide every rendered live-stats slot (used when analytics is unavailable). */
export function hideLiveSdgStats() {
  document
    .querySelectorAll('#sdg-live-stats[data-live-stats="sdg"]')
    .forEach((slot) => {
      slot.innerHTML = '';
      slot.hidden = true;
    });
}

/**
 * Fetch public analytics and cache by_sdg in memory. Never rejects: on any
 * error the cache is cleared and the live-stats slots are hidden silently.
 */
export function refreshLiveSdgStats() {
  if (liveStatsPromise) return liveStatsPromise;
  liveStatsPromise = (async () => {
    try {
      const summary = await getAnalyticsSummary();
      liveSdgStats = parseSdgStats(summary);
      populateLiveSdgStats();
      return liveSdgStats;
    } catch (err) {
      if (err && err.name === 'AbortError') return null;
      liveSdgStats = null;
      hideLiveSdgStats();
      return null;
    } finally {
      liveStatsPromise = null;
    }
  })();
  return liveStatsPromise;
}

function getGoalIconSvg(id) {
  if (id === 6) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8S6 10 6 14.5a6 6 0 0 0 12 0C18 10 12 2.8 12 2.8z"></path></svg>`;
  }
  return `<span>${escapeHtml(id)}</span>`;
}

export function createCardController({
  cardEl,
  getSceneIdForGoal,
  onExploreScene,
  onOpenDashboard,
  onOpenSolution,
  onClose,
}) {
  // onOpenSolution kept as an alias for older callers.
  const openDashboard = onOpenDashboard || onOpenSolution;

  // Remember what is currently shown so a language switch can re-render it in place.
  let lastShown = null; // { type: 'goal', goal } | { type: 'project' } | null

  function bindCloseButton() {
    const closeBtn = cardEl.querySelector('#card-close-btn');
    if (closeBtn && onClose) {
      closeBtn.addEventListener('click', () => onClose());
    }
  }

  function bindDashboardButton() {
    const dashboardBtn = cardEl.querySelector('#open-dashboard-btn');
    if (dashboardBtn && openDashboard) {
      dashboardBtn.addEventListener('click', () => openDashboard());
    }
  }

  function renderGoal(goal) {
    const badgeColor = CARD_BADGE_COLORS[goal.group] || CARD_BADGE_COLORS.Biosphere;
    const sceneId = getSceneIdForGoal ? getSceneIdForGoal(goal.id) : null;
    const exploreBtn = sceneId
      ? `<button class="card-action-btn card-action-btn--secondary" id="explore-scene-btn" type="button">${escapeHtml(t('card.exploreScene'))}</button>`
      : '';

    cardEl.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <button class="card-close-btn" id="card-close-btn" type="button" aria-label="${escapeHtml(t('card.close'))}">&times;</button>
      <div class="card-header">
        <div class="card-badge" style="background: ${badgeColor};">
          ${getGoalIconSvg(goal.id)}
        </div>
        <div class="card-title-wrap">
          <div class="card-group">${escapeHtml(pillarLabel(goal.group, goal.group))}</div>
          <h2 class="card-title">SDG ${escapeHtml(goal.id)}: ${escapeHtml(goal.name)}</h2>
        </div>
      </div>
      <div class="card-rows">
        <div>
          <div class="card-row-label">${escapeHtml(t('card.meaning'))}</div>
          <p class="card-row-text">${escapeHtml(goal.meaning)}</p>
        </div>
        <div>
          <div class="card-row-label">${escapeHtml(t('card.impact'))}</div>
          <p class="card-row-text">${escapeHtml(goal.impact)}</p>
        </div>
        <div>
          <div class="card-row-label">${escapeHtml(t('card.action'))}</div>
          <p class="card-row-text">${escapeHtml(goal.action)}</p>
        </div>
      </div>
      <!-- Reserved live-stats slot: F4 fills this from analytics.by_sdg[]. -->
      <div class="card-live-stats" id="sdg-live-stats" data-live-stats="sdg" data-sdg-id="${escapeHtml(goal.id)}" aria-live="polite"></div>
      <div class="card-actions">
        <button class="card-action-btn" id="open-dashboard-btn" type="button">${escapeHtml(t('card.openDashboard'))}</button>
        ${exploreBtn}
      </div>
    `;

    bindCloseButton();
    bindDashboardButton();

    // Fill live stats immediately from cache, or fetch them non-blockingly.
    populateLiveSdgStats();
    if (!liveSdgStats) void refreshLiveSdgStats();

    const exploreEl = cardEl.querySelector('#explore-scene-btn');
    if (exploreEl && sceneId && onExploreScene) {
      exploreEl.addEventListener('click', () => onExploreScene(sceneId, goal));
    }
    cardEl.classList.add('visible');
  }

  function showGoal(goal) {
    lastShown = { type: 'goal', goal };
    renderGoal(goal);
  }

  function renderProject() {
    const itemsHtml = projectSDGs
      .map((id) => {
        const g = sdgById.get(id);
        if (!g) return '';
        const col = CARD_GROUP_COLORS[g.group] || CARD_GROUP_COLORS.Biosphere;
        return `
          <div class="project-item">
            <div class="project-item-title">
              <span class="project-item-dot" style="background: ${col};"></span>
              <span>SDG ${escapeHtml(g.id)}: ${escapeHtml(g.name)}</span>
            </div>
            <p class="project-item-text">${escapeHtml(g.meaning)}</p>
          </div>
        `;
      })
      .join('');

    cardEl.innerHTML = `
      <div class="sheet-handle" aria-hidden="true"></div>
      <button class="card-close-btn" id="card-close-btn" type="button" aria-label="${escapeHtml(t('card.close'))}">&times;</button>
      <div class="card-header">
        <div class="card-badge" style="background: #1E563F;">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 2.5l7.5 3.2v5.8c0 4.9-3.2 8.7-7.5 10-4.3-1.3-7.5-5.1-7.5-10V5.7L12 2.5z"></path>
            <path d="M8.8 12.1l2.2 2.2 4.4-4.4"></path>
          </svg>
        </div>
        <div class="card-title-wrap">
          <div class="card-group">${escapeHtml(t('card.projectFocus'))}</div>
          <h2 class="card-title">${escapeHtml(t('card.ourProject'))}</h2>
        </div>
      </div>
      <div class="project-list">${itemsHtml}</div>
      <div class="card-actions">
        <button class="card-action-btn" id="open-dashboard-btn" type="button">${escapeHtml(t('card.openDashboard'))}</button>
      </div>
    `;

    bindCloseButton();
    bindDashboardButton();
    cardEl.classList.add('visible');
  }

  function showProject() {
    lastShown = { type: 'project' };
    renderProject();
  }

  function hide() {
    lastShown = null;
    cardEl.classList.remove('visible');
  }

  // Re-render the visible card in the new language without reopening it.
  onLangChange(() => {
    if (!lastShown || !cardEl.classList.contains('visible')) return;
    if (lastShown.type === 'goal') renderGoal(lastShown.goal);
    else if (lastShown.type === 'project') renderProject();
  });

  return {
    showGoal,
    showProject,
    hide,
  };
}
