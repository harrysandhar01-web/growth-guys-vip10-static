import { OWNER, SUPERVISOR } from './github-watchdog.mjs';
export function notificationEvidence(entry = {}) {
  return { issueApiAccepted: entry.status === 'API_accepted_owner_receipt_unconfirmed', smtpAccepted: false, smtpStatus: 'not_attempted_no_SMTP_service', ownerInboxAppearance: false, humanReadReceipt: false, ownerReceived: false, evidenceBasis: 'issue_API_only_not_delivery' };
}
// Read-only, authenticated owner's inbox. Never mark notifications read or subscribe.
export async function verifyOwnerInbox({ api, issueNumber, maxPages = 3, now = new Date().toISOString() }) {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1 || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 10) throw Error('notification_receipt_identity_invalid');
  const base = { ...notificationEvidence(), issueNumber, checkedAt: now, humanReadReceipt: false };
  try {
    const user = await api('user');
    if (user.login !== OWNER) throw Error('authenticated_owner_inbox_required');
    for (let page = 1; page <= maxPages; page++) {
      const rows = await api(`notifications?all=true&per_page=100&page=${page}`);
      if (!Array.isArray(rows) || rows.length > 100) throw Error('notification_inventory_invalid');
      const thread = rows.find(row => row.repository?.full_name === SUPERVISOR && row.subject?.type === 'Issue' && row.subject?.url === `https://api.github.com/repos/${SUPERVISOR}/issues/${issueNumber}`);
      if (thread) return { ...base, status: 'authenticated_owner_inbox_appearance_confirmed', ownerInboxAppearance: true, ownerReceived: true, evidenceBasis: 'authenticated_owner_notifications_API_exact_private_issue', threadId: String(thread.id), unread: thread.unread, lastReadAt: thread.last_read_at || null, humanReadReceipt: false, readStatus: thread.unread === false ? 'GitHub_marked_read_not_independent_human_read_receipt' : 'unread_not_human_read' };
      if (rows.length < 100) return { ...base, status: 'not_found_in_complete_notifications_inventory_not_proof_of_nonreceipt' };
    }
    return { ...base, status: 'bounded_inventory_incomplete_receipt_unconfirmed' };
  } catch (error) { return { ...base, status: 'receipt_check_blocked', reason: /^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'notification_API_denied_details_withheld' }; }
}
