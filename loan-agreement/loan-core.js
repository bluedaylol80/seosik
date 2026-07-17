// loan-core.js — pure computation for the 차용증 generator.
//
// No DOM/window/navigator access here, so these functions can be imported in
// Node for unit testing (loan-core.test.mjs) and re-used by loan.js in the
// browser. Nothing in this module touches the network, storage, or the URL.

const DIGITS = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const SMALL_UNITS = ['', '십', '백', '천'];
const BIG_UNITS = ['', '만', '억', '조', '경'];

/** Convert a 0..9999 group to hangul in the forgery-resistant legal style,
 *  emitting the digit even for 1 in the 십/백/천 positions (예: 1500 → 일천오백). */
function convertGroup(g) {
  let s = '';
  const units = [
    Math.floor(g / 1000) % 10,
    Math.floor(g / 100) % 10,
    Math.floor(g / 10) % 10,
    g % 10,
  ];
  const places = [3, 2, 1, 0]; // 천, 백, 십, 일
  for (let i = 0; i < 4; i++) {
    const digit = units[i];
    if (digit === 0) continue;
    s += DIGITS[digit] + SMALL_UNITS[places[i]];
  }
  return s;
}

/**
 * Whole-won amount to a Korean legal-style amount string.
 * 예: 15000000 → "일천오백만", 1000 → "일천", 100090000 → "일억구만", 0 → "영".
 * @param {number|string} value
 * @returns {string}
 */
export function numberToKoreanAmount(value) {
  const n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return '영';
  const groups = [];
  let remaining = n;
  while (remaining > 0) {
    groups.push(remaining % 10000);
    remaining = Math.floor(remaining / 10000);
  }
  const parts = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i] === 0) continue;
    parts.push(convertGroup(groups[i]) + BIG_UNITS[i]);
  }
  return parts.join('');
}

/** Thousands-separated integer string (locale-independent). */
export function formatNumber(value) {
  const n = Math.floor(Number(value) || 0);
  const neg = n < 0;
  const s = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + s;
}

/** "₩15,000,000" */
export function formatWon(value) {
  return '₩' + formatNumber(value);
}

function parseYmd(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const back = new Date(Date.UTC(y, m - 1, d));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return { y, m, d };
}

function fmt(y, mZeroBased, day) {
  const p = (x) => String(x).padStart(2, '0');
  return `${y}-${p(mZeroBased + 1)}-${p(day)}`;
}

/** Whole calendar days from a to b (b - a). Null if either date is malformed. */
export function daysBetween(a, b) {
  const pa = parseYmd(a);
  const pb = parseYmd(b);
  if (!pa || !pb) return null;
  const ta = Date.UTC(pa.y, pa.m - 1, pa.d);
  const tb = Date.UTC(pb.y, pb.m - 1, pb.d);
  return Math.round((tb - ta) / 86400000);
}

/** Add (or subtract) whole months, clamping the day to the target month's length. */
export function addMonths(dateStr, months) {
  const p = parseYmd(dateStr);
  if (!p) return dateStr;
  const base = new Date(Date.UTC(p.y, p.m - 1 + months, 1));
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fmt(y, m, Math.min(p.d, lastDay));
}

/**
 * Effective annual interest including an upfront fee/discount treated as deemed
 * interest (간주이자). The fee is annualized over the loan term and added to the
 * nominal annual rate. Below the 이자제한법 threshold principal the cap does not
 * apply (applicable=false), so no "exceeds" warning is raised.
 *
 * Formula (shown to the user):
 *   실효 연이율 = 명목 연이율 + (수수료·할인금 ÷ 원금 ÷ 대차기간(년)) × 100
 *
 * @returns {{principal:number,nominalRate:number,feeAmount:number,
 *   feeAnnualRate:number,effectiveRate:number,termYears:number,termAssumed:boolean,
 *   belowThreshold:boolean,applicable:boolean,exceeds:boolean,maxRate:number,
 *   thresholdPrincipal:number}}
 */
export function computeEffectiveInterest(opts) {
  const {
    principal,
    noInterest = false,
    nominalRate = 0,
    fee = 0,
    writeDate,
    dueDate,
    thresholdPrincipal = 100000,
    maxRate = 20,
  } = opts || {};

  const p = Math.max(0, Math.floor(Number(principal) || 0));
  const nominal = noInterest ? 0 : Math.max(0, Number(nominalRate) || 0);
  const feeAmt = Math.max(0, Math.floor(Number(fee) || 0));

  // Annualize the fee over the actual term; fall back to 1 year when the term
  // is unknown or non-positive (e.g. missing/invalid 변제기).
  let termYears = 1;
  let termAssumed = true;
  const days = daysBetween(writeDate, dueDate);
  if (days != null && days > 0) {
    termYears = days / 365;
    termAssumed = false;
  }

  let feeAnnualRate = 0;
  if (feeAmt > 0 && p > 0) {
    feeAnnualRate = ((feeAmt / p) / termYears) * 100;
  }

  const effectiveRate = nominal + feeAnnualRate;
  const belowThreshold = p > 0 && p < thresholdPrincipal;
  const applicable = p >= thresholdPrincipal;
  const exceeds = applicable && effectiveRate > maxRate;

  return {
    principal: p,
    nominalRate: nominal,
    feeAmount: feeAmt,
    feeAnnualRate,
    effectiveRate,
    termYears,
    termAssumed,
    belowThreshold,
    applicable,
    exceeds,
    maxRate,
    thresholdPrincipal,
  };
}

/**
 * Equal-principal, simple-interest monthly repayment schedule (원금균등·단리).
 * Each installment repays principal/N (last row absorbs the rounding remainder so
 * the principal column sums exactly to the loan principal). Interest for a row is
 * the outstanding balance BEFORE that row × (annualRate/12). The Nth installment
 * falls on 변제기일; earlier ones step back one month each.
 *
 * @returns {{rows:Array<{n:number,date:string,principal:number,interest:number,balanceAfter:number}>,
 *   totalPrincipal:number,totalInterest:number,method:string}}
 */
export function buildRepaymentSchedule(opts) {
  const { principal, noInterest = false, annualRate = 0, installments, dueDate } = opts || {};
  const p = Math.max(0, Math.floor(Number(principal) || 0));
  const n = Math.max(1, Math.floor(Number(installments) || 0));
  const rate = noInterest ? 0 : Math.max(0, Number(annualRate) || 0) / 100;
  const monthlyRate = rate / 12;
  const basePrincipal = Math.floor(p / n);

  const rows = [];
  let balance = p;
  let totalInterest = 0;
  for (let i = 1; i <= n; i++) {
    const principalPortion = i === n ? balance : basePrincipal;
    const interest = Math.round(balance * monthlyRate);
    const date = addMonths(dueDate, -(n - i));
    balance -= principalPortion;
    totalInterest += interest;
    rows.push({ n: i, date, principal: principalPortion, interest, balanceAfter: balance });
  }

  return { rows, totalPrincipal: p, totalInterest, method: '원금균등·단리' };
}

/** Simple-interest total for a bullet (만기 일시상환) loan over its term. */
export function bulletInterest(opts) {
  const { principal, noInterest = false, annualRate = 0, writeDate, dueDate } = opts || {};
  if (noInterest) return 0;
  const p = Math.max(0, Math.floor(Number(principal) || 0));
  const rate = Math.max(0, Number(annualRate) || 0) / 100;
  const days = daysBetween(writeDate, dueDate);
  const termYears = days != null && days > 0 ? days / 365 : 1;
  return Math.round(p * rate * termYears);
}
