// ==================================================================
// Green Campus API client — the single fetch boundary for all views.
// - Relative /api paths (proxied by Vite in dev, same-origin in prod)
// - Stores bearer token + user in localStorage
// - Parses {"error", "detail"} envelopes into typed ApiError
// - On 401 (outside login/register) clears auth and asks the shell to
//   redirect to Login with a gentle notice
// - Uses src/api/mock.js only when VITE_USE_MOCK === 'true'
// ==================================================================
import { ApiError } from './errors.js';
import * as mock from './mock.js';

export { ApiError };

const API_BASE = '/api';
const TOKEN_KEY = 'greencampus_token';
const USER_KEY = 'greencampus_user';
const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';
const MOCK_DELAY_MS = 140;

export const AUTH_EVENTS = Object.freeze({
  CHANGE: 'gc:auth-change',
  EXPIRED: 'gc:auth-expired',
  RESET: 'gc:reset',
});

const STATUS_ERROR_CODES = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  422: 'validation_error',
  500: 'internal_error',
};

// ------------------------------------------------------- storage helpers
let memoryToken = null;
let memoryUser = null;

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode / storage disabled: in-memory values still work for the tab.
  }
}

function removeStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function emit(name, detail) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export function getToken() {
  if (memoryToken) return memoryToken;
  const stored = readStorage(TOKEN_KEY);
  if (stored) memoryToken = stored;
  return memoryToken;
}

export function getStoredUser() {
  if (memoryUser) return memoryUser;
  const raw = readStorage(USER_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.id !== undefined && parsed.email && parsed.role) {
      memoryUser = parsed;
      return parsed;
    }
  } catch {
    // Corrupt storage value: treat as signed out.
  }
  return null;
}

export function isSignedIn() {
  return Boolean(getToken() && getStoredUser());
}

function persistAuth(token, user) {
  memoryToken = token;
  memoryUser = user;
  writeStorage(TOKEN_KEY, token);
  writeStorage(USER_KEY, JSON.stringify(user));
}

function persistUser(user) {
  memoryUser = user;
  writeStorage(USER_KEY, JSON.stringify(user));
}

/** Store token + user after login/register and notify the shell. */
function saveAuth(token, user) {
  persistAuth(token, user);
  emit(AUTH_EVENTS.CHANGE, { user });
}

/**
 * Clear stored token + user. Exported so POST /reset (which rotates tokens)
 * and Logout can return the app to a clean signed-out state.
 */
export function clearAuth() {
  memoryToken = null;
  memoryUser = null;
  removeStorage(TOKEN_KEY);
  removeStorage(USER_KEY);
  emit(AUTH_EVENTS.CHANGE, { user: null });
}

// ------------------------------------------------------ error handling
function normalizeErrorEnvelope(payload, status) {
  const fallbackCode =
    STATUS_ERROR_CODES[status] || (status >= 500 ? 'internal_error' : 'http_error');
  const fallbackDetail = `Request failed (HTTP ${status})`;

  if (payload && typeof payload === 'object') {
    const rawCode = payload.error ?? payload.code;
    const rawDetail = payload.detail ?? payload.message;
    const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : fallbackCode;

    let detail = fallbackDetail;
    if (typeof rawDetail === 'string' && rawDetail.trim()) {
      detail = rawDetail;
    } else if (rawDetail !== undefined && rawDetail !== null) {
      detail = typeof rawDetail === 'object' ? JSON.stringify(rawDetail) : String(rawDetail);
    }
    return { error: code, detail };
  }

  return { error: fallbackCode, detail: fallbackDetail };
}

function handleUnauthorized(mode, error) {
  const hadSession = Boolean(getToken() || getStoredUser());
  clearAuth();
  if (mode === 'redirect') {
    emit(AUTH_EVENTS.EXPIRED, {
      notice: hadSession
        ? 'Your session has expired. Please sign in again.'
        : 'Please sign in to continue.',
      status: error?.status ?? 401,
    });
  }
  // mode === 'silent': auth is cleared quietly (used by session restore).
}

// ---------------------------------------------------------- core request
async function request(path, { method = 'GET', body, auth = true, on401 = 'redirect', signal } = {}) {
  const headers = { Accept: 'application/json' };
  const token = auth ? getToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;

  const init = { method, headers };
  if (signal) init.signal = signal;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError(
      0,
      'network_error',
      'Unable to reach the server. Check your connection and try again.'
    );
  }

  const rawText = await response.text().catch(() => '');
  let payload;
  let parsed = false;
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
      parsed = true;
    } catch {
      parsed = false;
    }
  }

  if (!response.ok) {
    const envelope = normalizeErrorEnvelope(parsed ? payload : null, response.status);
    const error = new ApiError(response.status, envelope.error, envelope.detail);
    if (response.status === 401 && auth) {
      handleUnauthorized(on401, error);
    }
    throw error;
  }

  if (!rawText) return null;
  if (!parsed) {
    throw new ApiError(
      response.status,
      'invalid_response',
      'The server returned an unexpected response.'
    );
  }
  return payload;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runMock(fn, { on401 = 'redirect' } = {}) {
  await wait(MOCK_DELAY_MS);
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && on401 !== 'ignore') {
      handleUnauthorized(on401, err);
    }
    throw err;
  }
}

// ------------------------------------------------------ payload helpers
function stripUndefinedKeys(payload) {
  const out = {};
  if (!payload || typeof payload !== 'object') return out;
  for (const [key, value] of Object.entries(payload)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Keep only patchable fields with non-null, non-undefined values. */
export function stripIssuePatch(patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  for (const key of ['status', 'category', 'priority', 'note', 'assigned_to_id']) {
    const value = patch[key];
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * Build the /issues query string.
 * `mine` is appended ONLY when strictly true (never a bare `?mine`),
 * and `sort` is forwarded only for the contract's newest|priority values.
 */
export function buildIssueQuery(params = {}) {
  const query = new URLSearchParams();
  const {
    category,
    location_id,
    status,
    q,
    mine,
    assigned_to_me,
    sort,
    page,
    page_size,
  } = params || {};

  if (category) query.set('category', String(category));
  if (location_id) query.set('location_id', String(location_id));
  if (status) query.set('status', String(status));
  if (q !== undefined && q !== null && String(q).trim() !== '') {
    query.set('q', String(q).trim());
  }
  if (mine === true) query.set('mine', 'true');
  if (assigned_to_me === true) query.set('assigned_to_me', 'true');
  if (sort === 'newest' || sort === 'priority') query.set('sort', sort);
  if (page !== undefined && page !== null && page !== '') query.set('page', String(page));
  if (page_size !== undefined && page_size !== null && page_size !== '') {
    query.set('page_size', String(page_size));
  }

  const text = query.toString();
  return text ? `?${text}` : '';
}

// ============================================================ endpoints
// 1. GET /health (public)
export async function health(options = {}) {
  if (USE_MOCK) return runMock(() => mock.health(), { on401: 'ignore' });
  return request('/health', { auth: false, signal: options.signal });
}

// 2. GET /meta (public)
export async function getMeta(options = {}) {
  if (USE_MOCK) return runMock(() => mock.getMeta(), { on401: 'ignore' });
  return request('/meta', { auth: false, signal: options.signal });
}

// 3. POST /auth/register (public)
export async function register(payload = {}, options = {}) {
  // Never forward client-only confirm_password; department is staff-only.
  const body = {
    name: payload.name,
    email: payload.email,
    password: payload.password,
    role: payload.role,
  };
  if (payload.role === 'staff' && payload.department !== undefined) {
    body.department = payload.department;
  }
  if (payload.admin_code !== undefined) body.admin_code = payload.admin_code;
  if (payload.campus_id !== undefined) body.campus_id = payload.campus_id;

  let result;
  if (USE_MOCK) {
    result = await runMock(() => mock.register(body), { on401: 'ignore' });
  } else {
    result = await request('/auth/register', {
      method: 'POST',
      body,
      auth: false,
      on401: 'ignore',
      signal: options.signal,
    });
  }
  saveAuth(result.token, result.user);
  return result;
}

// 4. POST /auth/login (public)
export async function login(payload = {}, options = {}) {
  let result;
  if (USE_MOCK) {
    result = await runMock(() => mock.login(payload), { on401: 'ignore' });
  } else {
    result = await request('/auth/login', {
      method: 'POST',
      body: { email: payload.email, password: payload.password },
      auth: false,
      on401: 'ignore',
      signal: options.signal,
    });
  }
  saveAuth(result.token, result.user);
  return result;
}

// 4a. POST /auth/forgot-password (public)
export async function forgotPassword(email, options = {}) {
  const value = typeof email === 'string' ? email : String(email?.email ?? '');
  if (USE_MOCK) {
    return runMock(() => mock.forgotPassword({ email: value }), { on401: 'ignore' });
  }
  return request('/auth/forgot-password', {
    method: 'POST',
    body: { email: value },
    auth: false,
    on401: 'ignore',
    signal: options.signal,
  });
}

// 4b. POST /auth/reset-password (public)
export async function resetPassword(payload = {}, options = {}) {
  const body = {
    email: payload.email,
    code: payload.code,
    new_password: payload.new_password,
  };
  if (USE_MOCK) {
    return runMock(() => mock.resetPassword(body), { on401: 'ignore' });
  }
  return request('/auth/reset-password', {
    method: 'POST',
    body,
    auth: false,
    on401: 'ignore',
    signal: options.signal,
  });
}

// 5. GET /auth/me
export async function getMe(options = {}) {
  const on401 = options.on401 === 'silent' ? 'silent' : 'redirect';
  const user = USE_MOCK
    ? await runMock(() => mock.getMe(getToken()), { on401 })
    : await request('/auth/me', { on401, signal: options.signal });

  // Keep the cached user fresh for the shell footer/role guards.
  if (user) {
    persistUser(user);
    emit(AUTH_EVENTS.CHANGE, { user });
  }
  return user;
}

// 6. POST /issues/analyze
export async function analyzeIssue(payload = {}, options = {}) {
  if (USE_MOCK) {
    return runMock(() => mock.analyzeIssue(getToken(), stripUndefinedKeys(payload)));
  }
  return request('/issues/analyze', {
    method: 'POST',
    body: stripUndefinedKeys(payload),
    signal: options.signal,
  });
}

// 7. POST /issues
export async function createIssue(payload = {}, options = {}) {
  if (USE_MOCK) {
    return runMock(() => mock.createIssue(getToken(), stripUndefinedKeys(payload)));
  }
  return request('/issues', {
    method: 'POST',
    body: stripUndefinedKeys(payload),
    signal: options.signal,
  });
}

// 8. GET /issues
export async function listIssues(params = {}, options = {}) {
  if (USE_MOCK) {
    return runMock(() => mock.listIssues(getToken(), params));
  }
  return request(`/issues${buildIssueQuery(params)}`, { signal: options.signal });
}

// 9. GET /issues/{id}
export async function getIssue(id, options = {}) {
  const issueId = encodeURIComponent(String(id));
  if (USE_MOCK) {
    return runMock(() => mock.getIssue(getToken(), id));
  }
  return request(`/issues/${issueId}`, { signal: options.signal });
}

// 10. PATCH /issues/{id} (admin)
export async function updateIssue(id, patch = {}, options = {}) {
  const body = stripIssuePatch(patch);
  if (Object.keys(body).length === 0) {
    // Never send an empty patch or explicit nulls to the backend (422).
    throw new ApiError(422, 'validation_error', 'Provide at least one field to update.');
  }
  const issueId = encodeURIComponent(String(id));
  if (USE_MOCK) {
    return runMock(() => mock.updateIssue(getToken(), id, body));
  }
  return request(`/issues/${issueId}`, {
    method: 'PATCH',
    body,
    signal: options.signal,
  });
}

// 11. POST /issues/{id}/support
export async function supportIssue(id, options = {}) {
  const issueId = encodeURIComponent(String(id));
  if (USE_MOCK) {
    return runMock(() => mock.supportIssue(getToken(), id));
  }
  return request(`/issues/${issueId}/support`, {
    method: 'POST',
    signal: options.signal,
  });
}

// 11a. GET /staff (admin)
export async function listStaff(options = {}) {
  if (USE_MOCK) {
    return runMock(() => mock.listStaff(getToken()));
  }
  return request('/staff', { signal: options.signal });
}

// 11b. POST /issues/{id}/submit-resolution (assigned staff)
export async function submitResolution(id, payload = {}, options = {}) {
  const issueId = encodeURIComponent(String(id));
  const body = { note: payload?.note };
  if (payload?.photo !== undefined && payload?.photo !== null && payload?.photo !== '') {
    body.photo = payload.photo;
  }
  if (USE_MOCK) {
    return runMock(() => mock.submitResolution(getToken(), id, body));
  }
  return request(`/issues/${issueId}/submit-resolution`, {
    method: 'POST',
    body,
    signal: options.signal,
  });
}

// 11c. POST /issues/{id}/verify (admin)
export async function verifyIssue(id, payload = {}, options = {}) {
  const issueId = encodeURIComponent(String(id));
  const body = { approved: payload?.approved === true };
  if (payload?.note !== undefined && payload?.note !== null) {
    body.note = payload.note;
  }
  if (USE_MOCK) {
    return runMock(() => mock.verifyIssue(getToken(), id, body));
  }
  return request(`/issues/${issueId}/verify`, {
    method: 'POST',
    body,
    signal: options.signal,
  });
}

// 12. GET /analytics/summary (public)
export async function getAnalyticsSummary(options = {}) {
  if (USE_MOCK) return runMock(() => mock.getAnalyticsSummary(), { on401: 'ignore' });
  return request('/analytics/summary', { auth: false, signal: options.signal });
}

// 13. GET /suggestions (public)
export async function getSuggestions(category = null, options = {}) {
  let cat = category;
  let opts = options;
  // Allow getSuggestions({ category: 'water' }) as well as getSuggestions('water').
  if (category && typeof category === 'object') {
    cat = category.category ?? null;
    opts = category;
  }
  if (USE_MOCK) return runMock(() => mock.getSuggestions(cat), { on401: 'ignore' });
  const query = cat ? `?category=${encodeURIComponent(cat)}` : '';
  return request(`/suggestions${query}`, { auth: false, signal: opts.signal });
}

// 14. POST /reset (admin)
export async function resetDemo(options = {}) {
  let result;
  if (USE_MOCK) {
    result = await runMock(() => mock.resetDemo(getToken()));
  } else {
    result = await request('/reset', {
      method: 'POST',
      on401: 'redirect',
      signal: options.signal,
    });
  }
  // Reset re-seeds users with fresh password hashes, so the rotated token is
  // no longer valid. Clear local auth so the app returns to Login cleanly.
  clearAuth();
  emit(AUTH_EVENTS.RESET, { status: result?.status ?? 'reset' });
  return result;
}

export const isMockMode = USE_MOCK;
