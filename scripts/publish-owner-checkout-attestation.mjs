import {normalizeSubmission} from './date-intake.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export function validateAttestation({code, verification_date, checkout_confirmed, date_convention}, now = new Date()) {
  if (code !== 'VIP10' || checkout_confirmed !== true) throw Error('explicit_successful_VIP10_checkout_required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verification_date || '')) throw Error('verification_date_must_be_calendar_date');
  const date = new Date(verification_date + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== verification_date) throw Error('invalid_verification_date');
  const submission = normalizeSubmission({code, checkoutConfirmed:checkout_confirmed,
    verificationDate:verification_date, datePrecision:'date', dateConvention:date_convention ?? 'America/Vancouver',
    ownerAuthorizationRef:'owner-dispatch'}, {receivedAt:now.toISOString()});
  if (submission.disposition !== 'accepted') throw Error('future_checkout_confirmation_not_allowed');
  return {code, verification_date, status:'Verified at Checkout'};
}

export function publishAttestation(root, input, actor, now = new Date()) {
  if (actor !== 'harrysandhar01-web') throw Error('authenticated_owner_dispatch_required');
  const value = validateAttestation(input, now);
  const file = path.join(root, 'api/checkout-confirmation.json');
  if (fs.existsSync(file)) {
    const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (previous.verification_date > value.verification_date) throw Error('checkout_confirmation_cannot_move_backwards');
    if (JSON.stringify(previous) === JSON.stringify(value)) return {changed:false, value};
  }
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  return {changed:true, value};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(publishAttestation(path.resolve('public'), {
    date_convention:process.env.DATE_CONVENTION,
    code:process.env.CHECKOUT_CODE,
    verification_date:process.env.VERIFICATION_DATE,
    checkout_confirmed:process.env.CHECKOUT_CONFIRMED === 'true'
  }, process.env.GITHUB_ACTOR)));
}
