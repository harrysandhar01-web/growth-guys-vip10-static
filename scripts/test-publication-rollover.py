"""Run historical byte-level regressions with today's code, then check live inputs."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
# Last snapshot before the December 19 checkout replaced the MOTS-c example.
FIXTURE = '42823791d952074f4913168f57ccbe22accb3e96'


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
            original['files'][str(receipt)] = dict(sha256=before[receipt], bytes=(ROOT / receipt).stat().st_size)
            if original != current:
                raise ValueError('Unexpected preservation manifest or accepted receipt change')
            for name in ('current-fonts', 'vip10-technical-display', 'vip10-gate-repair'):
                run(sys.executable, '-B', site / 'scripts' / f'test-{name}.py')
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
    for case in ('test_current_source_single_local_link_and_non_font_bytes_preserved',
                 'test_current_publication_outputs_preserved_without_repinning_history',
                 'test_exact_original_faces_and_binary_hashes_preserved'):
        run(sys.executable, '-B', 'scripts/test-current-fonts.py', 'CurrentFontTests.' + case)
    run(sys.executable, '-B', 'scripts/self-host-current-fonts.py', '--public-dir', 'public', '--check')
    if before != snapshot():
        raise ValueError('Regression tests modified live source files')
