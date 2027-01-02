export function verifiedStatus(value) {
  return value === 'Verified at checkout' || value === 'Verified at Checkout';
}

function datedLaptopEvidence(record, profile, expected) {
  if (profile !== 'growth10' || !expected || record.code !== 'GROWTH10' ||
      !/^[a-f0-9]{64}$/.test(expected.evidence_sha256 ?? '') ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(record.observed_at) ||
      !['record_reference','observed_at','verification_date','evidence_url','code','record_url']
        .every(key => record[key] === expected[key])) return false;
  const instant = new Date(record.observed_at);
  if (!Number.isFinite(+instant)) return false;
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'}).format(instant);
  const stamp = instant.toISOString().slice(0,19).replace(/\D/g,'');
  return day === record.verification_date && record.record_reference.startsWith('growth10-owner-'+stamp+'-') &&
    record.evidence_url === '/evidence/'+day+'-growth10-ghk-cu/checkout.webp' &&
    expected.evidence_event_key === 'growth10-'+day+'-laptop-'+instant.getTime();
}

export function assertRecordRoutes(record, profile, expected) {
  const ref=record.record_reference;
  const match=/^\/evidence\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+\.(?:png|jpe?g|webp))$/i.exec(record.evidence_url);
  // Automated acceptance names the evidence folder before publication assigns its own record ID.
  const ordinary = match && match[1].startsWith(profile+'-') &&
    (!expected || match[1] === ref || match[1] === expected.evidence_event_key);
  if (!['vip10','growth10'].includes(profile) || typeof ref !== 'string' ||
      !/^[a-zA-Z0-9_-]+$/.test(ref) || !ref.startsWith(profile+'-') ||
      record.record_url !== '/owner-records/'+ref+'/' || !match ||
      (!ordinary && !datedLaptopEvidence(record, profile, expected)))
    throw Error('readback_site_record_binding_invalid');
}
