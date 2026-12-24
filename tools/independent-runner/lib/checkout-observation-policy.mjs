import { localDate } from './checkout-runner-integrity.mjs';
const accepted = row => ['accepted', 'Verified at Checkout', 'Verified at checkout'].includes(row?.status);
const observed = row => row.observed_at || row.observedAt || row.checkedAt;
const productKey = url => { try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, '').toLowerCase(); } catch { return null; } };
const matches = (candidate, row) => {
  const key = productKey(candidate.url), saved = productKey(row.productUrl || row.product_url);
  return Boolean(key && saved && key === saved) || Boolean(candidate.name && candidate.name.toLowerCase() === String(row.productName || row.product_name || row.lineItems?.[0]?.name || '').toLowerCase());
};
/** Randomize tied eligible candidates, prioritizing independent history and optional same-day peer avoidance. */
export function planProductRotation(candidates, rows, { peerRows = [], dateKey = null, random = Math.random } = {}) {
  const history = rows.filter(row => accepted(row) && Number.isFinite(Date.parse(observed(row))))
    .sort((a, b) => Date.parse(observed(b)) - Date.parse(observed(a)));
  const seen = new Set();
  const eligible = candidates.filter(candidate => {
    const key = productKey(candidate.url);
    if (!key || seen.has(key) || candidate.available === false || candidate.addable === false || candidate.authorized === false) return false;
    seen.add(key); return true;
  });
  const peers = peerRows.filter(row => accepted(row) && dateKey && localDate(observed(row)) === dateKey);
  const ranked = eligible.map(candidate => {
    const last = history.find(row => matches(candidate, row));
    const tie = random(); if (!Number.isFinite(tie) || tie < 0 || tie >= 1) throw Error('product_random_invalid');
    return { candidate, previous: history[0] && matches(candidate, history[0]) ? 1 : 0,
      peer: peers.some(row => matches(candidate, row)) ? 1 : 0, lastUsed: last ? Date.parse(observed(last)) : 0, tie };
  }).sort((a, b) => a.previous - b.previous || a.peer - b.peer || a.lastUsed - b.lastUsed || a.tie - b.tie);
  return { candidates: ranked.map(row => row.candidate),
    exceptionFor(candidate) {
      const entry = ranked.find(row => row.candidate === candidate || productKey(row.candidate.url) === productKey(candidate.url));
      return entry ? [entry.previous ? 'previous_product_reused_no_usable_alternative' : null, entry.peer ? 'same_day_peer_product_reused_no_usable_alternative' : null].filter(Boolean) : [];
    },
    boundedCandidates: ranked.length, peerHistoryAvailable: Boolean(dateKey && peerRows.length),
  };
}
export const PAYMENT_TARGETS = Object.freeze({ interac: 0.7, bitcoin: 0.2, standard: 0.1 });
/** Planning only. No gateway selection, invented availability, cart creation or extra observations. */
export function planPaymentObservation({ requested = false, authorized = false, availableMethods = [], history = [], windowSize = 10 } = {}) {
  if (!requested || !authorized) return { enabled: false, selected: null, reason: requested ? 'owner_authorization_required' : 'not_requested', targets: PAYMENT_TARGETS, createsCart: false };
  if (!Number.isInteger(windowSize) || windowSize < 1 || windowSize > 100) throw Error('payment_window_invalid');
  const available = [...new Set(availableMethods.filter(method => Object.hasOwn(PAYMENT_TARGETS, method)))];
  const unavailable = Object.keys(PAYMENT_TARGETS).filter(method => !available.includes(method));
  const rows = history.filter(row => row.observed === true && Object.hasOwn(PAYMENT_TARGETS, row.method) && Number.isFinite(Date.parse(row.observedAt)))
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  const ids = new Set();
  const rolling = rows.filter(row => { if (!row.runId || ids.has(row.runId)) return false; ids.add(row.runId); return true; }).slice(0, windowSize - 1);
  const counts = Object.fromEntries(Object.keys(PAYMENT_TARGETS).map(method => [method, rolling.filter(row => row.method === method).length]));
  const selected = available.sort((a, b) => (PAYMENT_TARGETS[b] * (rolling.length + 1) - counts[b]) - (PAYMENT_TARGETS[a] * (rolling.length + 1) - counts[a]))[0] || null;
  return { enabled: true, selected, unavailable, counts, observedWindowSize: rolling.length, targets: PAYMENT_TARGETS,
    reason: selected ? 'largest_available_target_deficit' : 'no_observable_authorized_method', createsCart: false, assumesDiscount: false };
}
