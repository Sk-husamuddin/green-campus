// ==================================================================
// Lightweight hash router (no framework) for Green Campus views.
// Supports static paths, :param segments, query strings, guards and
// replace navigation. Routes are plain objects: { name, path, ... }.
// ==================================================================

export function parseHash(hash = '') {
  const raw = String(hash || '').trim().replace(/^#/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  let path = pathPart || '/';
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return { path, query: new URLSearchParams(queryPart) };
}

function compilePath(pattern) {
  const keys = [];
  const source = String(pattern)
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return {
    regex: new RegExp(`^${source || ''}/?$`),
    keys,
  };
}

export function buildPath(pattern, params = {}, query = {}) {
  const path = String(pattern || '/').replace(/:([A-Za-z0-9_]+)/g, (_, key) =>
    encodeURIComponent(params[key] ?? '')
  );
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

function normalizePath(target, routes, fallback) {
  if (typeof target !== 'string' || !target.trim()) return fallback;
  let raw = target.trim();
  if (raw.startsWith('#')) raw = raw.slice(1);
  if (!raw.startsWith('/')) {
    const route = routes.find((item) => item.name === raw);
    if (route) return route.path;
    return `/${raw}`;
  }
  return raw;
}

function splitTarget(target, routes, fallback) {
  const normalized = normalizePath(target, routes, fallback);
  const [pathPart, queryPart = ''] = normalized.split('?');
  let path = pathPart || '/';
  if (!path.startsWith('/')) path = `/${path}`;
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return { path, query: new URLSearchParams(queryPart) };
}

function toHash(path, query) {
  const qs = query instanceof URLSearchParams ? query.toString() : new URLSearchParams(query || {}).toString();
  return `#${path}${qs ? `?${qs}` : ''}`;
}

export function createRouter({ routes = [], fallback = '/globe', onBeforeNavigate, onNavigate } = {}) {
  const compiled = routes.map((route) => ({ route, ...compilePath(route.path) }));
  let current = null;
  let started = false;

  function match(path) {
    for (const entry of compiled) {
      const result = path.match(entry.regex);
      if (!result) continue;
      const params = {};
      entry.keys.forEach((key, index) => {
        try {
          params[key] = decodeURIComponent(result[index + 1]);
        } catch {
          params[key] = result[index + 1];
        }
      });
      return { route: entry.route, params };
    }
    return null;
  }

  function replaceHash(target, depth = 0) {
    const { path, query } = splitTarget(target, routes, fallback);
    const hash = toHash(path, query);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${hash}`
    );
    resolve(depth);
  }

  function resolve(depth = 0) {
    const { path, query } = parseHash(window.location.hash);
    const matched = match(path);
    if (!matched) {
      if (depth < 5) replaceHash(fallback, depth + 1);
      return;
    }

    const to = {
      name: matched.route.name,
      route: matched.route,
      params: matched.params,
      path,
      query,
      hash: toHash(path, query),
    };

    const decision =
      typeof onBeforeNavigate === 'function' ? onBeforeNavigate(to, current) : null;

    if (decision && decision.redirect && depth < 5) {
      const redirectTarget =
        typeof decision.redirect === 'string'
          ? decision.redirect
          : buildPath(
              decision.redirect.path || fallback,
              decision.redirect.params || {},
              decision.redirect.query || {}
            );
      const split = splitTarget(redirectTarget, routes, fallback);
      const redirectHash = toHash(split.path, split.query);
      if (redirectHash !== window.location.hash) {
        replaceHash(redirectTarget, depth + 1);
        return;
      }
    }

    const previous = current;
    current = to;
    if (typeof onNavigate === 'function') onNavigate(to, previous);
  }

  function navigate(target, options = {}) {
    const { params = null, query = null, replace = false } = options || {};
    let resolvedTarget = target;

    if (params && typeof target === 'string') {
      const raw = target.replace(/^#/, '');
      const route = routes.find(
        (item) => item.name === raw || item.path === raw || item.path === `/${raw}`
      );
      if (route) {
        resolvedTarget = route.path.replace(/:([A-Za-z0-9_]+)/g, (_, key) =>
          encodeURIComponent(params[key] ?? '')
        );
      }
    }

    const split = splitTarget(resolvedTarget, routes, fallback);
    if (query) {
      const extra = query instanceof URLSearchParams ? query : new URLSearchParams(query);
      extra.forEach((value, key) => split.query.set(key, value));
    }
    const hash = toHash(split.path, split.query);

    if (window.location.hash === hash) {
      resolve(0);
      return;
    }
    if (replace) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}${hash}`
      );
      resolve(0);
    } else {
      window.location.hash = hash;
    }
  }

  function handleHashChange() {
    resolve(0);
  }

  function start() {
    if (started) return;
    started = true;
    window.addEventListener('hashchange', handleHashChange);
    if (!window.location.hash || window.location.hash === '#') {
      replaceHash(fallback, 0);
    } else {
      resolve(0);
    }
  }

  function destroy() {
    window.removeEventListener('hashchange', handleHashChange);
    started = false;
  }

  return {
    start,
    destroy,
    navigate,
    replace: (target, options = {}) => navigate(target, { ...options, replace: true }),
    getCurrent: () => current,
    resolvePath: (path) => match(path),
  };
}
