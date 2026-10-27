const TZ = "Asia/Seoul";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const ymdFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const weekdayFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: TZ, weekday: "short" });

/** "08:05" in KST */
export const fmtTime = (iso: string) => timeFmt.format(new Date(iso));

/** "2026-10-03" in KST */
export const kstDate = (value: string | Date) => ymdFmt.format(new Date(value));

/** "10/3 (토)" in KST */
export function fmtMonthDay(iso: string): string {
  const [, m, d] = kstDate(iso).split("-");
  return `${Number(m)}/${Number(d)} (${weekdayFmt.format(new Date(iso))})`;
}

/** "08:21–18:22", or "10:44–13:52(+1일)" when the arrival is on a later day (KST). */
export function fmtTimeRange(departIso: string, arriveIso: string): string {
  const days = Math.round((Date.parse(kstDate(arriveIso)) - Date.parse(kstDate(departIso))) / 86_400_000);
  return `${fmtTime(departIso)}–${fmtTime(arriveIso)}${days > 0 ? `(+${days}일)` : ""}`;
}

export function fmtDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

export function fmtWon(won: number | null | undefined): string {
  return won == null ? "요금 미상" : `${won.toLocaleString("ko-KR")}원`;
}

export function fmtDistance(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)}km` : `${meters}m`;
}

/** Value for <input type="datetime-local">, expressed in KST regardless of device timezone. */
export function toKstInput(date: Date): string {
  return `${kstDate(date)}T${timeFmt.format(date)}`;
}

export function fromKstInput(value: string): string {
  return `${value}:00+09:00`;
}

export function defaultDeparture(): string {
  return `${kstDate(new Date(Date.now() + 24 * 3600 * 1000))}T08:00`;
}
