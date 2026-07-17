// contract.test.mjs — unit tests for the pure calculation logic in contract.js.
// Node only, no DOM: `node part-time-contract/contract.test.mjs` -> exit 0 on pass.
// Not referenced by any HTML; it documents the calculation contract and guards it.

import {
  parseTimeToMinutes,
  netWorkMinutes,
  requiredBreakMinutes,
  summarizeSchedule,
  checkMinimumWage,
  estimateWeeklyHolidayPay,
  formatHm,
} from './contract.js';

let failed = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' — ' + detail : ''}`); }
}
function eq(name, got, want) {
  check(name, got === want, `expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

// Build a 7-day schedule from a compact spec {mon:['09:00','14:00',60], ...}.
function sched(spec) {
  const keys = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const labels = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
  return keys.map((k) => {
    if (spec[k]) return { key: k, label: labels[k], enabled: true, start: spec[k][0], end: spec[k][1], breakMin: spec[k][2] || 0 };
    return { key: k, label: labels[k], enabled: false, start: '', end: '', breakMin: 0 };
  });
}

console.log('time / net working minutes');
eq('parseTimeToMinutes 09:00', parseTimeToMinutes('09:00'), 540);
eq('parseTimeToMinutes 24:00 invalid', parseTimeToMinutes('24:00'), null);
eq('net 09:00-14:00 -60br', netWorkMinutes(540, 840, 60), 240);
eq('net overnight 22:00-06:00 -0', netWorkMinutes(1320, 360, 0), 480);
eq('net start==end invalid', netWorkMinutes(540, 540, 0), null);

console.log('required break');
eq('req break 3h', requiredBreakMinutes(180), 0);
eq('req break 4h', requiredBreakMinutes(240), 30);
eq('req break 8h', requiredBreakMinutes(480), 60);
eq('req break 8.5h', requiredBreakMinutes(510), 60);

console.log('schedule aggregation — 주 20h (월~금 09:00-14:00, 휴게 60분)');
const s20 = summarizeSchedule(sched({ mon: ['09:00', '14:00', 60], tue: ['09:00', '14:00', 60], wed: ['09:00', '14:00', 60], thu: ['09:00', '14:00', 60], fri: ['09:00', '14:00', 60] }));
eq('  weeklyHours 20', s20.weeklyHours, 20);
eq('  workDayCount 5', s20.workDayCount, 5);
eq('  no break deficit', s20.breakDeficits.length, 0);

console.log('schedule aggregation — 주 12h (월~목 09:00-12:00, 휴게 0)');
const s12 = summarizeSchedule(sched({ mon: ['09:00', '12:00', 0], tue: ['09:00', '12:00', 0], wed: ['09:00', '12:00', 0], thu: ['09:00', '12:00', 0] }));
eq('  weeklyHours 12', s12.weeklyHours, 12);
eq('  no break deficit (each 3h < 4h)', s12.breakDeficits.length, 0);

console.log('break deficit detection — 09:00-13:00 (4h) 휴게 0분');
const sDef = summarizeSchedule(sched({ mon: ['09:00', '13:00', 0] }));
eq('  one deficit', sDef.breakDeficits.length, 1);
eq('  required 30', sDef.breakDeficits[0]?.required, 30);
eq('  actual 0', sDef.breakDeficits[0]?.actual, 0);

console.log('minimum wage check');
eq('below 10000 < 10320', checkMinimumWage(10000, 10320).status, 'below');
eq('  shortfall 320', checkMinimumWage(10000, 10320).shortfall, 320);
eq('ok 10320 == 10320', checkMinimumWage(10320, 10320).status, 'ok');
eq('empty (no wage)', checkMinimumWage(0, 10320).status, 'empty');
eq('na (no rule)', checkMinimumWage(10320, null).status, 'na');

console.log('weekly-holiday-pay estimate (법정식)');
const wh20 = estimateWeeklyHolidayPay({ weeklyHours: 20, ordinaryWorkDays: 20, hourlyWage: 10320, fullAttendance: true, minWeeklyHours: 15 });
eq('  주20h eligible', wh20.eligible, true);
eq('  주20h estimate 41280', wh20.estimate, 41280);
eq('  주20h dailyHours 4', wh20.dailyHours, 4);
eq('  주20h simple-eqiv matches', wh20.simpleEquivalent, 41280);

const wh12 = estimateWeeklyHolidayPay({ weeklyHours: 12, ordinaryWorkDays: 20, hourlyWage: 10320, fullAttendance: true, minWeeklyHours: 15 });
eq('  주12h NOT eligible (숨김)', wh12.eligible, false);
check('  주12h reason mentions 15시간', (wh12.reasons || []).some((r) => r.includes('15시간')), JSON.stringify(wh12.reasons));

const whNoAtt = estimateWeeklyHolidayPay({ weeklyHours: 20, ordinaryWorkDays: 20, hourlyWage: 10320, fullAttendance: false, minWeeklyHours: 15 });
eq('  주20h 개근 미체크 -> NOT eligible', whNoAtt.eligible, false);

// 통상근로일수를 24일(주6일 통상)로 바꾸면 값이 달라지고 간이식과 불일치.
const wh6day = estimateWeeklyHolidayPay({ weeklyHours: 20, ordinaryWorkDays: 24, hourlyWage: 10320, fullAttendance: true, minWeeklyHours: 15 });
eq('  통상 24일 -> dailyHours 80/24', Math.round(wh6day.dailyHours * 1000) / 1000, Math.round((80 / 24) * 1000) / 1000);
check('  통상 24일 -> estimate != simple-equiv', wh6day.estimate !== wh6day.simpleEquivalent, `${wh6day.estimate} vs ${wh6day.simpleEquivalent}`);

console.log('formatHm');
eq('  240 -> 4시간', formatHm(240), '4시간');
eq('  270 -> 4시간 30분', formatHm(270), '4시간 30분');
eq('  30 -> 30분', formatHm(30), '30분');

console.log('');
if (failed === 0) { console.log('ALL PASS'); process.exit(0); }
else { console.error(`FAIL — ${failed} assertion(s) failed.`); process.exit(1); }
