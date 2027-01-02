import fs from 'node:fs';
import {normalizeSubmission} from './date-intake.mjs';

const e = process.env;
if (e.GITHUB_ACTIONS !== 'true' || e.GITHUB_ACTOR !== 'harrysandhar01-web' ||
    e.GITHUB_REF !== 'refs/heads/main' || e.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    e.GITHUB_REPOSITORY !== 'harrysandhar01-web/growth-guys-'+e.CHECKOUT_CODE.toLowerCase()+'-static' ||
    !/^\d+$/.test(e.GITHUB_RUN_ID) || !Number.isFinite(Date.parse(e.RECEIVED_AT)))
  throw Error('authenticated_dispatch_time_required');

const result = normalizeSubmission({
  code:e.CHECKOUT_CODE, verificationDate:e.VERIFICATION_DATE, dateConvention:e.DATE_CONVENTION,
  checkoutConfirmed:e.CHECKOUT_CONFIRMED === 'true', datePrecision:'date',
  ownerAuthorizationRef:e.GITHUB_REPOSITORY+'/actions/runs/'+e.GITHUB_RUN_ID
}, {receivedAt:e.RECEIVED_AT});
fs.writeFileSync('private-date-intake.json', JSON.stringify({
  ...result, actor:e.GITHUB_ACTOR, attempt:e.GITHUB_RUN_ATTEMPT, source:e.GITHUB_SHA,
  processedAt:new Date().toISOString(), publicationConfirmed:false
},null,2)+'\n',{flag:'wx',mode:0o600});
if (result.disposition !== 'accepted') throw Error(result.ambiguity || result.disposition);
