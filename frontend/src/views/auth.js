// ==================================================================
// Auth view: Login / Register tab switcher (desktop + mobile + states).
// - Login: email, password (with visibility toggle), inline API error,
//   3 one-click demo chips + 5 department staff demo chips
// - Register: 2-column card with full name, email, password + confirm,
//   role pills (Student | Faculty | Staff | Admin), conditional staff
//   department/coordinator code or admin registration code
// - Session restore on page load via GET /api/auth/me (silent on 401)
// ==================================================================
import {
  ApiError,
  clearAuth,
  forgotPassword as apiForgotPassword,
  getMe,
  getMeta,
  getStoredUser,
  getToken,
  login as apiLogin,
  register as apiRegister,
  resetPassword as apiResetPassword,
} from '../api/client.js';
import { BRAND_MARK, ICONS } from '../ui/icons.js';
import {
  clearInlineError,
  escapeHtml,
  noticeHtml,
  setInlineError,
  showToast,
} from '../utils/escape.js';
import { onLangChange, t } from '../i18n/index.js';
import { langSwitcherHtml } from '../i18n/switcher.js';

export const DEMO_ACCOUNTS = Object.freeze([
  { key: 'student', labelKey: 'auth.demoStudent', email: 'student@greencampus.edu', password: 'Student@123' },
  { key: 'faculty', labelKey: 'auth.demoFaculty', email: 'faculty@greencampus.edu', password: 'Faculty@123' },
  { key: 'admin', labelKey: 'auth.demoAdmin', email: 'admin@greencampus.edu', password: 'Admin@123' },
]);

export const STAFF_DEMO_ACCOUNTS = Object.freeze([
  { key: 'water_staff', labelKey: 'auth.demoWater', email: 'water.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'electricity_staff', labelKey: 'auth.demoElectrical', email: 'electricity.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'waste_staff', labelKey: 'auth.demoWaste', email: 'waste.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'green_staff', labelKey: 'auth.demoGreenSpace', email: 'green.staff@greencampus.edu', password: 'Staff@123' },
  { key: 'maintenance_staff', labelKey: 'auth.demoGeneral', email: 'maintenance.staff@greencampus.edu', password: 'Staff@123' },
]);

const ROLES = [
  { id: 'student', labelKey: 'role.student', hintKey: 'auth.roleHint.student' },
  { id: 'faculty', labelKey: 'role.faculty', hintKey: 'auth.roleHint.faculty' },
  { id: 'staff', labelKey: 'role.staff', hintKey: 'auth.roleHint.staff' },
  { id: 'admin', labelKey: 'role.admin', hintKey: 'auth.roleHint.admin' },
];

const DEPARTMENTS = [
  { id: 'water', labelKey: 'department.water' },
  { id: 'electricity', labelKey: 'department.electricity' },
  { id: 'waste', labelKey: 'department.waste' },
  { id: 'green_space', labelKey: 'department.green_space' },
  { id: 'other', labelKey: 'auth.deptOtherGeneral' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAMPUS_ID_RE = /^[A-Z0-9][A-Z0-9/-]{3,23}$/;

function tabCopy(tab) {
  return tab === 'register'
    ? { title: t('auth.registerTitle'), subtitle: t('auth.registerSubtitle') }
    : { title: t('auth.loginTitle'), subtitle: t('auth.loginSubtitle') };
}

function roleHint(role) {
  const found = ROLES.find((item) => item.id === role) || ROLES[0];
  return t(found.hintKey);
}

function demoAccountLabel(account) {
  return t(account.labelKey);
}

function isStaffRole(role) {
  return role === 'staff';
}

function isAdminRole(role) {
  return role === 'admin';
}

function requiresCampusId(role) {
  return role === 'student' || role === 'faculty';
}

function allowedDomainsText(domains) {
  return domains.map((domain) => `@${domain}`).join(', ');
}

function requiredStar() {
  return '<span class="auth-required" aria-hidden="true">*</span>';
}

function passwordLabelKeys(inputId) {
  if (inputId === 'reg-staff-code') {
    return { show: 'auth.showCoordinatorCode', hide: 'auth.hideCoordinatorCode' };
  }
  if (inputId === 'reg-confirm-password') {
    return { show: 'auth.showConfirmPassword', hide: 'auth.hideConfirmPassword' };
  }
  if (inputId === 'reset-new-password') {
    return { show: 'auth.showNewPassword', hide: 'auth.hideNewPassword' };
  }
  if (inputId === 'reset-confirm-password') {
    return { show: 'auth.showConfirmNewPassword', hide: 'auth.hideConfirmNewPassword' };
  }
  return { show: 'auth.showPassword', hide: 'auth.hidePassword' };
}

function passwordToggleMarkup(inputId) {
  const keys = passwordLabelKeys(inputId);
  const label = t(keys.show);
  return `<button type="button" class="auth-pw-toggle" data-pw-toggle="${escapeHtml(inputId)}"
    aria-label="${escapeHtml(label)}" aria-pressed="false" title="${escapeHtml(label)}">
    <span class="auth-pw-toggle__icon" data-pw-icon>${ICONS.eye}</span>
  </button>`;
}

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
  let submittingLabelKey = '';
  let selectedRole = 'student';
  // Separate per-tab email drafts so Login/demo values never leak into Register.
  let drafts = { login: '', register: '' };
  let allowedDomains = [];
  let metaRequestId = 0;
  let navigate = () => {};
  let mounted = false;
  let demoHintAccount = null;
  // Forgot/Reset password panel state (lives inside the same Auth card).
  let resetMode = false;
  let resetStep = 1; // 1 = email, 2 = code + new password
  let resetState = {
    email: '',
    code: '',
    message: '',
    expiresInMinutes: 10,
    previewCode: null,
  };

  if (!root) {
    return { onEnter() {}, onLeave() {}, showNotice() {} };
  }

  // ---------------------------------------------------------- renderers
  function shellMarkup() {
    const copy = resetMode
      ? {
          title: t('auth.resetTitle'),
          subtitle: resetStep === 2 ? t('auth.resetSubtitleCode') : t('auth.resetSubtitle'),
        }
      : tabCopy(activeTab);
    return `
      <div class="auth-wrap ${activeTab === 'register' && !resetMode ? 'auth-wrap--register' : 'auth-wrap--login'}">
        <section class="auth-card glass-card" aria-labelledby="auth-title">
          <div class="auth-topbar">
            ${langSwitcherHtml({ variant: 'paper' })}
          </div>
          <header class="auth-head">
            <div class="auth-brand">
              <span class="auth-brand__mark" aria-hidden="true">${BRAND_MARK}</span>
              <p class="auth-eyebrow">${escapeHtml(t('brand.name'))}</p>
            </div>
            <h1 class="auth-title" id="auth-title">${escapeHtml(copy.title)}</h1>
            <p class="auth-subtitle">${escapeHtml(copy.subtitle)}</p>
          </header>

          <div class="auth-tabs" role="tablist" aria-label="${escapeHtml(t('auth.tabsAria'))}"${resetMode ? ' hidden' : ''}>
            <button type="button" class="auth-tab" role="tab" id="auth-tab-login"
              data-auth-tab="login" aria-selected="${activeTab === 'login'}" aria-controls="auth-panel" tabindex="${activeTab === 'login' ? '0' : '-1'}">${escapeHtml(t('auth.tabLogin'))}</button>
            <button type="button" class="auth-tab" role="tab" id="auth-tab-register"
              data-auth-tab="register" aria-selected="${activeTab === 'register'}" aria-controls="auth-panel" tabindex="${activeTab === 'register' ? '0' : '-1'}">${escapeHtml(t('auth.tabRegister'))}</button>
          </div>

          <div id="auth-notice-slot" hidden></div>
          <div id="auth-panel" role="tabpanel" aria-labelledby="${resetMode ? 'auth-title' : `auth-tab-${activeTab}`}"></div>
        </section>
      </div>
    `;
  }

  function loginMarkup() {
    const demoHint = demoHintAccount
      ? t('auth.demoFilled', { label: demoAccountLabel(demoHintAccount) })
      : '';
    return `
      <form class="auth-form" id="login-form" novalidate autocomplete="on">
        <div class="gc-field">
          <label class="gc-field__label" for="login-email">${escapeHtml(t('auth.email'))}</label>
          <input class="gc-input" id="login-email" name="login_email" type="email" inputmode="email"
            autocomplete="username" placeholder="${escapeHtml(t('auth.emailPlaceholder'))}" maxlength="254" required
            value="${escapeHtml(drafts.login)}" aria-describedby="login-email-error" />
          <p class="gc-field__error" id="login-email-error" role="alert" hidden></p>
        </div>
        <div class="gc-field">
          <div class="gc-field__label-row auth-label-row">
            <label class="gc-field__label" for="login-password">${escapeHtml(t('auth.password'))}</label>
            <button type="button" class="auth-forgot-btn" data-action="open-reset">${escapeHtml(t('auth.forgotPassword'))}</button>
          </div>
          <div class="auth-input-wrap">
            <input class="gc-input" id="login-password" name="login_password" type="password"
              autocomplete="current-password" placeholder="${escapeHtml(t('auth.enterPassword'))}" maxlength="128" required
              aria-describedby="login-password-error" />
            ${passwordToggleMarkup('login-password')}
          </div>
          <p class="gc-field__error" id="login-password-error" role="alert" hidden></p>
        </div>
        <div id="login-api-error" data-api-error hidden></div>
        <button type="submit" class="gc-btn gc-btn--primary auth-submit" id="login-submit">
          <span class="auth-submit__spinner" aria-hidden="true"></span>
          <span data-submit-label>${escapeHtml(t('auth.signIn'))}</span>
        </button>
      </form>

      <div class="auth-demo">
        <p class="auth-demo__label">${escapeHtml(t('auth.quickDemo'))}</p>
        <div class="auth-demo__chips" role="group" aria-label="${escapeHtml(t('auth.demoChipsAria'))}">
          ${DEMO_ACCOUNTS.map(
            (account) => `<button type="button" class="auth-chip" data-demo="${escapeHtml(account.key)}"
              title="${escapeHtml(t('auth.fillEmail', { email: account.email }))}">${escapeHtml(demoAccountLabel(account))}</button>`
          ).join('')}
        </div>
        <p class="auth-demo__sublabel">${escapeHtml(t('auth.staffDemo'))}</p>
        <div class="auth-demo__chips auth-demo__chips--staff" role="group" aria-label="${escapeHtml(t('auth.staffDemoAria'))}">
          ${STAFF_DEMO_ACCOUNTS.map(
            (account) => `<button type="button" class="auth-chip auth-chip--staff" data-demo="${escapeHtml(account.key)}"
              title="${escapeHtml(t('auth.fillEmail', { email: account.email }))}">${escapeHtml(demoAccountLabel(account))}</button>`
          ).join('')}
        </div>
        <p class="auth-demo__hint" id="demo-hint" aria-live="polite">${escapeHtml(demoHint)}</p>
      </div>
    `;
  }

  function registerMarkup() {
    const rolesHtml = ROLES.map((role) => {
      const checked = role.id === selectedRole;
      return `<button type="button" class="auth-role" role="radio" data-role="${escapeHtml(role.id)}"
        aria-checked="${checked}" tabindex="${checked ? '0' : '-1'}">${escapeHtml(t(role.labelKey))}</button>`;
    }).join('');

    const departmentsHtml = DEPARTMENTS.map(
      (dept) => `<option value="${escapeHtml(dept.id)}">${escapeHtml(t(dept.labelKey))}</option>`
    ).join('');

    const staffHidden = isStaffRole(selectedRole) ? '' : ' hidden';
    const adminHidden = isAdminRole(selectedRole) ? '' : ' hidden';
    const campusHidden = requiresCampusId(selectedRole) ? '' : ' hidden';
    const domainsText = allowedDomains.length
      ? t('auth.accepted', { domains: allowedDomainsText(allowedDomains) })
      : '';

    return `
      <form class="auth-form auth-form--register" id="register-form" novalidate autocomplete="on">
        <div class="auth-grid">
          <div class="gc-field">
            <label class="gc-field__label" for="reg-name">${escapeHtml(t('auth.fullName'))} ${requiredStar()}</label>
            <input class="gc-input" id="reg-name" name="name" type="text" autocomplete="name"
              placeholder="${escapeHtml(t('auth.fullNamePlaceholder'))}" maxlength="80" required aria-describedby="reg-name-error" />
            <p class="gc-field__error" id="reg-name-error" role="alert" hidden></p>
          </div>
          <div class="gc-field">
            <label class="gc-field__label" for="reg-email">${escapeHtml(t('auth.emailAddress'))} ${requiredStar()}</label>
            <input class="gc-input" id="reg-email" name="email" type="email" inputmode="email"
              autocomplete="email" placeholder="${escapeHtml(t('auth.emailPlaceholder'))}" maxlength="254" required
              value="${escapeHtml(drafts.register)}"
              aria-describedby="reg-email-domains reg-email-error" />
            <p class="gc-field__hint" id="reg-email-domains"${domainsText ? '' : ' hidden'}>${escapeHtml(domainsText)}</p>
            <p class="gc-field__error" id="reg-email-error" role="alert" hidden></p>
          </div>

          <div class="gc-field">
            <label class="gc-field__label" for="reg-password">${escapeHtml(t('auth.password'))} ${requiredStar()}</label>
            <div class="auth-input-wrap">
              <input class="gc-input" id="reg-password" name="password" type="password"
                autocomplete="new-password" placeholder="${escapeHtml(t('auth.createPassword'))}" minlength="8" maxlength="128"
                required aria-describedby="reg-password-hint reg-password-error" />
              ${passwordToggleMarkup('reg-password')}
            </div>
            <p class="gc-field__error" id="reg-password-error" role="alert" hidden></p>
          </div>
          <div class="gc-field">
            <label class="gc-field__label" for="reg-confirm-password">${escapeHtml(t('auth.confirmPassword'))} ${requiredStar()}</label>
            <div class="auth-input-wrap">
              <input class="gc-input" id="reg-confirm-password" name="confirm_password" type="password"
                autocomplete="new-password" placeholder="${escapeHtml(t('auth.reenterPassword'))}" maxlength="128"
                required aria-describedby="reg-confirm-password-error" />
              ${passwordToggleMarkup('reg-confirm-password')}
            </div>
            <p class="gc-field__error" id="reg-confirm-password-error" role="alert" hidden></p>
          </div>
          <p class="gc-field__hint auth-grid__full auth-password-hint" id="reg-password-hint">${escapeHtml(t('auth.passwordHint'))}</p>

          <fieldset class="gc-field gc-field--fieldset auth-grid__full">
            <legend class="gc-field__label">${escapeHtml(t('auth.role'))} ${requiredStar()}</legend>
            <div class="auth-roles" id="reg-role-group" role="radiogroup" aria-label="${escapeHtml(t('auth.roleGroupAria'))}"
              aria-describedby="reg-role-hint">
              ${rolesHtml}
            </div>
            <p class="gc-field__hint auth-role-hint" id="reg-role-hint">${escapeHtml(roleHint(selectedRole))}</p>
          </fieldset>

          <div class="gc-field auth-grid__full" id="campus-id-field"${campusHidden}>
            <label class="gc-field__label" for="reg-campus-id">${escapeHtml(t('auth.campusId'))} ${requiredStar()}</label>
            <input class="gc-input" id="reg-campus-id" name="campus_id" type="text"
              autocomplete="off" placeholder="${escapeHtml(t('auth.campusIdPlaceholder'))}" maxlength="24"
              aria-describedby="reg-campus-id-hint reg-campus-id-error" />
            <p class="gc-field__hint" id="reg-campus-id-hint">${escapeHtml(t('auth.campusIdHint'))}</p>
            <p class="gc-field__error" id="reg-campus-id-error" role="alert" hidden></p>
          </div>

          <div class="auth-pair auth-grid__full" id="staff-fields"${staffHidden}>
            <div class="gc-field">
              <label class="gc-field__label" for="reg-department">${escapeHtml(t('auth.department'))} ${requiredStar()}</label>
              <select class="gc-input gc-select" id="reg-department" name="department"
                aria-describedby="reg-department-error">
                <option value="">${escapeHtml(t('auth.selectDepartment'))}</option>
                ${departmentsHtml}
              </select>
              <p class="gc-field__error" id="reg-department-error" role="alert" hidden></p>
            </div>
            <div class="gc-field">
              <label class="gc-field__label" for="reg-staff-code">${escapeHtml(t('auth.coordinatorCode'))} ${requiredStar()}</label>
              <div class="auth-input-wrap">
                <input class="gc-input" id="reg-staff-code" name="staff_code" type="password"
                  autocomplete="off" placeholder="${escapeHtml(t('auth.enterCode'))}" maxlength="128"
                  aria-describedby="reg-staff-code-hint reg-staff-code-error" />
                ${passwordToggleMarkup('reg-staff-code')}
              </div>
              <p class="gc-field__hint" id="reg-staff-code-hint">${escapeHtml(t('auth.coordinatorCodeHint'))}</p>
              <p class="gc-field__error" id="reg-staff-code-error" role="alert" hidden></p>
            </div>
          </div>

          <div class="gc-field auth-grid__full" id="admin-code-field"${adminHidden}>
            <label class="gc-field__label" for="reg-admin-code">${escapeHtml(t('auth.adminCode'))} ${requiredStar()}</label>
            <input class="gc-input" id="reg-admin-code" name="admin_code" type="password"
              autocomplete="off" placeholder="${escapeHtml(t('auth.adminCodePlaceholder'))}" maxlength="128"
              aria-describedby="reg-admin-code-hint reg-admin-code-error" />
            <p class="gc-field__hint" id="reg-admin-code-hint">${escapeHtml(t('auth.adminCodeHint'))}</p>
            <p class="gc-field__error" id="reg-admin-code-error" role="alert" hidden></p>
          </div>
        </div>

        <div id="register-api-error" data-api-error hidden></div>
        <button type="submit" class="gc-btn gc-btn--primary auth-submit" id="register-submit">
          <span class="auth-submit__spinner" aria-hidden="true"></span>
          <span data-submit-label>${escapeHtml(t('auth.createAccount'))}</span>
        </button>
      </form>

      <p class="auth-switch-note">${escapeHtml(t('auth.haveAccount'))}
        <button type="button" class="auth-link-btn" data-auth-tab="login">${escapeHtml(t('auth.signIn'))}</button>
      </p>
    `;
  }

  function resetMarkup() {
    if (resetStep === 1) {
      return `
        <form class="auth-form" id="forgot-form" novalidate autocomplete="on">
          <div class="gc-field">
            <label class="gc-field__label" for="forgot-email">${escapeHtml(t('auth.emailAddress'))} ${requiredStar()}</label>
            <input class="gc-input" id="forgot-email" name="forgot_email" type="email" inputmode="email"
              autocomplete="email" placeholder="${escapeHtml(t('auth.emailPlaceholder'))}" maxlength="254" required
              value="${escapeHtml(resetState.email)}" aria-describedby="forgot-email-error" />
            <p class="gc-field__error" id="forgot-email-error" role="alert" hidden></p>
          </div>
          <div id="forgot-api-error" data-api-error hidden></div>
          <button type="submit" class="gc-btn gc-btn--primary auth-submit" id="forgot-submit">
            <span class="auth-submit__spinner" aria-hidden="true"></span>
            <span data-submit-label>${escapeHtml(t('auth.sendResetCode'))}</span>
          </button>
        </form>
        <p class="auth-switch-note">
          <button type="button" class="auth-link-btn" data-action="back-to-login">${escapeHtml(t('auth.backToSignIn'))}</button>
        </p>
      `;
    }

    const previewBox = resetState.previewCode
      ? `<div class="auth-demo-code" role="status">
          <div class="auth-demo-code__meta">
            <span class="auth-demo-code__label">${escapeHtml(t('auth.offlineDemoLabel'))}</span>
            <strong class="auth-demo-code__value">${escapeHtml(resetState.previewCode)}</strong>
          </div>
          <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm auth-demo-code__btn" data-action="use-preview-code">${escapeHtml(t('auth.useCode'))}</button>
        </div>`
      : '';

    const statusText = resetState.message || t('auth.resetStatusDefault');
    return `
      <div class="auth-reset-status" role="status">
        <p class="auth-reset-status__msg">${escapeHtml(statusText)}</p>
        <p class="auth-reset-status__meta">${escapeHtml(t('auth.resetExpiresMeta', { minutes: resetState.expiresInMinutes || 10 }))}</p>
      </div>
      ${previewBox}
      <form class="auth-form" id="reset-form" novalidate autocomplete="off">
        <div class="gc-field">
          <label class="gc-field__label" for="reset-code">${escapeHtml(t('auth.resetCodeLabel'))} ${requiredStar()}</label>
          <input class="gc-input auth-code-input" id="reset-code" name="reset_code" type="text"
            inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code"
            placeholder="${escapeHtml(t('auth.resetCodePlaceholder'))}" required
            value="${escapeHtml(resetState.code)}" aria-describedby="reset-code-hint reset-code-error" />
          <p class="gc-field__hint" id="reset-code-hint">${escapeHtml(t('auth.resetCodeHint', { minutes: resetState.expiresInMinutes || 10 }))}</p>
          <p class="gc-field__error" id="reset-code-error" role="alert" hidden></p>
        </div>
        <div class="gc-field">
          <label class="gc-field__label" for="reset-new-password">${escapeHtml(t('auth.newPassword'))} ${requiredStar()}</label>
          <div class="auth-input-wrap">
            <input class="gc-input" id="reset-new-password" name="new_password" type="password"
              autocomplete="new-password" placeholder="${escapeHtml(t('auth.createPassword'))}" minlength="8" maxlength="128"
              required aria-describedby="reset-password-hint reset-new-password-error" />
            ${passwordToggleMarkup('reset-new-password')}
          </div>
          <p class="gc-field__hint" id="reset-password-hint">${escapeHtml(t('auth.passwordHint'))}</p>
          <p class="gc-field__error" id="reset-new-password-error" role="alert" hidden></p>
        </div>
        <div class="gc-field">
          <label class="gc-field__label" for="reset-confirm-password">${escapeHtml(t('auth.confirmNewPassword'))} ${requiredStar()}</label>
          <div class="auth-input-wrap">
            <input class="gc-input" id="reset-confirm-password" name="confirm_new_password" type="password"
              autocomplete="new-password" placeholder="${escapeHtml(t('auth.reenterPassword'))}" maxlength="128"
              required aria-describedby="reset-confirm-password-error" />
            ${passwordToggleMarkup('reset-confirm-password')}
          </div>
          <p class="gc-field__error" id="reset-confirm-password-error" role="alert" hidden></p>
        </div>
        <div id="reset-api-error" data-api-error hidden></div>
        <button type="submit" class="gc-btn gc-btn--primary auth-submit" id="reset-submit">
          <span class="auth-submit__spinner" aria-hidden="true"></span>
          <span data-submit-label>${escapeHtml(t('auth.updatePassword'))}</span>
        </button>
      </form>
      <div class="auth-reset-links">
        <button type="button" class="auth-link-btn" data-action="resend-reset-code">${escapeHtml(t('auth.resendCode'))}</button>
        <button type="button" class="auth-link-btn" data-action="back-to-login">${escapeHtml(t('auth.backToSignIn'))}</button>
      </div>
    `;
  }

  function syncTabs() {
    const copy = resetMode
      ? {
          title: t('auth.resetTitle'),
          subtitle: resetStep === 2 ? t('auth.resetSubtitleCode') : t('auth.resetSubtitle'),
        }
      : tabCopy(activeTab);
    const title = root.querySelector('#auth-title');
    if (title) title.textContent = copy.title;
    const subtitle = root.querySelector('.auth-subtitle');
    if (subtitle) subtitle.textContent = copy.subtitle;
    const wrap = root.querySelector('.auth-wrap');
    if (wrap) {
      wrap.classList.toggle('auth-wrap--register', !resetMode && activeTab === 'register');
      wrap.classList.toggle('auth-wrap--login', resetMode || activeTab !== 'register');
    }
    const tabsEl = root.querySelector('.auth-tabs');
    if (tabsEl) tabsEl.hidden = resetMode;

    root.querySelectorAll('.auth-tab[role="tab"]').forEach((tab) => {
      const selected = tab.dataset.authTab === activeTab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    const panel = root.querySelector('#auth-panel');
    if (panel) panel.setAttribute('aria-labelledby', resetMode ? 'auth-title' : `auth-tab-${activeTab}`);
  }

  function noticeText() {
    if (!notice) return '';
    if (notice.key) return t(notice.key);
    return notice.text ? String(notice.text) : '';
  }

  function renderNotice() {
    const slot = root.querySelector('#auth-notice-slot');
    if (!slot) return;
    const text = noticeText();
    if (text) {
      slot.innerHTML = noticeHtml(text);
      slot.hidden = false;
    } else {
      slot.innerHTML = '';
      slot.hidden = true;
    }
  }

  function renderPanel(tab) {
    activeTab = tab === 'register' ? 'register' : 'login';
    if (!ROLES.some((item) => item.id === selectedRole)) selectedRole = 'student';
    const panel = root.querySelector('#auth-panel');
    if (!panel) return;
    if (resetMode) {
      panel.innerHTML = resetMarkup();
    } else {
      panel.innerHTML = activeTab === 'register' ? registerMarkup() : loginMarkup();
    }
    syncTabs();
  }

  function updateDomainHint() {
    const helper = root.querySelector('#reg-email-domains');
    if (!helper) return;
    const text = allowedDomains.length
      ? t('auth.accepted', { domains: allowedDomainsText(allowedDomains) })
      : '';
    helper.textContent = text;
    helper.hidden = !text;
  }

  async function loadAllowedDomains() {
    const requestId = ++metaRequestId;
    try {
      const meta = await getMeta();
      if (requestId !== metaRequestId) return;
      const domains = Array.isArray(meta?.allowed_email_domains)
        ? meta.allowed_email_domains
            .filter((domain) => typeof domain === 'string' && domain.trim())
            .map((domain) => domain.trim().replace(/^@/, '').toLowerCase())
        : [];
      allowedDomains = [...new Set(domains)];
      updateDomainHint();
    } catch {
      // Keep the form usable offline / if /meta is temporarily unavailable.
    }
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

  function setFormLoading(form, loading, loadingLabelKey) {
    submitting = Boolean(loading);
    submittingLabelKey = submitting ? String(loadingLabelKey || '') : '';
    const submitBtn = form.querySelector('button[type="submit"]');
    const label = submitBtn?.querySelector('[data-submit-label]');

    form.querySelectorAll('input, select, button').forEach((control) => {
      control.disabled = submitting;
    });

    if (submitBtn) {
      submitBtn.classList.toggle('is-loading', submitting);
      submitBtn.setAttribute('aria-busy', String(submitting));
    }
    if (label) {
      if (submitting) {
        label.textContent = t(submittingLabelKey || 'auth.signIn');
      } else if (form.id === 'login-form') {
        label.textContent = t('auth.signIn');
      } else if (form.id === 'register-form') {
        label.textContent = t('auth.createAccount');
      } else if (form.id === 'forgot-form') {
        label.textContent = t('auth.sendResetCode');
      } else if (form.id === 'reset-form') {
        label.textContent = t('auth.updatePassword');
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

    const hint = root.querySelector('#reg-role-hint');
    if (hint) hint.textContent = roleHint(role);

    const staffFields = root.querySelector('#staff-fields');
    const adminField = root.querySelector('#admin-code-field');
    const campusField = root.querySelector('#campus-id-field');
    if (staffFields) staffFields.hidden = !isStaffRole(role);
    if (adminField) adminField.hidden = !isAdminRole(role);
    if (campusField) campusField.hidden = !requiresCampusId(role);

    if (!requiresCampusId(role)) {
      const campusInput = root.querySelector('#reg-campus-id');
      if (campusInput) campusInput.value = '';
      setFieldError('reg-campus-id', '');
    }
    if (!isStaffRole(role)) {
      const deptSelect = root.querySelector('#reg-department');
      if (deptSelect) deptSelect.value = '';
      setFieldError('reg-department', '');
      const codeInput = root.querySelector('#reg-staff-code');
      if (codeInput) codeInput.value = '';
      setFieldError('reg-staff-code', '');
    }
    if (!isAdminRole(role)) {
      const adminInput = root.querySelector('#reg-admin-code');
      if (adminInput) adminInput.value = '';
      setFieldError('reg-admin-code', '');
    }
  }

  function togglePassword(button) {
    const inputId = button.dataset.pwToggle;
    const input = inputId ? root.querySelector(`#${inputId}`) : null;
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(show));
    const keys = passwordLabelKeys(inputId);
    const label = t(show ? keys.hide : keys.show);
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    const icon = button.querySelector('[data-pw-icon]');
    if (icon) icon.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
  }

  function switchTab(tab) {
    const nextTab = tab === 'register' ? 'register' : 'login';
    if (submitting || nextTab === activeTab) return;
    const emailInput = root.querySelector('#login-email, #reg-email');
    if (emailInput) drafts[activeTab] = emailInput.value;
    // Never carry Login/demo emails into Register (or vice versa).
    if (nextTab === 'register') {
      drafts.register = '';
      selectedRole = 'student';
    }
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
      setFieldError('login-email', t('auth.errEmailRequired'));
      firstInvalid = firstInvalid || emailInput;
    } else if (!EMAIL_RE.test(email)) {
      setFieldError('login-email', t('auth.errEmailInvalid'));
      firstInvalid = firstInvalid || emailInput;
    }
    if (!password) {
      setFieldError('login-password', t('auth.errPasswordRequired'));
      firstInvalid = firstInvalid || passwordInput;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    drafts.login = email;
    notice = null;
    renderNotice();
    setFormLoading(form, true, 'auth.signingIn');

    try {
      const result = await apiLogin({ email, password });
      setFormLoading(form, false, 'auth.signIn');
      drafts.login = '';
      if (typeof onAuthSuccess === 'function') {
        onAuthSuccess(result.user, { mode: 'login' });
      }
    } catch (err) {
      setFormLoading(form, false, 'auth.signIn');
      if (err && err.name === 'AbortError') return;
      const apiBox = form.querySelector('#login-api-error');
      setInlineError(apiBox, err, {
        error: 'login_failed',
        detail: t('auth.errLoginFailed'),
      });
    }
  }

  async function handleRegister(form) {
    const nameInput = form.querySelector('#reg-name');
    const emailInput = form.querySelector('#reg-email');
    const passwordInput = form.querySelector('#reg-password');
    const confirmInput = form.querySelector('#reg-confirm-password');
    const deptSelect = form.querySelector('#reg-department');
    const staffCodeInput = form.querySelector('#reg-staff-code');
    const adminInput = form.querySelector('#reg-admin-code');
    const campusInput = form.querySelector('#reg-campus-id');

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const confirmPassword = confirmInput.value;
    const role = selectedRole;
    const department = isStaffRole(role) && deptSelect ? deptSelect.value : '';
    const staffCode = isStaffRole(role) && staffCodeInput ? staffCodeInput.value.trim() : '';
    const adminCode = isAdminRole(role) && adminInput ? adminInput.value.trim() : '';
    const campusId = requiresCampusId(role) && campusInput
      ? campusInput.value.trim().toUpperCase()
      : '';

    clearFormErrors(form);

    let firstInvalid = null;
    if (!name) {
      setFieldError('reg-name', t('auth.errNameRequired'));
      firstInvalid = firstInvalid || nameInput;
    } else if (name.length > 80) {
      setFieldError('reg-name', t('auth.errNameLong'));
      firstInvalid = firstInvalid || nameInput;
    }

    if (!email) {
      setFieldError('reg-email', t('auth.errEmailRequired'));
      firstInvalid = firstInvalid || emailInput;
    } else if (!EMAIL_RE.test(email)) {
      setFieldError('reg-email', t('auth.errEmailInvalid'));
      firstInvalid = firstInvalid || emailInput;
    } else if (allowedDomains.length) {
      const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
      if (!allowedDomains.includes(domain)) {
        setFieldError(
          'reg-email',
          t('auth.useOfficialEmail', { domains: allowedDomains.join(', ') })
        );
        firstInvalid = firstInvalid || emailInput;
      }
    }

    if (!password) {
      setFieldError('reg-password', t('auth.errPasswordCreateRequired'));
      firstInvalid = firstInvalid || passwordInput;
    } else if (!password.trim()) {
      setFieldError('reg-password', t('auth.errPasswordSpaces'));
      firstInvalid = firstInvalid || passwordInput;
    } else if (password.length < 8) {
      setFieldError('reg-password', t('auth.errPasswordShort'));
      firstInvalid = firstInvalid || passwordInput;
    } else if (password.length > 128) {
      setFieldError('reg-password', t('auth.errPasswordLong'));
      firstInvalid = firstInvalid || passwordInput;
    }

    if (!confirmPassword) {
      setFieldError('reg-confirm-password', t('auth.errConfirmRequired'));
      firstInvalid = firstInvalid || confirmInput;
    } else if (confirmPassword !== password) {
      setFieldError('reg-confirm-password', t('auth.errPasswordMismatch'));
      firstInvalid = firstInvalid || confirmInput;
    }

    if (requiresCampusId(role)) {
      if (!campusId) {
        setFieldError('reg-campus-id', t('auth.errCampusIdRequired'));
        if (campusInput) firstInvalid = firstInvalid || campusInput;
      } else if (!CAMPUS_ID_RE.test(campusId)) {
        setFieldError('reg-campus-id', t('auth.errCampusIdFormat'));
        if (campusInput) firstInvalid = firstInvalid || campusInput;
      }
    }

    if (isStaffRole(role)) {
      if (!department || !DEPARTMENTS.some((item) => item.id === department)) {
        setFieldError('reg-department', t('auth.errDepartmentRequired'));
        if (deptSelect) firstInvalid = firstInvalid || deptSelect;
      }
      if (!staffCode) {
        setFieldError('reg-staff-code', t('auth.errStaffCodeRequired'));
        if (staffCodeInput) firstInvalid = firstInvalid || staffCodeInput;
      }
    }

    if (isAdminRole(role) && !adminCode) {
      setFieldError('reg-admin-code', t('auth.errAdminCodeRequired'));
      if (adminInput) firstInvalid = firstInvalid || adminInput;
    }

    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    // Never send confirm_password to the backend.
    const payload = { name, email, password, role };
    if (requiresCampusId(role)) {
      payload.campus_id = campusId;
    }
    if (isStaffRole(role)) {
      payload.department = department;
      payload.admin_code = staffCode;
    } else if (isAdminRole(role)) {
      payload.admin_code = adminCode;
    }

    drafts.register = email;
    notice = null;
    renderNotice();
    setFormLoading(form, true, 'auth.creatingAccount');

    try {
      const result = await apiRegister(payload);
      setFormLoading(form, false, 'auth.createAccount');
      drafts.register = '';
      if (typeof onAuthSuccess === 'function') {
        onAuthSuccess(result.user, { mode: 'register' });
      }
    } catch (err) {
      setFormLoading(form, false, 'auth.createAccount');
      if (err && err.name === 'AbortError') return;

      const apiBox = form.querySelector('#register-api-error');
      setInlineError(apiBox, err, {
        error: 'register_failed',
        detail: t('auth.errRegisterFailed'),
      });

      if (err && err.status === 403 && isStaffRole(role) && staffCodeInput) {
        staffCodeInput.setAttribute('aria-invalid', 'true');
        staffCodeInput.focus();
      } else if (err && err.status === 403 && isAdminRole(role) && adminInput) {
        adminInput.setAttribute('aria-invalid', 'true');
        adminInput.focus();
      } else if (
        err &&
        err.status === 409 &&
        requiresCampusId(role) &&
        campusInput &&
        /roll number|college id/i.test(String(err.detail || err.message || ''))
      ) {
        campusInput.setAttribute('aria-invalid', 'true');
        campusInput.focus();
      } else if (err && err.status === 409) {
        emailInput.setAttribute('aria-invalid', 'true');
      }
    }
  }

  function openResetFlow() {
    if (submitting) return;
    const loginEmail = root.querySelector('#login-email');
    const prefill = loginEmail ? loginEmail.value.trim() : drafts.login.trim();
    if (prefill) drafts.login = prefill;
    resetMode = true;
    resetStep = 1;
    resetState = {
      email: prefill,
      code: '',
      message: '',
      expiresInMinutes: 10,
      previewCode: null,
    };
    notice = null;
    renderNotice();
    renderPanel('login');
    root.querySelector('#forgot-email')?.focus();
  }

  function closeResetFlow(nextNotice = null) {
    if (submitting) return;
    resetMode = false;
    resetStep = 1;
    resetState = {
      email: '',
      code: '',
      message: '',
      expiresInMinutes: 10,
      previewCode: null,
    };
    if (nextNotice) notice = nextNotice;
    renderNotice();
    renderPanel('login');
    root.querySelector('#login-password')?.focus();
  }

  async function requestResetCode(email, { form = null, resendBtn = null } = {}) {
    if (form) setFormLoading(form, true, 'auth.sendingResetCode');
    if (resendBtn) {
      submitting = true;
      resendBtn.disabled = true;
      resendBtn.textContent = t('auth.resendingCode');
    }
    try {
      const result = await apiForgotPassword(email);
      if (form) setFormLoading(form, false, 'auth.sendResetCode');
      if (resendBtn) {
        submitting = false;
        resendBtn.disabled = false;
        resendBtn.textContent = t('auth.resendCode');
      }
      resetState = {
        email,
        code: '',
        message: typeof result?.message === 'string' && result.message.trim()
          ? result.message.trim()
          : t('auth.resetStatusDefault'),
        expiresInMinutes: Number.isFinite(Number(result?.expires_in_minutes))
          ? Number(result.expires_in_minutes)
          : 10,
        previewCode:
          typeof result?.preview_code === 'string' && /^\d{6}$/.test(result.preview_code)
            ? result.preview_code
            : null,
      };
      resetStep = 2;
      drafts.login = email;
      if (mounted) {
        renderPanel('login');
        root.querySelector('#reset-code')?.focus();
      }
    } catch (err) {
      if (form) setFormLoading(form, false, 'auth.sendResetCode');
      if (resendBtn) {
        submitting = false;
        resendBtn.disabled = false;
        resendBtn.textContent = t('auth.resendCode');
      }
      if (err && err.name === 'AbortError') return;
      const apiBox = form
        ? form.querySelector('#forgot-api-error')
        : root.querySelector('#reset-api-error');
      if (apiBox) {
        setInlineError(apiBox, err, {
          error: 'reset_request_failed',
          detail: t('auth.errForgotFailed'),
        });
      }
    }
  }

  async function handleForgot(form) {
    const emailInput = form.querySelector('#forgot-email');
    const email = (emailInput?.value || '').trim();
    clearFormErrors(form);
    if (!email) {
      setFieldError('forgot-email', t('auth.errEmailRequired'));
      emailInput?.focus();
      return;
    }
    if (!EMAIL_RE.test(email)) {
      setFieldError('forgot-email', t('auth.errEmailInvalid'));
      emailInput?.focus();
      return;
    }
    resetState.email = email;
    await requestResetCode(email, { form });
  }

  async function handleReset(form) {
    const codeInput = form.querySelector('#reset-code');
    const pwInput = form.querySelector('#reset-new-password');
    const confirmInput = form.querySelector('#reset-confirm-password');
    const code = (codeInput?.value || '').trim();
    const newPassword = pwInput?.value || '';
    const confirmPassword = confirmInput?.value || '';

    clearFormErrors(form);
    let firstInvalid = null;
    if (!code) {
      setFieldError('reset-code', t('auth.errCodeRequired'));
      firstInvalid = firstInvalid || codeInput;
    } else if (!/^\d{6}$/.test(code)) {
      setFieldError('reset-code', t('auth.errCodeFormat'));
      firstInvalid = firstInvalid || codeInput;
    }
    if (!newPassword) {
      setFieldError('reset-new-password', t('auth.errPasswordCreateRequired'));
      firstInvalid = firstInvalid || pwInput;
    } else if (!newPassword.trim()) {
      setFieldError('reset-new-password', t('auth.errPasswordSpaces'));
      firstInvalid = firstInvalid || pwInput;
    } else if (newPassword.length < 8) {
      setFieldError('reset-new-password', t('auth.errPasswordShort'));
      firstInvalid = firstInvalid || pwInput;
    } else if (newPassword.length > 128) {
      setFieldError('reset-new-password', t('auth.errPasswordLong'));
      firstInvalid = firstInvalid || pwInput;
    }
    if (!confirmPassword) {
      setFieldError('reset-confirm-password', t('auth.errConfirmRequired'));
      firstInvalid = firstInvalid || confirmInput;
    } else if (confirmPassword !== newPassword) {
      setFieldError('reset-confirm-password', t('auth.errPasswordMismatch'));
      firstInvalid = firstInvalid || confirmInput;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    resetState.code = code;
    setFormLoading(form, true, 'auth.updatingPassword');
    try {
      await apiResetPassword({
        email: resetState.email,
        code,
        new_password: newPassword,
      });
      setFormLoading(form, false, 'auth.updatePassword');
      drafts.login = resetState.email;
      showToast(t('auth.resetSuccessToast'), { type: 'success' });
      closeResetFlow({ type: 'info', key: 'auth.resetSuccessNotice' });
    } catch (err) {
      setFormLoading(form, false, 'auth.updatePassword');
      if (err && err.name === 'AbortError') return;
      const apiBox = form.querySelector('#reset-api-error');
      setInlineError(apiBox, err, {
        error: 'reset_failed',
        detail: t('auth.errResetFailed'),
      });
      codeInput?.setAttribute('aria-invalid', 'true');
      codeInput?.focus();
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
    else if (form.id === 'forgot-form') handleForgot(form);
    else if (form.id === 'reset-form') handleReset(form);
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const actionEl = target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'open-reset') {
        event.preventDefault();
        openResetFlow();
        return;
      }
      if (action === 'back-to-login') {
        event.preventDefault();
        closeResetFlow();
        return;
      }
      if (action === 'use-preview-code') {
        event.preventDefault();
        if (resetState.previewCode) {
          resetState.code = resetState.previewCode;
          const codeInput = root.querySelector('#reset-code');
          if (codeInput) {
            codeInput.value = resetState.previewCode;
            setFieldError('reset-code', '');
          }
          root.querySelector('#reset-new-password')?.focus();
        }
        return;
      }
      if (action === 'resend-reset-code') {
        event.preventDefault();
        if (!submitting && resetState.email) {
          void requestResetCode(resetState.email, { resendBtn: actionEl });
        }
        return;
      }
    }

    const pwToggle = target.closest('[data-pw-toggle]');
    if (pwToggle) {
      event.preventDefault();
      if (!submitting) togglePassword(pwToggle);
      return;
    }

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
      drafts.login = account.email;
      demoHintAccount = account;
      if (form) clearFormErrors(form);
      if (hint) {
        hint.textContent = t('auth.demoFilled', { label: demoAccountLabel(account) });
      }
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
    if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
    if (input.id === 'login-email') drafts.login = input.value;
    if (input.id === 'reg-email') drafts.register = input.value;
    if (input.id === 'forgot-email') resetState.email = input.value;
    if (input.id === 'reset-code') {
      input.value = input.value.replace(/\D+/g, '').slice(0, 6);
      resetState.code = input.value;
    }
    if (input.id === 'login-email' || input.id === 'login-password') {
      demoHintAccount = null;
      const hint = root.querySelector('#demo-hint');
      if (hint && hint.textContent) hint.textContent = '';
    }
    if (input.getAttribute('aria-invalid') === 'true') {
      setFieldError(input.id, '');
    }
  });

  root.addEventListener('change', (event) => {
    const input = event.target;
    if (input instanceof HTMLSelectElement && input.getAttribute('aria-invalid') === 'true') {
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

  // ------------------------------------------- language switch (drafts kept)
  function captureFormValues() {
    const values = {};
    root.querySelectorAll('input[id], select[id], textarea[id]').forEach((el) => {
      if (el.type === 'file') return;
      values[el.id] = el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? '1' : '') : el.value;
    });
    return values;
  }

  function restoreFormValues(values) {
    Object.entries(values || {}).forEach(([id, value]) => {
      const el = root.querySelector(`#${id}`);
      if (!el) return;
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = value === '1';
      else el.value = value;
    });
  }

  function rerenderForLanguage() {
    if (!mounted || !root) return;
    const values = captureFormValues();
    renderAll();
    restoreFormValues(values);
    const loginEmail = root.querySelector('#login-email');
    if (activeTab === 'login' && loginEmail) drafts.login = loginEmail.value;
    const regEmail = root.querySelector('#reg-email');
    if (activeTab === 'register' && regEmail) drafts.register = regEmail.value;
    updateDomainHint();
    if (submitting) {
      const form = root.querySelector('#login-form, #register-form');
      if (form) {
        setFormLoading(
          form,
          true,
          submittingLabelKey ||
            (form.id === 'login-form' ? 'auth.signingIn' : 'auth.creatingAccount')
        );
      }
    }
  }

  onLangChange(rerenderForLanguage);

  // ------------------------------------------------------------ lifecycle
  return {
    onEnter(ctx = {}) {
      navigate = typeof ctx.navigate === 'function' ? ctx.navigate : () => {};
      if (ctx.notice && (ctx.notice.key || ctx.notice.text)) {
        notice = {
          type: 'info',
          text: ctx.notice.text ? String(ctx.notice.text) : '',
          key: ctx.notice.key ? String(ctx.notice.key) : '',
        };
      }
      submitting = false;
      submittingLabelKey = '';
      drafts = { login: '', register: '' };
      demoHintAccount = null;
      resetMode = false;
      resetStep = 1;
      resetState = {
        email: '',
        code: '',
        message: '',
        expiresInMinutes: 10,
        previewCode: null,
      };
      const tab = ctx.route?.tab === 'register' || ctx.path === '/register' ? 'register' : 'login';
      activeTab = tab;
      selectedRole = 'student';
      mounted = true;
      renderAll();
      loadAllowedDomains();
    },
    onLeave() {
      mounted = false;
      submitting = false;
      submittingLabelKey = '';
      notice = null;
      metaRequestId += 1;
    },
    showNotice(text, key) {
      if (!text && !key) {
        notice = null;
      } else {
        notice = {
          type: 'info',
          text: text ? String(text) : '',
          key: key ? String(key) : '',
        };
      }
      renderNotice();
    },
  };
}
