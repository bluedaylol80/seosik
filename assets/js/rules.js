// rules.js — front-end accessor for the rules manifest with fail-closed expiry.
//
// It loads product/rules.json (a static, same-origin file that contains only
// published legal reference values — NO user/field data is ever sent). When a
// rule is missing or expired for the reference date, the matching check/helper
// UI is disabled and an explanatory notice is shown, matching check_rules.mjs.

const RULES_URL = new URL('../../rules.json', import.meta.url);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const ts = Date.UTC(y, m - 1, d);
  const back = new Date(ts);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return ts;
}

function toDateString(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export class RulesManifest {
  constructor(data, referenceDate) {
    this.raw = data || {};
    this._byId = new Map();
    for (const r of this.raw.rules || []) {
      if (r && typeof r.ruleId === 'string') this._byId.set(r.ruleId, r);
    }
    const ref = referenceDate instanceof Date ? referenceDate : new Date();
    this.referenceDate = toDateString(ref);
    this._refTs = parseDate(this.referenceDate);
  }

  get(ruleId) { return this._byId.get(ruleId) || null; }
  value(ruleId) { return this.get(ruleId)?.value ?? null; }
  source(ruleId) { return this.get(ruleId)?.primarySource ?? null; }
  checkedAt(ruleId) { return this.get(ruleId)?.checkedAt ?? null; }
  effectiveRange(ruleId) {
    const r = this.get(ruleId);
    if (!r) return null;
    return { from: r.effectiveFrom, to: r.effectiveTo };
  }

  /** A rule is expired when it has an effectiveTo and the reference date passed it. */
  isExpired(ruleId) {
    const r = this.get(ruleId);
    if (!r) return true; // missing -> treat as unusable (fail-closed)
    if (r.effectiveTo == null) return false;
    const toTs = parseDate(r.effectiveTo);
    if (toTs === null) return true; // malformed -> fail-closed
    return this._refTs > toTs;
  }

  /** Usable = present, well-formed, started, and not expired. */
  isActive(ruleId) {
    const r = this.get(ruleId);
    if (!r) return false;
    if (this.isExpired(ruleId)) return false;
    if (r.effectiveFrom != null) {
      const fromTs = parseDate(r.effectiveFrom);
      if (fromTs === null || this._refTs < fromTs) return false;
    }
    return true;
  }

  /**
   * Fail-closed UI helper: if the rule is not active, disable the given control(s)
   * and render a notice into noticeEl. Returns true when the rule is active.
   */
  disableIfExpired(ruleId, controls, noticeEl, message) {
    const active = this.isActive(ruleId);
    const list = Array.isArray(controls) ? controls : [controls];
    for (const c of list) {
      if (!c) continue;
      if ('disabled' in c) c.disabled = !active;
      c.setAttribute?.('aria-disabled', String(!active));
    }
    if (noticeEl) {
      if (active) {
        noticeEl.textContent = '';
        noticeEl.hidden = true;
      } else {
        const r = this.get(ruleId);
        const reason = !r
          ? `기준 정보(${ruleId})를 불러오지 못해 이 검사를 사용할 수 없습니다.`
          : `기준 정보(${r.label || ruleId})의 적용기간이 지났습니다(만료일 ${r.effectiveTo}). 최신 값 확인 전까지 이 검사를 사용할 수 없습니다.`;
        noticeEl.textContent = message || reason;
        noticeEl.hidden = false;
      }
    }
    return active;
  }
}

/**
 * Load the manifest. `referenceDate` (Date) defaults to today; pass a fixed date
 * to test fail-closed behavior.
 * @returns {Promise<RulesManifest>}
 */
export async function loadRules(referenceDate) {
  const res = await fetch(RULES_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`rules.json load failed: ${res.status}`);
  const data = await res.json();
  return new RulesManifest(data, referenceDate);
}
