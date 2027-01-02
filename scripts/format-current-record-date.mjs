export function formatCurrentRecordDate(record) {
  const observed = new Date(record.observed_at);
  if (!Number.isFinite(observed.getTime())) throw new Error('invalid_current_record_observed_at');
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Toronto', month: 'long', day: 'numeric', year: 'numeric' }).format(observed);
}
