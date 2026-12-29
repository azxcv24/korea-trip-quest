// Korea-local time. Every instant is epoch milliseconds; Korea has used UTC+9 without daylight
// saving since 1988, so KST calendar math is plain arithmetic.

export type Instant = number;
/** Calendar day in KST, counted from 1970-01-01. */
export type Day = number;
/** Minutes after midnight (a wall-clock time of day). */
export type TimeOfDay = number;

export const MINUTE = 60_000;
export const DAY_MS = 86_400_000;
const KST_OFFSET = 9 * 3_600_000;

export const kstDay = (t: Instant): Day => Math.floor((t + KST_OFFSET) / DAY_MS);

/** `datetime.combine(day, time, KST)` */
export const atKst = (day: Day, tod: TimeOfDay): Instant => day * DAY_MS - KST_OFFSET + tod * MINUTE;

export const addMinutes = (t: Instant, minutes: number): Instant => t + minutes * MINUTE;

/** Drop seconds and milliseconds. */
export const floorMinute = (t: Instant): Instant => Math.floor(t / MINUTE) * MINUTE;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function kstFields(t: Instant) {
  const d = new Date(t + KST_OFFSET);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
    ms: d.getUTCMilliseconds(),
  };
}

/** "08:05" */
export function hhmm(t: Instant): string {
  const f = kstFields(t);
  return `${pad(f.h)}:${pad(f.mi)}`;
}

/** "202611300815" (TMAP searchDttm) */
export function yyyymmddhhmm(t: Instant): string {
  const f = kstFields(t);
  return `${f.y}${pad(f.mo)}${pad(f.d)}${pad(f.h)}${pad(f.mi)}`;
}

/** "20261130" for a KST day */
export function ymdCompact(day: Day): string {
  const f = kstFields(atKst(day, 0));
  return `${f.y}${pad(f.mo)}${pad(f.d)}`;
}

/** ISO 8601 in KST, e.g. "2026-11-30T08:15:00+09:00" (milliseconds only when present). */
export function toIso(t: Instant): string {
  const f = kstFields(t);
  const frac = f.ms ? `.${pad(f.ms, 3)}` : "";
  return `${f.y}-${pad(f.mo)}-${pad(f.d)}T${pad(f.h)}:${pad(f.mi)}:${pad(f.s)}${frac}+09:00`;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** Parse an ISO date-time. Without an offset it is read as KST (like the old API's `as_kst`). */
export function parseIso(text: string): Instant {
  const m = ISO.exec(text.trim());
  if (!m) throw new RangeError(`날짜 형식이 올바르지 않습니다: ${text}`);
  const [, y, mo, d, h, mi, s = "0", frac = "0", zone] = m;
  const ms = Math.floor(Number(`0.${frac}`) * 1000);
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), ms);
  let offset = KST_OFFSET;
  if (zone === "Z") offset = 0;
  else if (zone) {
    const sign = zone[0] === "-" ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    offset = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2))) * MINUTE;
  }
  return utc - offset;
}

/** "07:00" / "07:00:00" → minutes after midnight */
export function parseTimeOfDay(text: string): TimeOfDay {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(text.trim());
  if (!m) throw new RangeError(`시각 형식이 올바르지 않습니다: ${text}`);
  const value = Number(m[1]) * 60 + Number(m[2]);
  if (Number(m[1]) > 23 || Number(m[2]) > 59) throw new RangeError(`시각 범위를 벗어났습니다: ${text}`);
  return value;
}

/** minutes after midnight → "07:00:00" (the format the old API returned) */
export const timeOfDayText = (tod: TimeOfDay): string => `${pad(Math.floor(tod / 60))}:${pad(tod % 60)}:00`;

/** Earliest moment at or after `t` inside the daily travel window. */
export function nextWindowStart(t: Instant, dayStart: TimeOfDay, dayEnd: TimeOfDay): Instant {
  const day = kstDay(t);
  const opens = atKst(day, dayStart);
  const closes = atKst(day, dayEnd);
  if (t < opens) return opens;
  if (t >= closes) return opens + DAY_MS;
  return t;
}
