// ==================================================================
// App shell + navigation controller for Green Campus.
// - Desktop: slim floating glass sidebar (204px)
// - Mobile (<=720px, incl. 390px phones): 60px bottom bar + "More" sheet
// - Public views: SDG Globe, Dashboard, Suggestions
// - Protected views: Report Issue, Issues (redirect to Login when signed out)
// - Staff-only view: My Tasks (hidden + guarded unless user.role === 'staff')
// - Admin-only view: Manage (hidden + guarded unless user.role === 'admin')
// - Language switcher in the sidebar footer and More sheet
// ==================================================================
import { createRouter } from './router.js';
import { BRAND_MARK, ICONS } from './icons.js';
import { AUTH_EVENTS, clearAuth, getStoredUser, getToken } from '../api/client.js';
import { escapeHtml, roleBadge, showToast } from '../utils/escape.js';
import { onLangChange, roleLabel, t } from '../i18n/index.js';
import { langSwitcherHtml } from '../i18n/switcher.js';

const NAV_ROUTES = [
  {
    name: 'globe',
    path: '/globe',
    labelKey: 'nav.globe',
    shortKey: 'nav.globeShort',
    icon: 'globe',
    viewId: 'view-globe',
    group: 'Explore',
    mobileBar: true,
    titleKey: 'nav.globe',
  },
  {
    name: 'dashboard',
    path: '/dashboard',
    labelKey: 'nav.dashboard',
    shortKey: 'nav.dashboardShort',
    icon: 'dashboard',
    viewId: 'view-dashboard',
    group: 'Explore',
    mobileBar: true,
    titleKey: 'nav.dashboard',
  },
  {
    name: 'suggestions',
    path: '/suggestions',
    labelKey: 'nav.suggestions',
    shortKey: 'nav.suggestionsShort',
    icon: 'suggestions',
    viewId: 'view-suggestions',
    group: 'Explore',
    mobileMore: true,
    titleKey: 'nav.suggestions',
  },
  {
    name: 'report',
    path: '/report',
    labelKey: 'nav.report',
    shortKey: 'nav.reportShort',
    icon: 'report',
    viewId: 'view-report',
    group: 'Campus',
    requiresAuth: true,
    mobileBar: true,
    titleKey: 'nav.report',
  },
  {
    name: 'issues',
    path: '/issues',
    labelKey: 'nav.issues',
    shortKey: 'nav.issuesShort',
    icon: 'issues',
    viewId: 'view-issues',
    group: 'Campus',
    requiresAuth: true,
    mobileBar: true,
    titleKey: 'nav.issues',
  },
  {
    name: 'tasks',
    path: '/tasks',
    labelKey: 'nav.tasks',
    shortKey: 'nav.tasksShort',
    icon: 'tasks',
    viewId: 'view-tasks',
    group: 'Staff',
    requiresAuth: true,
    staffOnly: true,
    badgeKey: 'nav.badgeStaff',
    mobileMore: true,
    titleKey: 'nav.tasks',
  },
  {
    name: 'manage',
    path: '/manage',
    labelKey: 'nav.manage',
    shortKey: 'nav.manageShort',
    icon: 'manage',
    viewId: 'view-manage',
    group: 'Admin',
    adminOnly: true,
    badgeKey: 'nav.badgeAdmin',
    mobileMore: true,
    titleKey: 'nav.manage',
  },
  {
    name: 'auth',
    path: '/login',
    labelKey: 'nav.login',
    icon: 'login',
    viewId: 'view-auth',
    tab: 'login',
    titleKey: 'auth.signIn',
  },
  {
    name: 'auth',
    path: '/register',
    labelKey: 'nav.register',
    icon: 'login',
    viewId: 'view-auth',
    tab: 'register',
    titleKey: 'auth.createAccount',
  },
];

const GROUP_ORDER = [
  { name: 'Explore', key: 'nav.group.explore' },
  { name: 'Campus', key: 'nav.group.campus' },
  { name: 'Staff', key: 'nav.group.staff' },
  { name: 'Admin', key: 'nav.group.admin' },
];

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
    titleKey: 'nav.sdgExplorer',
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

  function brandName() {
    return t('brand.name');
  }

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

  function updateDocumentTitle(current) {
    const title = current?.route?.titleKey ? t(current.route.titleKey) : brandName();
    const brand = brandName();
    document.title = title === brand ? title : `${title} · ${brand}`;
  }

  // --------------------------------------------------------- rendering
  function renderSoundButton({ row = false } = {}) {
    const muted = Boolean(sound && typeof sound.isMuted === 'function' && sound.isMuted());
    const className = row ? 'shell-more__link shell-more__sound' : 'shell-sound-btn';
    const ariaLabel = muted ? t('nav.unmuteSound') : t('nav.muteSound');
    return `<button type="button" class="${className}${muted ? ' is-muted' : ''}" data-sound-toggle aria-pressed="${!muted}" aria-label="${escapeHtml(ariaLabel)}">
      <span class="shell-sound-icon" data-sound-icon="on" aria-hidden="true">${ICONS.soundOn}</span>
      <span class="shell-sound-icon" data-sound-icon="off" aria-hidden="true">${ICONS.soundOff}</span>
      <span data-sound-label>${escapeHtml(muted ? t('nav.soundOff') : t('nav.soundOn'))}</span>
    </button>`;
  }

  function renderAccountHtml(user) {
    if (!user) {
      return `<a href="#/login" class="shell-auth-link" data-auth-link>
        ${ICONS.login}
        <span>${escapeHtml(t('nav.loginRegister'))}</span>
      </a>`;
    }
    const rawName = user.name || t('common.campusUser');
    const name = escapeHtml(rawName);
    const logoutAria = escapeHtml(t('nav.logoutUser', { name: rawName }));
    return `<div class="shell-user">
      <div class="shell-user__info">
        <p class="shell-user__name" title="${name}">${name}</p>
        ${roleBadge(user.role)}
      </div>
      <button type="button" class="shell-logout-btn" data-action="logout" aria-label="${logoutAria}">${escapeHtml(t('nav.logout'))}</button>
    </div>`;
  }

  function renderSidebarLink(route) {
    const badge = route.badgeKey
      ? `<span class="gc-badge gc-badge--role">${escapeHtml(t(route.badgeKey))}</span>`
      : '';
    return `<a href="#${route.path}" class="shell-nav-btn" data-nav="${escapeHtml(route.name)}">
      ${ICONS[route.icon] || ''}
      <span class="shell-nav-btn__label">${escapeHtml(t(route.labelKey))}</span>
      ${badge}
    </a>`;
  }

  function renderSidebar() {
    if (!sidebarEl) return;
    const user = currentUser();
    sidebarEl.setAttribute('aria-label', t('nav.primaryAria'));
    const groupsHtml = GROUP_ORDER.map((group) => {
      const items = NAV_ROUTES.filter(
        (route) => route.group === group.name && canSeeRoute(route, user)
      );
      if (!items.length) return '';
      return `<div class="shell-nav__group">
        <p class="shell-nav__label">${escapeHtml(t(group.key))}</p>
        ${items.map(renderSidebarLink).join('')}
      </div>`;
    }).join('');

    sidebarEl.innerHTML = `
      <a class="shell-brand" href="#/globe" aria-label="${escapeHtml(t('nav.brandHome'))}">
        ${BRAND_MARK}
        <span class="shell-brand__text">
          <span class="shell-brand__name">${escapeHtml(brandName())}</span>
          <span class="shell-brand__sub">${escapeHtml(t('brand.subtitle'))}</span>
        </span>
      </a>
      <nav class="shell-nav" aria-label="${escapeHtml(t('nav.modulesAria'))}">${groupsHtml}</nav>
      <div class="shell-sidebar__footer">
        <div class="shell-sidebar__lang">${langSwitcherHtml({ variant: 'pine' })}</div>
        ${renderSoundButton()}
        ${renderAccountHtml(user)}
      </div>
    `;
  }

  function renderMobileBar() {
    if (!mobileBarEl) return;
    mobileBarEl.setAttribute('aria-label', t('nav.mobilePrimaryAria'));
    const barItems = NAV_ROUTES.filter((route) => route.mobileBar)
      .map(
        (route) => `<a class="shell-bar__item" href="#${route.path}" data-nav="${escapeHtml(route.name)}">
          ${ICONS[route.icon] || ''}
          <span>${escapeHtml(t(route.shortKey || route.labelKey))}</span>
        </a>`
      )
      .join('');

    mobileBarEl.innerHTML = `${barItems}
      <button type="button" class="shell-bar__item shell-bar__item--more" data-more-toggle aria-expanded="${moreOpen}" aria-controls="shell-more" aria-label="${escapeHtml(t('nav.moreOptions'))}">
        ${ICONS.more}
        <span>${escapeHtml(t('nav.moreShort'))}</span>
      </button>`;
  }

  function renderMoreSheet() {
    if (!moreEl) return;
    moreEl.setAttribute('aria-label', t('nav.moreAria'));
    const user = currentUser();
    const moreRoutes = NAV_ROUTES.filter(
      (route) => route.mobileMore && canSeeRoute(route, user)
    );
    const identity = user
      ? `${escapeHtml(user.name || t('common.campusUser'))} · ${escapeHtml(roleLabel(user.role))}`
      : escapeHtml(t('nav.guest'));

    moreEl.innerHTML = `
      <div class="shell-more__head">
        <div class="shell-more__identity">
          <p class="shell-more__eyebrow">${escapeHtml(t('nav.more'))}</p>
          <p class="shell-more__user">${identity}</p>
        </div>
        <button type="button" class="shell-more__close" data-more-close aria-label="${escapeHtml(t('nav.closeMenu'))}">${ICONS.close}</button>
      </div>
      <div class="shell-more__lang">
        <span class="shell-more__lang-label">${escapeHtml(t('lang.label'))}</span>
        ${langSwitcherHtml({ variant: 'pine' })}
      </div>
      <div class="shell-more__divider" aria-hidden="true"></div>
      <nav class="shell-more__list" aria-label="${escapeHtml(t('nav.moreNavAria'))}">
        ${moreRoutes
          .map(
            (route) => `<a class="shell-more__link" href="#${route.path}" data-nav="${escapeHtml(route.name)}">
              ${ICONS[route.icon] || ''}
              <span>${escapeHtml(t(route.labelKey))}</span>
              ${route.badgeKey ? `<span class="gc-badge gc-badge--role">${escapeHtml(t(route.badgeKey))}</span>` : ''}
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
              <span>${escapeHtml(t('nav.logout'))}</span>
            </button>`
          : `<a class="shell-more__link" href="#/login" data-auth-link>
              ${ICONS.login}
              <span>${escapeHtml(t('nav.loginRegister'))}</span>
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
      pendingNotice = { type: 'info', key: 'notice.loginRequired' };
      return { redirect: withNext('/login', to.path) };
    }

    if (route.staffOnly) {
      if (!user) {
        pendingNotice = { type: 'info', key: 'notice.staffSignIn' };
        return { redirect: withNext('/login', to.path) };
      }
      if (user.role !== 'staff') {
        showToast(t('notice.staffRequired'), { type: 'warning' });
        return { redirect: '/dashboard' };
      }
    }

    if (route.adminOnly) {
      if (!user) {
        pendingNotice = { type: 'info', key: 'notice.adminSignIn' };
        return { redirect: withNext('/login', to.path) };
      }
      if (user.role !== 'admin') {
        showToast(t('notice.adminRequired'), { type: 'warning' });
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
    updateDocumentTitle(to);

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
    showToast(t('toast.signedOut'), { type: 'success' });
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

  function handleAuthExpired() {
    const key = 'notice.sessionExpired';
    const current = router.getCurrent();
    if (current && current.name === 'auth') {
      viewHandlers.auth?.showNotice?.(t(key), key);
      return;
    }
    const needsAuth = Boolean(
      current?.route?.requiresAuth || current?.route?.adminOnly || current?.route?.staffOnly
    );
    const nextPath = needsAuth && current ? current.path : '';
    pendingNotice = { type: 'info', key };
    navigate(withNext('/login', nextPath), { replace: true });
  }

  function handleReset() {
    // POST /reset rotates demo credentials/tokens; client.js already cleared auth.
    pendingNotice = { type: 'info', key: 'notice.demoReset' };
    navigate('/login', { replace: true });
  }

  function handleLangChange() {
    renderAll();
    if (router) updateDocumentTitle(router.getCurrent());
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
  const offLang = onLangChange(handleLangChange);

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
      offLang();
      document.removeEventListener('click', handleDocumentClick);
      document.removeEventListener('keydown', handleDocumentKeydown, true);
      window.removeEventListener(AUTH_EVENTS.CHANGE, handleAuthChange);
      window.removeEventListener(AUTH_EVENTS.EXPIRED, handleAuthExpired);
      window.removeEventListener(AUTH_EVENTS.RESET, handleReset);
    },
  };
}
