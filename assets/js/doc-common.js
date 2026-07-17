// doc-common.js — shared client pipeline for document screens.
//
// Privacy invariants (enforced by construction here):
//   - Field values are injected with textContent only (never innerHTML).
//   - No field value is ever written to the URL, localStorage/sessionStorage,
//     cookies, analytics, console, or any network request.
//   - The only clipboard/copy action copies location.href, which by design
//     never carries field values.
//
// This module has NO top-level access to document/window/navigator, so it can
// be imported in Node for unit-testing detectEnvironment(). Browser globals are
// touched only inside functions that run in the browser.

/**
 * Pure environment detection from a User-Agent string.
 * @param {string} ua
 * @returns {{isIOS:boolean,isAndroid:boolean,isInApp:boolean,inAppName:string|null,isIOSSafari:boolean}}
 */
export function detectEnvironment(ua) {
  const s = String(ua || '');

  const isIOS = /iP(hone|ad|od)/.test(s);
  const isAndroid = /Android/.test(s);

  // In-app browsers (WebViews) — check named apps before the generic WebView flag.
  const inAppMatchers = [
    { re: /KAKAOTALK/i, name: '카카오톡' },
    { re: /Instagram/i, name: '인스타그램' },
    { re: /(FBAN|FBAV|FB_IAB)/i, name: '페이스북·메신저' },
    { re: /\bLine\//i, name: '라인' },
    { re: /NAVER\(inapp/i, name: '네이버 앱' },
    { re: /DaumApps/i, name: '다음 앱' },
    { re: /\bBAND\//i, name: '밴드' },
    { re: /; ?wv\b/i, name: '인앱 브라우저' }, // generic Android WebView
  ];
  let inAppName = null;
  for (const m of inAppMatchers) {
    if (m.re.test(s)) { inAppName = m.name; break; }
  }
  const isInApp = inAppName !== null;

  const isRealSafari =
    /Safari/.test(s) &&
    !/(CriOS|FxiOS|EdgiOS|OPiOS|Chrome)/.test(s);
  const isIOSSafari = isIOS && isRealSafari && !isInApp;

  return { isIOS, isAndroid, isInApp, inAppName, isIOSSafari };
}

/** Set a node's visible text safely (textContent only). */
export function setText(el, value) {
  if (!el) return;
  el.textContent = value == null ? '' : String(value);
}

/**
 * Batch-inject values into document nodes by id.
 * @param {Record<string, unknown>} fields id -> value
 * @param {Document|HTMLElement} [root=document]
 */
export function setDocFields(fields, root) {
  const scope = root || (typeof document !== 'undefined' ? document : null);
  if (!scope || !fields) return;
  for (const [id, value] of Object.entries(fields)) {
    const el = scope.getElementById ? scope.getElementById(id) : scope.querySelector(`#${id}`);
    setText(el, value);
  }
}

/**
 * Clear all inputs and any injected document text — the "모두 지우기" helper.
 * Does not touch storage/URL because nothing is ever written there.
 */
export function clearAll(form, docRoot) {
  if (form && typeof form.reset === 'function') form.reset();
  if (docRoot) {
    docRoot.querySelectorAll('[data-field]').forEach((el) => { el.textContent = ''; });
  }
}

/**
 * Enable a print button only once web fonts are ready, so the printed/saved PDF
 * never captures a fallback-font flash.
 * @returns {Promise<void>}
 */
export function enablePrintWhenReady(button) {
  if (!button) return Promise.resolve();
  button.disabled = true;
  const fontsReady =
    typeof document !== 'undefined' && document.fonts && document.fonts.ready
      ? document.fonts.ready
      : Promise.resolve();
  return fontsReady.then(() => { button.disabled = false; });
}

/** Copy the current page URL (never field values) for the in-app fail-safe. */
export function copyCurrentLink() {
  const href = typeof location !== 'undefined' ? location.href : '';
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(href).then(() => true).catch(() => false);
  }
  return Promise.resolve(false);
}

function makeEl(tag, opts) {
  const el = document.createElement(tag);
  if (opts?.className) el.className = opts.className;
  if (opts?.text != null) el.textContent = opts.text;
  return el;
}

/**
 * Build (but do not attach) an environment guidance banner.
 * iOS Safari -> 3-step save guide. In-app browser -> "open in external browser"
 * fail-safe with a copy-link button. Returns null when no banner is needed.
 */
export function buildEnvBanner(env) {
  if (env.isInApp) {
    const box = makeEl('div', { className: 'env-banner warn' });
    box.setAttribute('role', 'alert');
    box.appendChild(makeEl('h3', { text: `외부 브라우저에서 열어 주세요 (${env.inAppName || '인앱'} 브라우저 감지)` }));
    box.appendChild(makeEl('p', {
      text: '앱 안에 들어 있는 브라우저에서는 PDF 저장·인쇄가 제대로 되지 않을 수 있습니다. Chrome이나 Safari 같은 기본 브라우저에서 열어 주세요.',
    }));
    const ol = makeEl('ol');
    ol.appendChild(makeEl('li', { text: '화면 오른쪽 위(또는 아래) 메뉴(⋯)를 누릅니다.' }));
    ol.appendChild(makeEl('li', { text: '"다른 브라우저로 열기" 또는 "기본 브라우저로 열기"를 선택합니다.' }));
    ol.appendChild(makeEl('li', { text: '아래 버튼으로 주소를 복사해 붙여 넣어도 됩니다.' }));
    box.appendChild(ol);

    const actions = makeEl('div', { className: 'banner-actions' });
    const copyBtn = makeEl('button', { className: 'btn secondary', text: '링크 복사' });
    copyBtn.type = 'button';
    const status = makeEl('span', { className: 'hint' });
    copyBtn.addEventListener('click', async () => {
      const ok = await copyCurrentLink();
      status.textContent = ok ? '복사되었습니다. 기본 브라우저에 붙여 넣으세요.' : '복사에 실패했습니다. 주소창을 길게 눌러 복사해 주세요.';
    });
    actions.appendChild(copyBtn);
    actions.appendChild(status);
    box.appendChild(actions);
    return box;
  }

  if (env.isIOSSafari) {
    const box = makeEl('div', { className: 'env-banner info' });
    box.appendChild(makeEl('h3', { text: 'iPhone에서 PDF로 저장하는 방법' }));
    const ol = makeEl('ol');
    ol.appendChild(makeEl('li', { text: '아래 "인쇄 / PDF 저장" 버튼을 누릅니다.' }));
    ol.appendChild(makeEl('li', { text: '미리보기가 나오면 오른쪽 위 공유 아이콘을 누릅니다.' }));
    ol.appendChild(makeEl('li', { text: '"파일에 저장"을 선택하면 PDF로 저장됩니다.' }));
    box.appendChild(ol);
    return box;
  }

  return null;
}

/**
 * Wire up a document screen.
 * @param {Object} config
 * @param {HTMLElement} [config.printButton]
 * @param {HTMLElement} [config.clearButton]
 * @param {HTMLFormElement} [config.form]
 * @param {HTMLElement} [config.docRoot]
 * @param {HTMLElement} [config.bannerContainer]
 * @param {() => boolean} [config.printGuard]  runs on print click; return false to
 *   block window.print() (e.g. required fields missing or in conflict).
 * @param {string} [config.ua]  override for testing
 * @returns {{env: ReturnType<typeof detectEnvironment>}}
 */
export function initDocPage(config = {}) {
  const ua = config.ua != null
    ? config.ua
    : (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const env = detectEnvironment(ua);

  if (config.bannerContainer) {
    const banner = buildEnvBanner(env);
    if (banner) config.bannerContainer.appendChild(banner);
  }

  if (config.printButton) {
    enablePrintWhenReady(config.printButton);
    // window.print() is only ever reached through a direct user click, and only
    // after printGuard (if any) confirms the document passed validation.
    config.printButton.addEventListener('click', () => {
      if (typeof config.printGuard === 'function' && !config.printGuard()) return;
      if (typeof window !== 'undefined') window.print();
    });
  }

  if (config.clearButton) {
    config.clearButton.addEventListener('click', () => {
      clearAll(config.form, config.docRoot);
    });
  }

  return { env };
}
