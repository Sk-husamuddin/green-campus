// ==================================================================
// Report Issue view (auth): meta-driven form, client-side photo
// resize/JPEG compression, optional AI/rules triage, similar issues
// with "Me too" support, and createIssue submission.
// ==================================================================
import {
  analyzeIssue,
  createIssue,
  supportIssue,
} from '../api/client.js';
import { ICONS } from '../ui/icons.js';
import {
  clearInlineError,
  escapeHtml,
  inlineErrorHtml,
  setInlineError,
  showToast,
} from '../utils/escape.js';
import {
  formatInt,
  loadMeta,
  safeCount,
  sdgChipsHtml,
  selectOptionsHtml,
  statusBadgeFor,
} from './shared.js';

const VIEW_ID = 'view-report';
const PHOTO_MAX_CHARS = 2_000_000;
const PHOTO_MAX_EDGE = 1024;
const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const VOICE_MAX_CHARS = 1000;
const VOICE_DEFAULT_LANG = 'en-IN';
const VOICE_LANGUAGES = new Set(['en-IN', 'te-IN', 'hi-IN']);
const VOICE_ERROR_MESSAGES = Object.freeze({
  'not-allowed': 'Microphone permission blocked. Allow mic access in browser settings.',
  'service-not-allowed': 'Microphone permission blocked. Allow mic access in browser settings.',
  'audio-capture': 'No microphone detected.',
  'no-speech': 'No speech heard — tap the mic and try again.',
  network: 'Speech service needs internet access. You can still type your report.',
});

const VOICE_LOCATION_GENERIC_WORDS = new Set([
  'the',
  'and',
  'of',
  'near',
  'at',
  'in',
  'on',
  'to',
  'for',
  'by',
  'with',
  'a',
  'an',
  'main',
  'new',
  'old',
  'block',
  'building',
  'campus',
  'college',
  'ground',
  'area',
  'room',
  'hall',
  'center',
  'centre',
]);

// Common spoken aliases mapped to fragments found in /meta location names.
// Generic words like "hostel" and "washroom" are intentionally absent so they
// only match when a real location name contains them (e.g. "Boys Hostel").
const VOICE_LOCATION_ALIASES = Object.freeze([
  {
    keys: ['main block', 'main building', 'admin block', 'administrative block'],
    targets: ['main block', 'main building', 'admin block'],
  },
  {
    keys: ['cse', 'cse block', 'computer science', 'cs block'],
    targets: ['cse', 'computer science'],
  },
  { keys: ['library', 'central library'], targets: ['library'] },
  {
    keys: ['lab', 'labs', 'laboratory', 'computer lab', 'science lab'],
    targets: ['lab', 'laboratory'],
  },
  { keys: ['canteen', 'cafeteria', 'mess'], targets: ['canteen', 'cafeteria'] },
  {
    keys: ['boys hostel', 'boy hostel', 'male hostel'],
    targets: ['boys hostel', 'male hostel'],
  },
  {
    keys: ['girls hostel', 'girl hostel', 'female hostel', 'ladies hostel'],
    targets: ['girls hostel', 'female hostel'],
  },
  {
    keys: ['sports ground', 'sports field', 'playground', 'play ground', 'ground'],
    targets: ['sports ground', 'playground', 'sports field', 'ground'],
  },
  {
    keys: ['parking', 'parking lot', 'parking area', 'bike parking', 'car parking'],
    targets: ['parking'],
  },
  { keys: ['garden', 'gardens', 'campus garden'], targets: ['garden'] },
]);

function normalizeSpeechPhrase(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function paddedPhraseIncludes(paddedHaystack, phrase) {
  if (!phrase) return false;
  return paddedHaystack.includes(` ${phrase} `);
}

function deriveTitleFromTranscript(transcript) {
  const clean = String(transcript ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const firstSentence = clean.split(/[.!?।]+/)[0] || '';
  let title = firstSentence
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return '';
  if (title.length > 120) {
    const cut = title.slice(0, 119);
    const lastSpace = cut.lastIndexOf(' ');
    const base = lastSpace > 20 ? cut.slice(0, lastSpace) : cut;
    title = `${base.replace(/[\s,;:–—-]+$/g, '')}…`;
  }
  title = title.charAt(0).toUpperCase() + title.slice(1);
  title = title.slice(0, 120);
  return title.length >= 5 ? title : '';
}

function matchLocationFromTranscript(transcript, locations) {
  const list = Array.isArray(locations) ? locations : [];
  if (!list.length) return null;
  const spoken = normalizeSpeechPhrase(transcript);
  if (!spoken) return null;
  const spokenPadded = ` ${spoken} `;

  const entries = [];
  for (const loc of list) {
    if (!loc || loc.id === null || loc.id === undefined) continue;
    const name = normalizeSpeechPhrase(loc.name || loc.label || loc.id);
    if (!name) continue;
    entries.push({ loc, name, paddedName: ` ${name} ` });
  }
  if (!entries.length) return null;

  let best = null;
  const consider = (entry, score) => {
    if (!best || score > best.score) best = { loc: entry.loc, score };
  };

  // 1. Direct match against a loaded location name (prefer the longest name).
  for (const entry of entries) {
    if (paddedPhraseIncludes(spokenPadded, entry.name)) {
      consider(entry, 1000 + entry.name.length);
    }
  }
  if (best) return best.loc;

  // 2. Common spoken aliases: "cse", "main block", "lab", "boys hostel", ...
  for (const alias of VOICE_LOCATION_ALIASES) {
    for (const key of alias.keys) {
      const normalizedKey = normalizeSpeechPhrase(key);
      if (!normalizedKey || !paddedPhraseIncludes(spokenPadded, normalizedKey)) continue;
      for (const entry of entries) {
        for (const target of alias.targets) {
          const normalizedTarget = normalizeSpeechPhrase(target);
          if (!normalizedTarget) continue;
          if (
            entry.name === normalizedTarget ||
            paddedPhraseIncludes(entry.paddedName, normalizedTarget)
          ) {
            consider(entry, 500 + normalizedKey.length * 10 + normalizedTarget.length);
          }
        }
      }
    }
  }
  if (best) return best.loc;

  // 3. Distinctive words fallback: "CSE Block" -> "cse"; "Boys Hostel" needs both.
  for (const entry of entries) {
    const tokens = entry.name
      .split(' ')
      .filter((token) => token.length >= 3 && !VOICE_LOCATION_GENERIC_WORDS.has(token));
    if (!tokens.length) continue;
    if (tokens.every((token) => paddedPhraseIncludes(spokenPadded, token))) {
      consider(entry, 100 + tokens.reduce((sum, token) => sum + token.length, 0));
    }
  }
  return best ? best.loc : null;
}

function createEmptyForm() {
  return { title: '', description: '', location_id: '', location_detail: '' };
}

function normalizeAnalysis(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const similarRaw = Array.isArray(src.similar) ? src.similar : [];
  const similar = similarRaw
    .filter((item) => item && typeof item === 'object' && item.id !== null && item.id !== undefined)
    .slice(0, 3)
    .map((item) => ({
      id: item.id,
      title: typeof item.title === 'string' ? item.title : '',
      status: typeof item.status === 'string' ? item.status : '',
      support_count: safeCount(item.support_count),
      location_name: typeof item.location_name === 'string' ? item.location_name : '',
      supported_by_me: false,
    }));
  return {
    category: typeof src.category === 'string' ? src.category : '',
    priority: typeof src.priority === 'string' ? src.priority : '',
    sdgs: Array.isArray(src.sdgs) ? src.sdgs : [],
    reason: typeof src.reason === 'string' ? src.reason : '',
    source: src.source === 'ai' ? 'ai' : 'rules',
    similar,
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The selected file is not a valid image.'));
    img.src = src;
  });
}

function encodeCanvasJpeg(canvas, startQuality = 0.9) {
  let quality = startQuality;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > PHOTO_MAX_CHARS && quality > 0.25) {
    quality = Math.max(0.2, Math.round((quality - 0.1) * 10) / 10);
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

async function resizePhotoToJpeg(file) {
  const sourceUrl = await readFileAsDataUrl(file);
  if (!sourceUrl) throw new Error('Could not read the selected file.');
  const img = await loadImageElement(sourceUrl);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (!naturalWidth || !naturalHeight) throw new Error('The selected image has invalid dimensions.');

  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  let canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  let ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image resizing is not supported in this browser.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let dataUrl = encodeCanvasJpeg(canvas, 0.9);

  // Extremely large/noisy images: keep stepping dimensions down until under limit.
  let attempts = 0;
  while (dataUrl.length > PHOTO_MAX_CHARS && attempts < 5) {
    attempts += 1;
    const nextWidth = Math.max(1, Math.round(canvas.width * 0.75));
    const nextHeight = Math.max(1, Math.round(canvas.height * 0.75));
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = nextWidth;
    nextCanvas.height = nextHeight;
    const nextCtx = nextCanvas.getContext('2d');
    if (!nextCtx) break;
    nextCtx.fillStyle = '#ffffff';
    nextCtx.fillRect(0, 0, nextWidth, nextHeight);
    nextCtx.drawImage(canvas, 0, 0, nextWidth, nextHeight);
    canvas = nextCanvas;
    dataUrl = encodeCanvasJpeg(canvas, 0.8);
  }

  if (dataUrl.length > PHOTO_MAX_CHARS) {
    throw new Error('Photo is too large even after compression. Please choose a smaller image.');
  }
  if (!dataUrl.startsWith('data:image/jpeg;base64,')) {
    throw new Error('Could not encode the selected photo.');
  }
  return dataUrl;
}

export function createReportView({ navigate } = {}) {
  const root = document.getElementById(VIEW_ID);
  if (!root) return { onEnter() {}, onLeave() {} };

  let active = false;
  let nav = typeof navigate === 'function' ? navigate : () => {};

  let meta = null;
  let metaAbort = null;
  let metaToken = 0;

  let form = createEmptyForm();
  let metaLoading = false;
  let metaError = null;

  let analysis = null;
  let analysisError = null;
  let analyzeLoading = false;
  let analyzeAbort = null;
  let analyzeToken = 0;

  let photoDataUrl = null;
  let photoName = '';
  let photoBusy = false;
  let photoError = null;
  let photoToken = 0;

  let submitLoading = false;
  let submitError = null;
  let success = null;

  // ------------------------------------------------------------ voice
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const speechSupported = typeof SpeechRecognition === 'function';
  let voiceLang = VOICE_DEFAULT_LANG;
  let recognition = null;
  let isListening = false;
  let voiceStopping = false;
  let voiceSessionId = 0;
  let sessionStartText = '';
  let finalChunks = [];
  let finalizedIndexes = new Set();
  let sessionAddedText = false;
  let voiceHintText = '';
  let voiceHintTone = '';
  let voiceMatchText = '';
  let voiceMatchTimer = null;
  let voiceHighlightTimer = null;

  // ------------------------------------------------------------ markup
  function headerHtml() {
    return `
      <header class="page-head">
        <div class="page-head__text">
          <p class="page-eyebrow">Campus reporting</p>
          <h1 class="page-heading">Report Issue</h1>
          <p class="page-lede">Spotted a leak, faulty light, or overflowing bin? Report it with a location and optional photo so the campus team can act.</p>
        </div>
      </header>
    `;
  }

  function successHtml() {
    if (!success) return '';
    const hasId = success.id !== null && success.id !== undefined && String(success.id).trim() !== '';
    const href = hasId
      ? `#/issues?issue_id=${encodeURIComponent(String(success.id))}`
      : '#/issues';
    return `<div class="gc-inline-notice report-success" role="status">
      <span class="gc-inline-notice__icon" aria-hidden="true">${ICONS.check}</span>
      <div class="report-success__body">
        <p class="report-success__title">Report submitted</p>
        <p class="report-success__text">${escapeHtml(success.title || 'Your issue was created.')} was added to the campus issue tracker.</p>
        <div class="report-success__actions">
          <a class="gc-btn gc-btn--primary gc-btn--sm" href="${escapeHtml(href)}"><span>Open ${hasId ? 'issue' : 'Issues'}</span>${ICONS.arrowRight}</a>
          <button type="button" class="gc-btn gc-btn--ghost gc-btn--sm" data-action="dismiss-success">Report another</button>
        </div>
      </div>
    </div>`;
  }

  function renderMetaLoading() {
    root.setAttribute('aria-busy', 'true');
    root.innerHTML = `
      <div class="page report-page">
        ${headerHtml()}
        <section class="glass-card state-card report-state" aria-label="Loading report form">
          <span class="state-card__spinner" aria-hidden="true"></span>
          <h2>Loading campus locations…</h2>
          <p>Fetching categories, priorities and locations.</p>
        </section>
      </div>
    `;
  }

  function renderMetaError() {
    root.setAttribute('aria-busy', 'false');
    root.innerHTML = `
      <div class="page report-page">
        ${headerHtml()}
        <section class="glass-card state-card report-state" aria-label="Report form error">
          ${inlineErrorHtml(metaError, {
            error: 'load_failed',
            detail: 'Unable to load categories, priorities and locations. Please try again.',
          })}
          <button type="button" class="gc-btn gc-btn--primary" data-action="retry-meta">${ICONS.alert}<span>Retry</span></button>
        </section>
      </div>
    `;
  }

  function voiceToolbarHtml() {
    const disabledAttr = speechSupported ? '' : ' disabled';
    const unsupportedNote = speechSupported
      ? ''
      : '<p class="report-voice__note report-voice__note--muted" data-voice-unsupported>Voice input requires Chrome or Edge</p>';
    return `
      <div class="report-voice" data-voice>
        <div class="report-voice__bar">
          <button type="button" class="report-voice__btn" id="voice-btn" data-voice-toggle
            aria-label="Speak Report" aria-pressed="false"${disabledAttr}>
            <span class="report-voice__icon" data-voice-icon aria-hidden="true">${ICONS.mic}</span>
            <span class="report-voice__label" data-voice-label>Speak Report</span>
          </button>
          <div class="report-voice__lang">
            <select class="gc-select report-voice__select" id="voice-lang" data-voice-lang
              aria-label="Voice input language"${disabledAttr}>
              <option value="en-IN"${voiceLang === 'en-IN' ? ' selected' : ''}>English — India</option>
              <option value="te-IN"${voiceLang === 'te-IN' ? ' selected' : ''}>తెలుగు</option>
              <option value="hi-IN"${voiceLang === 'hi-IN' ? ' selected' : ''}>हिन्दी</option>
            </select>
          </div>
          <span class="report-voice__dot" data-voice-dot aria-hidden="true" hidden></span>
          <span class="report-voice__live" data-voice-live hidden>Listening…</span>
        </div>
        <p class="report-voice__interim" data-voice-interim aria-live="polite" hidden></p>
        <p class="report-voice__note" data-voice-hint role="status" aria-live="polite" hidden></p>
        <p class="report-voice__match" data-voice-match role="status" aria-live="polite" hidden></p>
        ${unsupportedNote}
      </div>
    `;
  }

  function renderForm() {
    if (!meta) {
      renderMetaLoading();
      return;
    }
    root.removeAttribute('aria-busy');
    root.innerHTML = `
      <div class="page report-page">
        ${headerHtml()}
        <div id="report-success-slot">${successHtml()}</div>
        <div class="report-grid">
          <form class="glass-card report-form" id="report-form" novalidate>
            <div class="gc-field">
              <div class="gc-field__label-row">
                <label class="gc-field__label" for="report-title">Title</label>
                <span class="gc-counter" id="title-count">${escapeHtml(form.title.length)}/120</span>
              </div>
              <input class="gc-input" id="report-title" name="title" type="text" maxlength="120"
                placeholder="e.g. Water leak in main block washroom" autocomplete="off"
                value="${escapeHtml(form.title)}" aria-describedby="report-title-hint report-title-error" required />
              <p class="gc-field__hint" id="report-title-hint">5–120 characters. A clear summary helps triage.</p>
              <p class="gc-field__error" id="report-title-error" role="alert" hidden></p>
            </div>

            <div class="gc-field">
              <div class="gc-field__label-row">
                <label class="gc-field__label" for="report-description">Description</label>
                <span class="gc-counter" id="description-count">${escapeHtml(form.description.length)}/1000</span>
              </div>
              ${voiceToolbarHtml()}
              <textarea class="gc-textarea" id="report-description" name="description" rows="5" maxlength="1000"
                placeholder="What did you notice? Include details that help maintenance find and fix it."
                aria-describedby="report-description-hint report-description-error" required>${escapeHtml(form.description)}</textarea>
              <p class="gc-field__hint" id="report-description-hint">10–1000 characters. Mention visible damage, smells or safety risks.</p>
              <p class="gc-field__error" id="report-description-error" role="alert" hidden></p>
            </div>

            <div class="report-row">
              <div class="gc-field">
                <label class="gc-field__label" for="report-location">Location</label>
                <select class="gc-select" id="report-location" name="location_id" aria-describedby="report-location-error" required>
                  ${selectOptionsHtml(meta.locations, form.location_id, { placeholder: 'Select a location' })}
                </select>
                <p class="gc-field__error" id="report-location-error" role="alert" hidden></p>
              </div>
              <div class="gc-field">
                <div class="gc-field__label-row">
                  <label class="gc-field__label" for="report-location-detail">Location detail <span class="report-optional">optional</span></label>
                  <span class="gc-counter" id="detail-count">${escapeHtml(form.location_detail.length)}/120</span>
                </div>
                <input class="gc-input" id="report-location-detail" name="location_detail" type="text" maxlength="120"
                  placeholder="e.g. Ground-floor washroom, left basin" autocomplete="off"
                  value="${escapeHtml(form.location_detail)}" aria-describedby="report-location-detail-error" />
                <p class="gc-field__error" id="report-location-detail-error" role="alert" hidden></p>
              </div>
            </div>

            <div class="gc-field report-photo-field">
              <label class="gc-field__label" for="photo-input">Photo <span class="report-optional">optional</span></label>
              <input class="gc-input report-file" id="photo-input" type="file" accept="image/jpeg,image/png,image/webp" />
              <p class="gc-field__hint">JPEG, PNG or WebP only. Resized to a maximum 1024px edge and saved as JPEG.</p>
              <div id="photo-error" hidden></div>
              <div id="photo-preview" class="photo-preview" hidden></div>
            </div>

            <div id="report-submit-error" data-report-error hidden></div>

            <div class="report-actions">
              <button type="button" class="gc-btn gc-btn--secondary" id="analyze-btn">
                ${ICONS.spark}<span data-analyze-label>Analyze Issue</span>
              </button>
              <button type="submit" class="gc-btn gc-btn--primary" id="submit-btn">
                ${ICONS.report}<span data-submit-label>Submit Report</span>
              </button>
            </div>
          </form>

          <aside class="report-side">
            <section class="glass-card report-analysis-card" id="analysis-card" aria-live="polite"></section>
            <section class="glass-card report-tips" aria-label="Reporting tips">
              <p class="page-eyebrow">Quick tips</p>
              <ul>
                <li>Use the closest campus location and add a landmark in location detail.</li>
                <li>Analyze first to see the suggested category, priority and similar open reports.</li>
                <li>You can submit without analyzing — the campus team will still triage it.</li>
              </ul>
            </section>
          </aside>
        </div>
      </div>
    `;

    renderPhotoSlot();
    renderAnalysis();
    updateCounters();
    updateActionState();
    syncVoiceUi();
  }

  function updateCounters() {
    const titleCount = root.querySelector('#title-count');
    if (titleCount) titleCount.textContent = `${form.title.length}/120`;
    const descCount = root.querySelector('#description-count');
    if (descCount) descCount.textContent = `${form.description.length}/1000`;
    const detailCount = root.querySelector('#detail-count');
    if (detailCount) detailCount.textContent = `${form.location_detail.length}/120`;
  }

  function renderPhotoSlot() {
    const preview = root.querySelector('#photo-preview');
    const errBox = root.querySelector('#photo-error');
    if (!preview || !errBox) return;

    if (photoError) {
      setInlineError(errBox, photoError, {
        error: 'photo_error',
        detail: 'Could not process the selected photo.',
      });
    } else {
      clearInlineError(errBox);
    }

    if (photoBusy) {
      preview.hidden = false;
      preview.innerHTML = `<p class="photo-preview__busy"><span class="spinner" aria-hidden="true"></span>Processing photo…</p>`;
      return;
    }

    if (!photoDataUrl) {
      preview.hidden = true;
      preview.innerHTML = '';
      return;
    }

    preview.hidden = false;
    preview.innerHTML = `
      <div class="photo-preview__thumb"><img id="photo-thumb" alt="Selected issue photo preview" /></div>
      <div class="photo-preview__meta">
        <p class="photo-preview__name">${escapeHtml(photoName || 'photo.jpg')}</p>
        <p class="photo-preview__hint">Ready to attach</p>
      </div>
      <button type="button" class="gc-btn gc-btn--ghost gc-btn--sm" data-photo-remove>Remove</button>
    `;
    const img = preview.querySelector('#photo-thumb');
    if (img) img.src = photoDataUrl;
  }

  function analysisErrorHtml() {
    if (!analysisError) return '';
    return `<div id="analyze-error" data-analyze-error>${inlineErrorHtml(analysisError, {
      error: 'analyze_failed',
      detail: 'Could not analyze this issue right now. You can still submit it.',
    })}</div>`;
  }

  function similarItemHtml(item) {
    const count = safeCount(item.support_count);
    const supported = item.supported_by_me === true;
    const supportLabel = supported ? 'Supported' : 'Me too';
    const location = item.location_name ? `<span>${escapeHtml(item.location_name)}</span>` : '';
    return `<div class="similar-item" data-similar-id="${escapeHtml(item.id)}">
      <div class="similar-item__main">
        <p class="similar-item__title">${escapeHtml(item.title || 'Untitled issue')}</p>
        <div class="similar-item__meta">
          ${statusBadgeFor(item.status, meta)}
          ${location}
          <span class="similar-item__count">${escapeHtml(formatInt(count))} supporters</span>
        </div>
      </div>
      <button type="button" class="gc-btn gc-btn--secondary gc-btn--sm similar-item__btn${supported ? ' is-supported' : ''}"
        data-similar-support="${escapeHtml(item.id)}" aria-pressed="${supported}" ${supported ? 'disabled' : ''}>
        ${ICONS.check}<span>${escapeHtml(supportLabel)} · ${escapeHtml(formatInt(count))}</span>
      </button>
      <div class="similar-item__error" data-similar-error hidden></div>
    </div>`;
  }

  function renderAnalysis() {
    const card = root.querySelector('#analysis-card');
    if (!card) return;

    const sourceLabel = analysis ? (analysis.source === 'ai' ? 'AI' : 'Rules') : '';
    const sourceClass = analysis && analysis.source === 'ai' ? 'report-source--ai' : 'report-source--rules';
    const sourceBadge = analysis
      ? `<span class="report-source ${sourceClass}" title="Suggestion source">${escapeHtml(sourceLabel)}</span>`
      : '';

    let content = '';
    if (analyzeLoading) {
      content = `<div class="report-analysis__loading"><span class="spinner" aria-hidden="true"></span><p>Analyzing your report…</p></div>`;
    } else if (!analysis) {
      content = `<p class="report-analysis__hint">Add a title and description (at least 3 and 5 characters), then select <strong>Analyze Issue</strong> for a suggested category, priority and similar reports. You can skip analysis and submit at any time.</p>`;
    } else {
      const similar = analysis.similar || [];
      const similarHtml = similar.length
        ? similar.map(similarItemHtml).join('')
        : `<p class="report-analysis__hint">No similar unresolved issues were found.</p>`;
      const reasonHtml = analysis.reason
        ? `<div class="report-analysis__reason"><span class="report-analysis__label">Reason</span><p>${escapeHtml(analysis.reason)}</p></div>`
        : '';
      const sdgsHtml = analysis.sdgs.length
        ? `<div class="sdg-chips">${sdgChipsHtml(analysis.sdgs)}</div>`
        : `<p class="report-analysis__hint">No SDG match was returned.</p>`;

      content = `
        <div class="report-analysis__grid">
          <div class="gc-field">
            <label class="gc-field__label" for="report-category">Category</label>
            <select class="gc-select" id="report-category">
              ${selectOptionsHtml(meta.categories, analysis.category)}
            </select>
            <p class="gc-field__hint">Edit to override the suggestion.</p>
          </div>
          <div class="gc-field">
            <label class="gc-field__label" for="report-priority">Priority</label>
            <select class="gc-select" id="report-priority">
              ${selectOptionsHtml(meta.priorities, analysis.priority)}
            </select>
            <p class="gc-field__hint">Edit to override the suggestion.</p>
          </div>
        </div>
        <div class="report-analysis__sdgs">
          <span class="report-analysis__label">SDGs</span>
          ${sdgsHtml}
        </div>
        ${reasonHtml}
        <div class="report-similar">
          <div class="report-similar__head">
            <h3>Similar unresolved issues</h3>
            <span class="report-similar__hint">Up to 3</span>
          </div>
          ${similarHtml}
        </div>
      `;
    }

    card.innerHTML = `
      <div class="report-analysis__head">
        <div>
          <p class="page-eyebrow">Triage assistant</p>
          <h2 class="report-analysis__title">Smart triage</h2>
        </div>
        ${sourceBadge}
      </div>
      ${analysisErrorHtml()}
      ${content}
    `;
  }

  function updateActionState() {
    const analyzeBtn = root.querySelector('#analyze-btn');
    if (analyzeBtn) {
      const title = form.title.trim();
      const desc = form.description.trim();
      const eligible = title.length >= 3 && desc.length >= 5;
      analyzeBtn.disabled = !eligible || analyzeLoading || submitLoading;
      analyzeBtn.classList.toggle('is-loading', analyzeLoading);
      analyzeBtn.setAttribute('aria-busy', String(analyzeLoading));
      const label = analyzeBtn.querySelector('[data-analyze-label]');
      if (label) label.textContent = analyzeLoading ? 'Analyzing…' : 'Analyze Issue';
    }

    const submitBtn = root.querySelector('#submit-btn');
    if (submitBtn) {
      submitBtn.disabled = submitLoading || photoBusy;
      submitBtn.classList.toggle('is-loading', submitLoading);
      submitBtn.setAttribute('aria-busy', String(submitLoading));
      const label = submitBtn.querySelector('[data-submit-label]');
      if (label) {
        label.textContent = submitLoading
          ? 'Submitting…'
          : photoBusy
            ? 'Processing photo…'
            : 'Submit Report';
      }
    }
  }

  // ----------------------------------------------------------- voice
  function applyVoiceHint() {
    const hintEl = root.querySelector('[data-voice-hint]');
    if (!hintEl) return;
    let text = voiceHintText;
    let tone = voiceHintTone;
    if (!text && speechSupported && !window.isSecureContext) {
      text = 'Voice input requires localhost or HTTPS';
      tone = 'warning';
    }
    hintEl.textContent = text || '';
    if (text && tone) hintEl.dataset.tone = tone;
    else delete hintEl.dataset.tone;
    hintEl.hidden = !text;
  }

  function setVoiceHint(text, tone = 'error') {
    voiceHintText = String(text ?? '');
    voiceHintTone = voiceHintText ? tone : '';
    applyVoiceHint();
  }

  function applyVoiceMatch() {
    const matchEl = root.querySelector('[data-voice-match]');
    if (!matchEl) return;
    matchEl.textContent = voiceMatchText;
    matchEl.hidden = !voiceMatchText;
  }

  function clearVoiceMatch() {
    voiceMatchText = '';
    if (voiceMatchTimer) {
      clearTimeout(voiceMatchTimer);
      voiceMatchTimer = null;
    }
    if (voiceHighlightTimer) {
      clearTimeout(voiceHighlightTimer);
      voiceHighlightTimer = null;
    }
    root.querySelector('#report-location')?.classList.remove('is-voice-matched');
    applyVoiceMatch();
  }

  function showVoiceMatch(locationName) {
    voiceMatchText = `Matched location: ${locationName}`;
    applyVoiceMatch();
    if (voiceMatchTimer) clearTimeout(voiceMatchTimer);
    voiceMatchTimer = setTimeout(() => {
      voiceMatchTimer = null;
      voiceMatchText = '';
      applyVoiceMatch();
    }, 6000);
  }

  function syncVoiceUi() {
    const bar = root.querySelector('[data-voice]');
    if (!bar) return;
    bar.classList.toggle('is-listening', isListening);
    const btn = bar.querySelector('[data-voice-toggle]');
    if (btn) {
      const labelText = isListening ? 'Stop Listening' : 'Speak Report';
      btn.disabled = !speechSupported;
      btn.classList.toggle('is-listening', isListening);
      btn.setAttribute('aria-pressed', String(isListening));
      btn.setAttribute('aria-label', labelText);
      const labelEl = btn.querySelector('[data-voice-label]');
      if (labelEl) labelEl.textContent = labelText;
      const iconEl = btn.querySelector('[data-voice-icon]');
      if (iconEl) iconEl.innerHTML = isListening ? ICONS.stop : ICONS.mic; // static, trusted SVG
    }
    const select = bar.querySelector('[data-voice-lang]');
    if (select) {
      select.value = voiceLang;
      select.disabled = !speechSupported || isListening;
    }
    const dot = bar.querySelector('[data-voice-dot]');
    if (dot) dot.hidden = !isListening;
    const live = bar.querySelector('[data-voice-live]');
    if (live) live.hidden = !isListening;
    const interimEl = bar.querySelector('[data-voice-interim]');
    if (interimEl && !isListening) {
      interimEl.textContent = '';
      interimEl.hidden = true;
    }
    applyVoiceHint();
    applyVoiceMatch();
  }

  function setVoiceInterim(text) {
    const el = root.querySelector('[data-voice-interim]');
    if (!el) return;
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    el.textContent = clean;
    el.hidden = !clean;
  }

  function commitVoiceToDescription(segment) {
    const descEl = root.querySelector('#report-description');
    if (!descEl) return false;
    const clean = String(segment ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    const current = descEl.value;
    if (current.length >= VOICE_MAX_CHARS) return false;
    const needsSpace = current.length > 0 && !/\s$/.test(current);
    const available = VOICE_MAX_CHARS - current.length;
    let addition = (needsSpace ? ' ' : '') + clean;
    if (addition.length > available) addition = addition.slice(0, available);
    addition = addition.replace(/\s+$/, '');
    if (!addition || !addition.trim()) return false;
    const next = current + addition;
    if (next === current) return false;
    descEl.value = next;
    descEl.dispatchEvent(new Event('input', { bubbles: true }));
    // Fallback if the delegated input listener did not update form state.
    if (form.description !== next) {
      form.description = next;
      clearFieldError('report-description');
      updateCounters();
      updateActionState();
    }
    return true;
  }

  function handleVoiceResult(sessionId, event) {
    if (sessionId !== voiceSessionId) return;
    const results = event && event.results ? event.results : [];
    const interimParts = [];
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      if (!result) continue;
      const alternative = result[0];
      const rawText =
        alternative && typeof alternative.transcript === 'string' ? alternative.transcript : '';
      if (result.isFinal) {
        if (finalizedIndexes.has(i)) continue;
        finalizedIndexes.add(i);
        const clean = rawText.replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        finalChunks.push(clean);
        if (commitVoiceToDescription(clean)) sessionAddedText = true;
      } else if (!finalizedIndexes.has(i)) {
        const cleanInterim = rawText.replace(/\s+/g, ' ').trim();
        if (cleanInterim) interimParts.push(cleanInterim);
      }
    }
    setVoiceInterim(interimParts.join(' '));
  }

  function handleVoiceError(sessionId, event) {
    if (sessionId !== voiceSessionId) return;
    const code = event && event.error ? String(event.error) : '';
    if (code === 'aborted') return;
    const message =
      VOICE_ERROR_MESSAGES[code] ||
      'Voice input is unavailable right now. You can still type your report.';
    setVoiceHint(message, 'error');
  }

  function applyVoiceTranscript(transcript) {
    if (!active) return;

    // Location auto-match only when the user has not picked one yet.
    if (!form.location_id && meta && Array.isArray(meta.locations)) {
      const matched = matchLocationFromTranscript(transcript, meta.locations);
      const select = root.querySelector('#report-location');
      if (matched && select) {
        const value = String(matched.id);
        select.value = value;
        if (select.value === value) {
          form.location_id = value;
          clearFieldError('report-location');
          updateActionState();
          const name = String(matched.name || matched.label || value);
          showVoiceMatch(name);
          select.classList.remove('is-voice-matched');
          void select.offsetWidth; // restart the highlight animation
          select.classList.add('is-voice-matched');
          if (voiceHighlightTimer) clearTimeout(voiceHighlightTimer);
          voiceHighlightTimer = setTimeout(() => {
            voiceHighlightTimer = null;
            select.classList.remove('is-voice-matched');
          }, 2400);
        }
      }
    }

    // Title auto-fill only when the Title input is still empty.
    const titleInput = root.querySelector('#report-title');
    if (titleInput && !form.title.trim() && !titleInput.value.trim()) {
      const derived = deriveTitleFromTranscript(transcript);
      if (derived) {
        titleInput.value = derived;
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
        if (form.title !== derived) {
          form.title = derived;
          clearFieldError('report-title');
          updateCounters();
          updateActionState();
        }
      }
    }
  }

  function finishVoiceSession(sessionId) {
    if (sessionId !== voiceSessionId) return;
    const transcript = finalChunks.join(' ').replace(/\s+/g, ' ').trim();
    const addedText = sessionAddedText;

    isListening = false;
    voiceStopping = false;
    recognition = null;
    sessionStartText = '';
    finalChunks = [];
    finalizedIndexes = new Set();
    sessionAddedText = false;
    setVoiceInterim('');
    syncVoiceUi();

    if (!active || !transcript) return;

    applyVoiceTranscript(transcript);

    if (addedText && form.title.trim().length >= 3 && form.description.trim().length >= 5) {
      void Promise.resolve(runAnalyze()).catch(() => {});
    }
  }

  function startVoice() {
    if (!speechSupported || isListening) return;
    const descEl = root.querySelector('#report-description');
    if (!descEl) return;

    clearVoiceMatch();
    voiceHintText = '';
    voiceHintTone = '';
    setVoiceInterim('');
    voiceStopping = false;
    const sessionId = ++voiceSessionId;
    sessionStartText = descEl.value;
    finalChunks = [];
    finalizedIndexes = new Set();
    sessionAddedText = false;

    let instance;
    try {
      instance = new SpeechRecognition();
    } catch (err) {
      isListening = false;
      sessionStartText = '';
      syncVoiceUi();
      setVoiceHint('Voice input is unavailable right now. You can still type your report.', 'error');
      return;
    }

    recognition = instance;
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;
    instance.lang = voiceLang;
    instance.onresult = (event) => handleVoiceResult(sessionId, event);
    instance.onerror = (event) => handleVoiceError(sessionId, event);
    instance.onend = () => finishVoiceSession(sessionId);
    instance.onstart = () => {
      if (sessionId === voiceSessionId) syncVoiceUi();
    };

    isListening = true;
    syncVoiceUi();
    try {
      instance.start();
    } catch (err) {
      if (sessionId !== voiceSessionId) return;
      recognition = null;
      voiceSessionId += 1;
      isListening = false;
      voiceStopping = false;
      sessionStartText = '';
      finalChunks = [];
      finalizedIndexes = new Set();
      sessionAddedText = false;
      setVoiceInterim('');
      syncVoiceUi();
      const errorName = err && err.name ? String(err.name) : '';
      if (errorName === 'NotAllowedError' || errorName === 'SecurityError') {
        setVoiceHint(
          'Microphone permission blocked. Allow mic access in browser settings.',
          'error'
        );
      } else {
        setVoiceHint('Could not start voice input. Tap the mic to try again.', 'error');
      }
    }
  }

  function requestStopVoice() {
    if (!isListening || voiceStopping || !recognition) return;
    voiceStopping = true;
    try {
      recognition.stop();
    } catch (err) {
      abortVoice({ clearHint: false });
    }
  }

  function abortVoice({ clearHint = false } = {}) {
    const instance = recognition;
    recognition = null;
    voiceSessionId += 1;
    isListening = false;
    voiceStopping = false;
    sessionStartText = '';
    finalChunks = [];
    finalizedIndexes = new Set();
    sessionAddedText = false;
    if (instance) {
      instance.onresult = null;
      instance.onerror = null;
      instance.onend = null;
      instance.onstart = null;
      try {
        instance.abort();
      } catch (err) {
        // Recognition may already be stopped; state is reset above regardless.
      }
    }
    setVoiceInterim('');
    if (clearHint) {
      voiceHintText = '';
      voiceHintTone = '';
      clearVoiceMatch();
    }
    syncVoiceUi();
  }

  function setFieldError(id, message) {
    const errorEl = root.querySelector(`#${id}-error`);
    const inputEl = root.querySelector(`#${id}`);
    if (errorEl) {
      errorEl.textContent = message || '';
      errorEl.hidden = !message;
    }
    if (inputEl) {
      if (message) inputEl.setAttribute('aria-invalid', 'true');
      else inputEl.removeAttribute('aria-invalid');
    }
  }

  function clearFieldError(id) {
    setFieldError(id, '');
  }

  function clearAllFieldErrors() {
    ['report-title', 'report-description', 'report-location', 'report-location-detail'].forEach(
      (id) => clearFieldError(id)
    );
  }

  // ------------------------------------------------------------ meta
  async function loadMetaData(force = false) {
    metaAbort?.abort();
    const controller = new AbortController();
    metaAbort = controller;
    const token = ++metaToken;
    metaError = null;
    metaLoading = true;
    renderMetaLoading();

    try {
      const data = await loadMeta({ force, signal: controller.signal });
      if (!active || token !== metaToken) return;
      meta = data;
      metaLoading = false;
      renderForm();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== metaToken) return;
      metaLoading = false;
      metaError = err;
      renderMetaError();
    }
  }

  // ----------------------------------------------------------- photo
  async function handlePhotoSelect(file) {
    if (!file) return;
    const token = ++photoToken;
    photoError = null;

    if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
      photoDataUrl = null;
      photoName = '';
      photoBusy = false;
      photoError = { error: 'invalid_photo', detail: 'Photo must be a JPEG, PNG or WebP image.' };
      renderPhotoSlot();
      updateActionState();
      return;
    }

    photoBusy = true;
    photoDataUrl = null;
    photoName = '';
    renderPhotoSlot();
    updateActionState();

    try {
      const dataUrl = await resizePhotoToJpeg(file);
      if (token !== photoToken) return;
      photoDataUrl = dataUrl;
      photoName = file.name || 'photo.jpg';
      photoBusy = false;
      photoError = null;
    } catch (err) {
      if (token !== photoToken) return;
      photoDataUrl = null;
      photoName = '';
      photoBusy = false;
      photoError = {
        error: 'photo_error',
        detail: err && err.message ? err.message : 'Could not process the selected photo.',
      };
    }

    if (active) {
      renderPhotoSlot();
      updateActionState();
    }
  }

  function clearPhoto() {
    photoToken += 1;
    photoDataUrl = null;
    photoName = '';
    photoBusy = false;
    photoError = null;
    const input = root.querySelector('#photo-input');
    if (input) input.value = '';
    renderPhotoSlot();
    updateActionState();
  }

  // --------------------------------------------------------- analyze
  async function runAnalyze() {
    if (analyzeLoading || submitLoading) return;
    const title = form.title.trim();
    const description = form.description.trim();
    if (title.length < 3 || description.length < 5) return;

    analyzeAbort?.abort();
    const controller = new AbortController();
    analyzeAbort = controller;
    const token = ++analyzeToken;

    analyzeLoading = true;
    analysisError = null;
    renderAnalysis();
    updateActionState();

    const payload = { title, description };
    if (
      form.location_id &&
      Array.isArray(meta?.locations) &&
      meta.locations.some((loc) => loc.id === form.location_id)
    ) {
      payload.location_id = form.location_id;
    }

    try {
      const result = await analyzeIssue(payload, { signal: controller.signal });
      if (!active || token !== analyzeToken) return;
      analysis = normalizeAnalysis(result);
      analysisError = null;
      analyzeLoading = false;
      renderAnalysis();
      updateActionState();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (!active || token !== analyzeToken) return;
      analyzeLoading = false;
      analysisError = err;
      renderAnalysis();
      updateActionState();
    }
  }

  async function supportSimilar(btn) {
    if (!analysis || !Array.isArray(analysis.similar)) return;
    const id = btn.dataset.similarSupport;
    const item = analysis.similar.find((entry) => String(entry.id) === String(id));
    if (!item || item.supported_by_me || btn.dataset.busy === 'true') return;

    const row = btn.closest('.similar-item');
    const errBox = row ? row.querySelector('[data-similar-error]') : null;
    const previousHtml = btn.innerHTML;
    btn.dataset.busy = 'true';
    btn.disabled = true;
    btn.textContent = 'Supporting…';

    try {
      const result = await supportIssue(item.id);
      item.support_count =
        result && result.support_count !== undefined
          ? safeCount(result.support_count)
          : safeCount(item.support_count) + 1;
      item.supported_by_me = true;
      btn.dataset.busy = 'false';
      btn.disabled = true;
      btn.classList.add('is-supported');
      btn.setAttribute('aria-pressed', 'true');
      btn.innerHTML = `${ICONS.check}<span>Supported · ${escapeHtml(formatInt(item.support_count))}</span>`;
      if (errBox) clearInlineError(errBox);
    } catch (err) {
      btn.dataset.busy = 'false';
      btn.disabled = false;
      btn.innerHTML = previousHtml;
      if (err && err.name === 'AbortError') return;
      if (errBox) {
        setInlineError(errBox, err, {
          error: 'support_failed',
          detail: 'Could not add your support. Please try again.',
        });
      }
    }
  }

  // ---------------------------------------------------------- submit
  function validateForm() {
    clearAllFieldErrors();
    const title = form.title.trim();
    const description = form.description.trim();
    const detail = form.location_detail.trim();
    let firstInvalid = null;

    if (!title) {
      setFieldError('report-title', 'Enter a title.');
      firstInvalid = firstInvalid || root.querySelector('#report-title');
    } else if (title.length < 5) {
      setFieldError('report-title', 'Title must be at least 5 characters.');
      firstInvalid = firstInvalid || root.querySelector('#report-title');
    } else if (title.length > 120) {
      setFieldError('report-title', 'Title must be 120 characters or fewer.');
      firstInvalid = firstInvalid || root.querySelector('#report-title');
    }

    if (!description) {
      setFieldError('report-description', 'Enter a description.');
      firstInvalid = firstInvalid || root.querySelector('#report-description');
    } else if (description.length < 10) {
      setFieldError('report-description', 'Description must be at least 10 characters.');
      firstInvalid = firstInvalid || root.querySelector('#report-description');
    } else if (description.length > 1000) {
      setFieldError('report-description', 'Description must be 1000 characters or fewer.');
      firstInvalid = firstInvalid || root.querySelector('#report-description');
    }

    const locationKnown =
      form.location_id &&
      Array.isArray(meta?.locations) &&
      meta.locations.some((loc) => loc.id === form.location_id);
    if (!form.location_id) {
      setFieldError('report-location', 'Select a location.');
      firstInvalid = firstInvalid || root.querySelector('#report-location');
    } else if (!locationKnown) {
      setFieldError('report-location', 'Choose a valid campus location.');
      firstInvalid = firstInvalid || root.querySelector('#report-location');
    }

    if (detail.length > 120) {
      setFieldError('report-location-detail', 'Location detail must be 120 characters or fewer.');
      firstInvalid = firstInvalid || root.querySelector('#report-location-detail');
    }

    if (firstInvalid && typeof firstInvalid.focus === 'function') firstInvalid.focus();
    return !firstInvalid;
  }

  function resetFormAfterSuccess() {
    abortVoice({ clearHint: true });
    form = createEmptyForm();
    analysis = null;
    analysisError = null;
    analyzeLoading = false;
    analyzeAbort?.abort();
    analyzeToken += 1;
    photoToken += 1;
    photoDataUrl = null;
    photoName = '';
    photoBusy = false;
    photoError = null;
    submitError = null;
    submitLoading = false;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    abortVoice({ clearHint: false });
    if (submitLoading || photoBusy) return;
    if (!validateForm()) return;

    const errorBox = root.querySelector('#report-submit-error');
    if (errorBox) clearInlineError(errorBox);
    submitError = null;

    const title = form.title.trim();
    const description = form.description.trim();
    const detail = form.location_detail.trim();

    const payload = {
      title,
      description,
      location_id: form.location_id,
    };
    if (detail) payload.location_detail = detail;
    if (photoDataUrl) payload.photo = photoDataUrl;

    // Send user-edited category/priority only when changed from the suggestion.
    const categorySelect = root.querySelector('#report-category');
    const prioritySelect = root.querySelector('#report-priority');
    if (
      analysis &&
      categorySelect &&
      categorySelect.value &&
      categorySelect.value !== analysis.category
    ) {
      payload.category = categorySelect.value;
    }
    if (
      analysis &&
      prioritySelect &&
      prioritySelect.value &&
      prioritySelect.value !== analysis.priority
    ) {
      payload.priority = prioritySelect.value;
    }

    submitLoading = true;
    updateActionState();

    try {
      const result = await createIssue(payload);
      const created = result && typeof result === 'object' ? result : {};
      submitLoading = false;
      success = {
        id: created.id !== undefined && created.id !== null ? created.id : null,
        title: typeof created.title === 'string' && created.title ? created.title : title,
      };
      resetFormAfterSuccess();
      showToast('Issue reported successfully.', { type: 'success' });
      if (active) renderForm();
    } catch (err) {
      submitLoading = false;
      if (err && err.name === 'AbortError') {
        if (active) updateActionState();
        return;
      }
      submitError = err;
      if (active) {
        const box = root.querySelector('#report-submit-error');
        if (box) {
          setInlineError(box, err, {
            error: 'submit_failed',
            detail: 'Unable to submit the report. Please try again.',
          });
        }
        updateActionState();
      }
    }
  }

  // ----------------------------------------------------------- events
  root.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    if (target.id === 'report-title') {
      form.title = target.value;
      clearFieldError('report-title');
      updateCounters();
      updateActionState();
    } else if (target.id === 'report-description') {
      form.description = target.value;
      clearFieldError('report-description');
      updateCounters();
      updateActionState();
    } else if (target.id === 'report-location-detail') {
      form.location_detail = target.value;
      clearFieldError('report-location-detail');
      updateCounters();
    }
  });

  root.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    if (target.id === 'voice-lang') {
      if (VOICE_LANGUAGES.has(target.value) && !isListening) voiceLang = target.value;
      target.value = voiceLang;
    } else if (target.id === 'report-location') {
      form.location_id = target.value;
      clearFieldError('report-location');
      updateActionState();
    } else if (target.id === 'photo-input') {
      const file = target.files && target.files[0] ? target.files[0] : null;
      target.value = '';
      if (file) void handlePhotoSelect(file);
    }
  });

  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.closest('#voice-btn')) {
      event.preventDefault();
      if (isListening) requestStopVoice();
      else startVoice();
      return;
    }

    if (target.closest('#analyze-btn')) {
      event.preventDefault();
      void runAnalyze();
      return;
    }

    const retryMeta = target.closest('[data-action="retry-meta"]');
    if (retryMeta) {
      event.preventDefault();
      void loadMetaData(true);
      return;
    }

    const removePhoto = target.closest('[data-photo-remove]');
    if (removePhoto) {
      event.preventDefault();
      clearPhoto();
      return;
    }

    const similarBtn = target.closest('[data-similar-support]');
    if (similarBtn) {
      event.preventDefault();
      void supportSimilar(similarBtn);
      return;
    }

    const dismissSuccess = target.closest('[data-action="dismiss-success"]');
    if (dismissSuccess) {
      event.preventDefault();
      success = null;
      const slot = root.querySelector('#report-success-slot');
      if (slot) slot.innerHTML = '';
      root.querySelector('#report-title')?.focus();
    }
  });

  root.addEventListener('submit', (event) => {
    const formEl = event.target;
    if (!(formEl instanceof HTMLFormElement) || formEl.id !== 'report-form') return;
    void handleSubmit(event);
  });

  root.addEventListener('reset', (event) => {
    const formEl = event.target;
    if (!(formEl instanceof HTMLFormElement) || formEl.id !== 'report-form') return;
    abortVoice({ clearHint: true });
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !active || !isListening) return;
    requestStopVoice();
  });

  return {
    onEnter(ctx = {}) {
      active = true;
      if (typeof ctx.navigate === 'function') nav = ctx.navigate;
      void nav;
      success = null;
      submitError = null;
      analysisError = null;
      if (meta) {
        renderForm();
      } else {
        loadMetaData();
      }
    },
    onLeave() {
      active = false;
      abortVoice({ clearHint: true });
      metaToken += 1;
      metaAbort?.abort();
      metaAbort = null;
      analyzeAbort?.abort();
      analyzeAbort = null;
      analyzeToken += 1;
      analyzeLoading = false;
    },
  };
}
