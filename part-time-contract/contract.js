// contract.js — 단시간 근로계약서 생성기 (part-time employment contract).
//
// Privacy/discipline invariants (same as doc-common.js):
//   - Field values reach the document only through textContent (setText/setDocFields
//     from doc-common.js, or textContent on nodes this file creates). Never innerHTML.
//   - No field value is written to URL, storage, cookies, analytics, console, or any
//     network request. The only fetch is rules.json (published reference values only).
//   - Legal reference values (최저임금, 주휴 요건) come only from rules.js/rules.json.
//     Nothing legal is hard-coded here; when a rule is missing/expired the matching
//     check or helper is disabled (fail-closed) with an explanatory notice.
//
// The pure calculation functions at the top touch no browser globals, so this module
// imports cleanly in Node for unit testing (contract.test.mjs). All DOM wiring is
// inside initContractPage(), called only when a document with the form is present.

import { setText, setDocFields, initDocPage } from '../assets/js/doc-common.js';
import { loadRules } from '../assets/js/rules.js';

/* ======================================================================
 * Pure logic (unit-tested in contract.test.mjs — no DOM/browser access)
 * ====================================================================== */

export const WEEKDAYS = [
  { key: 'mon', label: '월' },
  { key: 'tue', label: '화' },
  { key: 'wed', label: '수' },
  { key: 'thu', label: '목' },
  { key: 'fri', label: '금' },
  { key: 'sat', label: '토' },
  { key: 'sun', label: '일' },
];

/** Parse "HH:MM" (24h) into minutes since midnight, or null if malformed. */
export function parseTimeToMinutes(hhmm) {
  if (typeof hhmm !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Net working minutes for one shift = (end - start) - break.
 * end < start is treated as an overnight shift (+24h). end === start -> null (invalid).
 */
export function netWorkMinutes(startMin, endMin, breakMin) {
  if (startMin == null || endMin == null) return null;
  let span = endMin - startMin;
  if (span < 0) span += 24 * 60;   // overnight shift
  if (span === 0) return null;      // start === end -> invalid
  const net = span - (Number.isFinite(breakMin) ? breakMin : 0);
  return net > 0 ? net : 0;
}

/** Legal minimum break for net working time: >=8h -> 60min, >=4h -> 30min, else 0. */
export function requiredBreakMinutes(netMin) {
  if (!Number.isFinite(netMin)) return 0;
  const hours = netMin / 60;
  if (hours >= 8) return 60;
  if (hours >= 4) return 30;
  return 0;
}

/**
 * Aggregate the weekly schedule.
 * @param {Array<{key,label,enabled,start,end,breakMin}>} days
 * @returns {{weeklyMinutes,weeklyHours,workDayCount,rows,breakDeficits}}
 */
export function summarizeSchedule(days) {
  let weeklyMinutes = 0;
  let workDayCount = 0;
  const rows = [];
  const breakDeficits = [];
  for (const d of days || []) {
    if (!d || !d.enabled) {
      rows.push({ key: d?.key, label: d?.label, off: true, valid: false, netMin: null });
      continue;
    }
    const s = parseTimeToMinutes(d.start);
    const e = parseTimeToMinutes(d.end);
    const br = Number.isFinite(d.breakMin) ? d.breakMin : 0;
    const net = netWorkMinutes(s, e, br);
    const valid = s != null && e != null && net != null && net > 0;
    const requiredBreak = valid ? requiredBreakMinutes(net) : 0;
    if (valid) {
      weeklyMinutes += net;
      workDayCount += 1;
      if (br < requiredBreak) {
        breakDeficits.push({ key: d.key, label: d.label, required: requiredBreak, actual: br, netMin: net });
      }
    }
    rows.push({
      key: d.key, label: d.label, off: false,
      start: d.start, end: d.end, breakMin: br,
      netMin: valid ? net : null, valid, requiredBreak,
    });
  }
  return { weeklyMinutes, weeklyHours: weeklyMinutes / 60, workDayCount, rows, breakDeficits };
}

/**
 * Minimum-wage comparison.
 * @returns {{status:'ok'|'below'|'empty'|'na', hourly?, minWage?, shortfall?}}
 */
export function checkMinimumWage(hourly, minWage) {
  if (!Number.isFinite(minWage) || minWage <= 0) return { status: 'na' };
  if (!Number.isFinite(hourly) || hourly <= 0) return { status: 'empty' };
  if (hourly < minWage) return { status: 'below', hourly, minWage, shortfall: minWage - hourly };
  return { status: 'ok', hourly, minWage };
}

/**
 * Conditional weekly-holiday-pay estimate (법정식).
 *   1일 소정근로시간 = (4주 소정근로시간 합) ÷ (통상근로자 총 소정근로일수)
 *   주휴수당 추정   = 1일 소정근로시간 × 시간급
 * The 4-week hours assume the weekly schedule repeats (weeklyHours * 4).
 * Shown only when weeklyHours >= threshold (기본 15h) AND 개근 전제 체크.
 * @returns {{eligible:boolean, reasons?:string[], fourWeekHours?, ordinaryWorkDays?,
 *            dailyHours?, estimate?, simpleEquivalent?, threshold?}}
 */
export function estimateWeeklyHolidayPay({ weeklyHours, ordinaryWorkDays, hourlyWage, fullAttendance, minWeeklyHours }) {
  if (!Number.isFinite(minWeeklyHours) || minWeeklyHours <= 0) {
    return { eligible: false, reasons: ['주휴 기준 정보를 불러오지 못했습니다'] };
  }
  const reasons = [];
  if (!Number.isFinite(weeklyHours) || weeklyHours <= 0) reasons.push('근로시간이 입력되지 않았습니다');
  else if (weeklyHours < minWeeklyHours) reasons.push(`4주 평균 주 ${minWeeklyHours}시간 미만입니다`);
  if (!fullAttendance) reasons.push('소정근로일 개근 전제에 체크하지 않았습니다');
  if (!Number.isFinite(hourlyWage) || hourlyWage <= 0) reasons.push('시급이 입력되지 않았습니다');
  if (!Number.isFinite(ordinaryWorkDays) || ordinaryWorkDays <= 0) reasons.push('통상근로자 총 소정근로일수가 올바르지 않습니다');
  if (reasons.length > 0) return { eligible: false, reasons };

  const fourWeekHours = weeklyHours * 4;
  const dailyHours = fourWeekHours / ordinaryWorkDays;
  const estimate = Math.round(dailyHours * hourlyWage);
  // 검산: 통상근로자가 주5일·40시간(1일 8시간)이면 간이식과 동치.
  //   (weeklyHours / 40) * 8 * hourlyWage
  const simpleEquivalent = Math.round((weeklyHours / 40) * 8 * hourlyWage);
  return { eligible: true, fourWeekHours, ordinaryWorkDays, dailyHours, estimate, simpleEquivalent, threshold: minWeeklyHours };
}

/** Format minutes as "N시간 M분" / "N시간" / "M분". */
export function formatHm(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return '0분';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h > 0 && m > 0) return `${h}시간 ${m}분`;
  if (h > 0) return `${h}시간`;
  return `${m}분`;
}

/** Format an hours value (may be fractional) compactly, e.g. 4, 4.5. */
export function formatHours(hours) {
  if (!Number.isFinite(hours)) return '—';
  return Number.isInteger(hours) ? String(hours) : String(Math.round(hours * 100) / 100);
}

/* ======================================================================
 * Browser wiring (runs only in a page that has the form)
 * ====================================================================== */

const PLACE = '________';
const RULE_MIN_WAGE = 'kr.minimum_wage.hourly';
const RULE_WEEKLY_HOLIDAY = 'kr.weekly_holiday_pay';
// Shown when rules.json itself failed to load (404/parse), not merely expired.
const RULES_LOAD_FAIL_MSG = '기준 데이터를 불러오지 못했습니다. 최신 값 확인 전까지 이 검사를 사용할 수 없습니다.';

function wonKR(n) {
  if (!Number.isFinite(n)) return '';
  return `${n.toLocaleString('ko-KR')}원`;
}

/** QA-only: allow a fixed reference date via ?qa_ref_date=YYYY-MM-DD to exercise
 *  fail-closed expiry live. Only a date is read; no field value is ever put in the URL. */
function readQaReferenceDate() {
  try {
    const raw = new URLSearchParams(location.search).get('qa_ref_date');
    if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined;
    const [y, m, d] = raw.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  } catch {
    return undefined;
  }
}

function initContractPage() {
  const $ = (id) => document.getElementById(id);
  const form = $('form');
  const doc = $('doc');
  if (!form || !doc) return;

  // ---- Build the weekday input rows (createElement + textContent only) ----
  const dayRows = $('day-rows');
  for (const wd of WEEKDAYS) {
    const tr = document.createElement('tr');

    const tdOn = document.createElement('td');
    const on = document.createElement('input');
    on.type = 'checkbox';
    on.id = `sch_${wd.key}_on`;
    tdOn.appendChild(on);

    const tdLabel = document.createElement('td');
    const lab = document.createElement('label');
    lab.setAttribute('for', `sch_${wd.key}_on`);
    lab.textContent = wd.label;
    tdLabel.appendChild(lab);

    const tdStart = document.createElement('td');
    const start = document.createElement('input');
    start.type = 'time';
    start.id = `sch_${wd.key}_start`;
    start.setAttribute('aria-label', `${wd.label}요일 시작 시각`);
    tdStart.appendChild(start);

    const tdEnd = document.createElement('td');
    const end = document.createElement('input');
    end.type = 'time';
    end.id = `sch_${wd.key}_end`;
    end.setAttribute('aria-label', `${wd.label}요일 종료 시각`);
    tdEnd.appendChild(end);

    const tdBreak = document.createElement('td');
    const brk = document.createElement('input');
    brk.type = 'number';
    brk.min = '0';
    brk.step = '5';
    brk.value = '0';
    brk.id = `sch_${wd.key}_break`;
    brk.setAttribute('aria-label', `${wd.label}요일 휴게시간(분)`);
    tdBreak.appendChild(brk);

    tr.append(tdOn, tdLabel, tdStart, tdEnd, tdBreak);
    dayRows.appendChild(tr);
  }

  // ---- Shared print/clear/env-banner wiring ----
  initDocPage({
    printButton: $('print-btn'),
    clearButton: $('clear-btn'),
    form,
    docRoot: doc,
    bannerContainer: $('env-banner-slot'),
    // Block printing when required fields are missing or the contract term is reversed.
    printGuard,
  });

  // Rules manifest state (min wage / 주휴 요건). null until loaded.
  //   rules === null && !rulesLoadFailed  -> still loading (transient)
  //   rules === null &&  rulesLoadFailed  -> load failed (fail-closed, explicit error)
  let rules = null;
  let rulesLoadFailed = false;

  function readForm() {
    const val = (id) => ($(id) ? $(id).value : '');
    const checked = (id) => ($(id) ? $(id).checked : false);
    const days = WEEKDAYS.map((wd) => ({
      key: wd.key,
      label: wd.label,
      enabled: checked(`sch_${wd.key}_on`),
      start: val(`sch_${wd.key}_start`),
      end: val(`sch_${wd.key}_end`),
      breakMin: Number(val(`sch_${wd.key}_break`)) || 0,
    }));
    const termType = (form.querySelector('input[name="term_type"]:checked') || {}).value || 'fixed';
    const wageMethod = (form.querySelector('input[name="wage_method"]:checked') || {}).value || 'bank';
    return {
      emp_company: val('emp_company').trim(),
      emp_ceo: val('emp_ceo').trim(),
      emp_addr: val('emp_addr').trim(),
      emp_tel: val('emp_tel').trim(),
      wk_name: val('wk_name').trim(),
      wk_birth: val('wk_birth').trim(),
      wk_addr: val('wk_addr').trim(),
      wk_tel: val('wk_tel').trim(),
      termType,
      term_start: val('term_start'),
      term_end: val('term_end'),
      work_place: val('work_place').trim(),
      work_duty: val('work_duty').trim(),
      days,
      weekly_holiday: val('weekly_holiday'),
      small_business: checked('small_business'),
      wage_hourly: Number(val('wage_hourly')),
      wage_components: val('wage_components').trim(),
      wage_other: val('wage_other').trim(),
      wage_payday: val('wage_payday').trim(),
      wageMethod,
      wh_full_attendance: checked('wh_full_attendance'),
      wh_ordinary_days: Number(val('wh_ordinary_days')),
      contract_date: val('contract_date'),
    };
  }

  function renderTerm(f) {
    if (f.termType === 'open') return '근로계약기간은 기간의 정함이 없음(정규 채용)으로 한다.';
    const s = f.term_start || PLACE;
    const e = f.term_end || PLACE;
    return `${s} 부터 ${e} 까지로 한다.`;
  }

  function renderScheduleDoc(summary) {
    const tbody = $('d_sch_body');
    tbody.textContent = '';
    const working = summary.rows.filter((r) => !r.off && r.valid);
    if (working.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.textContent = '근무 요일을 선택하고 시간을 입력하세요.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      setText($('d_weekly_hours'), '—');
      return;
    }
    for (const r of working) {
      const tr = document.createElement('tr');
      const cells = [
        `${r.label}요일`,
        r.start,
        r.end,
        r.breakMin > 0 ? `${r.breakMin}분` : '없음',
        formatHm(r.netMin),
      ];
      for (const c of cells) {
        const td = document.createElement('td');
        td.textContent = c;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    setText($('d_weekly_hours'), `${formatHm(summary.weeklyMinutes)} (${formatHours(summary.weeklyHours)}시간)`);
  }

  function renderVacation(f) {
    if (f.small_business) {
      return '상시 근로자 4명 이하(5인 미만) 사업장으로, 근로기준법상 연차유급휴가 규정은 적용되지 않는다. 다만 근로자의 청구가 있는 경우 사용자는 관련 법령에 따라 조치한다.';
    }
    return '근로기준법에서 정하는 바에 따라 연차유급휴가를 부여한다.';
  }

  function renderWageMethod(f) {
    return f.wageMethod === 'cash'
      ? '근로자에게 직접 지급'
      : '근로자 명의 예금계좌 입금';
  }

  // ---- Validation UI ----
  function renderMinWage(f) {
    const alertEl = $('minwage-alert');
    const noticeEl = $('minwage-notice');
    // Fail-closed: if rules.json failed to load, the min-wage check is unavailable.
    if (rulesLoadFailed) {
      alertEl.hidden = true;
      noticeEl.textContent = RULES_LOAD_FAIL_MSG;
      noticeEl.hidden = false;
      return;
    }
    if (!rules) { alertEl.hidden = true; noticeEl.hidden = true; return; }  // still loading
    // Fail-closed: disable the check if the rule is expired/missing.
    const active = rules.disableIfExpired(RULE_MIN_WAGE, [], noticeEl);
    if (!active) { alertEl.hidden = true; return; }  // notice already shown by disableIfExpired

    const minWage = Number(rules.value(RULE_MIN_WAGE));
    const res = checkMinimumWage(f.wage_hourly, minWage);
    if (res.status === 'below') {
      const range = rules.effectiveRange(RULE_MIN_WAGE);
      alertEl.className = 'minwage-alert danger';
      alertEl.textContent =
        `입력한 시급 ${wonKR(res.hourly)}은(는) 2026년 최저임금 ${wonKR(res.minWage)}보다 ` +
        `${wonKR(res.shortfall)} 낮습니다(적용기간 ${range.from}~${range.to}). 최저임금 미만 약정은 무효이며, 미달분은 최저임금액으로 지급해야 합니다.`;
      alertEl.hidden = false;
    } else if (res.status === 'ok') {
      alertEl.className = 'minwage-alert ok';
      alertEl.textContent = `입력한 시급 ${wonKR(res.hourly)}은(는) 2026년 최저임금 ${wonKR(res.minWage)} 이상입니다.`;
      alertEl.hidden = false;
    } else {
      alertEl.hidden = true;
    }
  }

  function renderBreak(summary) {
    const el = $('break-alert');
    if (!summary.breakDeficits.length) { el.hidden = true; return; }
    const parts = summary.breakDeficits.map(
      (d) => `${d.label}요일(근로 ${formatHm(d.netMin)} → 휴게 ${d.required}분 이상 필요, 현재 ${d.actual}분)`
    );
    el.className = 'break-alert warn';
    el.textContent = `휴게시간이 법정 기준(4시간 근무 시 30분·8시간 근무 시 1시간 이상)에 미달하는 요일이 있습니다: ${parts.join(', ')}.`;
    el.hidden = false;
  }

  /**
   * Structured validation for both the live alert and the print gate.
   * @returns {{missing: {id,label}[], conflicts: {id,msg}[]}}
   */
  function collectErrors(f, summary) {
    const missing = [];
    const need = (cond, id, label) => { if (cond) missing.push({ id, label }); };
    need(!f.emp_company, 'emp_company', '사업체명');
    need(!f.emp_ceo, 'emp_ceo', '대표자 성명');
    need(!f.emp_addr, 'emp_addr', '사업장 주소');
    need(!f.emp_tel, 'emp_tel', '사업주 연락처');
    need(!f.wk_name, 'wk_name', '근로자 성명');
    need(!f.wk_birth, 'wk_birth', '근로자 생년월일');
    need(!f.wk_addr, 'wk_addr', '근로자 주소');
    need(!f.wk_tel, 'wk_tel', '근로자 연락처');
    if (f.termType === 'fixed') {
      need(!f.term_start, 'term_start', '계약 시작일');
      need(!f.term_end, 'term_end', '계약 종료일');
    }
    need(!f.work_place, 'work_place', '근무장소');
    need(!f.work_duty, 'work_duty', '업무내용');
    need(summary.workDayCount === 0, 'sch_mon_on', '근로일 및 근로시간');
    need(!(f.wage_hourly > 0), 'wage_hourly', '시급');
    need(!f.wage_payday, 'wage_payday', '임금 지급일');
    need(!f.contract_date, 'contract_date', '작성일');

    const conflicts = [];
    // 상충: 계약 시작일이 종료일보다 뒤(기간 역전) — 차용증의 날짜 역전 검사와 동일.
    if (f.termType === 'fixed' && f.term_start && f.term_end && f.term_end < f.term_start) {
      conflicts.push({ id: 'term_end', msg: '계약 종료일은 시작일보다 뒤여야 합니다.' });
    }
    return { missing, conflicts };
  }

  function renderMissing(f, summary) {
    const el = $('missing-alert');
    const { missing, conflicts } = collectErrors(f, summary);
    if (missing.length === 0 && conflicts.length === 0) {
      el.className = 'missing-alert ok';
      el.textContent = '법정 필수 항목이 모두 입력되었습니다.';
    } else {
      el.className = 'missing-alert warn';
      const parts = [];
      if (missing.length) parts.push(`아직 비어 있는 필수 항목: ${missing.map((m) => m.label).join(', ')}.`);
      if (conflicts.length) parts.push(conflicts.map((c) => c.msg).join(' '));
      el.textContent = parts.join(' ');
    }
    el.hidden = false;
    return { missing, conflicts };
  }

  /** Print gate: block window.print() until required fields are filled and no conflict. */
  function printGuard() {
    const f = readForm();
    const summary = summarizeSchedule(f.days);
    const { missing, conflicts } = renderMissing(f, summary);
    const problems = [...missing, ...conflicts];
    if (problems.length === 0) return true;
    const first = $(problems[0].id);
    if (first) { first.focus(); first.scrollIntoView({ block: 'center' }); }
    return false;
  }

  function renderWeeklyHoliday(f, summary) {
    const box = $('wh-box');
    const resultEl = $('wh-result');
    const noticeEl = $('wh-notice');

    // Fail-closed: the whole helper depends on the 주휴 요건 rule being active.
    const whControls = [$('wh_full_attendance'), $('wh_ordinary_days')];
    if (rulesLoadFailed) {
      // rules.json failed to load: disable the helper inputs and explain.
      for (const c of whControls) {
        if (!c) continue;
        c.disabled = true;
        c.setAttribute('aria-disabled', 'true');
      }
      noticeEl.textContent = RULES_LOAD_FAIL_MSG;
      noticeEl.hidden = false;
      resultEl.textContent = '';
      box.classList.remove('shown');
      return;
    }
    if (!rules) { resultEl.textContent = ''; box.classList.remove('shown'); return; }  // still loading
    const active = rules.disableIfExpired(RULE_WEEKLY_HOLIDAY, whControls, noticeEl);
    if (!active) { resultEl.textContent = ''; box.classList.remove('shown'); return; }

    const ruleVal = rules.value(RULE_WEEKLY_HOLIDAY) || {};
    const minWeeklyHours = Number(ruleVal.minWeeklyHours);

    const est = estimateWeeklyHolidayPay({
      weeklyHours: summary.weeklyHours,
      ordinaryWorkDays: f.wh_ordinary_days,
      hourlyWage: f.wage_hourly,
      fullAttendance: f.wh_full_attendance,
      minWeeklyHours,
    });

    resultEl.textContent = '';
    if (!est.eligible) {
      box.classList.add('shown');
      const p = document.createElement('p');
      p.className = 'wh-hidden-note';
      p.textContent =
        `주휴수당 추정을 표시하지 않습니다 (${est.reasons.join(' · ')}). ` +
        `조건을 채우면 추정치가 나타납니다. 근무가 불규칙하거나 판단이 어려우면 고용노동부 상담(국번없이 1350)에서 확인하세요.`;
      resultEl.appendChild(p);
      return;
    }

    box.classList.add('shown');
    const amount = document.createElement('p');
    amount.className = 'wh-amount';
    const strong = document.createElement('b');
    strong.textContent = `주휴수당 추정치 ${wonKR(est.estimate)}`;
    amount.appendChild(strong);
    const tag = document.createElement('span');
    tag.className = 'tag est';
    tag.textContent = '추정치';
    amount.appendChild(tag);
    resultEl.appendChild(amount);

    const detail = document.createElement('p');
    detail.className = 'wh-detail';
    detail.textContent =
      `계산식(법정식): 4주 소정근로시간 ${formatHours(est.fourWeekHours)}시간 ÷ 통상근로자 총 소정근로일수 ${est.ordinaryWorkDays}일 ` +
      `= 1일 소정근로시간 ${formatHours(est.dailyHours)}시간, × 시급 ${wonKR(f.wage_hourly)} = ${wonKR(est.estimate)} (원 단위 반올림).`;
    resultEl.appendChild(detail);

    const check = document.createElement('p');
    check.className = 'wh-check';
    check.textContent =
      `검산: 통상근로자가 주 5일·40시간(1일 8시간) 기준이면 간이식 (주 소정근로시간 ${formatHours(summary.weeklyHours)} ÷ 40) × 8 × 시급 = ${wonKR(est.simpleEquivalent)}로 ` +
      (est.estimate === est.simpleEquivalent ? '위 결과와 일치합니다.' : `계산됩니다(통상근로일수 설정이 20일과 달라 값이 다릅니다).`);
    resultEl.appendChild(check);
  }

  function renderSourceBox() {
    const line = $('d_minwage_line');
    if (rulesLoadFailed) {
      // Fail-closed: rules.json did not load — explicit error, not a stale "loading…".
      setText(line, '기준 최저임금: 기준 데이터를 불러오지 못했습니다. 최신 값 확인 후 사용하세요.');
      setText($('hero_minwage'), '확인 필요');
      return;
    }
    if (!rules) { setText(line, '기준 최저임금: 불러오는 중…'); return; }
    if (!rules.isActive(RULE_MIN_WAGE)) {
      const r = rules.get(RULE_MIN_WAGE);
      setText(line, `기준 최저임금: 적용기간이 지나 확인이 필요합니다(만료일 ${r ? r.effectiveTo : '—'}). 최신 값 확인 후 사용하세요.`);
      setText($('hero_minwage'), '확인 필요');
      return;
    }
    const val = Number(rules.value(RULE_MIN_WAGE));
    const range = rules.effectiveRange(RULE_MIN_WAGE);
    const src = rules.source(RULE_MIN_WAGE) || {};
    setText(line, `기준 최저임금: 시급 ${wonKR(val)} (적용기간 ${range.from}~${range.to}, ${src.statute || src.name || '최저임금위원회 고시'}).`);
    setText($('hero_minwage'), wonKR(val));
  }

  function render() {
    const f = readForm();
    const summary = summarizeSchedule(f.days);

    // Document field injection (textContent only).
    setDocFields({
      d_emp_company: f.emp_company || PLACE,
      d_wk_name: f.wk_name || PLACE,
      d_work_place: f.work_place || PLACE,
      d_work_duty: f.work_duty || PLACE,
      d_weekly_holiday: f.weekly_holiday || '일요일',
      d_wage_hourly: f.wage_hourly > 0 ? wonKR(f.wage_hourly) : PLACE,
      d_wage_components: f.wage_components || '기본급(시간급)',
      d_wage_calc: '시간급 × 실근로시간' + (f.wage_other ? ` (그 밖의 수당: ${f.wage_other})` : ''),
      d_wage_payday: f.wage_payday || PLACE,
      d_wage_method: renderWageMethod(f),
      d_contract_date: f.contract_date || PLACE,
      // signature block
      d_sig_company: f.emp_company || PLACE,
      d_sig_emp_addr: f.emp_addr || PLACE,
      d_sig_emp_tel: f.emp_tel || PLACE,
      d_sig_ceo: f.emp_ceo || PLACE,
      d_sig_wk_birth: f.wk_birth || PLACE,
      d_sig_wk_addr: f.wk_addr || PLACE,
      d_sig_wk_tel: f.wk_tel || PLACE,
      d_sig_wk_name: f.wk_name || PLACE,
    });
    setText($('d_term'), renderTerm(f));
    setText($('d_vacation'), renderVacation(f));
    renderScheduleDoc(summary);

    // Toggle the fixed-term date inputs.
    const termDates = $('term_dates');
    if (termDates) termDates.hidden = f.termType === 'open';

    // Validation + helpers.
    renderMissing(f, summary);
    renderMinWage(f);
    renderBreak(summary);
    renderWeeklyHoliday(f, summary);
  }

  form.addEventListener('input', render);
  form.addEventListener('change', render);
  // After "모두 지우기" (doc-common resets the form + clears data-fields), re-render placeholders.
  const clearBtn = $('clear-btn');
  if (clearBtn) clearBtn.addEventListener('click', () => { setTimeout(render, 0); });

  // Load rules, then (re)render everything that depends on legal reference values.
  loadRules(readQaReferenceDate())
    .then((manifest) => { rules = manifest; rulesLoadFailed = false; })
    .catch(() => { rules = null; rulesLoadFailed = true; })
    .finally(() => { renderSourceBox(); render(); });

  // First paint with placeholders before rules resolve.
  render();
}

if (typeof document !== 'undefined' && document.getElementById && document.getElementById('form')) {
  initContractPage();
}
