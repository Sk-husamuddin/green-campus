// ==================================================================
// App shell + navigation controller for Green Campus.
// - Desktop: slim floating glass sidebar (204px)
// - Mobile (<=720px, incl. 390px phones): 60px bottom bar + "More" sheet
// - Public views: SDG Globe, Dashboard, Suggestions
// - Protected views: Report Issue, Issues (redirect to Login when signed out)
// - Staff-only view: My Tasks (hidden + guarded unless user.role === 'staff')
// - Admin-only view: Manage (hidden + guarded unless user.role === 'admin')
// ==================================================================
import { createRouter } from './router.js';
import { BRAND_MARK, ICONS } from './icons.js';
import { AUTH_EVENTS, clearAuth, getStoredUser, getToken } from '../api/client.js';
import { ROLE_LABELS, escapeHtml, roleBadge, showToast } from '../utils/escape.js';

const NAV_ROUTES = [
  {
    name: 'globe',
    path: '/globe',
    label: 'SDG Globe',
    shortLabel: 'Globe',
    icon: 'globe',
    viewId: 'view-globe',
    group: 'Explore',
    mobileBar: true,
    title: 'SDG Globe',
  },
  {
    name: 'dashboard',
    path: '/dashboard',
    label: 'Dashboard',
    shortLabel: 'Dashboard',
    icon: 'dashboard',
    viewId: 'view-dashboard',
    group: 'Explore',
    mobileBar: true,
    title: 'Dashboard',
  },
  {
    name: 'suggestions',
    path: '/suggestions',
    label: 'Suggestions',
    shortLabel: 'Suggestions',
    icon: 'suggestions',
    viewId: 'view-suggestions',
    group: 'Explore',
    mobileMore: true,
    title: 'Suggestions',
  },
  {
    name: 'report',
    path: '/report',
    label: 'Report Issue',
    shortLabel: 'Report',
    icon: 'report',
    viewId: 'view-report',
    group: 'Campus',
    requiresAuth: true,
    mobileBar: true,
    title: 'Report Issue',
  },
  {
    name: 'issues',
    path: '/issues',
    label: 'Issues',
    shortLabel: 'Issues',
    icon: 'issues',
    viewId: 'view-issues',
    group: 'Campus',
    requiresAuth: true,
    mobileBar: true,
    title: 'Issues',
  },
  {
    name: 'tasks',
    path: '/tasks',
    label: 'My Tasks',
    shortLabel: 'Tasks',
    icon: 'tasks',
    viewId: 'view-tasks',
    group: 'Staff',
    requiresAuth: true,
    staffOnly: true,
    badge: 'Staff',
    mobileMore: true,
    title: 'My Tasks',
  },
  {
    name: 'manage',
    path: '/manage',
    label: 'Manage',
    shortLabel: 'Manage',
    icon: 'manage',
    viewId: 'view-manage',
    group: 'Admin',
    adminOnly: true,
    badge: 'Admin',
    mobileMore: true,
    title: 'Manage',
  },
  {
    name: 'auth',
    path: '/login',
    label: 'Login',
    icon: 'login',
    viewId: 'view-auth',
    tab: 'login',
    title: 'Sign in',
  },
  {
    name: 'auth',
    path: '/register',
    label: 'Register',
    icon: 'login',
    viewId: 'view-auth',
    tab: 'register',
    title: 'Create account',
  },
];

const GROUP_ORDER = ['Explore', 'Campus', 'Staff', 'Admin'];

export function createNavigation({
  sceneViews = {},
  viewHandlers = {},
  onViewChange,
  sound = null,
} = {}) {
  const sidebarEl = document.getElementById('shell-sidebar');
  const mobileBarEl = document.getElementById('shell-mobile-bar');
  const moreEl = document.getElementById('shell-more');
  const moreBackdrop = document.getElementById('shell-more-backdrop');

  const sceneRoutes = Object.entries(sceneViews).map(([name, viewId]) => ({
    name,
    path: `/${name}`,
    viewId,
    hidden: true,
    title: 'SDG Explorer',
  }));
  const routes = [...NAV_ROUTES, ...sceneRoutes];
  const globeGroupViews = new Set(['globe', ...Object.keys(sceneViews)]);
  const moreRouteNames = new Set(NAV_ROUTES.filter((route) => route.mobileMore).map((r) => r.name));

  const viewElements = new Map();
  for (const route of routes) {
    if (!route.viewId || viewElements.has(route.name)) continue;
    const el = document.getElementById(route.viewId);
    if (el) viewElements.set(route.name, el);
  }

  let router = null;
  let currentView = 'globe';
  let pendingNotice = null;
  let moreOpen = false;

  // ------------------------------------------------------ auth helpers
  function currentUser() {
    const user = getStoredUser();
    if (!user || !getToken()) return null;
    return user;
  }

  function canSeeRoute(route, user) {
    if (route.adminOnly) return user?.role === 'admin';
    if (route.staffOnly) return user?.role === 'staff';
    return true;
  }

  function withNext(path, nextPath) {
    return nextPath ? `${path}?next=${encodeURIComponent(nextPath)}` : path;
  }

  // --------------------------------------------------------- rendering
  function renderSoundButton({ row = false } = {}) {
    const muted = Boolean(sound && typeof sound.isMuted === 'function' && sound.isMuted());
    const className = row ? 'shell-more__link shell-more__sound' : 'shell-sound-btn';
    return `<button type="button" class="${className}${muted ? ' is-muted' : ''}" data-sound-toggle aria-pressed="${!muted}" aria-label="${muted ? 'Unmute ambient sound' : 'Mute ambient sound'}">
      <span class="shell-sound-icon" data-sound-icon="on" aria-hidden="true">${ICONS.soundOn}</span>
      <span class="shell-sound-icon" data-sound-icon="off" aria-hidden="true">${ICONS.soundOff}</span>
      <span data-sound-label>${muted ? 'Sound Off' : 'Sound On'}</span>
    </button>`;
  }

  function renderAccountHtml(user) {
    if (!user) {
      return `<a href="#/login" class="shell-auth-link" data-auth-link>
        ${ICONS.login}
        <span>Login / Register</span>
      </a>`;
    }
    const name = escapeHtml(user.name || 'Campus user');
    return `<div class="shell-user">
      <div class="shell-user__info">
        <p class="shell-user__name" title="${name}">${name}</p>
        ${roleBadge(user.role)}
      </div>
      <button type="button" class="shell-logout-btn" data-action="logout" aria-label="Log out ${name}">Logout</button>
    </div>`;
  }

  function renderSidebarLink(route) {
    const badge = route.badge
      ? `<span class="gc-badge gc-badge--role">${escapeHtml(route.badge)}</span>`
      : '';
    return `<a href="#${route.path}" class="shell-nav-btn" data-nav="${escapeHtml(route.name)}">
      ${ICONS[route.icon] || ''}
      <span class="shell-nav-btn__label">${escapeHtml(route.label)}</span>
      ${badge}
    </a>`;
  }

  function renderSidebar() {
    if (!sidebarEl) return;
    const user = currentUser();
    const groupsHtml = GROUP_ORDER.map((groupName) => {
      const items = NAV_ROUTES.filter(
        (route) => route.group === groupName && canSeeRoute(route, user)
      );
      if (!items.length) return '';
      return `<div class="shell-nav__group">
        <p class="shell-nav__label">${escapeHtml(groupName)}</p>
        ${items.map(renderSidebarLink).join('')}
      </div>`;
    }).join('');

    sidebarEl.innerHTML = `
      <a class="shell-brand" href="#/globe" aria-label="Green Campus home">
        ${BRAND_MARK}
        <span class="shell-brand__text">
          <span class="shell-brand__name">Green Campus</span>
          <span class="shell-brand__sub">Sustainability hub</span>
        </span>
      </a>
      <nav class="shell-nav" aria-label="Campus modules">${groupsHtml}</nav>
      <div class="shell-sidebar__footer">
        ${renderSoundButton()}
        ${renderAccountHtml(user)}
      </div>
    `;
  }

  function renderMobileBar() {
    if (!mobileBarEl) return;
    const barItems = NAV_ROUTES.filter((route) => route.mobileBar)
      .map(
        (route) => `<a class="shell-bar__item" href="#${route.path}" data-nav="${escapeHtml(route.name)}">
          ${ICONS[route.icon] || ''}
          <span>${escapeHtml(route.shortLabel || route.label)}</span>
        </a>`
      )
      .join('');

    mobileBarEl.innerHTML = `${barItems}
      <button type="button" class="shell-bar__item shell-bar__item--more" data-more-toggle aria-expanded="${moreOpen}" aria-controls="shell-more" aria-label="More options">
        ${ICONS.more}
        <span>More</span>
      </button>`;
  }

  function renderMoreSheet() {
    if (!moreEl) return;
    const user = currentUser();
    const moreRoutes = NAV_ROUTES.filter(
      (route) => route.mobileMore && canSeeRoute(route, user)
    );
    const identity = user
      ? `${escapeHtml(user.name || 'Campus user')} · ${escapeHtml(ROLE_LABELS[user.role] || user.role)}`
      : 'Browsing as guest';

    moreEl.innerHTML = `
      <div class="shell-more__head">
        <div class="shell-more__identity">
          <p class="shell-more__eyebrow">More</p>
          <p class="shell-more__user">${identity}</p>
        </div>
        <button type="button" class="shell-more__close" data-more-close aria-label="Close menu">${ICONS.close}</button>
      </div>
      <nav class="shell-more__list" aria-label="More navigation">
        ${moreRoutes
          .map(
            (route) => `<a class="shell-more__link" href="#${route.path}" data-nav="${escapeHtml(route.name)}">
              ${ICONS[route.icon] || ''}
              <span>${escapeHtml(route.label)}</span>
              ${route.badge ? `<span class="gc-badge gc-badge--role">${escapeHtml(route.badge)}</span>` : ''}
            </a>`
          )
          .join('')}
      </nav>
      <div class="shell-more__divider" aria-hidden="true"></div>
      ${renderSoundButton({ row: true })}
      ${
        user
          ? `<button type="button" class="shell-more__link shell-more__link--danger" data-action="logout">
              ${ICONS.logout}
              <span>Logout</span>
            </button>`
          : `<a class="shell-more__link" href="#/login" data-auth-link>
              ${ICONS.login}
              <span>Login / Register</span>
            </a>`
      }
    `;
    moreEl.hidden = !moreOpen;
    if (moreBackdrop) moreBackdrop.hidden = !moreOpen;
  }

  function renderAll() {
    renderSidebar();
    renderMobileBar();
    renderMoreSheet();
    updateNavState(router ? router.getCurrent() : null);
  }

  // ------------------------------------------------------------- state
  function updateNavState(current) {
    const activeName = current?.name || 'globe';
    const globeActive = globeGroupViews.has(activeName);

    document.querySelectorAll('[data-nav]').forEach((el) => {
      const target = el.dataset.nav;
      const active = target === activeName || (target === 'globe' && globeActive);
      el.classList.toggle('is-active', active);
      if (active) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });

    const moreActive = moreOpen || moreRouteNames.has(activeName);
    document.querySelectorAll('[data-more-toggle]').forEach((btn) => {
      btn.classList.toggle('is-active', moreActive);
      btn.setAttribute('aria-expanded', String(moreOpen));
    });

    document.querySelectorAll('[data-auth-link]').forEach((link) => {
      link.classList.toggle('is-active', activeName === 'auth');
    });
  }

  function setMoreOpen(open, options = {}) {
    const next = Boolean(open);
    const changed = next !== moreOpen;
    moreOpen = next;
    if (moreEl) moreEl.hidden = !moreOpen;
    if (moreBackdrop) moreBackdrop.hidden = !moreOpen;
    document.querySelectorAll('[data-more-toggle]').forEach((btn) => {
      btn.setAttribute('aria-expanded', String(moreOpen));
    });

    if (changed && !options.silent) {
      if (moreOpen && options.focus !== false) {
        moreEl?.querySelector('a, button')?.focus({ preventScroll: true });
      } else if (!moreOpen && options.restoreFocus) {
        document.querySelector('.shell-bar__item--more')?.focus({ preventScroll: true });
      }
    }
    if (!options.silent && router) updateNavState(router.getCurrent());
  }

  // ---------------------------------------------------------- routing
  function guardRoute(to) {
    const route = to.route || {};
    const user = currentUser();

    if (route.requiresAuth && !user) {
      pendingNotice = { type: 'info', text: 'Please sign in to continue.' };
      return { redirect: withNext('/login', to.path) };
    }

    if (route.staffOnly) {
      if (!user) {
        pendingNotice = { type: 'info', text: 'Sign in with a department staff account to open My Tasks.' };
        return { redirect: withNext('/login', to.path) };
      }
      if (user.role !== 'staff') {
        showToast('Department staff access is required to open My Tasks.', { type: 'warning' });
        return { redirect: '/dashboard' };
      }
    }

    if (route.adminOnly) {
      if (!user) {
        pendingNotice = { type: 'info', text: 'Sign in with an admin account to open Manage.' };
        return { redirect: withNext('/login', to.path) };
      }
      if (user.role !== 'admin') {
        showToast('Admin access is required to open Manage.', { type: 'warning' });
        return { redirect: '/dashboard' };
      }
    }

    return null;
  }

  function handleNavigate(to, prev) {
    const nextView = to.name;
    const prevView = prev ? prev.name : null;
    currentView = nextView;

    for (const [name, el] of viewElements.entries()) {
      const active = name === nextView;
      el.classList.toggle('active', active);
      el.setAttribute('aria-hidden', active ? 'false' : 'true');
      if (active && el.classList.contains('shell-view') && (!prev || prev.path !== to.path)) {
        el.scrollTop = 0;
      }
    }

    setMoreOpen(false, { silent: true });
    updateNavState(to);

    const title = to.route?.title || 'Green Campus';
    document.title = title === 'Green Campus' ? title : `${title} · Green Campus`;

    if (typeof onViewChange === 'function') onViewChange(nextView, prevView);

    const prevHandler = prevView ? viewHandlers[prevView] : null;
    if (prevHandler && typeof prevHandler.onLeave === 'function' && prevView !== nextView) {
      prevHandler.onLeave();
    }

    let notice = null;
    if (nextView === 'auth') {
      notice = pendingNotice;
      pendingNotice = null;
    }

    const nextHandler = viewHandlers[nextView];
    if (nextHandler && typeof nextHandler.onEnter === 'function') {
      nextHandler.onEnter({
        route: to.route,
        params: to.params,
        query: to.query,
        path: to.path,
        navigate,
        user: currentUser(),
        notice,
      });
    }
  }

  function navigate(target, options = {}) {
    if (moreOpen) setMoreOpen(false, { silent: true });
    return router.navigate(target, options);
  }

  function handleAuthSuccess(user) {
    if (moreOpen) setMoreOpen(false, { silent: true });
    const current = router.getCurrent();
    const next = current?.query?.get('next') || '';
    const safe =
      typeof next === 'string' &&
      next.startsWith('/') &&
      !next.startsWith('//') &&
      next !== '/login' &&
      next !== '/register' &&
      !next.startsWith('/login?') &&
      !next.startsWith('/register?');
    const adminBlocked = next.startsWith('/manage') && user?.role !== 'admin';
    const staffBlocked = next.startsWith('/tasks') && user?.role !== 'staff';

    if (safe && !adminBlocked && !staffBlocked) navigate(next, { replace: true });
    else navigate('/dashboard', { replace: true });
  }

  function handleLogout() {
    setMoreOpen(false, { silent: true });
    clearAuth();
    showToast('You have been signed out.', { type: 'success' });
    const current = router.getCurrent();
    const route = current?.route;
    if (route?.requiresAuth || route?.adminOnly || route?.staffOnly) {
      navigate('/globe', { replace: true });
    } else {
      renderAll();
    }
  }

  // ---------------------------------------------------------- events
  function handleDocumentClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const soundBtn = target.closest('[data-sound-toggle]');
    if (soundBtn) {
      event.preventDefault();
      if (sound && typeof sound.toggle === 'function') sound.toggle();
      return;
    }

    const logoutBtn = target.closest('[data-action="logout"]');
    if (logoutBtn) {
      event.preventDefault();
      handleLogout();
      return;
    }

    const moreToggle = target.closest('[data-more-toggle]');
    if (moreToggle) {
      event.preventDefault();
      setMoreOpen(!moreOpen);
      return;
    }

    const moreClose = target.closest('[data-more-close]');
    if (moreClose) {
      event.preventDefault();
      setMoreOpen(false, { restoreFocus: true });
      return;
    }

    if (target.closest('#shell-more-backdrop')) {
      setMoreOpen(false, { restoreFocus: true });
      return;
    }

    const link = target.closest('a[href^="#/"]');
    if (link) {
      const href = link.getAttribute('href');
      if (href === window.location.hash) {
        // Same-route click: hashchange will not fire, so close menus / reset scroll here.
        if (moreOpen) setMoreOpen(false);
        const active = router.getCurrent();
        const el = active ? viewElements.get(active.name) : null;
        if (el && el.classList.contains('shell-view')) el.scrollTop = 0;
      }
    }
  }

  function handleDocumentKeydown(event) {
    if (event.key !== 'Escape' || !moreOpen) return;
    event.preventDefault();
    event.stopPropagation();
    setMoreOpen(false, { restoreFocus: true });
  }

  function handleAuthChange() {
    renderAll();
  }

  function handleAuthExpired(event) {
    const notice = event?.detail?.notice || 'Your session has expired. Please sign in again.';
    const current = router.getCurrent();
    if (current && current.name === 'auth') {
      viewHandlers.auth?.showNotice?.(notice);
      return;
    }
    const needsAuth = Boolean(
      current?.route?.requiresAuth || current?.route?.adminOnly || current?.route?.staffOnly
    );
    const nextPath = needsAuth && current ? current.path : '';
    pendingNotice = { type: 'info', text: notice };
    navigate(withNext('/login', nextPath), { replace: true });
  }

  function handleReset() {
    // POST /reset rotates demo credentials/tokens; client.js already cleared auth.
    pendingNotice = { type: 'info', text: 'Demo data was reset. Sign in again with a demo account.' };
    navigate('/login', { replace: true });
  }

  // ------------------------------------------------------------- init
  router = createRouter({
    routes,
    fallback: '/globe',
    onBeforeNavigate: guardRoute,
    onNavigate: handleNavigate,
  });

  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleDocumentKeydown, true);
  window.addEventListener(AUTH_EVENTS.CHANGE, handleAuthChange);
  window.addEventListener(AUTH_EVENTS.EXPIRED, handleAuthExpired);
  window.addEventListener(AUTH_EVENTS.RESET, handleReset);

  renderAll();

  return {
    start() {
      router.start();
      renderAll();
    },
    navigate,
    switchView: navigate,
    replace: (target, options = {}) => navigate(target, { ...options, replace: true }),
    handleAuthSuccess,
    getCurrentView: () => currentView,
    getCurrentRoute: () => router.getCurrent(),
    isMoreOpen: () => moreOpen,
    closeMore: () => setMoreOpen(false, { silent: true }),
    destroy() {
      router.destroy();
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleDocumentKeydown, true);
      window.removeEventListener(AUTH_EVENTS.CHANGE, handleAuthChange);
      window.removeEventListener(AUTH_EVENTS.EXPIRED, handleAuthExpired);
      window.removeEventListener(AUTH_EVENTS.RESET, handleReset);
    },
  };
}
