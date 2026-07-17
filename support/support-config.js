// support-config.js — the single place that holds the Toss ID donation link.
// TOSS_ID_URL stays null until an operator issues a Toss ID and sets it here.
// support-init.js reads this constant and renders "후원 준비 중" whenever it is
// null or empty — no other file should hard-code or duplicate this URL.
export const TOSS_ID_URL = null;
