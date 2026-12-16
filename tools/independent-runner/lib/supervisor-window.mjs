const VANCOUVER = "America/Vancouver";
// B.C. adopted permanent UTC−7 on 2026-03-08. Older Node/ICU releases
// on hosted runners can still contain the superseded winter UTC−8 rule.
const PERMANENT_PACIFIC_FROM = Date.parse("2026-03-08T10:00:00Z");
export const SCHEDULE_SOURCE = "https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time";
function validDate(value) {
  if (value === undefined || value === null || value === "") throw new Error("invalid_window_timestamp");
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("invalid_window_timestamp");
  return date;
}
function parts(value) {
  const date = validDate(value);
  if (date.getTime() >= PERMANENT_PACIFIC_FROM) {
    const shifted = new Date(date.getTime() - 7 * 60 * 60 * 1000);
    return { dateKey: shifted.toISOString().slice(0, 10), hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes() };
  }
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: VANCOUVER, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const map = Object.fromEntries(formatter.formatToParts(date).filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value]));
  return { dateKey: `${map.year}-${map.month}-${map.day}`, hour: Number(map.hour), minute: Number(map.minute) };
}
export function supervisorWindowDecision(value, { eventName = "schedule", manual = false, executionAt = value } = {}) {
  const nominal = validDate(value);
  const local = parts(nominal);
  const executed = validDate(executionAt);
  const delaySeconds = Math.max(0, Math.floor((executed - nominal) / 1000));
  if (manual || eventName === "workflow_dispatch" || eventName === "push") {
    return { shouldRun: true, reason: "authorized_non_schedule_event", ...local, scheduledAt: null, executionAt: executed.toISOString(), delaySeconds: 0, deadlineMissed: false };
  }
  const shouldRun = eventName === "schedule" && local.hour === 21 && local.minute === 1;
  return { shouldRun, reason: shouldRun ? "vancouver_21_01_nominal_schedule" : "inactive_seasonal_schedule_candidate", ...local, scheduledAt: nominal.toISOString(), executionAt: executed.toISOString(), delaySeconds, deadlineMissed: shouldRun && delaySeconds > 14 * 60 };
}
/** GitHub supplies the cron identity but not a nominal tick timestamp. Infer
 * the most recent matching daily tick from the API's real run-created time;
 * retain that inference separately from actual execution/observation times. */
export function scheduledRunDecision({ eventName, schedule, runCreatedAt, executionAt = new Date(), manual = false }) {
  const created = validDate(runCreatedAt);
  const execution = validDate(executionAt);
  if (eventName !== "schedule") return supervisorWindowDecision(created, { eventName, manual, executionAt: execution });
  const match = /^1 (4|5) \* \* \*$/.exec(schedule || "");
  if (!match) throw new Error("unsupported_schedule_identity");
  const nominal = new Date(created);
  nominal.setUTCHours(Number(match[1]), 1, 0, 0);
  if (nominal > created) nominal.setUTCDate(nominal.getUTCDate() - 1);
  return { ...supervisorWindowDecision(nominal, { eventName, executionAt: execution }), runCreatedAt: created.toISOString(), schedule, scheduledAtBasis: "most_recent_cron_tick_before_api_run_created_at", timezone: VANCOUVER };
}
export function vancouverDateKey(value) { return parts(value).dateKey; }
