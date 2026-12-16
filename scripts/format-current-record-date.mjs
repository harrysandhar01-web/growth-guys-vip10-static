/** Legacy records retain their existing UTC date projection. New independent
 * records declare America/Vancouver and use B.C.'s permanent UTC−07 rule. */
export function formatCurrentRecordDate(record) {
  const observed = new Date(record.observed_at);
  if (!Number.isFinite(observed.getTime())) throw new Error('invalid_current_record_observed_at');
  const vancouver = record.observed_timezone === 'America/Vancouver';
  const permanent = vancouver && observed >= new Date('2026-03-08T10:00:00.000Z');
  const date = permanent ? new Date(observed.getTime() - 7 * 3600000) : observed;
  const timeZone = vancouver && !permanent ? 'America/Vancouver' : 'UTC';
  return new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', day: 'numeric', year: 'numeric' }).format(date);
}
