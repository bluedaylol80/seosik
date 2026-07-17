// loan-core.test.mjs — Node unit test for loan-core.js pure functions.
// Run: node loan-agreement/loan-core.test.mjs  -> exit 0 on pass, 1 on fail.

import {
  numberToKoreanAmount,
  formatNumber,
  computeEffectiveInterest,
  buildRepaymentSchedule,
  addMonths,
  daysBetween,
} from './loan-core.js';

let failed = 0;
function check(name, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) {
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.error(`  [FAIL] ${name}\n         expected ${w}\n         got      ${g}`);
  }
}

console.log('numberToKoreanAmount — 원금 한글 병기 경계 케이스');
check('15,000,000 → 일천오백만 (스펙 예시)', numberToKoreanAmount(15000000), '일천오백만');
check('1,000 → 일천 (천 자리 1도 일천으로)', numberToKoreanAmount(1000), '일천');
check('100,090,000 → 일억구만 (억 단위+중간 0 그룹)', numberToKoreanAmount(100090000), '일억구만');
check('0 → 영', numberToKoreanAmount(0), '영');
check('1,001,000 → 일백만일천', numberToKoreanAmount(1001000), '일백만일천');
check('12,345,678 → 일천이백삼십사만오천육백칠십팔', numberToKoreanAmount(12345678), '일천이백삼십사만오천육백칠십팔');
check('50,000 → 오만', numberToKoreanAmount(50000), '오만');
check('formatNumber(15000000)', formatNumber(15000000), '15,000,000');

console.log('\ncomputeEffectiveInterest — 20%초과 / 10만원미만 / 무이자');
// 명목 15% + 수수료 60만원(원금 1000만, 1년) → 6% 가산 = 21% → 초과
const e1 = computeEffectiveInterest({
  principal: 10000000, nominalRate: 15, fee: 600000,
  writeDate: '2026-08-01', dueDate: '2027-08-01',
});
check('실효이율 21% 계산', Math.round(e1.effectiveRate * 100) / 100, 21);
check('20% 초과 경고 on', e1.exceeds, true);
check('이자제한법 적용', e1.applicable, true);

// 명목 15% + 수수료 50만원(원금 1000만, 1년) → 5% = 20% → 미초과(경계)
const e2 = computeEffectiveInterest({
  principal: 10000000, nominalRate: 15, fee: 500000,
  writeDate: '2026-08-01', dueDate: '2027-08-01',
});
check('실효이율 정확히 20%', Math.round(e2.effectiveRate * 100) / 100, 20);
check('20%는 초과 아님(경계)', e2.exceeds, false);

// 원금 9만원(10만원 미만) → 이자제한법 미적용, 초과 판정 안 함
const e3 = computeEffectiveInterest({
  principal: 90000, nominalRate: 30, fee: 0,
  writeDate: '2026-08-01', dueDate: '2027-08-01',
});
check('10만원 미만 → 미적용', e3.applicable, false);
check('10만원 미만 → belowThreshold', e3.belowThreshold, true);
check('10만원 미만 → 초과경고 없음', e3.exceeds, false);

// 무이자 + 수수료 없음 → 실효이율 0, 경고 없음
const e4 = computeEffectiveInterest({
  principal: 10000000, noInterest: true, fee: 0,
  writeDate: '2026-08-01', dueDate: '2027-08-01',
});
check('무이자 실효이율 0', e4.effectiveRate, 0);
check('무이자 경고 없음', e4.exceeds, false);

// 무이자라도 수수료(할인금)는 간주이자 → 초과 가능
const e5 = computeEffectiveInterest({
  principal: 10000000, noInterest: true, fee: 2500000,
  writeDate: '2026-08-01', dueDate: '2027-08-01',
});
check('무이자+수수료 25% 실효이율', Math.round(e5.effectiveRate * 100) / 100, 25);
check('무이자여도 수수료로 초과 경고', e5.exceeds, true);

console.log('\nbuildRepaymentSchedule — 합계=원금, 이자 단리 검산');
const s = buildRepaymentSchedule({
  principal: 12000000, annualRate: 12, installments: 12, dueDate: '2027-08-01',
});
check('원금 합계 = 12,000,000', s.rows.reduce((a, r) => a + r.principal, 0), 12000000);
check('마지막 잔액 0', s.rows[s.rows.length - 1].balanceAfter, 0);
check('1회차 이자 120,000 (1200만×1%)', s.rows[0].interest, 120000);
check('12회차 이자 10,000 (100만×1%)', s.rows[11].interest, 10000);
check('총이자 780,000 (1만×78)', s.totalInterest, 780000);
check('1회차 원금 1,000,000', s.rows[0].principal, 1000000);
check('12회차 일자 = 변제기', s.rows[11].date, '2027-08-01');
check('1회차 일자 = 변제기-11개월', s.rows[0].date, '2026-09-01');

// 나눠떨어지지 않는 원금: 합계 보정 확인
const s2 = buildRepaymentSchedule({
  principal: 10000000, annualRate: 6, installments: 3, dueDate: '2027-01-31',
});
check('端數 보정: 원금 합계 = 10,000,000', s2.rows.reduce((a, r) => a + r.principal, 0), 10000000);
check('端數 보정: 마지막 잔액 0', s2.rows[2].balanceAfter, 0);
check('말일 클램핑 addMonths(2027-01-31,-2)=2026-11-30', s2.rows[0].date, '2026-11-30');

console.log('\n날짜 유틸');
check('daysBetween 1년', daysBetween('2026-08-01', '2027-08-01'), 365);
check('addMonths +1', addMonths('2026-01-31', 1), '2026-02-28');

console.log('');
if (failed === 0) {
  console.log('ALL PASS — loan-core.js');
  process.exit(0);
} else {
  console.error(`FAIL — ${failed} case(s) failed.`);
  process.exit(1);
}
