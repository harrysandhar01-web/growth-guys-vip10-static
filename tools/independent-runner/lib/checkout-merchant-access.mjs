import fs from 'node:fs';
import { browserConnection, cloudKind } from './cloud-browser.mjs';
import crypto from 'node:crypto';

export const RETAINED_MERCHANT_STOP = Object.freeze({
  runId: '49898646532', detectedAt: '2026-12-16T20:36:17.147Z',
  reason: 'HTTP403_Just_a_moment',
  evidenceUrl: 'https://github.com/harrysandhar01-web/growth-guys-supervisor/actions/runs/49898646532',
});
const instant = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{2,200}$/.test(value) && !/token|password|secret|bearer|\?/i.test(value);

/** A policy gate, not proof of permission or a way to clear a merchant challenge.
 * The owner must obtain genuine merchant approval and provision it on the already
 * authorized execution host. No cookies, API keys or connector tokens belong here.
 */
export function merchantAccess(env, profileId, merchantOrigin, at = new Date()) {
  return evaluate(env,profileId,merchantOrigin,at,false);
}
export function declaredMerchantAccess(env, profileId, merchantOrigin, at) {
  const result = evaluate(env,profileId,merchantOrigin,at,true);
  return {authorized:result.authorized,reason:result.reason,approvalSha256:result.approvalSha256,merchantNetworkEnabled:false};
}
function evaluate(env,profileId,merchantOrigin,at,declaredOnly) {
  const deny = reason => ({ authorized: false, reason, merchantNetworkEnabled: false, retainedMerchantStop: RETAINED_MERCHANT_STOP });
  const file = env[profileId.toUpperCase() + '_MERCHANT_APPROVAL_PATH'] || env.MERCHANT_APPROVAL_PATH;
  if (!file) return deny('merchant_approval_source_required');
  let approval, bytes;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 16384) return deny('merchant_approval_file_invalid');
    bytes = fs.readFileSync(file); approval = JSON.parse(bytes.toString('utf8'));
  } catch { return deny('merchant_approval_file_invalid'); }
  if (approval?.schemaVersion !== 1 || approval.authorizationState !== 'merchant_authorized'
    || approval.profileId !== profileId || approval.merchantOrigin !== merchantOrigin
    || approval.transport !== 'anonymous_playwright' || !identifier(approval.approvalReference)
    || approval.scope !== 'anonymous_cart_coupon_checkout_read_only_no_personal_data_no_order_no_payment') return deny('merchant_approval_scope_or_identity_mismatch');
  const time = new Date(at).getTime();
  if (!Number.isFinite(time) || !instant(approval.approvedAt) || !instant(approval.expiresAt)
    || Date.parse(approval.approvedAt) > time || Date.parse(approval.expiresAt) <= time
    || Date.parse(approval.approvedAt) >= Date.parse(approval.expiresAt)) return deny('merchant_approval_not_current');
  const recovery = approval.securityStopResolution;
  const hosted = approval.executionHost?.kind === 'github_hosted';
  const resolutionChange = hosted ? 'merchant_authorized_github_hosted' : 'merchant_allowlisted_execution_host';
  if (recovery?.priorRunId !== RETAINED_MERCHANT_STOP.runId || recovery.change !== resolutionChange
    || !identifier(recovery.merchantConfirmationReference) || !instant(recovery.confirmedAt)
    || Date.parse(recovery.confirmedAt) <= Date.parse(RETAINED_MERCHANT_STOP.detectedAt)
    || Date.parse(recovery.confirmedAt) > Date.parse(approval.approvedAt)) return deny('merchant_security_stop_not_resolved');
  const host = approval.executionHost;
  const repositories = ['harrysandhar01-web/growth-guys-supervisor', `harrysandhar01-web/growth-guys-${profileId}-static`];
  const cloud = host?.kind === cloudKind;
  if (cloud) {
    if (approval.enabled !== true || !/^[a-f0-9]{64}$/.test(host.endpointSha256 || '')
      || host.repository !== repositories[1] || host.workflowRef !== host.repository + '/.github/workflows/automated-checkout-accept.yml@refs/heads/main'
      || (!declaredOnly && (env.GITHUB_EVENT_NAME !== 'schedule' || env.GITHUB_REF !== 'refs/heads/main')))
      return deny('cloud_browser_scope_mismatch');
    if (!declaredOnly) {
      try { browserConnection(env,profileId,host); } catch { return deny('cloud_browser_binding_invalid'); }
    }
  }
  const actualHostMatches = (hosted || cloud)
    ? env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux' && env.RUNNER_ARCH === 'X64'
      && host.runnerImage === 'ubuntu-24.04' && env.APPROVED_RUNNER_IMAGE === host.runnerImage
      && typeof env.RUNNER_NAME === 'string' && env.RUNNER_NAME.length > 0
    : env.RUNNER_ENVIRONMENT === 'self-hosted' && host?.kind === 'github_self_hosted'
      && identifier(host.runnerName) && host.runnerName === env.RUNNER_NAME;
  if (env.GITHUB_ACTIONS !== 'true' || !actualHostMatches || !repositories.includes(host.repository)
    || host.repository !== env.GITHUB_REPOSITORY || host.workflowRef !== env.GITHUB_WORKFLOW_REF
    || !String(host.workflowRef).startsWith(host.repository + '/.github/workflows/')
    || !String(host.workflowRef).endsWith('@refs/heads/main')) return deny('merchant_approved_execution_host_mismatch');
  return { authorized: true, merchantNetworkEnabled: true, transport: approval.transport,
    approvalSha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    approvalReference: approval.approvalReference, executionHost: { kind: host.kind, runnerName: env.RUNNER_NAME, ...(cloud ? {endpointSha256:host.endpointSha256} : {}), ...((hosted || cloud) ? { runnerImage: host.runnerImage } : {}) },
    retainedMerchantStop: RETAINED_MERCHANT_STOP };
}
