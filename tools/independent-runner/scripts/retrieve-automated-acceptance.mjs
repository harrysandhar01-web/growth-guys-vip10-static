import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
const profile=process.env.SITE_PROFILE,repo=process.env.GITHUB_REPOSITORY,runId=process.env.AUTOMATED_SOURCE_RUN_ID;
if(!['vip10','growth10'].includes(profile)||repo!==`harrysandhar01-web/growth-guys-${profile}-static`||!/^\d+$/.test(runId || ''))throw Error('same_site_source_identity_required');
const api=endpoint=>JSON.parse(execFileSync('gh',['api',endpoint],{encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024}));
const run=api(`repos/${repo}/actions/runs/${runId}`);
if(run.repository?.full_name!==repo||run.head_repository?.full_name!==repo||run.path!=='.github/workflows/automated-checkout-accept.yml'||run.name!=='Automated checkout acceptance (nonpublishing)'||run.status!=='completed'||run.conclusion!=='success'||run.head_branch!=='main'||run.actor?.login!=='harrysandhar01-web'||run.triggering_actor?.login!=='harrysandhar01-web'||!['schedule','workflow_dispatch'].includes(run.event))throw Error('successful_authenticated_owner_acceptance_source_required');
const inventory=api(`repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`);
if(inventory.total_count!==inventory.artifacts.length)throw Error('complete_acceptance_artifact_inventory_required');
const matches=inventory.artifacts.filter(a=>a.name==='automated-checkout-acceptance');
const outputs=fields=>{if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(fields).map(([k,v])=>`${k}=${v}\n`).join(''));console.log(JSON.stringify(fields));};
fs.mkdirSync('operations',{recursive:true});
if(!matches.length){const r={status:'no_accepted_artifact_nonpublishing_run',profile,sourceRunId:runId,sourceRevision:run.head_sha,checkedAt:new Date().toISOString(),publicationPerformed:false};fs.writeFileSync('operations/automated-source.json',JSON.stringify(r,null,2)+'\n');outputs({candidate:false});process.exit();}
if(matches.length!==1||matches[0].expired||matches[0].workflow_run?.head_sha!==run.head_sha||String(matches[0].workflow_run?.id)!==runId)throw Error('exact_unexpired_acceptance_artifact_required');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'accepted-checkout-'));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const safe=s=>typeof s==='string'&&s.length<400&&!path.isAbsolute(s)&&!s.split(/[\\/]/).some(x=>!x||x==='..'||x==='.')&&/^[\w./-]+$/.test(s);
try{
 const archive=execFileSync('gh',['api',`repos/${repo}/actions/artifacts/${matches[0].id}/zip`],{timeout:60000,maxBuffer:40*1024*1024});fs.writeFileSync(path.join(tmp,'artifact.zip'),archive);
 execFileSync('python3',['-c',`import zipfile,sys,pathlib,stat
z=zipfile.ZipFile(sys.argv[1]); entries=z.infolist(); names=set()
if len(entries)>500 or sum(x.file_size for x in entries)>40*1024*1024: raise ValueError('artifact_size_limit')
for x in entries:
 p=pathlib.PurePosixPath(x.filename)
 if x.filename in names or p.is_absolute() or '..' in p.parts or '\\\\' in x.filename or stat.S_ISLNK(x.external_attr>>16): raise ValueError('unsafe_artifact_path')
 names.add(x.filename)
z.extractall(sys.argv[2])`,path.join(tmp,'artifact.zip'),path.join(tmp,'originals')]);
 const originals=path.join(tmp,'originals');const receiptFile='operations/accepted-checkout.json';const receiptBytes=fs.readFileSync(path.join(originals,receiptFile));const receipt=JSON.parse(receiptBytes);
 const pkgPath=receipt.evidence_package;
 if(!safe(pkgPath)||!new RegExp(`^public/evidence/${profile}-[\\w-]+/checkout-package\\.json$`).test(pkgPath)||!safe(receipt.official_validation_receipt)||!receipt.official_validation_receipt.startsWith('operations/automated-checkout/'))throw Error('site_specific_artifact_paths_required');
 const pkgBytes=fs.readFileSync(path.join(originals,pkgPath));const pkg=JSON.parse(pkgBytes);
 if(receipt.status!=='authoritative_acceptance'||receipt.publication_authorized!==false||receipt.profile!==profile||receipt.code!==profile.toUpperCase()||String(receipt.acceptance_workflow_run_id)!==runId||receipt.acceptance_source_revision!==run.head_sha||receipt.acceptance_workflow_name!==run.name||receipt.acceptance_artifact_name!==matches[0].name||receipt.package_sha256!==digest(pkgBytes)||receipt.event_key!==pkg.event_key||receipt.observed_at!==pkg.observed_at||receipt.screenshot_sha256!==pkg.original_screenshot?.sha256)throw Error('exact_acceptance_receipt_binding_required');
 if(pkg.schemaVersion!==2||pkg.provenance?.repository!==repo||String(pkg.provenance.runId)!==runId||pkg.provenance.workflow!==run.path||pkg.provenance.sourceRevision!==run.head_sha||pkg.fixture)throw Error('exact_production_capture_provenance_required');
 const current=JSON.parse(fs.readFileSync('public/api/current-record.json'));
 if(current.code!==pkg.code)throw Error('authoritative_current_code_mismatch');
 if(Date.parse(pkg.observed_at)<=Date.parse(current.observed_at)){
  if(current.evidence_event_key===pkg.event_key && (current.evidence_sha256!==pkg.original_screenshot.sha256||current.observed_at!==pkg.observed_at))throw Error('current_event_integrity_mismatch');
  fs.writeFileSync('operations/automated-source.json',JSON.stringify({status:current.evidence_event_key===pkg.event_key?'exact_accepted_event_already_published':'accepted_event_superseded_by_newer_current_record',profile,sourceRunId:runId,currentRecord:current.record_reference,originalObservedAt:pkg.observed_at,currentObservedAt:current.observed_at,publicationPerformed:false,checkedAt:new Date().toISOString()},null,2)+'\n');outputs({candidate:false});process.exit();
 }
 const event=pkg.event_key;if(!new RegExp(`^${profile}-[\\w-]+$`).test(event))throw Error('site_event_identity_required');
 const evidenceDir=path.dirname(pkgPath);const privateDir=`operations/automated-checkout/${event}`;
 // Copy only the exact new candidate and private source, never archived records.
 for(const dir of [evidenceDir,privateDir]){if(fs.existsSync(dir))throw Error('event_directory_collision');fs.mkdirSync(path.dirname(dir),{recursive:true});fs.cpSync(path.join(originals,dir),dir,{recursive:true,errorOnExist:true,force:false});}
 fs.writeFileSync(receiptFile,receiptBytes);
 const privateRoot=path.resolve(privateDir,'private-capture');
 const env={...process.env,EVIDENCE_PACKAGE:pkgPath,PRIVATE_CAPTURE_ROOT:privateRoot,AUTOMATED_SOURCE_RECEIPT:'operations/automated-source.json'};
 execFileSync(process.execPath,['scripts/verify-automated-source.mjs','operations/automated-source.json'],{env,stdio:'inherit'});
 outputs({candidate:true,evidence_package:pkgPath,private_capture_root:privateRoot});
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
