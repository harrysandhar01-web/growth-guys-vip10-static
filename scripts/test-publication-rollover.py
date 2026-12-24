"""Run historical byte-level regressions with today's code, then check live inputs."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
# Last snapshot before the December 19 checkout replaced the MOTS-c example.
FIXTURE = '42823791d952074f4913168f57ccbe22accb3e96'


# Pair the historical byte and mutation assertions with their original inputs.
# Publishers, sanitizers and rendering helpers still come from the current tree.
HISTORICAL_TESTS = '02ff07f53f97076c28e4ae4ecafe4d12dfebaa67'


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot():
    return {p.relative_to(ROOT): digest(p) for folder in ('public', 'operations', 'evidence')
            for p in (ROOT / folder).rglob('*') if p.is_file()}


if __name__ == '__main__':
    before = snapshot()
    with tempfile.TemporaryDirectory() as tmp:
        site = Path(tmp) / 'fixture'
        run('git', 'worktree', 'add', '--quiet', '--detach', site, FIXTURE)
        try:
            shutil.copytree(ROOT / 'scripts', site / 'scripts', dirs_exist_ok=True,
                            ignore=shutil.ignore_patterns('source-preservation.json'))
            manifest = Path('scripts/vip10-fonts/source-preservation.json')
            original = json.loads((site / manifest).read_text())
            current = json.loads((ROOT / manifest).read_text())
            receipt = Path('operations/accepted-checkout.json')
            # Verify the pinned historical receipt at its original revision.
            baseline = subprocess.check_output(
                ['git', 'show', f'e64ebae41b3cbff92cf46abbda17a7b244b4d8dd:{receipt}'], cwd=ROOT)
            original['files'][str(receipt)] = dict(sha256=hashlib.sha256(baseline).hexdigest(), bytes=len(baseline))
            # Bind the rolling receipt to its authoritative package and validation.
            accepted = json.loads((ROOT / receipt).read_bytes())
            if accepted['observed_at'] != json.loads((ROOT / 'public/api/current-record.json').read_bytes())['observed_at']:
                raise ValueError('Acceptance does not match current observation')
            subprocess.run(['node', 'scripts/verify-checkout-acceptance.mjs'], cwd=ROOT, check=True,
                           env=dict(os.environ, SITE_PROFILE='vip10', ACCEPTANCE_RECEIPT=str(receipt),
                                    EVIDENCE_PACKAGE=accepted['evidence_package']))
            if original != current:
                raise ValueError('Unexpected preservation manifest or accepted receipt change')
            for name in ('current-fonts', 'vip10-technical-display', 'vip10-gate-repair'):
                test = Path('scripts') / f'test-{name}.py'
                (site / test).write_bytes(subprocess.check_output(
                    ['git', 'show', f'{HISTORICAL_TESTS}:{test}'], cwd=ROOT))
                run(sys.executable, '-B', site / test)
            # Archived evidence must still match the pre-rollover source.
            for folder in ('evidence', 'public/evidence', 'public/owner-records', 'public/observations'):
                for p in (site / folder).rglob('*'):
                    if not p.is_file() or p.name == 'current.json':
                        continue
                    key = p.relative_to(site)
                    if before.get(key) != digest(p):
                        raise ValueError(f'Historical artifact changed: {key}')
        finally:
            run('git', 'worktree', 'remove', '--force', site)
    if before != snapshot():
        raise ValueError('Regression tests modified live source files')
