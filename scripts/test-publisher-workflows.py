"""Offline publisher contract regressions; never contact the merchant or deploy."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
NAMES = ['deploy-pages', 'automated-checkout-publish', 'owner-checkout-publish', 'owner-manual-publish', 'owner-content-publish']


class PublisherContracts(unittest.TestCase):
    def test_critical_gates_are_not_suppressed(self):
        for name in NAMES:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            with self.subTest(workflow=name):
                self.assertNotIn('continue-on-error: true', text)
                self.assertNotIn('projection QA requires downstream repair', text)
                self.assertIn('timeout-minutes:', text)
                self.assertIn('group: pages', text)
                self.assertIn('cancel-in-progress: false', text)
                self.assertIn('scripts/sanitize-automated-checkout-tree.mjs public .pages-deploy', text)
                if name == 'owner-manual-publish':
                    self.assertIn('node scripts/owner-manual-publish.mjs', text)
                    self.assertIn("github.actor == 'harrysandhar01-web'", text)
                    self.assertNotIn('validate-seo-snapshot.mjs', text)
                else:
                    for gate in ['validate-canonical-snapshot', 'validate-seo-snapshot', 'validate-current-record-projection']:
                        self.assertIn(f'scripts/{gate}.mjs .pages-deploy', text)
                self.assertIn('scripts/confirm-live-publication.mjs', text)

    def test_sanitized_validation_precedes_source_commit(self):
        for name in ['automated-checkout-publish', 'owner-checkout-publish', 'owner-manual-publish', 'owner-content-publish']:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            check = 'sanitize-automated-checkout-tree.mjs public .pages-deploy' if name == 'owner-manual-publish' else 'validate-seo-snapshot.mjs .pages-deploy'
            self.assertLess(text.index(check), text.index('git commit -m'), name)
            self.assertIn('test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"', text)

    def test_private_diagnostics_survive_failure(self):
        for name in NAMES:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            with self.subTest(workflow=name):
                section = text.split('- name: Preserve private publication execution diagnostics', 1)[1]
                self.assertIn('if: always()', section)
                self.assertIn('PUBLICATION_JOB_STATUS: ${{ job.status }}', section)
                self.assertIn('actions/upload-artifact@v4', section)
                self.assertNotIn('if: success()', section)
                self.assertIn('artifacts/', section)

    def test_owner_manual_and_static_deployment_are_main_gated(self):
        for name in ['deploy-pages', 'owner-manual-publish']:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            self.assertIn("github.ref == 'refs/heads/main' && github.actor == 'harrysandhar01-web'", text)
        text = (ROOT / '.github/workflows/deploy-pages.yml').read_text()
        self.assertNotIn('gh api --method PUT', text)
        self.assertNotIn('enablement: true', text)

    def test_write_permissions_are_job_scoped(self):
        for name in NAMES:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            self.assertNotIn('contents: write', text.split('jobs:', 1)[0])
            self.assertNotIn('pages: write', text.split('jobs:', 1)[0])

    def test_exact_original_automatic_source_and_noop_guard_retained(self):
        text = (ROOT / '.github/workflows/automated-checkout-publish.yml').read_text()
        self.assertIn("github.event.workflow_run.conclusion == 'success'", text)
        self.assertIn("github.event.workflow_run.head_branch == 'main'", text)
        self.assertIn('retrieve-automated-acceptance.mjs', text)
        self.assertIn('verify-checkout-acceptance.mjs', text)
        self.assertIn('test "$CANDIDATE" = true', text)
        self.assertIn('git diff --cached --quiet && exit 0', text)
        self.assertIn('scripts/verify-publication-freshness.mjs', text)
        self.assertIn('AUTOMATED_SOURCE_RUN_ID:', text)
        self.assertNotIn('execute-checkout', text)

    def test_freshness_only_gates_required_automated_current_publication(self):
        for name in NAMES:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            self.assertEqual('scripts/verify-publication-freshness.mjs' in text, name == 'automated-checkout-publish', name)
        text = (ROOT / '.github/workflows/owner-manual-publish.yml').read_text()
        self.assertIn('scripts/resolve-manual-cart-request.mjs', text)
        self.assertNotIn('Automated evidence review failed; proceeding', text)

    def test_required_completion_tracks_actual_stage_outcomes(self):
        for name in NAMES:
            text = (ROOT / '.github/workflows' / (name + '.yml')).read_text()
            self.assertIn('id: live_readback', text, name)
            self.assertIn('PUBLICATION_DEPLOYMENT_OUTCOME:', text, name)
            self.assertIn('PUBLICATION_READBACK_OUTCOME: ${{ steps.live_readback.outcome }}', text, name)
        text = (ROOT / '.github/workflows/owner-content-publish.yml').read_text()
        self.assertIn('PUBLICATION_REQUIRED:', text)

    def test_execution_failure_and_success_do_not_claim_daily_acceptance(self):
        with tempfile.TemporaryDirectory(prefix='vip10-publisher-contract-') as tmp:
            root = Path(tmp)
            (root / 'scripts').mkdir()
            shutil.copyfile(ROOT / 'scripts/write-publication-execution-receipt.mjs', root / 'scripts/receipt.mjs')
            shutil.copyfile(ROOT / 'scripts/publication-completion.mjs', root / 'scripts/publication-completion.mjs')
            subprocess.run(['git', 'init', '-q'], cwd=root, check=True)
            subprocess.run(['git', '-c', 'user.name=Offline test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture'], cwd=root, check=True)
            env = dict(os.environ, GITHUB_RUN_ID='123', GITHUB_REPOSITORY='harrysandhar01-web/growth-guys-vip10-static', GITHUB_WORKFLOW='Offline test', GITHUB_EVENT_NAME='workflow_dispatch')
            for status in ['failure', 'cancelled', 'success']:
                result = subprocess.run(['node', 'scripts/receipt.mjs'], cwd=root, env=dict(env, PUBLICATION_JOB_STATUS=status), capture_output=True)
                self.assertEqual(result.returncode == 0, status != 'success')
                data = json.loads((root / 'artifacts/publication-execution-receipt.json').read_text())
                self.assertEqual(data['job_status'], 'failure' if status == 'success' else status)
                self.assertFalse(data['public_readback_confirmed'])
                self.assertFalse(data['daily_checkout_acceptance_claimed'])
            (root / 'deployment-readback-receipt.json').write_text(json.dumps({'publication_status': 'live_publication_confirmed'}))
            result = subprocess.run(['node', 'scripts/receipt.mjs'], cwd=root, env=dict(env, PUBLICATION_JOB_STATUS='success'), capture_output=True)
            self.assertNotEqual(result.returncode, 0, 'unbound legacy receipt must not confirm')
            data = json.loads((root / 'artifacts/publication-execution-receipt.json').read_text())
            self.assertFalse(data['public_readback_confirmed'])
            self.assertFalse(data['daily_checkout_acceptance_claimed'])
            rejected = subprocess.run(['node', 'scripts/receipt.mjs'], cwd=root, env=dict(env, GITHUB_REPOSITORY='another/site', PUBLICATION_JOB_STATUS='success'), capture_output=True)
            self.assertNotEqual(rejected.returncode, 0)


if __name__ == '__main__':
    unittest.main(verbosity=2)
