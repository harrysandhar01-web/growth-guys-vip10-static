export function assertRecordRoutes(record, profile, expected) {
  const ref=record.record_reference;
  const match=/^\/evidence\/([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+\.(?:png|jpe?g|webp))$/i.exec(record.evidence_url);
  // Automated acceptance names the evidence folder before publication assigns its own record ID.
  if(!['vip10','growth10'].includes(profile) || !/^[a-zA-Z0-9_-]+$/.test(ref) || !ref.startsWith(profile+'-')
    || record.record_url!=='/owner-records/'+ref+'/' || !match || !match[1].startsWith(profile+'-')
    || (expected && match[1]!==ref && match[1]!==expected.evidence_event_key))
    throw Error('readback_site_record_binding_invalid');
}
