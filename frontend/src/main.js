import './style.css';
import {
  createCardController,
  populateLiveSdgStats,
  refreshLiveSdgStats,
} from './ui/card.js';
import { createNavigation } from './ui/navigation.js';
import { createGlobe } from './globe/globe.js';
import { createScenes } from './scenes/index.js';
import { createAmbientAudio } from './audio/ambientAudio.js';
import { createAuthView, restoreSession } from './views/auth.js';
import { createDashboardView } from './views/dashboard.js';
import { createSuggestionsView } from './views/suggestions.js';
import { createReportView } from './views/report.js';
import { createIssuesView } from './views/issues.js';
import { createManageView } from './views/manage.js';
import { createTasksView } from './views/tasks.js';
import { escapeHtml, showToast } from './utils/escape.js';
import { onLangChange, t, translateDom } from './i18n/index.js';
import { initLanguageSwitcher } from './i18n/switcher.js';

let navigation = null;
let pendingSdg = null;
let globe = null;

// One delegated handler powers every language pill in the app.
initLanguageSwitcher();

// Translate static index.html chrome (globe HUD, legend, 3D scene labels, aria labels).
function applyStaticI18n() {
  translateDom(document);
}
applyStaticI18n();

// Ambient audio engine
const audio = createAmbientAudio();

// Register lazy-initialized interactive SDG scenes (waterScene + worldScene)
const sceneRegistry = createScenes({
  onBack: () => navigation?.navigate('globe'),
  audio,
});

const globeContainer = document.getElementById('globe-canvas-container');

// Wire SDG card UI
const card = createCardController({
  cardEl: document.getElementById('globe-card'),
  getSceneIdForGoal: (goalId) => sceneRegistry.getSceneIdForSdg(goalId),
  onExploreScene: (sceneId, goal) => {
    if (!globe) {
      showToast(t('toast.webglDisabled'), {
        type: 'warning',
        title: t('toast.threeDUnavailable'),
      });
      return;
    }
    pendingSdg = goal.id;
    audio.unlock();
    navigation?.navigate(sceneId);
  },
  onOpenDashboard: () => {
    if (globe) {
      try {
        globe.resetView();
      } catch (err) {
        handleGlobeFailure(err);
      }
    } else {
      card.hide();
    }
    navigation?.navigate('dashboard');
  },
  onClose: () => {
    if (globe) {
      try {
        globe.resetView();
      } catch (err) {
        handleGlobeFailure(err);
      }
    } else {
      card.hide();
    }
  },
});

// Mount the interactive 3D orbital globe directly in #globe-canvas-container.
// If WebGL truly fails, leave the shell intact with one subtle message + Retry.
function showGlobeUnavailable() {
  globe = null;
  if (!globeContainer) return;
  globeContainer.innerHTML = `
    <div class="globe-unavailable" role="status">
      <p class="globe-unavailable__text" data-i18n="globe.unavailable">${escapeHtml(t('globe.unavailable'))}</p>
      <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm" data-globe-retry data-i18n="common.retry">${escapeHtml(t('common.retry'))}</button>
    </div>
  `;
  globeContainer.querySelector('[data-globe-retry]')?.addEventListener('click', retryGlobe);
}

function mountGlobe() {
  if (!globeContainer) return;
  try {
    globe = createGlobe({
      container: globeContainer,
      backBtn: document.getElementById('globe-back-btn'),
      ourProjectBtn: document.getElementById('our-project-btn'),
      legendEl: document.getElementById('globe-legend'),
      card,
    });
    if (!globe) showGlobeUnavailable();
  } catch (err) {
    console.warn('Green Campus: 3D globe unavailable', err);
    showGlobeUnavailable();
  }
}

function retryGlobe() {
  if (!globeContainer) return;
  if (globeContainer.querySelector('.globe-unavailable')) {
    globeContainer.innerHTML = '';
  }
  mountGlobe();
}

function handleGlobeFailure(err) {
  if (err) console.warn('Green Campus: 3D globe unavailable', err);
  showGlobeUnavailable();
}

mountGlobe();

// Populate live SDG stats on globe init (non-blocking, never rejects).
void refreshLiveSdgStats();

// Sound toggle buttons are rendered by navigation.js; keep every instance in sync.
function syncSoundUi() {
  const muted = audio.isMuted();
  document.querySelectorAll('[data-sound-toggle]').forEach((btn) => {
    btn.classList.toggle('is-muted', muted);
    btn.setAttribute('aria-pressed', String(!muted));
    btn.setAttribute('aria-label', muted ? t('nav.unmuteSound') : t('nav.muteSound'));
    const label = btn.querySelector('[data-sound-label]');
    if (label) label.textContent = muted ? t('nav.soundOff') : t('nav.soundOn');
  });
}

audio.onChange(syncSoundUi);

// Keep static stage chrome and sound labels in the active language.
onLangChange(() => {
  applyStaticI18n();
  syncSoundUi();
});

// View handlers mounted inside the shell views
function viewNavigate(target, options) {
  return navigation?.navigate(target, options);
}

const authView = createAuthView({
  onAuthSuccess: (user, { mode } = {}) => {
    const name = user?.name || t('toast.there');
    showToast(
      mode === 'register'
        ? t('toast.accountCreated', { name })
        : t('toast.welcomeBack', { name }),
      { type: 'success' }
    );
    navigation?.handleAuthSuccess(user);
  },
});

const viewHandlers = {
  dashboard: createDashboardView({ navigate: viewNavigate }),
  suggestions: createSuggestionsView({ navigate: viewNavigate }),
  report: createReportView({ navigate: viewNavigate }),
  issues: createIssuesView({ navigate: viewNavigate }),
  tasks: createTasksView({ navigate: viewNavigate }),
  manage: createManageView({ navigate: viewNavigate }),
  auth: authView,
};

function showSceneFailureToast(messageKey) {
  showToast(t(messageKey), { type: 'warning', title: t('toast.webglUnavailable') });
}

function handleViewChange(nextView, prevView) {
  if (prevView && prevView !== 'globe') {
    const prevScene = sceneRegistry.getScene(prevView);
    if (prevScene && typeof prevScene.onLeave === 'function') {
      try {
        prevScene.onLeave();
      } catch (err) {
        console.warn('Green Campus: scene onLeave failed', err);
      }
    }
  }

  if (nextView === 'globe') {
    audio.setMode('off');
    try {
      globe?.resize();
    } catch (err) {
      handleGlobeFailure(err);
    }
    populateLiveSdgStats();
    void refreshLiveSdgStats();
    return;
  }

  // Returns null for shell views (dashboard, auth, etc.), only creates 3D scenes.
  let scene = null;
  try {
    scene = sceneRegistry.getOrCreateScene(nextView);
  } catch (err) {
    console.warn('Green Campus: 3D scene unavailable', err);
    showSceneFailureToast('toast.sceneFailed');
    pendingSdg = null;
    navigation?.navigate('/globe', { replace: true });
    return;
  }

  if (scene) {
    try {
      if (typeof scene.onEnter === 'function') scene.onEnter(pendingSdg);
      else if (typeof scene.resize === 'function') scene.resize();
    } catch (err) {
      console.warn('Green Campus: 3D scene failed to start', err);
      showSceneFailureToast('toast.sceneStartFailed');
      pendingSdg = null;
      try {
        if (typeof scene.onLeave === 'function') scene.onLeave();
      } catch {
        // ignore cleanup errors from a failed scene
      }
      navigation?.navigate('/globe', { replace: true });
    }
  } else {
    audio.setMode('off');
  }
}

// Window resize updates globe and only already-initialized scenes
window.addEventListener('resize', () => {
  try {
    globe?.resize();
  } catch (err) {
    handleGlobeFailure(err);
  }
  for (const scene of sceneRegistry.getInitializedScenes()) {
    if (scene && typeof scene.resize === 'function') {
      try {
        scene.resize();
      } catch (err) {
        console.warn('Green Campus: scene resize failed', err);
      }
    }
  }
});

// Keyboard navigation: Left/Right arrows step through goals on the globe,
// Escape goes back from an active 3D scene. Typing in forms is never hijacked.
window.addEventListener('keydown', (e) => {
  const el = document.activeElement;
  const tag = el?.type === 'checkbox' ? '' : el?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;

  const currentView = navigation?.getCurrentView();
  if (!currentView) return;

  if (currentView === 'globe') {
    if (globe) {
      try {
        globe.handleKeyDown(e);
      } catch (err) {
        handleGlobeFailure(err);
      }
    }
    return;
  }

  const activeScene = sceneRegistry.getScene(currentView);
  if (activeScene && e.key === 'Escape' && typeof activeScene.onEscape === 'function') {
    try {
      e.preventDefault();
      activeScene.onEscape();
    } catch (err) {
      console.warn('Green Campus: scene escape failed', err);
    }
  }
});

// Unified animation loop (only renders the currently visible 3D view)
let prevTime = performance.now();
let elapsed = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - prevTime) / 1000, 0.05);
  prevTime = now;
  elapsed += dt;

  // Before the shell finishes restoring auth, the globe is the visible view.
  const currentView = navigation ? navigation.getCurrentView() : 'globe';
  if (currentView === 'globe') {
    if (globe) {
      try {
        globe.update(dt, elapsed);
      } catch (err) {
        handleGlobeFailure(err);
      }
    }
  } else {
    const activeScene = sceneRegistry.getScene(currentView);
    if (activeScene && typeof activeScene.update === 'function') {
      try {
        activeScene.update(dt, elapsed);
      } catch (err) {
        console.warn('Green Campus: scene update failed', err);
      }
    }
  }
}

requestAnimationFrame(animate);

// Boot: restore session (GET /auth/me) before resolving the initial route so
// admin/protected guards see the real user, then start the hash router.
async function boot() {
  try {
    await restoreSession();
  } catch (err) {
    console.warn('Green Campus: session restore failed', err);
  }

  navigation = createNavigation({
    sceneViews: sceneRegistry.getViewMap(),
    viewHandlers,
    sound: {
      isMuted: () => audio.isMuted(),
      toggle: () => audio.toggleMute(),
    },
    onViewChange: handleViewChange,
  });

  navigation.start();
  syncSoundUi();
}

boot().catch((err) => {
  console.error('Green Campus: failed to start app', err);
});
