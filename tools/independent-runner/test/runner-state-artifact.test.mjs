import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { extractCompletedState } from '../lib/runner-state-artifact.mjs';
function fixture(mode) { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'state-archive-')); const zip = path.join(root,'state.zip'); execFileSync('python3',['-c',`import zipfile,sys,stat
z=zipfile.ZipFile(sys.argv[1],'w'); mode=sys.argv[2]
if mode=='symlink':
 i=zipfile.ZipInfo('link');i.create_system=3;i.external_attr=(stat.S_IFLNK|0o777)<<16;z.writestr(i,'/tmp/elsewhere')
elif mode=='traversal':z.writestr('../outside','bad')
else:
 z.writestr('vip10/2026-12-16/evidence/original.png',b'ORIGINAL');z.writestr('vip10/2026-12-16/attempt-ledger.json',b'{"attempts":1}');z.writestr('vip10/2026-12-16/.runner-lock/owner.json',b'{"pid":123}')
z.close()`,zip,mode]);return {root,zip,dest:path.join(root,'restore')}; }
test('authenticated completed process restore preserves evidence bytes and omits only its dead lock',()=>{const f=fixture('valid');try{const r=extractCompletedState(f.zip,f.dest,true);assert.equal(fs.readFileSync(path.join(f.dest,'vip10/2026-12-16/evidence/original.png'),'utf8'),'ORIGINAL');assert.ok(fs.existsSync(path.join(f.dest,'vip10/2026-12-16/attempt-ledger.json')));assert.equal(fs.existsSync(path.join(f.dest,'vip10/2026-12-16/.runner-lock')),false);assert.equal(r.omittedCompletedProcessLocks.length,1);}finally{fs.rmSync(f.root,{recursive:true,force:true});}});
for(const mode of ['symlink','traversal'])test('reject unsafe state archive '+mode,()=>{const f=fixture(mode);try{assert.throws(()=>extractCompletedState(f.zip,f.dest,true));assert.equal(fs.existsSync(f.dest),false);}finally{fs.rmSync(f.root,{recursive:true,force:true});}});
test('never drop locks without authenticated completed-process confirmation',()=>{const f=fixture('valid');try{assert.throws(()=>extractCompletedState(f.zip,f.dest,false),/confirmation_required/);}finally{fs.rmSync(f.root,{recursive:true,force:true});}});

test('ended original attempt omits controlled-recovery process lock but preserves budget and capture marker', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ended-recovery-lock-'));
  const zip = path.join(root, 'state.zip'), dest = path.join(root, 'restore');
  try {
    execFileSync('python3', ['-c', `import zipfile,sys
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('vip10/2026-12-16/.controlled-recovery-lock/owner.json',b'{"pid":123}')
 z.writestr('vip10/2026-12-16/controlled-recovery-budget.json',b'{"callsReserved":5}')
 z.writestr('vip10/2026-12-16/attempt-ledger.json',b'{"stage":"capture_in_progress","captureAttempts":4}')
 z.writestr('vip10/2026-12-16/evidence/original.png',b'ORIGINAL')`, zip]);
    const result = extractCompletedState(zip, dest, true);
    assert.equal(fs.existsSync(path.join(dest, 'vip10/2026-12-16/.controlled-recovery-lock')), false);
    assert.equal(result.omittedCompletedProcessLocks.length, 1);
    assert.equal(fs.readFileSync(path.join(dest, 'vip10/2026-12-16/controlled-recovery-budget.json'), 'utf8'), '{"callsReserved":5}');
    assert.equal(fs.readFileSync(path.join(dest, 'vip10/2026-12-16/attempt-ledger.json'), 'utf8'), '{"stage":"capture_in_progress","captureAttempts":4}');
    assert.equal(fs.readFileSync(path.join(dest, 'vip10/2026-12-16/evidence/original.png'), 'utf8'), 'ORIGINAL');
    assert.throws(() => extractCompletedState(zip, path.join(root, 'unconfirmed'), false), /completed_source_process_confirmation_required/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
