export const VANCOUVER_TIMEZONE = 'America/Vancouver';
export const SCHEDULE_POLICY = 'actual_America_Vancouver_with_official_BC_Pacific_2026_compatibility';
export const SCHEDULE_SOURCE = 'owner_instruction_21_01_actual_Vancouver_including_applicable_DST';
export const OFFICIAL_TIME_SOURCE = 'https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time';
export const PRIMARY_SCHEDULES = Object.freeze(['1 4 * * *', '1 5 * * *']);
export const SEASONAL_CHECKPOINTS = Object.freeze({
  '45 3 * * *': 'preflight', '45 4 * * *': 'preflight',
  '55 3 * * *': 'readiness', '55 4 * * *': 'readiness',
  '4 4 * * *': 'missed-start', '4 5 * * *': 'missed-start',
  '5 4 * * *': 'material-failure', '5 5 * * *': 'material-failure',
  '10 4 * * *': 'persistent-failure', '10 5 * * *': 'persistent-failure',
  '15 4 * * *': 'window-outcome', '15 5 * * *': 'window-outcome',
  '25 4 * * *': 'continued-recovery', '25 5 * * *': 'continued-recovery',
});
const CHECKPOINT_LOCAL = Object.freeze({ preflight: '20:45', readiness: '20:55', 'missed-start': '21:04', 'material-failure': '21:05', 'persistent-failure': '21:10', 'window-outcome': '21:15', 'continued-recovery': '21:25' });
const makeFormatter = timeZone => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' });
const vancouverFormatter = makeFormatter(VANCOUVER_TIMEZONE);
const partsMap = (formatter, date) => Object.fromEntries(formatter.formatToParts(date).filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, value]));
// B.C.'s final spring-forward was March 8, 2026. Never substitute Los Angeles
// winter time for Vancouver. Correct old hosted ICU only after the official
// transition and disclose the authoritative compatibility override.
const OFFICIAL_PACIFIC_START = Date.parse('2026-03-08T10:00:00Z');
const utcFormatter = makeFormatter('UTC');

export function validBusinessDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T12:00:00Z`)) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value) throw Error('invalid_business_date');
  return value;
}
function validDate(value) {
  if (!(value instanceof Date) && typeof value !== 'number' && typeof value !== 'string') throw Error('invalid_window_timestamp');
  if (typeof value === 'string') {
    // Do not accept host-local timestamps, ambiguous date-only strings, or JS's
    // normalization of impossible calendar days (such as February 30).
    const match = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    if (!match) throw Error('invalid_window_timestamp');
    try { validBusinessDate(match[1]); } catch { throw Error('invalid_window_timestamp'); }
  }
  const date = new Date(value instanceof Date ? value.getTime() : value);
  if (!Number.isFinite(date.getTime())) throw Error('invalid_window_timestamp');
  return date;
}
export function vancouverLocalTime(value) {
  const date = validDate(value);
  let map = partsMap(vancouverFormatter, date);
  let timezoneRuleSource = VANCOUVER_TIMEZONE;
  if (date.getTime() >= OFFICIAL_PACIFIC_START && map.timeZoneName !== 'GMT-07:00') {
    map = { ...partsMap(utcFormatter, new Date(date.getTime() - 420 * 60000)), timeZoneName: 'GMT-07:00' };
    timezoneRuleSource = 'official_BC_Pacific_2026_override_outdated_iana';
  }
  const offset = /^GMT([+-])(\d{2}):(\d{2})$/.exec(map.timeZoneName);
  if (!offset) throw Error('unsupported_timezone_offset');
  const dateKey = `${map.year}-${map.month}-${map.day}`;
  return { dateKey, hour: Number(map.hour), minute: Number(map.minute), second: Number(map.second), local: `${dateKey}T${map.hour}:${map.minute}:${map.second}${offset[1]}${offset[2]}:${offset[3]}`, timezone: VANCOUVER_TIMEZONE, offsetMinutes: (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])), offsetPolicy: SCHEDULE_POLICY, timezoneRuleSource, officialTimeSource: OFFICIAL_TIME_SOURCE };
}
export function vancouverDateKey(value) { return vancouverLocalTime(value).dateKey; }
/** Resolve an unambiguous evening wall-clock time without fixed UTC offsets. */
export function vancouverScheduledAt(dateKey, { hour = 21, minute = 1 } = {}) {
  validBusinessDate(dateKey);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) throw Error('invalid_schedule_wall_time');
  const wall = Date.parse(`${dateKey}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
  const candidates = [-480, -420].map(offset => new Date(wall - offset * 60000)).filter(date => { const p = vancouverLocalTime(date); return p.dateKey === dateKey && p.hour === hour && p.minute === minute; });
  if (candidates.length !== 1) throw Error(candidates.length ? 'ambiguous_schedule_wall_time' : 'nonexistent_schedule_wall_time');
  return candidates[0].toISOString();
}
export function supervisorWindowDecision(value, { eventName = 'schedule', manual = false, executionAt = value } = {}) {
  const nominal = validDate(value), executed = validDate(executionAt);
  if (executed < nominal) throw Error('invalid_window_chronology');
  if (manual || eventName === 'workflow_dispatch' || eventName === 'push') return { shouldRun: true, reason: 'authorized_non_schedule_event', ...vancouverLocalTime(executed), dateKey: businessDate(executed), scheduledAt: null, executionAt: executed.toISOString(), delaySeconds: 0, deadlineMissed: false, precisionGuaranteed: false };
  const local = vancouverLocalTime(nominal);
  const shouldRun = eventName === 'schedule' && nominal.toISOString() === captureAt(cycleDate(nominal)) && local.second === 0 && nominal.getUTCMilliseconds() === 0;
  const delaySeconds = Math.floor((executed - nominal) / 1000);
  return { shouldRun, reason: shouldRun ? 'toronto_capture_tick' : 'inactive_seasonal_schedule_candidate', ...local, dateKey: cycleDate(nominal), scheduledAt: nominal.toISOString(), executionAt: executed.toISOString(), executionDateKey: vancouverDateKey(executed), delaySeconds, deadlineMissed: shouldRun && delaySeconds > 14 * 60, precisionGuaranteed: false };
}
function cronNominal({ schedule, runCreatedAt, executionAt, scheduledAt }) {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(schedule || '');
  if (!match || Number(match[1]) > 59 || Number(match[2]) > 23) throw Error('unsupported_schedule_identity');
  const created = validDate(runCreatedAt), executed = validDate(executionAt);
  if (executed < created) throw Error('invalid_window_chronology');
  let nominal;
  if (scheduledAt !== undefined) {
    nominal = validDate(scheduledAt);
    if (nominal.getUTCHours() !== Number(match[2]) || nominal.getUTCMinutes() !== Number(match[1]) || nominal.getUTCSeconds() !== 0 || nominal.getUTCMilliseconds() !== 0 || nominal > created) throw Error('nominal_schedule_identity_mismatch');
  } else {
    nominal = new Date(created); nominal.setUTCHours(Number(match[2]), Number(match[1]), 0, 0);
    if (nominal > created) nominal.setUTCDate(nominal.getUTCDate() - 1);
  }
  return { nominal, created, executed, basis: scheduledAt === undefined ? 'most_recent_cron_tick_before_api_run_created_at' : 'explicit_nominal_schedule_timestamp' };
}
/** GitHub supplies a cron identity, not its nominal timestamp. Infer only from
 * authenticated created_at, never execution/observation time. Delays >=24h at
 * creation are ambiguous without a trusted explicit scheduledAt; do not claim
 * inference is precise or reject late execution merely for being late. */
export function scheduledRunDecision({ eventName, schedule, runCreatedAt, executionAt = new Date(), manual = false, scheduledAt } = {}) {
  if (eventName !== 'schedule' || manual) return supervisorWindowDecision(runCreatedAt, { eventName, manual, executionAt });
  if (!PRIMARY_SCHEDULES.includes(schedule)) throw Error('unsupported_schedule_identity');
  const { nominal, created, executed, basis } = cronNominal({ schedule, runCreatedAt, executionAt, scheduledAt });
  return { ...supervisorWindowDecision(nominal, { eventName, executionAt: executed }), runCreatedAt: created.toISOString(), schedule, scheduledAtBasis: basis };
}
export function seasonalCheckpointTiming({ schedule, runCreatedAt, executionAt = new Date(), scheduledAt } = {}) {
  const checkpoint = SEASONAL_CHECKPOINTS[schedule];
  if (!checkpoint) throw Error('unsupported_checkpoint_cron');
  const { nominal, created, executed, basis } = cronNominal({ schedule, runCreatedAt, executionAt, scheduledAt });
  const local = vancouverLocalTime(nominal);
  const [hour, minute] = CHECKPOINT_LOCAL[checkpoint].split(':').map(Number);
  const offset = (hour - 21) * 60 + minute;
  const shouldRun = +nominal === Date.parse(captureAt(cycleDate(nominal), 0)) + offset * 60000;
  return { checkpoint, shouldRun, reason: shouldRun ? 'active_vancouver_checkpoint' : 'inactive_seasonal_schedule_candidate', ...local, dateKey: cycleDate(nominal), inferredNominalAt: nominal.toISOString(), scheduledAt: captureAt(cycleDate(nominal)), nominalBasis: basis, runCreatedAt: created.toISOString(), executionAt: executed.toISOString(), executionDateKey: vancouverDateKey(executed), delaySeconds: Math.floor((executed - nominal) / 1000), precisionGuaranteed: false };
}
/** Run API inventories omit cron identity. Keep optional authenticated timing
 * keys when available; otherwise report the date of the latest due 21:01 tick. */
export function scheduledBusinessDateForRun(run) {
  const explicitDate = run.dateKey ?? run.date_key;
  if (run.scheduledAt !== undefined || run.scheduled_at !== undefined) {
    const at = validDate(run.scheduledAt ?? run.scheduled_at);
    const local = vancouverLocalTime(at);
    if (at.toISOString() !== captureAt(cycleDate(at))) throw Error('nominal_schedule_identity_mismatch');
    if (explicitDate !== undefined && validBusinessDate(explicitDate) !== cycleDate(at)) throw Error('nominal_business_date_mismatch');
    return cycleDate(at);
  }
  if (explicitDate !== undefined) return validBusinessDate(explicitDate);
  if (PRIMARY_SCHEDULES.includes(run.schedule)) return scheduledRunDecision({ eventName: 'schedule', schedule: run.schedule, runCreatedAt: run.created_at, executionAt: run.created_at }).dateKey;
  if (SEASONAL_CHECKPOINTS[run.schedule]) return seasonalCheckpointTiming({ schedule: run.schedule, runCreatedAt: run.created_at, executionAt: run.created_at }).dateKey;
  const created = validDate(run.created_at);
  const key = businessDate(created);
  if (created >= new Date(captureAt(key))) return key;
  return new Date(Date.parse(key) - 86400000).toISOString().slice(0,10);
}

export const BUSINESS_ZONE = 'America/Toronto';
const toronto = makeFormatter(BUSINESS_ZONE);
export function businessDate(value) {
  const {year, month, day} = partsMap(toronto, validDate(value));
  return [year, month, day].join('-');
}
export function cycleDate(value) {
  const evening = vancouverDateKey(value);
  return new Date(Date.parse(evening + 'T00:00Z') + 86400000).toISOString().slice(0,10);
}
export function captureAt(key, minute = 1) {
  validBusinessDate(key);
  // Midnight in Toronto precedes both of its seasonal clock changes.
  const utc = Date.parse(key + 'T00:00Z');
  for (const hour of [4,5]) {
    const instant = new Date(utc + hour * 3600000 + minute * 60000);
    if (partsMap(toronto, instant).hour === '00') return instant.toISOString();
  }
  throw Error('toronto_midnight_unresolved');
}
