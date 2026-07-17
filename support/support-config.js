// support-config.js — the single place that holds the donation send-money link.
// Originally designed for a Toss ID; toss.me was discontinued (verified 2026-07-17,
// see ops/decisions.md D-019), so this now holds a KakaoPay receive-only send link.
// The constant name is kept for compatibility with support-init.js.
// support-init.js renders "후원 준비 중" whenever this is null or empty —
// no other file should hard-code or duplicate this URL.
export const TOSS_ID_URL = "https://qr.kakaopay.com/FE0jnGMw6";
