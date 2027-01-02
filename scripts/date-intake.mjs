const code = 'VIP10';
const validDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d;

export function normalizeSubmission(input, {receivedAt, current = null}) {
  const {dateConvention: zone, verificationDate: date, intendedRunDate} = input;
  const result = {receivedAt, originalSubmission: structuredClone(input), intendedRunDate,
    acceptedVerification: current, disposition: 'not_checkout'};
  if (input.code !== code) throw Error('wrong_site_code');
  if (intendedRunDate !== undefined && !validDate(intendedRunDate)) throw Error('invalid_run_date');
  if (input.checkoutConfirmed !== true || (input.observationType ?? 'checkout') !== 'checkout')
    return {...result, disposition: intendedRunDate ? 'intent_only' : 'not_checkout'};
  if (!input.ownerAuthorizationRef) throw Error('missing_owner_authorization');
  if (!['America/Vancouver','America/Toronto','UTC'].includes(zone) ||
      !validDate(date) || input.datePrecision !== 'date' || input.observedAt != null)
    return {...result, disposition:'needs_date_clarification', ambiguity:'invalid_date_or_convention'};
  const now = new Date(receivedAt);
  // BC no longer falls back after the March 2026 transition, including on older ICU.
  const timeZone = zone === 'America/Vancouver' && now >= new Date('2026-03-08T10:00:00Z')
    ? 'Etc/GMT+7' : zone;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA',
    {year:'numeric',month:'2-digit',day:'2-digit',timeZone}).formatToParts(now).map(p=>[p.type,p.value]));
  if (date > [parts.year,parts.month,parts.day].join('-'))
    return {...result, disposition:'needs_date_clarification', ambiguity:'future_success'};
  if (current?.date > date) return {...result, disposition:'older_than_current'};
  return {...result, disposition:'accepted', acceptedVerification:{date, datePrecision:'date',
    dateConvention:zone, observedAt:null, status:'Verified at Checkout'}};
}
