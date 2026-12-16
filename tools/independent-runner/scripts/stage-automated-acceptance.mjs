import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const profile=process.env.SITE_PROFILE;
if(!['vip10','growth10'].includes(profile)||process.env.GITHUB_REPOSITORY!==`harrysandhar01-web/growth-guys-${profile}-static`||process.env.GITHUB_ACTOR!=='harrysandhar01-web'||process.env.GITHUB_REF!=='refs/heads/main')throw Error('authenticated_same_site_owner_required');
const outputs=fields=>{if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(fields).map(([k,v])=>`${k}=${v}\n`).join(''));console.log(JSON.stringify(fields));};
const handoff=process.env.HANDOFF_OUTPUT || 'private-handoff';
const receiptPath=path.join(handoff,'handoff-receipt.json');
if(!fs.existsSync(receiptPath)) {
 const runnerPath=path.join(process.env.RUNNER_OUTPUT || '', 'runner-receipt.json');
 const runner=fs.existsSync(runnerPath)?JSON.parse(fs.readFileSync(runnerPath)):null;
 if(runner?.duplicatePrevented===true || /same_date_accepted|already_accepted|duplicate/.test(runner?.status || '')) {outputs({candidate:false,reason:'existing_accepted_record_preserved'});process.exit();}
 throw Error('validated_handoff_receipt_missing');
}
const r=JSON.parse(fs.readFileSync(receiptPath));
if(r.captureValidated!==true||r.profile!==profile||r.code!==profile.toUpperCase())throw Error('exact_capture_validation_required');
if(r.validationStatus==='validated_existing_checkout_record'){outputs({candidate:false,reason:'existing_accepted_record_preserved'});process.exit();}
if(r.validationStatus!=='validated_checkout_candidate'||!/^[a-zA-Z0-9_-]+$/.test(r.eventKey))throw Error('new_validated_site_candidate_required');
const originalCandidate=JSON.parse(fs.readFileSync(r.packagePath));
const source=originalCandidate.provenance;
if(source?.repository!==process.env.GITHUB_REPOSITORY||source.workflow!=='.github/workflows/automated-checkout-accept.yml'||source.sourceRevision!==process.env.GITHUB_SHA)throw Error('exact_original_capture_source_required');
if(String(source.runId)!==process.env.GITHUB_RUN_ID){outputs({candidate:false,reason:'original_capture_preserved_requires_authenticated_original_run_recovery',original_source_run_id:source.runId});process.exit();}
const evidence=`public/evidence/${r.eventKey}`;
const privateRoot=`operations/automated-checkout/${r.eventKey}/private-capture`;
if(fs.existsSync(evidence))throw Error('original_event_directory_already_exists');
fs.mkdirSync(path.dirname(evidence),{recursive:true});
fs.cpSync(path.dirname(r.packagePath),evidence,{recursive:true,errorOnExist:true,force:false});
fs.mkdirSync(path.dirname(privateRoot),{recursive:true});fs.cpSync(r.privateCaptureRoot,privateRoot,{recursive:true,errorOnExist:true,force:false});
const packagePath=`${evidence}/checkout-package.json`;
const validation=`operations/automated-checkout/${r.eventKey}/official-validator-receipt.json`;
execFileSync(process.execPath,['scripts/validate-checkout-evidence.mjs',packagePath,validation],{stdio:'inherit',env:{...process.env,PRIVATE_CAPTURE_ROOT:path.resolve(privateRoot)}});
outputs({candidate:true,evidence_package:packagePath,evidence_directory:evidence,validation_receipt:validation,private_capture_root:path.resolve(privateRoot)});
