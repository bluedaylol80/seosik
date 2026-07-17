// support-init.js — renders the donation section from TOSS_ID_URL.
// Whether the visitor sees the live Toss link or the "준비 중" placeholder is
// decided here, driven solely by support-config.js — the HTML never hard-codes
// the link or the ready/pending choice.
import { TOSS_ID_URL } from './support-config.js';

function renderSupportLink(doc) {
  const readyBox = doc.getElementById('support-ready');
  const pendingBox = doc.getElementById('support-pending');
  const link = doc.getElementById('support-toss-link');
  if (!readyBox || !pendingBox) return;

  const hasUrl = typeof TOSS_ID_URL === 'string' && TOSS_ID_URL.trim() !== '';

  if (hasUrl) {
    if (link) {
      link.href = TOSS_ID_URL;
      link.textContent = TOSS_ID_URL;
    }
    readyBox.hidden = false;
    pendingBox.hidden = true;
  } else {
    readyBox.hidden = true;
    pendingBox.hidden = false;
  }
}

renderSupportLink(document);
