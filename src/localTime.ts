// Local and UTC date/time parsing for time locks.
//
// `new Date("2026-03-08T02:30")` quietly moves a time that does not exist (the hour clocks skip when daylight-saving
// time starts) to a different one, and takes the first of a time that happens twice (when it ends). A time lock is
// final and cannot be taken back, so skipped times are refused and repeated times require an explicit UTC offset
// choice or explicit UTC entry.

const FIELD = /^(\d{4,6})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const MINUTE_MS = 60_000;

export type TimeInputZone = "local" | "utc";

export type LocalTimeOption = {
  /** Unix timestamp in milliseconds for this occurrence. */
  readonly ms: number;
  /** Signed offset east of UTC in minutes (e.g. -240 for UTC-04:00, +120 for UTC+02:00). */
  readonly offsetMinutes: number;
  /** Human-readable offset label such as "UTC-04:00" or "UTC+10:30". */
  readonly offsetLabel: string;
  /** Exact UTC timestamp label such as "2026-11-01 05:30 UTC". */
  readonly utcLabel: string;
};

export type LocalTimeResolution =
  | { readonly kind: "invalid"; readonly error: string }
  | { readonly kind: "skipped"; readonly error: string }
  | { readonly kind: "exact"; readonly option: LocalTimeOption }
  | { readonly kind: "repeated"; readonly options: readonly LocalTimeOption[]; readonly error: string };

const SKIPPED_ERROR =
  "That local time does not exist: the clocks skip it when daylight-saving time starts. Choose a time before or after it, or switch to UTC.";
const REPEATED_ERROR =
  "That local time happens twice when daylight-saving time ends. Choose the UTC offset for the occurrence you want, or switch to UTC.";

/** Formats a signed offset east of UTC in minutes as "UTC±HH:MM". */
export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hours = String(Math.floor(abs / 60)).padStart(2, "0");
  const minutes = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hours}:${minutes}`;
}

function formatUtcInstant(ms: number): string {
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** The text a datetime-local field holds for the instant `ms`, in the device's time zone. */
export function toLocalInput(ms: number): string {
  return new Date(ms - new Date(ms).getTimezoneOffset() * MINUTE_MS).toISOString().slice(0, 16);
}

/** The text a datetime-local field holds for the instant `ms`, in UTC. */
export function toUtcInput(ms: number): string {
  return new Date(ms).toISOString().slice(0, 16);
}

function parseWallClockAsUtc(when: string): number | null {
  const match = FIELD.exec(when);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute);
  if (!Number.isFinite(ms) || toUtcInput(ms) !== when) return null;
  return ms;
}

/** Parses an explicit UTC wall-clock value ("YYYY-MM-DDTHH:mm") into milliseconds since epoch. */
export function utcTimeMs(when: string): number {
  const ms = parseWallClockAsUtc(when);
  if (ms === null) throw new Error("Choose a date and time.");
  return ms;
}

/**
 * Resolves a local wall-clock value ("YYYY-MM-DDTHH:mm") in the device's time zone without guessing across
 * daylight-saving transitions: returns `skipped` for nonexistent times, `exact` for unambiguous times, and
 * `repeated` with every valid UTC offset occurrence (sorted chronologically) for repeated times.
 */
export function resolveLocalTime(when: string): LocalTimeResolution {
  const wallUtc = parseWallClockAsUtc(when);
  if (wallUtc === null) return { kind: "invalid", error: "Choose a date and time." };
  const matches: LocalTimeOption[] = [];
  // Probe every 15-minute offset from UTC-14:00 to UTC+14:00 so 30-minute and 45-minute zones resolve accurately.
  for (let eastMinutes = 14 * 60; eastMinutes >= -14 * 60; eastMinutes -= 15) {
    const candidate = wallUtc - eastMinutes * MINUTE_MS;
    if (-new Date(candidate).getTimezoneOffset() !== eastMinutes) continue;
    if (toLocalInput(candidate) !== when) continue;
    matches.push({
      ms: candidate,
      offsetMinutes: eastMinutes,
      offsetLabel: formatUtcOffset(eastMinutes),
      utcLabel: formatUtcInstant(candidate),
    });
  }
  matches.sort((a, b) => a.ms - b.ms);
  if (matches.length === 0) return { kind: "skipped", error: SKIPPED_ERROR };
  if (matches.length === 1) return { kind: "exact", option: matches[0]! };
  return { kind: "repeated", options: matches, error: REPEATED_ERROR };
}

/**
 * The instant, in milliseconds, of the local time `when` ("YYYY-MM-DDTHH:mm"). Throws when the field is empty or
 * malformed, when the local time does not exist, or when it happens twice unless `offsetMinutes` selects one of
 * the valid occurrences.
 */
export function localTimeMs(when: string, offsetMinutes?: number): number {
  const resolved = resolveLocalTime(when);
  if (resolved.kind === "invalid" || resolved.kind === "skipped") throw new Error(resolved.error);
  if (resolved.kind === "exact") {
    if (offsetMinutes !== undefined && offsetMinutes !== resolved.option.offsetMinutes) {
      throw new Error("The selected UTC offset does not match this local time.");
    }
    return resolved.option.ms;
  }
  if (offsetMinutes !== undefined) {
    const picked = resolved.options.find(option => option.offsetMinutes === offsetMinutes);
    if (picked) return picked.ms;
  }
  throw new Error(resolved.error);
}

/** Resolves a scheduled time in either local time (with optional explicit offset) or explicit UTC. */
export function scheduleTimeMs(when: string, zone: TimeInputZone, offsetMinutes?: number): number {
  return zone === "utc" ? utcTimeMs(when) : localTimeMs(when, offsetMinutes);
}
