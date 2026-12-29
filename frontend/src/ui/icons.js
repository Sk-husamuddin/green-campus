// ==================================================================
// Inline SVG icon set (offline-safe, no icon font / CDN required)
// Consistent 1.9 stroke weight to match the Green Campus shell.
// ==================================================================
function svg(body) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// Flat leaf + orbit mark used for the Green Campus brand (forest moss + warm cream).
export const BRAND_MARK = `<svg class="brand-mark" viewBox="0 0 40 40" fill="none" aria-hidden="true">
  <rect x="1" y="1" width="38" height="38" rx="9" fill="#2B6B46" />
  <ellipse cx="20" cy="21" rx="13.2" ry="6.1" transform="rotate(-28 20 21)" stroke="#F4F2EC" stroke-width="1.7" />
  <path d="M20.2 28.4c-1.9-5.4.4-11 6-13.7 1.3 6-1.1 11-6 13.7z" fill="#F4F2EC" />
  <path d="M20.2 28.4c-.2-3.7.9-7 3.4-9.7" stroke="#2B6B46" stroke-width="1.2" stroke-linecap="round" />
  <circle cx="32.4" cy="14.8" r="1.8" fill="#F4F2EC" />
  <circle cx="7.6" cy="27.4" r="1.4" fill="#F4F2EC" />
</svg>`;

export const ICONS = {
  globe: svg(
    '<circle cx="12" cy="12" r="9.5"></circle><path d="M2.5 12h19"></path><path d="M12 2.5a14.5 14.5 0 0 1 0 19"></path><path d="M12 2.5a14.5 14.5 0 0 0 0 19"></path>'
  ),
  dashboard: svg(
    '<rect x="3" y="3" width="7" height="9" rx="1.5"></rect><rect x="14" y="3" width="7" height="5" rx="1.5"></rect><rect x="14" y="12" width="7" height="9" rx="1.5"></rect><rect x="3" y="16" width="7" height="5" rx="1.5"></rect>'
  ),
  suggestions: svg(
    '<path d="M9 18h6"></path><path d="M10 22h4"></path><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"></path>'
  ),
  report: svg(
    '<circle cx="12" cy="12" r="9.5"></circle><path d="M12 8v8"></path><path d="M8 12h8"></path>'
  ),
  issues: svg(
    '<path d="M9 6h11"></path><path d="M9 12h11"></path><path d="M9 18h11"></path><circle cx="4.5" cy="6" r="1"></circle><circle cx="4.5" cy="12" r="1"></circle><circle cx="4.5" cy="18" r="1"></circle>'
  ),
  manage: svg(
    '<path d="M12 2.5l7.5 3.2v5.8c0 4.9-3.2 8.7-7.5 10-4.3-1.3-7.5-5.1-7.5-10V5.7L12 2.5z"></path><path d="M8.8 12.1l2.2 2.2 4.4-4.4"></path>'
  ),
  tasks: svg(
    '<rect x="5" y="4" width="14" height="17" rx="2"></rect><path d="M9 4.5h6v3H9z"></path><path d="M8.5 11h7"></path><path d="M8.5 15h5"></path>'
  ),
  login: svg(
    '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path><polyline points="10 17 15 12 10 7"></polyline><line x1="15" y1="12" x2="3" y2="12"></line>'
  ),
  logout: svg(
    '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line>'
  ),
  more: svg(
    '<circle cx="5" cy="12" r="1.2"></circle><circle cx="12" cy="12" r="1.2"></circle><circle cx="19" cy="12" r="1.2"></circle>'
  ),
  close: svg('<path d="M6 6l12 12"></path><path d="M18 6L6 18"></path>'),
  soundOn: svg(
    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>'
  ),
  soundOff: svg(
    '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line>'
  ),
  info: svg(
    '<circle cx="12" cy="12" r="9"></circle><path d="M12 11v5"></path><circle cx="12" cy="8" r="0.7" fill="currentColor"></circle>'
  ),
  check: svg(
    '<circle cx="12" cy="12" r="9"></circle><path d="M8.5 12.2l2.4 2.4 4.6-5"></path>'
  ),
  alert: svg(
    '<path d="M12 3.2l9.2 16H2.8L12 3.2z"></path><path d="M12 9.5v4"></path><circle cx="12" cy="16.4" r="0.7" fill="currentColor"></circle>'
  ),
  error: svg(
    '<circle cx="12" cy="12" r="9"></circle><path d="M12 7.5v5.5"></path><circle cx="12" cy="16.2" r="0.7" fill="currentColor"></circle>'
  ),
  eye: svg(
    '<path d="M2.2 12s3.4-6.5 9.8-6.5S21.8 12 21.8 12s-3.4 6.5-9.8 6.5S2.2 12 2.2 12z"></path><circle cx="12" cy="12" r="3"></circle>'
  ),
  eyeOff: svg(
    '<path d="M3 3l18 18"></path><path d="M10.6 6.1A10.7 10.7 0 0 1 12 6c6.4 0 9.8 6 9.8 6a17.8 17.8 0 0 1-3.3 3.9"></path><path d="M6.4 7.7C3.8 9.4 2.2 12 2.2 12s3.4 6 9.8 6c1.4 0 2.7-.3 3.9-.8"></path><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"></path>'
  ),
  arrowLeft: svg('<path d="M15 18l-6-6 6-6"></path>'),
  arrowRight: svg('<path d="M9 6l6 6-6 6"></path>'),
  spark: svg(
    '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z"></path><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"></path>'
  ),
  mic: svg(
    '<rect x="9" y="2.5" width="6" height="11" rx="3"></rect><path d="M5.5 11a6.5 6.5 0 0 0 13 0"></path><path d="M12 17.5v4"></path><path d="M9 21.5h6"></path>'
  ),
  stop: svg(
    '<rect x="6" y="6" width="12" height="12" rx="2.2" fill="currentColor" stroke="none"></rect>'
  ),
  download: svg(
    '<path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>'
  ),
  printer: svg(
    '<polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect>'
  ),
};

export function getIcon(name) {
  return ICONS[name] || '';
}
