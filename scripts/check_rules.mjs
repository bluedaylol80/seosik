#!/usr/bin/env node
// check_rules.mjs — fail-closed freshness gate for the rules manifest.
//
// Reads ../rules.json and, for a given reference date (default: today, or the
// CHECK_DATE env var as YYYY-MM-DD), verifies that no shipped rule has expired.
//   - Any rule whose effectiveTo is in the past  -> EXPIRED   -> exit 1
//   - Any rule missing/malformed required fields  -> INVALID   -> exit 1 (fail-closed)
//   - Any rule expiring within WARN_WINDOW_DAYS   -> WARNING    -> exit 0 (stderr note)
// A passing run prints a summary and exits 0.
//
// Usage (PowerShell):  $env:CHECK_DATE="2027-01-02"; node scripts/check_rules.mjs
// Usage (bash):        CHECK_DATE=2027-01-02 node scripts/check_rules.mjs

import { readFile } from 'node:fs/promises';

const WARN_WINDOW_DAYS = 30;
const RULES_URL = new URL('../rules.json', import.meta.url);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse a strict YYYY-MM-DD string into a UTC timestamp, or null if invalid. */
function parseDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return null;
  const [y, m, d] = value.split('-').map(Number);
  const ts = Date.UTC(y, m - 1, d);
  const back = new Date(ts);
  // Reject impossible dates like 2026-02-31 that Date would roll over.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) {
    return null;
  }
  return ts;
}

/** Today's local date as YYYY-MM-DD. */
function todayLocal() {
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

function daysBetween(fromTs, toTs) {
  return Math.round((toTs - fromTs) / 86400000);
}

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

async function main() {
  const refRaw = process.env.CHECK_DATE?.trim() || todayLocal();
  const refTs = parseDate(refRaw);
  if (refTs === null) {
    fail(`CHECK_DATE "${refRaw}" is not a valid YYYY-MM-DD date.`);
  }

  let manifest;
  try {
    manifest = JSON.parse(await readFile(RULES_URL, 'utf8'));
  } catch (err) {
    fail(`rules.json could not be read/parsed: ${err.message}`);
  }

  const rules = manifest?.rules;
  if (!Array.isArray(rules) || rules.length === 0) {
    fail('rules.json has no "rules" array (fail-closed).');
  }

  const expired = [];
  const invalid = [];
  const warnings = [];
  const active = [];

  for (const rule of rules) {
    const id = rule?.ruleId ?? '(no ruleId)';

    // Required-field integrity check (fail-closed on anything malformed).
    const problems = [];
    if (typeof rule?.ruleId !== 'string' || rule.ruleId.length === 0) problems.push('ruleId');
    if (!('value' in (rule ?? {}))) problems.push('value');
    if (!('effectiveFrom' in (rule ?? {}))) problems.push('effectiveFrom');
    if (!('effectiveTo' in (rule ?? {}))) problems.push('effectiveTo');
    if (rule?.primarySource == null) problems.push('primarySource');
    if (parseDate(rule?.checkedAt) === null) problems.push('checkedAt(YYYY-MM-DD)');

    const from = rule?.effectiveFrom;
    const to = rule?.effectiveTo;
    if (from !== null && parseDate(from) === null) problems.push('effectiveFrom(format)');
    if (to !== null && parseDate(to) === null) problems.push('effectiveTo(format)');

    if (problems.length > 0) {
      invalid.push({ id, problems });
      continue;
    }

    // Expiry evaluation.
    if (to !== null) {
      const toTs = parseDate(to);
      if (refTs > toTs) {
        expired.push({ id, effectiveTo: to });
        continue;
      }
      const remaining = daysBetween(refTs, toTs);
      if (remaining <= WARN_WINDOW_DAYS) {
        warnings.push({ id, effectiveTo: to, remaining });
      }
    }
    active.push({ id, effectiveTo: to ?? '무기한(상시 조항)' });
  }

  console.log(`rules manifest freshness check — 기준일(reference date): ${refRaw}`);
  console.log(`  검사 대상 rule: ${rules.length}개`);

  for (const a of active) {
    console.log(`  [OK]      ${a.id}  (effectiveTo: ${a.effectiveTo})`);
  }
  for (const w of warnings) {
    console.warn(`  [WARN]    ${w.id}  만료 ${w.remaining}일 전 (effectiveTo: ${w.effectiveTo}) — 갱신 준비 필요`);
  }

  if (invalid.length > 0 || expired.length > 0) {
    console.error('');
    console.error('FAIL — fail-closed 조건 위반. 배포를 중단하고 rules.json을 갱신하세요.');
    for (const it of invalid) {
      console.error(`  [INVALID] ${it.id}  누락/형식오류 필드: ${it.problems.join(', ')}`);
    }
    for (const e of expired) {
      console.error(`  [EXPIRED] ${e.id}  기준일 ${refRaw} > effectiveTo ${e.effectiveTo}`);
    }
    process.exit(1);
  }

  console.log('');
  console.log('PASS — 만료·형식오류 rule 없음. (exit 0)');
  process.exit(0);
}

main().catch((err) => fail(err?.stack || String(err)));
