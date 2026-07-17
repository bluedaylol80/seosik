// loan.js — controller for the 차용증 generator.
//
// Wires the form to the shared pipeline (doc-common.js) and rules manifest
// (rules.js), and re-uses pure math from loan-core.js. Field values are injected
// with textContent only and are never written to the URL, storage, analytics,
// console, or any network request — the only fetch is the same-origin rules.json.

import { initDocPage, setText } from '../assets/js/doc-common.js';
import { loadRules } from '../assets/js/rules.js';
import {
  numberToKoreanAmount,
  formatNumber,
  formatWon,
  computeEffectiveInterest,
  buildRepaymentSchedule,
  bulletInterest,
} from './loan-core.js';

const $ = (id) => document.getElementById(id);
const getStr = (id) => ($(id) ? String($(id).value).trim() : '');
const getNum = (id) => {
  const v = getStr(id);
  if (v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const isChecked = (id) => !!($(id) && $(id).checked);

const form = $('loan-form');
const docRoot = $('doc-root');

// --- Wire shared pipeline (print/clear buttons, iOS/in-app banner). ---
initDocPage({
  printButton: $('print-btn'),
  clearButton: $('clear-btn'),
  form,
  docRoot,
  bannerContainer: $('banner'),
  // Block printing until required fields are filled and no conflict (e.g. 변제기 역전).
  printGuard: () => {
    submitted = true;
    const errors = render();
    if (errors.length > 0) {
      const first = $(errors[0].id);
      if (first) { first.focus(); first.scrollIntoView({ block: 'center' }); }
      return false;
    }
    return true;
  },
});

// --- Local state for when to reveal validation messages. ---
const touched = new Set();
let submitted = false;
let rules = null;
let interestRuleActive = true;

// Default 작성일 = today, via the value ATTRIBUTE so form.reset() keeps it.
(function seedToday() {
  const el = $('write-date');
  if (el && !el.getAttribute('value')) {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    el.setAttribute('value', `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    el.value = el.getAttribute('value');
  }
})();

const REQUIRED = [
  ['creditor-name', '채권자 성명'],
  ['creditor-birth', '채권자 생년월일'],
  ['creditor-address', '채권자 주소'],
  ['creditor-contact', '채권자 연락처'],
  ['debtor-name', '채무자 성명'],
  ['debtor-birth', '채무자 생년월일'],
  ['debtor-address', '채무자 주소'],
  ['debtor-contact', '채무자 연락처'],
  ['due-date', '변제기일'],
  ['write-date', '작성일'],
];

/** Collect validation errors as {id, label, msg}. Does not touch the DOM. */
function validate() {
  const errors = [];
  for (const [id, label] of REQUIRED) {
    if (getStr(id) === '') errors.push({ id, label, msg: `${label}을(를) 입력하세요.` });
  }

  // 차용원금: present and positive.
  const principal = getNum('principal');
  if (principal == null || getStr('principal') === '') {
    errors.push({ id: 'principal', label: '차용원금', msg: '차용원금을 입력하세요.' });
  } else if (principal <= 0) {
    errors.push({ id: 'principal', label: '차용원금', msg: '차용원금은 0보다 커야 합니다.' });
  }

  // 이자: 무이자 체크 또는 연 이율 입력 중 하나.
  const noInterest = isChecked('no-interest');
  const rate = getNum('interest-rate');
  if (!noInterest) {
    if (rate == null || getStr('interest-rate') === '') {
      errors.push({ id: 'interest-rate', label: '이자', msg: '이자(연 이율)를 입력하거나 무이자를 선택하세요.' });
    } else if (rate < 0) {
      errors.push({ id: 'interest-rate', label: '이자', msg: '이자율은 0 이상이어야 합니다.' });
    }
  }

  // 분할 회차.
  if (getStr('repay-method') === '분할') {
    const inst = getNum('installments');
    if (inst == null || inst < 1) {
      errors.push({ id: 'installments', label: '분할 회차', msg: '분할 회차(1 이상)를 입력하세요.' });
    }
  }

  // 상충 검사: 변제기일 > 작성일.
  const due = getStr('due-date');
  const write = getStr('write-date');
  if (due && write && due <= write) {
    errors.push({ id: 'due-date', label: '변제기일', msg: '변제기일은 작성일보다 뒤여야 합니다.' });
  }

  return errors;
}

/** Show/clear a single field's inline error, respecting touched/submitted. */
function paintFieldError(id, msg) {
  const errEl = $(`err-${id}`);
  const wrap = document.querySelector(`[data-field-wrap="${id}"]`);
  const reveal = submitted || touched.has(id);
  if (errEl) errEl.textContent = reveal && msg ? msg : '';
  if (wrap) wrap.classList.toggle('invalid', !!(reveal && msg));
  const input = $(id);
  if (input) {
    if (reveal && msg) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

function paintValidation(errors) {
  const byId = new Map();
  for (const e of errors) if (!byId.has(e.id)) byId.set(e.id, e.msg);

  // Paint every field that has an error element.
  const allIds = new Set([...REQUIRED.map((r) => r[0]), 'principal', 'interest-rate', 'installments', 'due-date']);
  for (const id of allIds) paintFieldError(id, byId.get(id) || '');

  // Summary appears only after a submit attempt.
  const summary = $('validation-summary');
  const list = $('validation-list');
  if (submitted && errors.length > 0) {
    list.replaceChildren();
    for (const e of errors) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `#${e.id}`;
      a.textContent = e.msg;
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        const t = $(e.id);
        if (t) { t.focus(); t.scrollIntoView({ block: 'center' }); }
      });
      li.appendChild(a);
      list.appendChild(li);
    }
    summary.hidden = false;
  } else {
    summary.hidden = true;
  }
}

/** Toggle conditional inputs based on current values. */
function syncConditionalInputs() {
  const noInterest = isChecked('no-interest');
  const rateInput = $('interest-rate');
  if (rateInput) rateInput.disabled = noInterest;

  const isSplit = getStr('repay-method') === '분할';
  $('installments-field').hidden = !isSplit;
}

/** Inject the document body from the current form values (textContent only). */
function renderDocument() {
  const principal = getNum('principal') || 0;
  const noInterest = isChecked('no-interest');
  const rate = getNum('interest-rate');
  const fee = getNum('fee-amount') || 0;
  const method = getStr('repay-method');
  const write = getStr('write-date');
  const due = getStr('due-date');

  const fields = {
    'd-creditor-name': getStr('creditor-name'),
    'd-creditor-birth': getStr('creditor-birth'),
    'd-creditor-address': getStr('creditor-address'),
    'd-creditor-contact': getStr('creditor-contact'),
    'd-debtor-name': getStr('debtor-name'),
    'd-debtor-birth': getStr('debtor-birth'),
    'd-debtor-address': getStr('debtor-address'),
    'd-debtor-contact': getStr('debtor-contact'),
    'd-due': due,
    'd-write-date': write,
    'd-creditor-name2': getStr('creditor-name'),
    'd-debtor-name2': getStr('debtor-name'),
  };

  // 원금 한글 병기 (문서 + 입력폼 에코).
  fields['d-principal'] = principal > 0
    ? `${numberToKoreanAmount(principal)} 원 (${formatWon(principal)})`
    : '';
  const echo = $('principal-hangul');
  if (echo) echo.textContent = principal > 0 ? `한글: ${numberToKoreanAmount(principal)} 원` : '';

  // 이자 문구.
  if (noInterest) {
    fields['d-interest'] = '이자: 무이자로 한다. (이자를 정하지 아니한다.)';
  } else if (rate != null && rate >= 0 && getStr('interest-rate') !== '') {
    fields['d-interest'] = `이자: 연 ${rate}%로 하고, 원금에 대하여 단리로 계산한다.`;
  } else {
    fields['d-interest'] = '';
  }

  // 선취 수수료·할인금.
  const feeLine = $('d-fee-line');
  if (fee > 0) {
    fields['d-fee'] = formatWon(fee);
    feeLine.hidden = false;
  } else {
    fields['d-fee'] = '';
    feeLine.hidden = true;
  }

  // 상환방법 문구 + 상환일정표.
  const scheduleSection = $('d-schedule-section');
  if (method === '분할') {
    const inst = getNum('installments');
    fields['d-method'] = `상환방법: 분할상환. 아래 상환일정표에 따라 매월 원금을 균등 분할하고, 이자는 잔액에 대하여 단리로 계산하여 상환한다.` +
      (inst && inst >= 1 ? ` (총 ${Math.floor(inst)}회)` : '');
    if (principal > 0 && inst && inst >= 1 && due) {
      const sched = buildRepaymentSchedule({
        principal, noInterest, annualRate: rate || 0, installments: inst, dueDate: due,
      });
      renderScheduleTable(sched, noInterest);
      fields['d-schedule-note'] =
        `계산식: 각 회차 이자 = 직전 잔액 × (연이율 ÷ 12), 원금은 균등분할(마지막 회차에서 단수 보정), 단리 방식. ` +
        `총 상환원금 ${formatWon(sched.totalPrincipal)} · 총 이자 ${formatWon(sched.totalInterest)}.`;
      scheduleSection.hidden = false;
    } else {
      scheduleSection.hidden = true;
    }
  } else {
    let m = '상환방법: 만기 일시상환. 채무자는 변제기일에 원금과 이자를 일시에 상환한다.';
    if (!noInterest && rate && rate > 0 && write && due) {
      const bi = bulletInterest({ principal, annualRate: rate, writeDate: write, dueDate: due });
      if (bi > 0) m += ` (변제기까지 예상 이자 약 ${formatWon(bi)} — 단리 기준.)`;
    }
    fields['d-method'] = m;
    scheduleSection.hidden = true;
  }

  // 특약 (지연손해금 / 기한이익상실 / 그 밖의 특약).
  const lateFee = getNum('late-fee-rate');
  const accel = isChecked('acceleration');
  const special = getStr('special-terms');
  const latefeeLine = $('d-latefee-line');
  const accelLine = $('d-accel-line');
  const specialLine = $('d-special-line');
  let extraShown = false;
  if (lateFee != null && lateFee > 0) {
    fields['d-latefee'] = `연 ${lateFee}%`;
    latefeeLine.hidden = false; extraShown = true;
  } else { fields['d-latefee'] = ''; latefeeLine.hidden = true; }
  if (accel) { accelLine.hidden = false; extraShown = true; } else { accelLine.hidden = true; }
  if (special !== '') {
    fields['d-special'] = special; specialLine.hidden = false; extraShown = true;
  } else { fields['d-special'] = ''; specialLine.hidden = true; }
  $('d-extra-section').hidden = !extraShown;

  // 연대보증인.
  const gName = getStr('guarantor-name');
  const gSection = $('d-guarantor-section');
  const gSig = $('d-guarantor-sig');
  if (gName !== '') {
    fields['d-guarantor-name'] = gName;
    fields['d-guarantor-birth'] = getStr('guarantor-birth');
    fields['d-guarantor-address'] = getStr('guarantor-address');
    fields['d-guarantor-contact'] = getStr('guarantor-contact');
    fields['d-guarantor-name2'] = gName;
    gSection.hidden = false;
    gSig.hidden = false;
  } else {
    fields['d-guarantor-name'] = '';
    fields['d-guarantor-birth'] = '';
    fields['d-guarantor-address'] = '';
    fields['d-guarantor-contact'] = '';
    fields['d-guarantor-name2'] = '';
    gSection.hidden = true;
    gSig.hidden = true;
  }

  // Inject everything as text nodes.
  for (const [id, value] of Object.entries(fields)) {
    setText(docRoot.querySelector(`[data-field="${id}"]`), value);
  }
}

function cell(text, cls) {
  const td = document.createElement('td');
  td.textContent = text;
  if (cls) td.className = cls;
  return td;
}

function renderScheduleTable(sched, noInterest) {
  const body = $('d-schedule-body');
  const foot = $('d-schedule-foot');
  body.replaceChildren();
  for (const r of sched.rows) {
    const tr = document.createElement('tr');
    tr.appendChild(cell(String(r.n)));
    tr.appendChild(cell(r.date));
    tr.appendChild(cell(formatNumber(r.principal), 'amount-cell'));
    tr.appendChild(cell(noInterest ? '0' : formatNumber(r.interest), 'amount-cell'));
    tr.appendChild(cell(formatNumber(r.balanceAfter), 'amount-cell'));
    body.appendChild(tr);
  }
  foot.replaceChildren();
  const tr = document.createElement('tr');
  tr.className = 'totals';
  tr.appendChild(cell('합계'));
  tr.appendChild(cell(''));
  tr.appendChild(cell(formatNumber(sched.totalPrincipal), 'amount-cell'));
  tr.appendChild(cell(noInterest ? '0' : formatNumber(sched.totalInterest), 'amount-cell'));
  tr.appendChild(cell('0', 'amount-cell'));
  foot.appendChild(tr);
}

/** Effective-interest box (fee-inclusive), with fail-closed handling. */
function renderInterestBox() {
  const box = $('interest-box');
  const body = $('interest-body');
  const formulaEl = $('interest-formula');
  const srcEl = $('interest-src');

  const principal = getNum('principal') || 0;
  const noInterest = isChecked('no-interest');
  const rate = getNum('interest-rate') || 0;
  const fee = getNum('fee-amount') || 0;

  const hasSubject = principal > 0 && (rate > 0 || fee > 0);
  if (!hasSubject) { box.hidden = true; return; }
  box.hidden = false;

  // Fail-closed: if the max-interest rule is missing/expired, disable the check.
  if (!interestRuleActive) {
    box.className = 'interest-box expired';
    $('interest-title').textContent = '이자 상한 검사 사용 불가';
    body.replaceChildren(document.createTextNode(
      '최고이자율 기준 정보의 적용기간이 지났거나 불러오지 못해, 20% 초과 검사를 일시적으로 사용할 수 없습니다. 최신 값 확인 전까지는 이자율을 직접 확인해 주세요.'));
    formulaEl.hidden = true;
    srcEl.hidden = true;
    return;
  }

  const e = computeEffectiveInterest({
    principal,
    noInterest,
    nominalRate: rate,
    fee,
    writeDate: getStr('write-date'),
    dueDate: getStr('due-date'),
  });
  const round2 = (x) => Math.round(x * 100) / 100;

  body.replaceChildren();
  const lines = [];
  const nominalTxt = noInterest ? '무이자(0%)' : `명목 연 ${round2(e.nominalRate)}%`;
  if (fee > 0) {
    lines.push(`실효 연이율 약 ${round2(e.effectiveRate)}% = ${nominalTxt} + 수수료 환산 ${round2(e.feeAnnualRate)}%.`);
  } else {
    lines.push(`실효 연이율 ${round2(e.effectiveRate)}% (${nominalTxt}).`);
  }

  if (e.belowThreshold) {
    box.className = 'interest-box info';
    $('interest-title').textContent = '이자 상한 검사 — 미적용 구간';
    lines.push('원금이 10만원 미만이라 이자제한법 최고이자율 규정이 적용되지 않습니다.');
  } else if (e.exceeds) {
    box.className = 'interest-box warn';
    $('interest-title').textContent = '⚠ 연 20%를 초과합니다';
    lines.push('연 20% 초과분은 무효입니다(이자제한법). 계약은 그대로 인쇄할 수 있으나, 초과 이자는 청구·수령할 수 없습니다.');
  } else {
    box.className = 'interest-box info';
    $('interest-title').textContent = '이자 상한 검사 — 연 20% 이내';
    lines.push('실효 연이율이 연 20% 이내입니다.');
  }

  if (e.termAssumed && fee > 0) {
    lines.push('변제기일이 없어 수수료를 1년 기준으로 환산했습니다. 변제기일을 입력하면 더 정확해집니다.');
  }
  // Mandated standing note.
  lines.push('연 20% 초과분은 무효(이자제한법). 원금 10만원 미만은 미적용. 수수료·할인금도 간주이자에 포함됩니다.');

  for (const t of lines) {
    const p = document.createElement('p');
    p.className = 'line';
    p.textContent = t;
    body.appendChild(p);
  }

  formulaEl.hidden = false;
  formulaEl.textContent = '계산식: 실효 연이율 = 명목 연이율 + (수수료·할인금 ÷ 원금 ÷ 대차기간(년)) × 100';

  // Source + reference date from the rules manifest.
  if (rules) {
    const r = rules.get('kr.max_interest.rate');
    if (r) {
      srcEl.hidden = false;
      srcEl.replaceChildren();
      srcEl.appendChild(document.createTextNode(
        `기준: ${r.label} 연 ${r.value}% · 시행 ${r.effectiveFrom} · 확인 ${r.checkedAt}. 출처: `));
      const a = document.createElement('a');
      a.href = r.primarySource?.url || '#';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = r.primarySource?.name || '공식 출처';
      srcEl.appendChild(a);
    }
  }
}

/** Full re-render: conditional UI, validation, document, interest box. */
function render() {
  syncConditionalInputs();
  const errors = validate();
  paintValidation(errors);
  renderDocument();
  renderInterestBox();
  return errors;
}

// --- Events ---
form.addEventListener('input', render);
form.addEventListener('change', render);

// Mark a field touched on blur so its error can appear before submit.
form.addEventListener('focusout', (ev) => {
  const t = ev.target;
  if (t && t.id) { touched.add(t.id); render(); }
});

// "미리보기 검사" (submit): reveal all errors; focus first or scroll to document.
form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  submitted = true;
  const errors = render();
  if (errors.length > 0) {
    const first = $(errors[0].id);
    if (first) { first.focus(); first.scrollIntoView({ block: 'center' }); }
  } else {
    document.querySelector('.doc-stage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
});

// "모두 지우기": doc-common already reset the form + cleared data-field spans.
// Reset our local reveal state and re-render so conditional sections collapse.
$('clear-btn').addEventListener('click', () => {
  submitted = false;
  touched.clear();
  render();
});

/**
 * 확정일자 수수료 안내값 주입 (참고 정보 — data-field 아님, 지우기 대상 아님).
 * Fail-closed: only shown when the fee rule is present AND active for today; if the
 * manifest failed to load or the fee rule is missing/expired, show no stale number.
 */
function applyFixedDateFee() {
  const feeEl = $('fee-value');
  const srcEl = $('fee-src');
  const feeRule = rules && rules.isActive('kr.fixed_date_stamp.fee')
    ? rules.get('kr.fixed_date_stamp.fee')
    : null;
  if (feeRule) {
    if (feeEl) feeEl.textContent = `확정일자(1인당 ${formatNumber(feeRule.value)}원)`;
    if (srcEl) {
      srcEl.replaceChildren();
      srcEl.appendChild(document.createTextNode(`확인일 ${feeRule.checkedAt} · 출처: `));
      const a = document.createElement('a');
      a.href = feeRule.primarySource?.url || '#';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = feeRule.primarySource?.name || '찾기쉬운 생활법령정보';
      srcEl.appendChild(a);
    }
  } else {
    if (feeEl) feeEl.textContent = '확정일자';
    if (srcEl) srcEl.textContent = '확정일자 수수료 기준 정보를 불러오지 못해 금액을 표시하지 않습니다. 등기소·공식 안내에서 확인하세요.';
  }
}

// --- Load rules manifest (same-origin, no field data) and reference values. ---
(function boot() {
  const params = new URLSearchParams(location.search);
  const dateParam = params.get('date'); // test hook for fail-closed
  const refDate = dateParam ? new Date(dateParam) : undefined;
  loadRules(refDate)
    .then((r) => {
      rules = r;
      interestRuleActive = rules.isActive('kr.max_interest.rate');
      applyFixedDateFee();
      render();
    })
    .catch(() => {
      // Fail-closed: without the manifest, disable the interest check + fee value.
      interestRuleActive = false;
      applyFixedDateFee();
      render();
    });
})();

// Initial paint.
render();
