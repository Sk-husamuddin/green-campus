// ==================================================================
// Auth view: Login / Register tab switcher (desktop + mobile + states).
// - Login: email, password, inline API error, 3 one-click demo chips
// - Register: name, email, password (8+ helper), role pills, admin_code
//   shown only when role === 'admin', inline {error, detail} box
// - Session restore on page load via GET /api/auth/me (silent on 401)
// ==================================================================
import {
  ApiError,
  clearAuth,
  getMe,
  getStoredUser,
  getToken,
  login as apiLogin,
  register as apiRegister,
} from '../api/client.js';
import { BRAND_MARK } from '../ui/icons.js';
import {
  clearInlineError,
  escapeHtml,
  noticeHtml,
  setInlineError,
} from '../utils/escape.js';

export const DEMO_ACCOUNTS = Object.freeze([
  { key: 'student', label: 'Student', email: 'student@greencampus.edu', password: 'Student@123' },
  { key: 'faculty', label: 'Faculty', email: 'faculty@greencampus.edu', password: 'Faculty@123' },
  { key: 'admin', label: 'Admin', email: 'admin@greencampus.edu', password: 'Admin@123' },
]);

export const STAFF_DEMO_ACCOUNTS = Object.freeze([
  { key: 'water_staff', label: 'Water', email: 'water.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'electricity_staff', label: 'Electrical', email: 'electricity.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'waste_staff', label: 'Waste', email: 'waste.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'green_staff', label: 'Green Space', email: 'green.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'maintenance_staff', label: 'General', email: 'maintenance.staff@greencampus.edu', password: 'Staff@123' },
]);

const ROLES = [
  { id: 'student', label: 'Student' },
  { id: 'faculty', label: 'Faculty' },
  { id: 'admin', label: 'Admin' },
  { id: 'staff', label: 'Staff' },
];

function needsAdminCode(role) {
  return role === 'admin' || role === 'staff';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TAB_COPY = {
  login: {
    title: 'Welcome back',
    subtitle: 'Sign in to report issues, support fixes, and track campus progress.',
  },
  register: {
    title: 'Create your account',
    subtitle: 'Join Green Campus to report sustainability issues and follow progress.',
  },
};

/**
 * Restore the session on page load when a token is in localStorage.
 * A 401 clears auth silently (no redirect / no toast). Network failures keep
 * the cached user so the shell still works while the API is temporarily down.
 */
export async function restoreSession() {
  if (!getToken()) return null;
  try {
    return await getMe({ on401: 'silent' });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      clearAuth();
      return null;
    }
    return getStoredUser();
  }
}

export function createAuthView({ onAuthSuccess } = {}) {
  const root = document.getElementById('view-auth');

  let activeTab = 'login';
  let notice = null;
  let submitting = false;
  let selectedRole = 'student';
  let draftEmail = '';
  let navigate = () => {};

  if (!root) {
    return { onEnter() {}, onLeave() {}, showNotice() {} };
  }

  // ---------------------------------------------------------- renderers
  function shellMarkup() {
    const copy = TAB_COPY[activeTab] || TAB_COPY.login;
    return `
      <div class="auth-wrap">
        <section class="auth-card glass-card" aria-labelledby="auth-title">
          <header class="auth-head">
            <div class="auth-brand">
              <span class="auth-brand__mark" aria-hidden="true">${BRAND_MARK}</span>
              <p class="auth-eyebrow">Green Campus</p>
            </div>
            <h1 class="auth-title" id="auth-title">${escapeHtml(copy.title)}</h1>
            <p class="auth-subtitle">${escapeHtml(copy.subtitle)}</p>
          </header>

          <div class="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button type="button" class="auth-tab" role="tab" id="auth-tab-login"
              data-auth-tab="login" aria-selected="true" aria-controls="auth-panel" tabindex="0">Login</button>
            <button type="button" class="auth-tab" role="tab" id="auth-tab-register"
              data-auth-tab="register" aria-selected="false" aria-controls="auth-panel" tabindex="-1">Register</button>
          </div>

          <div id="auth-notice-slot" hidden></div>
          <div id="auth-panel" role="tabpanel" aria-labelledby="auth-tab-login"></div>
        </section>
      </div>
    `;
  }

  function loginMarkup() {
    return `
      <form class="auth-form" id="login-form" novalidate autocomplete="on">
        <div class="gc-field">
          <label class="gc-field__label" for="login-email">Email</label>
          <input class="gc-input" id="login-email" name="email" type="email" inputmode="email"
            autocomplete="email" placeholder="you@greencampus.edu" maxlength="254" required
            value="${escapeHtml(draftEmail)}" aria-describedby="login-email-error" />
          <p class="gc-field__error" id="login-email-error" role="alert" hidden></p>
        </div>
        <div class="gc-field">
          <label class="gc-field__label" for="login-password">Password</label>
          <input class="gc-input" id="login-password" name="password" type="password"
            autocomplete="current-password" placeholder="Enter your password" maxlength="128" required
            aria-describedby="login-password-error" />
          <p class="gc-field__error" id="login-password-error" role="alert" hidden></p>
        </div>
        <div id="login-api-error" data-api-error hidden></div>
        <button type="submit" class="gc-btn gc-btn--primary auth-submit" id="login-submit">
          <span class="auth-submit__spinner" aria-hidden="true"></span>
          <span data-submit-label>Sign in</span>
        </button>
      </form>

      <div class="auth-demo">
        <p class="auth-demo__label">Quick demo access</p>
        <div class="auth-demo__chips" role="group" aria-label="Fill demo credentials">
          ${DEMO_ACCOUNTS.map(
            (account) => `<button type="button" class="auth-chip" data-demo="${escapeHtml(account.key)}"
              title="Fill ${escapeHtml(account.email)}">${escapeHtml(account.label)}</button>`
          ).join('')}
        </div>
        <p class="auth-demo__sublabel">Department Staff Demo</p>
        <div class="auth-demo__chips auth-demo__chips--staff" role="group" aria-label="Fill department staff demo credentials">
          ${STAFF_DEMO_ACCOUNTS.map(
            (account) => `<button type="button" class="auth-chip auth-chip--staff" data-demo="${escapeHtml(account.key)}"
              title="Fill ${escapeHtml(account.email)}">${escapeHtml(account.label)}</button>`
          ).join('')}
        </div>
        <p class="auth-demo__hint" id="demo-hint" aria-live="polite"></p>
      </div>
    `;
  }

  function registerMarkup() {
    const rolesHtml = ROLES.map((role) => {
      const checked = role.id === selectedRole;
      return `<button type="button" class="auth-role" role="radio" data-role="${escapeHtml(role.id)}"
        aria-checked="${checked}" tabindex="${checked ? '0' : '-1'}">${escapeHtml(role.label)}</button>`;
    }).join('');

    return `
      <form class="auth-form" id="register-form" novalidate autocomplete="on">
        <div class="gc-field">
          <label class="gc-field__label" for="reg-name">Name</label>
          <input class="gc-input" id="reg-name" name="name" type="text" autocomplete="name"
            placeholder="e.g. Priya Nair" maxlength="80" required aria-describedby="reg-name-error" />
          <p class="gc-field__error" id="reg-name-error" role="alert" hidden></p>
        </div>
        <div class="gc-field">
          <label class="gc-field__label" for="reg-email">Email</label>
          <input class="gc-input" id="reg-email" name="email" type="email" inputmode="email"
            autocomplete="email" placeholder="you@greencampus.edu" maxlength="254" required
            value="${escapeHtml(draftEmail)}" aria-describedby="reg-email-error" />
          <p class="gc-field__error" id="reg-email-error" role="alert" hidden></p>
        </div>
        <div class="gc-field">
          <label class="gc-field__label" for="reg-password">Password</label>
          <input class="gc-input" id="reg-password" name="password" type="password"
            autocomplete="new-password" placeholder="Create a password" minlength="8" maxlength="128"
            required aria-describedby="reg-password-hint reg-password-error" />
          <p class="gc-field__hint" id="reg-password-hint">At least 8 characters.</p>
          <p class="gc-field__error" id="reg-password-error" role="alert" hidden></p>
        </div>

        <fieldset class="gc-field gc-field--fieldset">
          <legend class="gc-field__label">Role</legend>
          <div class="auth-roles" id="reg-role-group" role="radiogroup" aria-label="Campus role">
            ${rolesHtml}
          </div>
        </fieldset>

        <div class="gc-field" id="admin-code-field" ${needsAdminCode(selectedRole) ? '' : 'hidden'}>
          <label class="gc-field__label" for="reg-admin-code">Admin code</label>
          <input class="gc-input" id="reg-admin-code" name="admin_code" type="password"
            autocomplete="off" placeholder="Enter campus admin code" maxlength="128"
            aria-describedby="reg-admin-code-hint reg-admin-code-error" />
          <p class="gc-field__hint" id="reg-admin-code-hint">Required for admin and staff accounts. Ask your campus coordinator for the code.</p>
          <p class="gc-field__error" id="reg-admin-code-error" role="alert" hidden></p>
        </div>

        <div id="register-api-error" data-api-error hidden></div>
        <button type="submit" class="gc-btn gc-btn--primary auth-submit" id="register-submit">
          <span class="auth-submit__spinner" aria-hidden="true"></span>
          <span data-submit-label>Create account</span>
        </button>
      </form>

      <p class="auth-switch-note">Already have an account?
        <button type="button" class="auth-link-btn" data-auth-tab="login">Sign in</button>
      </p>
    `;
  }

  function syncTabs() {
    const copy = TAB_COPY[activeTab] || TAB_COPY.login;
    const title = root.querySelector('#auth-title');
    if (title) title.textContent = copy.title;
    const subtitle = root.querySelector('.auth-subtitle');
    if (subtitle) subtitle.textContent = copy.subtitle;

    root.querySelectorAll('.auth-tab[role="tab"]').forEach((tab) => {
      const selected = tab.dataset.authTab === activeTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    const panel = root.querySelector('#auth-panel');
    if (panel) panel.setAttribute('aria-labelledby', `auth-tab-${activeTab}`);
  }

  function renderNotice() {
    const slot = root.querySelector('#auth-notice-slot');
    if (!slot) return;
    if (notice && notice.text) {
      slot.innerHTML = noticeHtml(notice.text);
      slot.hidden = false;
    } else {
      slot.innerHTML = '';
      slot.hidden = true;
    }
  }

  function renderPanel(tab) {
    activeTab = tab === 'register' ? 'register' : 'login';
    selectedRole = selectedRole === 'admin' && activeTab === 'register' ? 'admin' : 'student';
    if (activeTab !== 'register') selectedRole = 'student';
    const panel = root.querySelector('#auth-panel');
    if (!panel) return;
    panel.innerHTML = activeTab === 'register' ? registerMarkup() : loginMarkup();
    syncTabs();
  }

  function renderAll() {
    root.innerHTML = shellMarkup();
    renderNotice();
    renderPanel(activeTab);
  }

  // ------------------------------------------------------------- helpers
  function setFieldError(inputId, message) {
    const input = root.querySelector(`#${inputId}`);
    const error = root.querySelector(`#${inputId}-error`);
    if (error) {
      error.textContent = message || '';
      error.hidden = !message;
    }
    if (input) {
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  function clearFormErrors(form) {
    form.querySelectorAll('.gc-field__error').forEach((el) => {
      el.textContent = '';
      el.hidden = true;
    });
    form.querySelectorAll('[aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
    const apiBox = form.querySelector('[data-api-error]');
    if (apiBox) clearInlineError(apiBox);
  }

  function setFormLoading(form, loading, loadingLabel) {
    submitting = Boolean(loading);
    const submitBtn = form.querySelector('button[type="submit"]');
    const label = submitBtn?.querySelector('[data-submit-label]');

    form.querySelectorAll('input, button').forEach((control) => {
      control.disabled = submitting;
    });

    if (submitBtn) {
      submitBtn.classList.toggle('is-loading', submitting);
      submitBtn.setAttribute('aria-busy', String(submitting));
    }
    if (label) {
      if (submitting) {
        label.textContent = loadingLabel;
      } else {
        label.textContent = form.id === 'login-form' ? 'Sign in' : 'Create account';
      }
    }
  }

  function setSelectedRole(role) {
    if (!ROLES.some((item) => item.id === role)) return;
    selectedRole = role;

    root.querySelectorAll('.auth-role').forEach((btn) => {
      const checked = btn.dataset.role === role;
      btn.setAttribute('aria-checked', String(checked));
      btn.tabIndex = checked ? 0 : -1;
    });

    const adminField = root.querySelector('#admin-code-field');
    if (adminField) adminField.hidden = !needsAdminCode(role);

    if (!needsAdminCode(role)) {
      const input = root.querySelector('#reg-admin-code');
      if (input) {
        input.value = '';
        input.removeAttribute('aria-invalid');
      }
      setFieldError('reg-admin-code', '');
    }
  }

  function switchTab(tab) {
    const nextTab = tab === 'register' ? 'register' : 'login';
    if (submitting || nextTab === activeTab) return;
    const emailInput = root.querySelector('#login-email, #reg-email');
    if (emailInput) draftEmail = emailInput.value;
    // Optimistic local switch, then keep the URL hash in sync (router re-enters).
    renderPanel(nextTab);
    renderNotice();
    navigate(nextTab === 'register' ? '/register' : '/login');
  }

  // -------------------------------------------------------------- actions
  async function handleLogin(form) {
    const emailInput = form.querySelector('#login-email');
    const passwordInput = form.querySelector('#login-password');
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    clearFormErrors(form);

    let firstInvalid = null;
    if (!email) {
      setFieldError('login-email', 'Enter your email address.');
      firstInvalid = firstInvalid || emailInput;
    } else if (!EMAIL_RE.test(email)) {
      setFieldError('login-email', 'Enter a valid email address.');
      firstInvalid = firstInvalid || emailInput;
    }
    if (!password) {
      setFieldError('login-password', 'Enter your password.');
      firstInvalid = firstInvalid || passwordInput;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    draftEmail = email;
    notice = null;
    renderNotice();
    setFormLoading(form, true, 'Signing in...');

    try {
      const result = await apiLogin({ email, password });
      setFormLoading(form, false, 'Sign in');
      draftEmail = '';
      if (typeof onAuthSuccess === 'function') {
        onAuthSuccess(result.user, { mode: 'login' });
      }
    } catch (err) {
      setFormLoading(form, false, 'Sign in');
      if (err && err.name === 'AbortError') return;
      const apiBox = form.querySelector('#login-api-error');
      setInlineError(apiBox, err, {
        error: 'login_failed',
        detail: 'Unable to sign in. Please try again.',
      });
    }
  }

  async function handleRegister(form) {
    const nameInput = form.querySelector('#reg-name');
    const emailInput = form.querySelector('#reg-email');
    const passwordInput = form.querySelector('#reg-password');
    const adminInput = form.querySelector('#reg-admin-code');

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const role = selectedRole;
    const adminCode = adminInput ? adminInput.value.trim() : '';

    clearFormErrors(form);

    let firstInvalid = null;
    if (!name) {
      setFieldError('reg-name', 'Enter your name.');
      firstInvalid = firstInvalid || nameInput;
    } else if (name.length > 80) {
      setFieldError('reg-name', 'Name must be 80 characters or fewer.');
      firstInvalid = firstInvalid || nameInput;
    }

    if (!email) {
      setFieldError('reg-email', 'Enter your email address.');
      firstInvalid = firstInvalid || emailInput;
    } else if (!EMAIL_RE.test(email)) {
      setFieldError('reg-email', 'Enter a valid email address.');
      firstInvalid = firstInvalid || emailInput;
    }

    if (!password) {
      setFieldError('reg-password', 'Enter a password.');
      firstInvalid = firstInvalid || passwordInput;
    } else if (password.length < 8) {
      setFieldError('reg-password', 'Password must be at least 8 characters.');
      firstInvalid = firstInvalid || passwordInput;
    } else if (password.length > 128) {
      setFieldError('reg-password', 'Password must be 128 characters or fewer.');
      firstInvalid = firstInvalid || passwordInput;
    }

    if (needsAdminCode(role) && !adminCode) {
      setFieldError('reg-admin-code', `Admin code is required for ${role} accounts.`);
      if (adminInput) firstInvalid = firstInvalid || adminInput;
    }

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    const payload = { name, email, password, role };
    if (needsAdminCode(role)) payload.admin_code = adminCode;

    draftEmail = email;
    notice = null;
    renderNotice();
    setFormLoading(form, true, 'Creating account...');

    try {
      const result = await apiRegister(payload);
      setFormLoading(form, false, 'Create account');
      draftEmail = '';
      if (typeof onAuthSuccess === 'function') {
        onAuthSuccess(result.user, { mode: 'register' });
      }
    } catch (err) {
      setFormLoading(form, false, 'Create account');
      if (err && err.name === 'AbortError') return;

      const apiBox = form.querySelector('#register-api-error');
      setInlineError(apiBox, err, {
        error: 'register_failed',
        detail: 'Unable to create your account. Please try again.',
      });

      if (err && err.status === 403 && needsAdminCode(role) && adminInput) {
        adminInput.setAttribute('aria-invalid', 'true');
        adminInput.focus();
      } else if (err && err.status === 409) {
        emailInput.setAttribute('aria-invalid', 'true');
      }
    }
  }

  // ------------------------------------------------------------- events
  root.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();
    if (submitting) return;
    if (form.id === 'login-form') handleLogin(form);
    else if (form.id === 'register-form') handleRegister(form);
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const demoTab = target.closest('[data-auth-tab]');
    if (demoTab) {
      event.preventDefault();
      if (demoTab.classList.contains('auth-tab') && demoTab.getAttribute('aria-selected') === 'true') {
        return;
      }
      switchTab(demoTab.dataset.authTab);
      return;
    }

    const chip = target.closest('[data-demo]');
    if (chip) {
      if (submitting) return;
      const account = [...DEMO_ACCOUNTS, ...STAFF_DEMO_ACCOUNTS].find(
        (item) => item.key === chip.dataset.demo
      );
      if (!account) return;
      const emailInput = root.querySelector('#login-email');
      const passwordInput = root.querySelector('#login-password');
      const hint = root.querySelector('#demo-hint');
      const form = root.querySelector('#login-form');
      if (emailInput) emailInput.value = account.email;
      if (passwordInput) passwordInput.value = account.password;
      draftEmail = account.email;
      if (form) clearFormErrors(form);
      if (hint) hint.textContent = `${account.label} demo credentials filled. Select Sign in to continue.`;
      root.querySelector('#login-submit')?.focus();
      return;
    }

    const roleBtn = target.closest('.auth-role');
    if (roleBtn) {
      if (submitting) return;
      setSelectedRole(roleBtn.dataset.role);
    }
  });

  root.addEventListener('input', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.id === 'login-email' || input.id === 'reg-email') {
      draftEmail = input.value;
    }
    if (input.id === 'login-email' || input.id === 'login-password') {
      const hint = root.querySelector('#demo-hint');
      if (hint && hint.textContent) hint.textContent = '';
    }
    if (input.getAttribute('aria-invalid') === 'true') {
      setFieldError(input.id, '');
    }
  });

  root.addEventListener('keydown', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const tab = target.closest('.auth-tab[role="tab"]');
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const tabs = Array.from(root.querySelectorAll('.auth-tab[role="tab"]'));
      const index = tabs.indexOf(tab);
      let nextIndex = index;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;
      const nextTab = tabs[nextIndex]?.dataset.authTab;
      if (nextTab) {
        switchTab(nextTab);
        setTimeout(() => root.querySelector(`.auth-tab[data-auth-tab="${nextTab}"]`)?.focus(), 0);
      }
      return;
    }

    const roleBtn = target.closest('.auth-role');
    if (roleBtn && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const buttons = Array.from(root.querySelectorAll('.auth-role'));
      const index = buttons.indexOf(roleBtn);
      let nextIndex = index;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % buttons.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = buttons.length - 1;
      const nextRole = buttons[nextIndex]?.dataset.role;
      if (nextRole) {
        setSelectedRole(nextRole);
        buttons[nextIndex]?.focus();
      }
    }
  });

  // ------------------------------------------------------------ lifecycle
  return {
    onEnter(ctx = {}) {
      navigate = typeof ctx.navigate === 'function' ? ctx.navigate : () => {};
      if (ctx.notice && ctx.notice.text) notice = { type: 'info', text: ctx.notice.text };
      submitting = false;
      const tab = ctx.route?.tab === 'register' || ctx.path === '/register' ? 'register' : 'login';
      activeTab = tab;
      selectedRole = 'student';
      renderAll();
    },
    onLeave() {
      submitting = false;
      notice = null;
    },
    showNotice(text) {
      notice = text ? { type: 'info', text: String(text) } : null;
      renderNotice();
    },
  };
}
