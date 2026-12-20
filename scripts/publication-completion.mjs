// Publication-only gate. No capture, merchant network, acceptance or timestamp mutation.
export function assessPublicationCompletion(env, readback, current) {
  const required = env.PUBLICATION_REQUIRED !== 'false';
  const dateOnly = current?.code==='VIP10' && current?.status==='Verified at Checkout' && current?.verification_date_precision==='date' &&
    /^\d{4}-\d{2}-\d{2}$/.test(current?.verification_date || '') &&
    current?.record_reference==='vip10-confirmation-'+current.verification_date.replaceAll('-','') &&
    current?.record_url==='/owner-records/'+current.record_reference+'/' &&
    Object.keys(current).sort().join(',')==='code,record_reference,record_url,status,verification_date,verification_date_precision';
  const failures = [];
  const fail = reason => failures.push(reason);
  if (!required) return { required, confirmed: false, failures };
  for (const [name, value] of Object.entries({
    deployment: env.PUBLICATION_DEPLOYMENT_OUTCOME,
    live_readback: env.PUBLICATION_READBACK_OUTCOME,
    ...(env.PUBLICATION_RECORD_OUTCOME !== undefined ? { record_readback: env.PUBLICATION_RECORD_OUTCOME } : {}),
  })) if (value !== 'success') fail('required_stage_not_success:' + name + ':' + (value || 'missing'));
  if (!readback) fail('live_readback_receipt_missing');
  else {
    for (const [field, expected] of Object.entries({
      site: 'VIP10', canonical_origin: 'https://growthguysvip10.ca',
      publication_status: 'live_publication_confirmed',
      workflow_run_id: String(env.GITHUB_RUN_ID),
      workflow_run_attempt: String(env.GITHUB_RUN_ATTEMPT),
      source_commit: env.GITHUB_SHA,
      current_record_reference: current?.record_reference,
      ...(dateOnly ? {verification_date:current.verification_date,verification_date_precision:'date',confirmation_record_url:current.record_url+'record.json'} : {observed_at: current?.observed_at}),
    })) if (expected === undefined || expected === null || String(readback[field]) !== String(expected)) fail('live_readback_binding_mismatch:' + field);
    if (!Number.isFinite(Date.parse(readback.confirmed_at)) || Date.parse(readback.confirmed_at) > Date.now()) fail('invalid_confirmation_time');
    for (const field of ['primary_surface_checklist', 'api_alias_cache_readbacks', 'declared_route_variant_readbacks', 'exhaustive_public_asset_readbacks']) {
      const checks = readback[field];
      if (!Array.isArray(checks) || !checks.length || checks.some(check => check.status !== 'match' || (check.variants && (!check.variants.length || check.variants.some(v => v.status !== 'match'))))) fail('live_readback_incomplete:' + field);
    }
    if (dateOnly) {
      const evidence=readback.evidence_readback;
      if (readback.observed_at!==null || evidence?.status!=='date_only_archive_match' || evidence.url!=='https://growthguysvip10.ca'+current.record_url+'record.json' ||
          !Number.isInteger(evidence.historical_originals_total) || evidence.historical_originals_total<1 || evidence.historical_originals_checked!==evidence.historical_originals_total) fail('date_only_archive_or_historical_originals_not_confirmed');
    } else if (readback.evidence_readback?.status !== 'match' || readback.evidence_readback?.url !== 'https://growthguysvip10.ca' + current?.evidence_url) fail('original_evidence_not_confirmed');
  }
  return { required, confirmed: failures.length === 0, failures };
}
