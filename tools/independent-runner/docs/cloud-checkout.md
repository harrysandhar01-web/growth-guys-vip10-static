> Review only. No approved production host or merchant clearance. Credentials are intentionally unwired. Keep checkout disabled.

# Dedicated desktop checkout

Each site keeps its own scheduled acceptance, exact-attempt recovery, validation, publisher and Pages deployment. The controller runs in GitHub Actions. Only Chromium runs on the persistent desktop. The controller opens one new anonymous context over Playwright TLS, retains original screenshots and closes the context. An authenticated guest checkpoint can resume the same observation. A completed handoff resumes without a browser. No fallback endpoint, personal session, laptop, Manus session, challenge solver or proxy is involved.

## Host installation

Use one isolated disposable Linux VM per site with stable merchant-approved egress, DNS, trusted TLS, disabled access to instance metadata and private services, and a non-root service account. Treat the browser capability as code execution on this VM. Keep Git credentials, personal profiles and other workloads off it. Install Node 22+, Xvfb, xauth, Chromium system dependencies and a working Chromium sandbox. Copy only this runner directory to /opt/checkout. From there run as the service account

    npm ci --ignore-scripts --no-audit --no-fund
    npx playwright install chromium

The client and server versions must match. Install the included checkout-browser.service under systemd. Set the following variables in /etc/checkout/browser.env on the corresponding VM. Use the assigned interface for BROWSER_BIND and a DNS certificate covering the exact endpoint. Restrict the service port to the intended controller network where available. Keep the internal Playwright port on loopback.

    BROWSER_PROFILE=growth10
    BROWSER_BIND=127.0.0.1
    BROWSER_PORT=9443
    BROWSER_CERT_FILE=/etc/checkout/fullchain.pem
    BROWSER_KEY_FILE=/etc/checkout/key.pem
    BROWSER_TOKEN_FILE=/etc/checkout/browser.token

Use vip10 on the other host. The example loopback bind requires a local TLS passthrough listener for external connections. Provision unique tokens using openssl rand -hex 32 and protect token and key files so only the service account can read them. Enable and start checkout-browser.service. The service restarts on failure, requires a matching path and credential, and limits connections to one at a time for 25 minutes. Restart after renewing the certificate.

In each site's GitHub Actions secrets set CHECKOUT_BROWSER_ENDPOINT to the exact normalized wss URL ending in /growth10 or /vip10, without query, fragment, embedded credential or trailing slash. Set CHECKOUT_BROWSER_TOKEN to that site's token. Do not rotate a key mid-observation. Encrypted guest checkpoints are bound to the lane, date, run and approval. The public site repositories and their Actions artifacts are not private storage. Never put private data into the test cart, authorization references, logs or evidence.

## Merchant approval and activation

Keep the shipped disabled configuration until the merchant confirms the dedicated host and scope following the retained security stop. Record only nonsecret references. In tools/independent-runner/config/merchant-access.PROFILE.json retain schemaVersion 1 and the site's profileId. A valid declaration requires all of the following.

* Set enabled to true, authorizationState to merchant_authorized, merchantOrigin to https://growthguys.com, transport to anonymous_playwright and runnerLabels to the single controller label ubuntu-24.04.
* Set scope to anonymous_cart_coupon_checkout_read_only_no_personal_data_no_order_no_payment. Record approvalReference, approvedAt and expiresAt as supplied by the merchant, with UTC timestamps ending in Z.
* Set securityStopResolution.priorRunId to the retained run 49898646532, change to merchant_allowlisted_execution_host, and supply the actual merchantConfirmationReference and confirmedAt.
* Set executionHost.kind to cloud_playwright, runnerImage to ubuntu-24.04, repository to the exact site owner/name, workflowRef to the repository followed by /.github/workflows/automated-checkout-accept.yml@refs/heads/main and endpointSha256 to the lowercase digest of the exact endpoint without a newline.
* Run node tools/independent-runner/scripts/resolve-execution-config.mjs with RUNNER_PROFILE set. This checks the declaration only. Review and merge into the matching site. Only the scheduled main workflow can use the live binding.

The next eligible run checks the approval again before connecting. A denial, challenge or rate limit stops the observation. Suspend the configuration on a new merchant security stop and resolve it with the merchant before reactivation. Never switch hosts to overcome it. Disable by setting enabled to false and revoking the browser credential. Preserve original evidence and state. Recover publication only from the original successful acceptance run.

## Verification

The supervisor's cloud-checkout-checks workflow runs two separate readbacks daily at 06:37 UTC and on demand. It compares the public aliases, record routes and exact screenshot bytes with each site's main source. An old record can pass integrity checks. Freshness and publication are separate watchdog decisions. A push also runs a headed local TLS rehearsal with no merchant traffic. Browser rehearsal, historical readback and a successful workflow without a new observation never establish a new verification.

For a local rehearsal, run the desktop-test commands in that workflow on an isolated test machine. The ephemeral loopback fixture alone uses a Chromium process without the production sandbox requirement. Never deploy the test certificate or the fixture service.
