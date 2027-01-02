import fs from 'node:fs';
import path from 'node:path';
import { declaredMerchantAccess } from './checkout-merchant-access.mjs';

export function checkoutExecutionConfig({ root = process.cwd(), profile, at = new Date() } = {}) {
  if (!['growth10', 'vip10'].includes(profile)) throw Error('execution_profile_required');
  const relative = `tools/independent-runner/config/merchant-access.${profile}.json`;
  const filename = path.resolve(root, relative);
  const blocked = reason => ({ schemaVersion: 1, profile, configured: false, accessReady: false, reason, runsOn: ['ubuntu-24.04'], approvalPath: '', merchantContacted: false, actualHostPermissionEstablished: false, configurationFile: relative });
  let config;
  try {
    if (fs.realpathSync(filename) !== filename || !fs.statSync(filename).isFile() || fs.statSync(filename).size > 32768) return blocked('execution_configuration_invalid');
    config = JSON.parse(fs.readFileSync(filename, 'utf8'));
  } catch { return blocked('execution_configuration_missing_or_invalid'); }
  if (config.schemaVersion !== 1 || config.profileId !== profile || typeof config.enabled !== 'boolean') return blocked('execution_configuration_identity_invalid');
  if (!config.enabled) return blocked('merchant_authorization_and_existing_approved_host_required');
  const labels = config.runnerLabels;
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const host = config.executionHost;
  const hosted = ['github_hosted','cloud_playwright'].includes(host?.kind);
  if (hosted) {
    if (!Array.isArray(labels) || labels.length !== 1 || labels[0] !== 'ubuntu-24.04' || host.runnerImage !== labels[0]) return blocked('approved_github_hosted_runner_image_required');
  } else if (!Array.isArray(labels) || labels.length < 2 || labels.length > 6 || labels[0] !== 'self-hosted' || !labels.every(s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(s)) || new Set(labels).size !== labels.length) return blocked('approved_self_hosted_runner_labels_required');
  if (host?.repository !== repository || host.workflowRef !== `${repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main`) return blocked('site_owned_approved_workflow_required');
  // Validate declared configuration, NOT current-host connectivity or merchant consent.
  // The live browser gate repeats this on the actual selected host before network.
  const declared = declaredMerchantAccess({ [profile.toUpperCase() + '_MERCHANT_APPROVAL_PATH']: filename, GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: hosted ? 'github-hosted' : 'self-hosted', RUNNER_NAME: hosted ? 'declared-hosted-config-not-runtime-proof' : host.runnerName, RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64', APPROVED_RUNNER_IMAGE: hosted ? host.runnerImage : '', GITHUB_REPOSITORY: repository, GITHUB_WORKFLOW_REF: host.workflowRef }, profile, 'https://growthguys.com', at);
  if (!declared.authorized) return blocked(declared.reason);
  return { schemaVersion: 1, profile, configured: true, browserRoute: host.kind, accessReady: true, reason: 'declared_approved_host_configuration_valid_actual_host_recheck_required', runsOn: labels, approvalPath: relative, approvalSha256: declared.approvalSha256, merchantContacted: false, actualHostPermissionEstablished: false, configurationFile: relative };
}
